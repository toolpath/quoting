import {
  countPerAssembly,
  documentName,
  documentParts,
  partMade,
  partsByAssembly,
} from '@toolpath/quoting'
import { approvalOf } from './assembly-approvals'
import { draftsFor, standingsFrom } from './part-pipeline'
import { baselineFingerprint } from './plan-hash'
import { isWithoutPlan } from '../../src/estimate/adapter'
import { stockBodyParts, stockSizePending } from './stock-body-size'
import { In } from 'typeorm'
import { isObject } from '../../src/common/is-record'
import { customerLines } from '../../src/quotes/offer'
import { payByOf, takesCard } from '../../src/quotes/pay-by'
import { presentationFromQuote } from '../../src/quotes/quote-presentation'
import type { QuotePresentationLine, QuotePresentationModel } from '../../src/quote-templates/model'
import { Customer } from '../data/entities/customer'
import { Workspace } from '../data/entities/workspace'
import { Part } from '../data/entities/part'
import { PartEstimate } from '../data/entities/part-estimate'
import { Quote } from '../data/entities/quote'
import { QuoteRevision } from '../data/entities/quote-revision'
import { getDb } from '../data/db'
import { partsPricing } from './profiles'
import { customerAssemblyOf } from './customer-assemblies'
import { workspaceWithLogo } from './workspace-logo'
import { businessReady } from './payments'

export type PresentationFailure = 'not_found' | 'not_ready'

const customerName = (customer: Customer): string =>
  customer.companyName ??
  ([customer.firstName, customer.lastName].filter(Boolean).join(' ') || 'Customer')

const customerContact = (customer: Customer): string | null => {
  const name = [customer.firstName, customer.lastName].filter(Boolean).join(' ')
  return name && name !== customer.companyName ? name : null
}

const additionalCharges = (values: Array<unknown>): Array<QuotePresentationLine> =>
  values.flatMap((value) => {
    if (!isObject(value)) {
      return []
    }
    const item = value
    if (
      typeof item.id !== 'string' ||
      typeof item.name !== 'string' ||
      typeof item.quantity !== 'number' ||
      typeof item.unitPrice !== 'number'
    ) {
      return []
    }
    return [
      {
        id: item.id,
        name: item.name,
        material: null,
        size: null,
        priceEach: item.unitPrice,
        quantity: item.quantity,
        total: item.quantity * item.unitPrice,
      },
    ]
  })

export interface BuiltPresentation {
  model: QuotePresentationModel
  workspace: Workspace
  revision: QuoteRevision
}

/**
 * Build customer-facing numbers from stored estimates. Draft exports omit parts with no baseline.
 *
 * The workspace comes back with its logo image unless `includeLogo` is false, for a caller that
 * only wants the numbers — the image is the largest thing a workspace holds.
 */
export const buildQuotePresentation = async (
  workspaceId: string,
  quoteId: string,
  revisionId: string,
  allowIncomplete = false,
  includeLogo = true,
): Promise<BuiltPresentation | PresentationFailure> => {
  await getDb()
  const quote = await Quote.findOne({ where: { id: quoteId, workspaceId } })
  const revision = await QuoteRevision.findOne({ where: { id: revisionId, quoteId } })
  if (!quote || !revision) {
    return 'not_found'
  }
  const [workspace, customer, listed] = await Promise.all([
    includeLogo
      ? workspaceWithLogo(workspaceId)
      : Workspace.findOne({ where: { id: workspaceId } }),
    Customer.findOne({ where: { id: quote.customerId, workspaceId } }),
    Part.find({
      where: { revisionId, assembly: { noQuote: false } },
      relations: { assembly: true },
      order: { position: 'ASC', createdAt: 'ASC' },
    }),
  ])
  // A part counted 0 is not made: the document leaves it out entirely.
  const parts = listed.filter(partMade)
  if (!workspace || !customer || parts.length === 0) {
    return parts.length === 0 && workspace && customer ? 'not_ready' : 'not_found'
  }
  const estimates = await PartEstimate.find({ where: { partId: In(parts.map((part) => part.id)) } })
  const estimateByPart = new Map(estimates.map((estimate) => [estimate.partId, estimate]))
  // The parts a stock body's size is read off, those not made among them.
  const shapes = await stockBodyParts(parts)
  // Ready to send takes every part signed off. A draft shows the parts moved into Quote — signed
  // off — as the quote page does; the rest are named as left out of it.
  const standings = standingsFrom(
    parts,
    new Map(
      estimates.map((estimate) => [
        estimate.partId,
        {
          baseline: estimate.baseline
            ? {
                fingerprint: baselineFingerprint(estimate.baseline),
                withoutPlan: isWithoutPlan(estimate.baseline),
              }
            : null,
        },
      ]),
    ),
    await draftsFor(parts),
    new Map(parts.map((part) => [part.assemblyId, approvalOf(part.assembly)])),
    shapes,
  )
  const stateOf = (part: (typeof parts)[number]) =>
    standings.get(part.id)?.state ?? { kind: 'gone' as const }
  // A line per assembly, its parts made under it: included whole once every one is signed off,
  // named as left out otherwise (`documentParts`), as the quote page does.
  const { inQuote, waiting } = documentParts(
    parts.map((part) => ({
      part,
      name: part.name,
      noQuote: part.assembly.noQuote,
      state: stateOf(part),
      assemblyId: part.assemblyId,
      assemblyName: part.assembly.name,
      count: countPerAssembly(part),
    })),
  )
  // An assembly signed off with a part that has no times is left out of the prices too, and
  // named, as the quote page names it: never dropped without a word. So is one with a part cut
  // from a body of its file whose part has no size yet: its material can't be priced.
  const groups = partsByAssembly(inQuote)
  const timed = (group: (typeof groups)[number]) =>
    group.every(
      ({ part }) =>
        estimateByPart.get(part.id)?.baseline && stockSizePending(part, shapes) === null,
    )
  const leftOut = [...waiting, ...groups.filter((group) => !timed(group)).map(documentName)]
  if (!allowIncomplete && leftOut.length > 0) {
    return 'not_ready'
  }
  const priced = groups.filter(timed).map((group) => group.map(({ part }) => part))
  if (priced.length === 0) {
    return 'not_ready'
  }
  const pricedParts = priced.flat()
  // The workspace is already loaded for its letterhead; its currency is every price's.
  const accountCurrency = workspace.currency
  const pricings = await partsPricing(
    workspaceId,
    pricedParts,
    estimateByPart,
    revision.estimateProfileId,
    accountCurrency,
  )
  // Each option priced as checkout prices it (`customerAssemblyOf`), so a document and the
  // customer link read the same totals.
  const sources = { estimates: estimateByPart, pricings, shapes }
  const lines = customerLines(priced.map((group) => customerAssemblyOf(group, sources)))
  // One currency for the account, so every price on the quote is in it.
  const currency = accountCurrency

  const quoteDetail = {
    reference: quote.reference,
    customer: {
      id: customer.id,
      firstName: customer.firstName,
      lastName: customer.lastName,
      companyName: customer.companyName,
      name: customerName(customer),
      contact: customerContact(customer),
      email: customer.email,
      phone: customer.phone,
      address: customer.address,
    },
    fromName: workspace.fromName,
    fromAddress: workspace.fromAddress,
    customerNote: revision.customerNote,
    createdAt: quote.createdAt.toISOString(),
    expiresAt: quote.expiresAt?.toISOString() ?? null,
    revision: { number: revision.number },
  }
  const payBy = payByOf(revision.payBy)
  const model = presentationFromQuote(
    quoteDetail,
    workspace.senderEmail,
    currency,
    lines,
    additionalCharges(revision.lineItems),
    leftOut,
  )
  return {
    // The ways the link's page takes an order, which "To accept…" names: a card only where the
    // business can take payment, as the page itself decides.
    model: {
      ...model,
      payBy: { ...payBy, card: takesCard(payBy, await businessReady(workspace.id)) },
    },
    workspace,
    revision,
  }
}
