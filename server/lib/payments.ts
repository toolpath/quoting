import { randomBytes, randomUUID } from 'node:crypto'
import { payByOf, takesCard } from '../../src/quotes/pay-by'
import type Stripe from 'stripe'
import { In, IsNull, Not, type EntityManager } from 'typeorm'
import { templateUsesToken } from '../../src/quote-templates/model'
import { namesOption } from '../../src/pay/ordered-lines'
import { chosenOptions, type PaySelection } from '../../src/pay/pay-order'
import { payTotal, type PayCharge } from '../../src/pay/pay-total'
import { customerLines, type CustomerLine } from '../../src/quotes/offer'
import { lineItemTotal, toQuoteLineItems } from '../../src/quotes/quote-line-items'
import { config } from '../config'
import { getDb } from '../data/db'
import { Part } from '../data/entities/part'
import { PartEstimate } from '../data/entities/part-estimate'
import {
  QuotePayment,
  type PaidCharge,
  type PaidExpedite,
  type PaidLine,
  type PaidPart,
  paidLinesOf,
  type RefundReason,
  type StoredPaidLine,
} from '../data/entities/quote-payment'
import { QuotePurchaseOrder } from '../data/entities/quote-purchase-order'
import { Quote } from '../data/entities/quote'
import { QuoteRevision } from '../data/entities/quote-revision'
import { customerAssemblyOf } from './customer-assemblies'
import { workspaceWithLogo } from './workspace-logo'
import { notifyBusinessOfPayment } from './payment-notifications'
import { customerPaidLines, orderedLineOf, type OrderedPartFacts } from './pay-lines'
import { contactName, displayName } from '../../src/common/customer-name'
import { stockBodyParts, stockSizePending } from './stock-body-size'
import { partStatesFor } from './part-pipeline'
import {
  assemblyMade,
  countPerAssembly,
  expiryEnd,
  isQuoteExpired,
  isSignedOff,
  partMade,
  partsByAssembly,
  type PayStatus,
  payStatusOf,
} from '@toolpath/quoting'
import { workspaceCurrency, partsPricing } from './profiles'
import { notifyBusinessOfPurchaseOrder } from './purchase-order-notifications'
import {
  discardPurchaseOrderFile,
  findWorkspacePurchaseOrder,
  insertPurchaseOrder,
  keepPurchaseOrderFile,
  purchaseOrderFor,
  purchaseOrderSummary,
  type KeptPurchaseOrderFile,
  type PurchaseOrderChoice,
  type PurchaseOrderSummary,
  type StoredPurchaseOrder,
} from './purchase-orders'
import { completeParts } from './quote-writes'
import { holdRevision, isRevisionOrdered } from './revision-holds'
import { templateForRevision } from './templates'
import {
  createCheckoutSession,
  expireCheckoutSession,
  fromMinorUnits,
  installedPayouts,
  isAlreadyRefunded,
  paymentsEnabled,
  publishableKey,
  refundCheckoutSession,
  retrieveCheckoutSession,
  toMinorUnits,
} from './stripe'
import { failure, log } from '../log'

/**
 * Paying for a quote.
 *
 * A customer has no API key, so the payment page is reached by a link carrying a secret — the
 * revision's `payToken` — and everything here is scoped by that token rather than by a workspace.
 * The token admits its holder to one revision's payment page and to nothing else: the quote's other
 * revisions, the shop's other quotes and every write in the app stay behind the key.
 *
 * The amount is worked out here from the stored estimates and offers by the shared `priceOption`
 * the quote page prices with, and never taken from the browser. The page sends the customer's
 * choices — which option of each part — and this module prices them. A request cannot name a total.
 */

/** 24 random bytes, base64url: 32 characters of `[A-Za-z0-9_-]`, unguessable and URL-safe. */
const TOKEN_BYTES = 24

const TOKEN = /^[A-Za-z0-9_-]{32}$/

/** Whether a string is shaped like a token. A malformed one names nothing, without a query. */
export const looksLikePayToken = (value: string): boolean => TOKEN.test(value)

const newPayToken = (): string => randomBytes(TOKEN_BYTES).toString('base64url')

/**
 * The payment page's public address for a token, or null when `APP_URL` is unset.
 *
 * For links that leave the app — an email — which is why it is built on the configured address
 * and never on a request's headers. The shop's own browser builds its copy from its own origin.
 */
export const paymentUrl = (token: string): string | null =>
  config.server.appUrl ? `${config.server.appUrl}/pay/${token}` : null

/** A revision with its quote, customer and workspace — everything the payment page prints. */
export const findRevisionByToken = async (token: string): Promise<QuoteRevision | null> => {
  await getDb()
  return QuoteRevision.createQueryBuilder('revision')
    .innerJoinAndSelect('revision.quote', 'quote')
    .innerJoinAndSelect('quote.customer', 'customer')
    .innerJoinAndSelect('quote.workspace', 'workspace')
    .where('revision.payToken = :token', { token })
    .getOne()
}

/** The same, found by id: what a session being paid is matched back to. */
const findRevisionById = async (revisionId: string): Promise<QuoteRevision> => {
  await getDb()
  return QuoteRevision.createQueryBuilder('revision')
    .innerJoinAndSelect('revision.quote', 'quote')
    .innerJoinAndSelect('quote.customer', 'customer')
    .innerJoinAndSelect('quote.workspace', 'workspace')
    .where('revision.id = :revisionId', { revisionId })
    .getOneOrFail()
}

/** The recorded payment for a revision, or null while it is unpaid. */
const paidPayment = (revisionId: string): Promise<QuotePayment | null> =>
  QuotePayment.findOne({ where: { revisionId, paidAt: Not(IsNull()) } })

/**
 * Whether a purchase order has arrived for the revision, confirmed or not: one quote takes one
 * order, so it stops a card payment.
 *
 * Asked about a payment not yet recorded, where {@link isRevisionOrdered} would not do: that payment
 * may already be recorded by the other report of the same session, which is not a second order.
 */
const hasPurchaseOrder = (manager: EntityManager, revisionId: string): Promise<boolean> =>
  manager.exists(QuotePurchaseOrder, { where: { revisionId } })

export interface PricedRevision {
  currency: string
  /** What the customer is offered (`customerLines`), every option priced. */
  lines: Array<CustomerLine>
  charges: Array<PayCharge>
  /** Every part made, by id: what an order keeps of it beside the option chosen. */
  parts: ReadonlyMap<string, OrderedPartFacts>
}

/**
 * Why a revision cannot be priced.
 *
 * `not_priced` is a part with no sign-off or no cached machining times — nothing to stand behind —
 * or one cut from a body of its file whose part has no size yet, so its material can't be priced.
 */
export type PricingFailure = 'not_priced'

/**
 * Every option a revision offers, priced from the estimates and offers as stored.
 *
 * Each part made is estimated once, at its pieces, the way its page does (`optionCostsFor`, fed
 * the same baseline, patches and profiles), and every option of its offer scales that estimate
 * (`priceOption`); a part whose options were never saved offers its starting ones (`offerOf`).
 * `customerLines` then makes the lines the customer chooses on, as the quote page's preview does,
 * so what is picked here is what the shop saw. An
 * assembly is priced only once it has a part made and every part of it made has been signed off
 * with its machining times cached; one with neither is a quote nobody has stood behind, and this refuses rather than
 * charging for it at nothing. So is one cut from a body of its file whose part has no size yet
 * (`stockSizePending`): priced without its material, its price would move once the size lands.
 *
 * Inside a transaction — a payment or a purchase order checked under the revision hold — every read
 * goes through its `manager`, so recordings at once do not each take a second connection.
 */
export const priceRevision = async (
  revision: QuoteRevision,
  workspaceId: string,
  manager?: EntityManager,
): Promise<PricedRevision | PricingFailure> => {
  await getDb()
  const partOptions = {
    where: { revisionId: revision.id, assembly: { noQuote: false } },
    relations: { assembly: true },
    order: { position: 'ASC' as const, createdAt: 'ASC' as const },
  }
  const quoted = manager ? await manager.find(Part, partOptions) : await Part.find(partOptions)
  // An assembly on the quote with no part made (none marked and counted above 0) is not priced:
  // ordering the rest would quietly drop it (`assemblyMade`).
  if (
    partsByAssembly(quoted).some(
      (group) => !assemblyMade(group.map((part) => ({ count: countPerAssembly(part) }))),
    )
  ) {
    return 'not_priced'
  }
  const parts = quoted.filter(partMade)
  if (parts.length === 0) {
    return 'not_priced'
  }
  const estimateOptions = { where: { partId: In(parts.map((part) => part.id)) } }
  const estimates = new Map(
    (manager
      ? await manager.find(PartEstimate, estimateOptions)
      : await PartEstimate.find(estimateOptions)
    ).map((estimate) => [estimate.partId, estimate]),
  )
  const accountCurrency = await workspaceCurrency(workspaceId, manager)
  const pricings = await partsPricing(
    workspaceId,
    parts,
    estimates,
    revision.estimateProfileId,
    accountCurrency,
    manager,
  )
  const states = await partStatesFor(parts, manager)
  const shapes = await stockBodyParts(parts, manager)
  // Signed off: priced from its own plan, confirmed and approved — and its material priced.
  const priced = (part: Part): boolean =>
    Boolean(estimates.get(part.id)?.baseline) &&
    isSignedOff(states.get(part.id) ?? { kind: 'gone' }) &&
    stockSizePending(part, shapes) === null
  if (!parts.every(priced)) {
    return 'not_priced'
  }
  const sources = { estimates, pricings, shapes }
  const assemblies = partsByAssembly(parts).map((made) => customerAssemblyOf(made, sources))
  const facts = new Map<string, OrderedPartFacts>(
    assemblies.flatMap((assembly) =>
      assembly.parts.map((part) => [
        part.partId,
        { assemblyId: assembly.id, name: part.name, count: part.count, offer: part.offer },
      ]),
    ),
  )
  // One currency for the account, so every charge is in it.
  const currency = accountCurrency
  return {
    currency,
    lines: customerLines(assemblies),
    parts: facts,
    charges: toQuoteLineItems(revision.lineItems).map((item) => ({
      name: item.name,
      quantity: item.quantity,
      unitPrice: item.unitPrice,
      total: lineItemTotal(item),
    })),
  }
}

/** The customer's choice priced against the offer: the lines an order keeps, and what they come to. */
export interface PricedOrder {
  lines: Array<PaidLine>
  /** The lines and every charge, in money. */
  total: number
}

/**
 * The selection priced, or null where it does not choose one option of every line (`chosenOptions`):
 * a part unchosen, an option the shop has removed since the page loaded, or a body from before
 * quote options.
 */
export const pricedOrder = (
  priced: PricedRevision,
  selection: PaySelection | null,
): PricedOrder | null => {
  const chosen = selection ? chosenOptions(priced.lines, selection) : null
  if (!chosen) {
    return null
  }
  const lines = chosen.map((option) => orderedLineOf(option, priced.parts))
  if (lines.some((line) => line === null)) {
    return null
  }
  const kept = lines.filter((line): line is PaidLine => line !== null)
  // Every part made is ordered: a part no line offers must never be left out and charged nothing.
  const ordered = new Set(kept.flatMap((line) => line.parts.map((part) => part.partId)))
  if (ordered.size !== priced.parts.size) {
    return null
  }
  return { lines: kept, total: payTotal(kept, priced.charges) }
}

/** A payment as the page and the quote report it: when, and how much in money rather than cents. */
export interface PaymentReceipt {
  paidAt: string
  amount: number
  currency: string
  lines: Array<PaidLine>
  charges: Array<PaidCharge>
  expedite: PaidExpedite | null
}

const toReceipt = (payment: QuotePayment): PaymentReceipt => ({
  paidAt: (payment.paidAt ?? payment.createdAt).toISOString(),
  amount: fromMinorUnits(payment.amount, payment.currency),
  currency: payment.currency,
  lines: customerPaidLines(payment.lines),
  charges: payment.charges,
  expedite: payment.expedite,
})

/** A payment as the shop's invoice shows it: the receipt, and when the money went back if it did. */
export interface PaymentSummary extends PaymentReceipt {
  refundedAt: string | null
}

export const toPaymentSummary = (payment: QuotePayment): PaymentSummary => ({
  ...toReceipt(payment),
  refundedAt: payment.refundedAt?.toISOString() ?? null,
})

/**
 * Where a revision stands with respect to payment.
 *
 * `paid` outranks everything: a paid revision stays paid whatever happens to it afterwards —
 * except `refunded`, which is a paid revision whose money the shop gave back. Both carry the
 * receipt of what was paid for.
 * `superseded` is a revision that has been revised since its link went out — the offer it carried
 * is closed, and the current one has a link of its own. `closed` is a quote the shop marked lost.
 * `not_ready` is a part reopened or unpriced since the link was made. `unavailable` is the app
 * taking no payments — or, with Stripe Connect, a business that has not finished setting up with
 * Stripe — which shows the quote but cannot take money for it, and takes a purchase order instead.
 */
export type PayState =
  | { status: 'payable' }
  | { status: 'paid'; receipt: PaymentReceipt }
  | { status: 'refunded'; receipt: PaymentReceipt }
  | { status: 'superseded' }
  | { status: 'closed' }
  /** Past the quote's expiry date, with nothing ordered on it: the offer has run out. */
  | { status: 'expired'; expiresAt: string }
  | { status: 'not_ready' }
  | { status: 'unavailable' }

/** The payment page, whole: the quote as the customer reads it, and whether it can be paid. */
export interface PayableQuote {
  reference: string | null
  createdAt: string
  /** The last day the offer stands, or null when it has no end. */
  expiresAt: string | null
  revisionNumber: number
  from: { name: string | null; address: string | null }
  billTo: { name: string; contact: string | null; address: string | null }
  customerNote: string | null
  currency: string
  /** What the customer is offered: one option to choose on every line. */
  lines: Array<CustomerLine>
  charges: Array<PayCharge>
  state: PayState
  /** How the customer may order now: by card, by sending a purchase order, either or neither. */
  ways: PayWays
  /** What the browser needs to load Stripe.js, or null when this deployment takes no payments. */
  stripe: { publishableKey: string } | null
  /**
   * Whether the page shows the shop's logo — when the quote's template does and there is one. The
   * image itself comes from its own route, so it is not re-sent with every refresh of this.
   */
  logo: boolean
  /**
   * The purchase order uploaded for this revision, or null when there is none. What the page gets
   * back is that one arrived, never the file.
   */
  purchaseOrder: PurchaseOrderSummary | null
}

/**
 * Whether the shop takes a purchase order for a revision: open and priced, with or without a way
 * to pay by card (`payable` or `unavailable`), and Purchase order ticked (`payBy`). The one rule,
 * for what the page offers and for what an upload is held to.
 */
const takesPurchaseOrder = (state: PayState, revision: Pick<QuoteRevision, 'payBy'>): boolean =>
  (state.status === 'payable' || state.status === 'unavailable') &&
  payByOf(revision.payBy).purchaseOrder

/** The ways a revision can be ordered right now (`payWaysOf`). */
export interface PayWays {
  card: boolean
  purchaseOrder: boolean
}

/**
 * How a revision can be ordered: by card while it is `payable`, and by purchase order while it is
 * open and priced (`payable` or `unavailable`), the shop allows one (`payBy`) and none has arrived.
 * A purchase order that has arrived stops the card too (`stateOf`), so an order is made once.
 */
export const payWaysOf = (
  state: PayState,
  revision: Pick<QuoteRevision, 'payBy'>,
  hasPurchaseOrder: boolean,
): PayWays => ({
  card: state.status === 'payable',
  purchaseOrder: takesPurchaseOrder(state, revision) && !hasPurchaseOrder,
})

/** Where a recorded payment leaves its revision: paid, unless the shop has given the money back. */
export const paidState = (payment: QuotePayment): PayState =>
  payment.refundedAt
    ? { status: 'refunded', receipt: toReceipt(payment) }
    : { status: 'paid', receipt: toReceipt(payment) }

const stateOf = async (
  revision: QuoteRevision,
  priced: PricedRevision | PricingFailure,
): Promise<PayState> => {
  const [paid, purchaseOrder, ordered] = await Promise.all([
    paidPayment(revision.id),
    purchaseOrderFor(revision.id),
    getDb().then((db) => isRevisionOrdered(db.manager, revision.id)),
  ])
  const { expiresAt } = revision.quote
  // A purchase order already here is the order: the page shows it, and offers no card beside it.
  const canTakePayment =
    purchaseOrder === null &&
    takesCard(payByOf(revision.payBy), await businessReady(revision.quote.workspaceId))
  const status = payStatusOf({
    payment: paid === null ? null : paid.refundedAt ? 'refunded' : 'kept',
    locked: revision.lockedAt !== null,
    // Closed to payment: lost, or won by hand, which is won with no payment and no purchase order
    // behind it (a purchase order has its own page). The order came some other way.
    lost:
      revision.outcome === 'lost' ||
      (revision.outcome === 'won' && !ordered && purchaseOrder === null),
    expiresAt,
    hasPurchaseOrder: purchaseOrder !== null,
    priced: typeof priced !== 'string',
    canTakePayment,
    ordered,
  })
  switch (status) {
    case 'paid':
    case 'refunded':
      return paid ? paidState(paid) : unsupported(status)
    case 'expired':
      return expiresAt ? { status, expiresAt: expiresAt.toISOString() } : unsupported(status)
    case 'closed':
    case 'not_ready':
    case 'payable':
    case 'superseded':
    case 'unavailable':
      return { status }
  }
}

/** A status `payStatusOf` gave without the fact it rests on: its checks changed under `stateOf`. */
const unsupported = (status: PayStatus): never => {
  throw new Error(`payStatusOf answered ${status} without what that status needs`)
}

/**
 * Whether money can be taken for this business right now.
 *
 * For one business, the Stripe keys are its own and being set up is being ready. With payouts,
 * the business also needs an account its payments can be charged for, as the payouts last heard.
 */
export const businessReady = async (workspaceId: string): Promise<boolean> => {
  if (!paymentsEnabled()) {
    return false
  }
  return (await installedPayouts()?.canCharge(workspaceId)) ?? true
}

/** What the payment page loads Stripe.js with, or null when this deployment takes no payments. */
const stripeOnPage = (): PayableQuote['stripe'] => {
  const key = publishableKey()
  return key ? { publishableKey: key } : null
}

/** The payment page for a token, or null when the token names no revision. */
export const payableQuote = async (token: string): Promise<PayableQuote | null> => {
  const revision = await findRevisionByToken(token)
  if (!revision) {
    return null
  }
  const { quote } = revision
  const [priced, template] = await Promise.all([
    priceRevision(revision, quote.workspaceId),
    templateForRevision(quote.workspaceId, revision),
  ])
  let state = await stateOf(revision, priced)
  /*
    With payouts, "unavailable" may only be what this app last heard falling behind — Stripe
    finished reviewing the business and no webhook said so. A quote nobody can pay is worth one
    more question to be sure.
  */
  const payouts = installedPayouts()
  if (
    state.status === 'unavailable' &&
    payouts &&
    !(await payouts.canCharge(quote.workspaceId)) &&
    (await payouts.refreshCanCharge(quote.workspaceId))
  ) {
    state = await stateOf(revision, priced)
  }
  const purchaseOrder = await purchaseOrderFor(revision.id)
  return {
    reference: quote.reference,
    createdAt: quote.createdAt.toISOString(),
    expiresAt: quote.expiresAt?.toISOString() ?? null,
    revisionNumber: revision.number,
    from: { name: quote.workspace.fromName, address: quote.workspace.fromAddress },
    billTo: {
      name: displayName(quote.customer),
      contact: contactName(quote.customer),
      address: quote.customer.address,
    },
    customerNote: revision.customerNote,
    // A currency the page can format with even when nothing is priced; nothing is charged in it.
    currency: typeof priced === 'string' ? 'USD' : priced.currency,
    lines: typeof priced === 'string' ? [] : priced.lines,
    charges: typeof priced === 'string' ? [] : priced.charges,
    state,
    ways: payWaysOf(state, revision, purchaseOrder !== null),
    stripe: stripeOnPage(),
    logo: templateUsesToken(template, 'logo') && quote.workspace.logoMime !== null,
    purchaseOrder,
  }
}

/**
 * The shop's logo for the payment page of a token, or null when the page does not show one.
 *
 * Asked of the same template the page is, so a logo the template leaves out is not reachable by a
 * customer who guesses the route.
 */
export const payLogo = async (token: string): Promise<{ mime: string; bytes: Buffer } | null> => {
  const revision = await findRevisionByToken(token)
  if (!revision) {
    return null
  }
  const template = await templateForRevision(revision.quote.workspaceId, revision)
  if (!templateUsesToken(template, 'logo')) {
    return null
  }
  const workspace = await workspaceWithLogo(revision.quote.workspaceId)
  return workspace?.logoBytes && workspace.logoMime
    ? { mime: workspace.logoMime, bytes: workspace.logoBytes }
    : null
}

/**
 * Why a payment link could not be made.
 *
 * `not_ready` is a part not yet signed off; `not_priced` is one whose machining times could not be
 * read.
 */
export type PaymentLinkFailure = 'not_found' | 'not_ready' | PricingFailure

/**
 * The payment link for a quote's open revision, made on first request and the same thereafter.
 *
 * Only the open revision gets one — a locked revision is the record of an offer that has since
 * been revised, and taking money for it would pay for the wrong thing. The parts have to be
 * signed off first, for the same reason the quote document is only reachable then: a link is a
 * price the shop stands behind.
 *
 * A business that cannot take money gets a link all the same: its page shows the quote and takes
 * a purchase order instead of a payment.
 *
 * A part signed off without its page ever being opened has no cached machining times, and this is
 * the moment to fetch them — with the shop's own key, which is the last time one is available:
 * the customer opening the link has none.
 *
 * A caller that has a particular revision in hand — an email composed for it — names it, and is
 * refused with `not_found` if a newer revision opened meanwhile, so the link never pays for a
 * version the email does not show.
 */
export const createPaymentLink = async (
  workspaceId: string,
  quoteId: string,
  _apiKey: string,
  revisionId?: string,
): Promise<{ token: string } | PaymentLinkFailure> => {
  await getDb()
  const revision = await QuoteRevision.createQueryBuilder('revision')
    .innerJoin('revision.quote', 'quote')
    .where('revision.quoteId = :quoteId', { quoteId })
    .andWhere('quote.workspaceId = :workspaceId', { workspaceId })
    .andWhere('revision.lockedAt IS NULL')
    .getOne()
  if (!revision || (revisionId && revision.id !== revisionId)) {
    return 'not_found'
  }

  const parts = (
    await Part.find({ where: { revisionId: revision.id, assembly: { noQuote: false } } })
  ).filter(partMade)
  if (parts.length === 0) {
    return 'not_ready'
  }
  const estimates = new Map(
    (await PartEstimate.find({ where: { partId: In(parts.map((part) => part.id)) } })).map(
      (estimate) => [estimate.partId, estimate],
    ),
  )
  const states = await partStatesFor(parts)
  for (const part of parts) {
    const state = states.get(part.id)
    if (!state || !isSignedOff(state)) {
      return estimates.get(part.id)?.baseline ? 'not_ready' : 'not_priced'
    }
  }
  const priced = await priceRevision(revision, workspaceId)
  if (typeof priced === 'string') {
    return priced
  }

  if (revision.payToken === null) {
    revision.payToken = newPayToken()
    await revision.save()
  }
  return { token: revision.payToken }
}

/** Why a checkout could not be opened, beyond the revision not being payable. */
export type CheckoutFailure =
  | { failure: 'not_found' }
  | { failure: 'not_payable'; state: PayState }
  /** A line with no option chosen, or an option chosen that is not offered (C-6, C-7). */
  | { failure: 'incomplete' }
  /** A total of nothing, which is not something to pay. */
  | { failure: 'nothing_to_pay' }

export interface CheckoutStarted {
  clientSecret: string
  amount: number
  currency: string
}

/**
 * The customer's email, if it is one.
 *
 * Stripe refuses a session whose `customer_email` is not an address, and the field on file is
 * free text a shop typed. Better to open the form with the email blank than not at all.
 */
const emailOf = (value: string | null): string | null =>
  value && /^[^\s@]+@[^\s@][^\s.@]*\.[^\s@]+$/.test(value) ? value : null

/** `Quote XYZ-1234`, or the customer's name when the shop did not number it. */
const checkoutName = (revision: QuoteRevision): string =>
  revision.quote.reference
    ? `Quote ${revision.quote.reference}`
    : `Quote for ${displayName(revision.quote.customer)}`

/** `2 × Bracket, 10 × Plate` — the order, in a sentence short enough for a receipt. */
const checkoutDescription = (order: PricedOrder): string | null => {
  const summary = order.lines.map((line) => `${line.quantity} × ${line.name}`).join(', ')
  return summary.length > 0 ? summary.slice(0, 200) : null
}

/**
 * Open a Checkout Session for a revision at the options the customer chose.
 *
 * The choices are validated against the offer and priced here; the browser's idea of the total is
 * never asked for. A row is written for the session before the client secret goes back, so
 * whichever of the browser or the webhook reports it complete first finds a row to mark paid.
 */
export const startCheckout = async (
  token: string,
  /** The option chosen of every part made, or null where the request named none it could read. */
  selection: PaySelection | null,
  /** The app's own origin, for the URL Stripe returns the customer to. */
  origin: string,
): Promise<CheckoutStarted | CheckoutFailure> => {
  const found = await findRevisionByToken(token)
  if (!found) {
    return { failure: 'not_found' }
  }
  /*
    One form open at a time: a second tab, or the form reopened at other quantities, closes the
    session before it, so two forms cannot both be paid. First, because closing one can turn up a
    payment nobody reported — and then this revision is paid and there is nothing to open.
  */
  await expireOpenSessions(found.id)
  const revision = await findRevisionById(found.id)
  const priced = await priceRevision(revision, revision.quote.workspaceId)
  const state = await stateOf(revision, priced)
  if (state.status !== 'payable' || typeof priced === 'string') {
    return { failure: 'not_payable', state }
  }
  const order = pricedOrder(priced, selection)
  if (!order) {
    return { failure: 'incomplete' }
  }
  const { total } = order
  const amount = toMinorUnits(total, priced.currency)
  if (amount <= 0) {
    return { failure: 'nothing_to_pay' }
  }

  const payouts = installedPayouts()
  const { workspaceId } = revision.quote
  // With payouts, the platform charges and Stripe moves the money on to the business.
  const destination = (await payouts?.destinationFor(workspaceId, amount)) ?? null
  const session = await createCheckoutSession({
    // The form closes when the quote does, rather than an hour on from when it opened.
    closesAt: revision.quote.expiresAt ? expiryEnd(revision.quote.expiresAt) : null,
    amount,
    currency: priced.currency,
    name: checkoutName(revision),
    description: checkoutDescription(order),
    returnUrl: `${origin}/pay/${token}?session_id={CHECKOUT_SESSION_ID}`,
    customerEmail: emailOf(revision.quote.customer.email),
    metadata: { quoteId: revision.quoteId, revisionId: revision.id },
    destination,
  }).catch(async (err: unknown) => {
    // With payouts, Stripe refuses a charge for a business it has stopped allowing charges for.
    // This app last heard it could; now that Stripe says otherwise, say so to the customer.
    if (payouts && !(await payouts.refreshCanCharge(workspaceId))) {
      return null
    }
    throw err
  })
  if (!session) {
    return { failure: 'not_payable', state: { status: 'unavailable' } }
  }
  await QuotePayment.create({
    revisionId: revision.id,
    stripeSessionId: session.id,
    amount,
    currency: priced.currency,
    lines: order.lines,
    charges: priced.charges,
    expedite: null,
  }).save()
  return { clientSecret: session.clientSecret, amount: total, currency: priced.currency }
}

/** Why a purchase order was not taken. */
export type PurchaseOrderUploadFailure =
  | { failure: 'not_found' }
  /** The shop takes none for it, or it is paid, revised, lost or not ready: no purchase order. */
  | { failure: 'not_accepted'; state: PayState }
  | { failure: 'already_uploaded' }
  /** A line with no option chosen, or an option chosen that is not offered (C-6, C-7). */
  | { failure: 'incomplete' }

/** A revision a purchase order can be uploaded for, priced as the customer is offered it. */
interface RevisionTakingPurchaseOrder {
  revision: QuoteRevision
  priced: PricedRevision
}

/** The revision a token names, if it is one a purchase order can be uploaded for — or why not. */
const revisionTakingPurchaseOrder = async (
  token: string,
): Promise<RevisionTakingPurchaseOrder | PurchaseOrderUploadFailure> => {
  const revision = await findRevisionByToken(token)
  if (!revision) {
    return { failure: 'not_found' }
  }
  const priced = await priceRevision(revision, revision.quote.workspaceId)
  const state = await stateOf(revision, priced)
  if (!takesPurchaseOrder(state, revision) || typeof priced === 'string') {
    return { failure: 'not_accepted', state }
  }
  return { revision, priced }
}

/**
 * Why a token's revision would take no purchase order, or null when it would.
 *
 * Asked before the file is read. The upload has no sign-in behind it, so a link that names nothing,
 * or a quote that takes no purchase order, is turned away before its body is taken into memory —
 * and {@link uploadPurchaseOrder} asks again once it has the file, since the answer can change.
 */
export const purchaseOrderRefusal = async (
  token: string,
): Promise<PurchaseOrderUploadFailure | null> => {
  const taking = await revisionTakingPurchaseOrder(token)
  if ('failure' in taking) {
    return taking
  }
  return (await purchaseOrderFor(taking.revision.id)) ? { failure: 'already_uploaded' } : null
}

/**
 * Take a customer's purchase order for the revision a token names, at the options they chose.
 *
 * Only for an open, priced offer whose shop takes purchase orders (`payBy`): `unavailable` to pay
 * by card, or `payable` where the shop takes both. Those states already rule out a quote that is
 * paid, revised, lost or not ready. The purchase order decides nothing: the business is told,
 * reads it, and marks the quote won itself. Once it is in, the page offers no card beside it, and
 * any payment form still open is closed.
 *
 * The choices are priced here, the way a checkout prices them, and kept with the file: the
 * business reads which option of each line the customer is ordering, and what it came to.
 *
 * One per revision. A second upload is turned away rather than replacing the first, since the
 * link has no sign-in behind it; the business removes a wrong file, and the page takes another.
 *
 * Checked once before the file is stored, so a refused upload stores nothing, and again with the
 * revision held while the row is written — see {@link recordPurchaseOrder}.
 */
export const uploadPurchaseOrder = async (
  token: string,
  file: { filename: string; bytes: Uint8Array },
  selection: PaySelection | null,
): Promise<PurchaseOrderSummary | PurchaseOrderUploadFailure> => {
  const offered = await purchaseOrderChoice(token, selection)
  if ('failure' in offered) {
    return offered
  }
  const { quote } = offered.revision
  const kept = await keepPurchaseOrderFile(
    { workspaceId: quote.workspaceId, quoteId: quote.id, revisionId: offered.revision.id },
    file,
  )
  const recorded = await recordPurchaseOrder(kept, offered.choice).catch(async (err: unknown) => {
    await discardPurchaseOrderFile(kept)
    throw err
  })
  if ('failure' in recorded) {
    await discardPurchaseOrderFile(kept)
    return recorded
  }
  // Not awaited, and it never throws: the purchase order stands whether or not the email goes.
  void notifyBusinessOfPurchaseOrder(recorded.id)
  await closeCardForms(offered.revision.id)
  return recorded.summary
}

/**
 * The order is made, so a card form opened before it must not take a second one. Best effort: a
 * payment that slips through is still judged when it is reported (`recordPaidSession`).
 */
const closeCardForms = async (revisionId: string): Promise<void> => {
  if (!paymentsEnabled()) {
    return
  }
  await expireOpenSessions(revisionId).catch((err: unknown) =>
    log.error('The payment forms of a revision could not be closed', {
      revisionId,
      ...failure(err),
    }),
  )
}

/** The revision a token names and what the customer chose on it, priced now — or why not. */
const purchaseOrderChoice = async (
  token: string,
  selection: PaySelection | null,
): Promise<
  { revision: QuoteRevision; choice: PurchaseOrderChoice } | PurchaseOrderUploadFailure
> => {
  const taking = await revisionTakingPurchaseOrder(token)
  if ('failure' in taking) {
    return taking
  }
  const { revision, priced } = taking
  const order = pricedOrder(priced, selection)
  if (!order) {
    return { failure: 'incomplete' }
  }
  return {
    revision,
    choice: {
      currency: priced.currency,
      lines: order.lines,
      charges: priced.charges,
      expedite: null,
    },
  }
}

/**
 * Write the row for a kept file and mark the quote sent, in one transaction that holds the
 * revision — as confirming an order and recording a payment hold it — so a revise, a Lost or a
 * payment cannot land between the check and the write.
 */
const recordPurchaseOrder = async (
  kept: KeptPurchaseOrderFile,
  choice: PurchaseOrderChoice,
): Promise<StoredPurchaseOrder | PurchaseOrderUploadFailure> => {
  const db = await getDb()
  return db.transaction(async (manager) => {
    const { revisionId } = kept.target
    const refusal = await heldRevisionRefusal(manager, revisionId, choice)
    if (refusal) {
      return refusal
    }
    const stored = await insertPurchaseOrder(manager, kept, choice)
    if (stored === 'already_uploaded') {
      return { failure: 'already_uploaded' }
    }
    // The customer has the quote in hand, so it went out — as paying for it stamps it sent.
    await manager.update(
      QuoteRevision,
      { id: revisionId, sentAt: IsNull() },
      { sentAt: new Date() },
    )
    return stored
  })
}

/**
 * Hold a revision, and say why it no longer takes the customer's choice — or null when it still
 * does.
 *
 * Asked again because the shop may have revised the quote, marked it lost, been paid or changed
 * its parts since the file was checked. Only quick reads, all through the transaction's own
 * connection: an upload holding one connection while it waits for another could, with enough of
 * them at once, leave none in the pool. The prices themselves were checked before the file was
 * stored, and the shop's confirm checks them against the revision as it stands then.
 */
const heldRevisionRefusal = async (
  manager: EntityManager,
  revisionId: string,
  choice: PurchaseOrderChoice,
): Promise<PurchaseOrderUploadFailure | null> => {
  const hold = await holdRevision(manager, revisionId)
  if (hold === 'locked') {
    return { failure: 'not_accepted', state: { status: 'superseded' } }
  }
  if (hold === 'ordered') {
    const paid = await manager.findOne(QuotePayment, {
      where: { revisionId, paidAt: Not(IsNull()) },
    })
    // Not paid, so ordered by a confirmed purchase order: one this revision already has.
    return paid
      ? { failure: 'not_accepted', state: paidState(paid) }
      : { failure: 'already_uploaded' }
  }
  const revision = await manager.findOneByOrFail(QuoteRevision, { id: revisionId })
  // Lost, or won with no order behind it, the hold above having found none: the shop took the
  // order some other way.
  if (revision.outcome === 'lost' || revision.outcome === 'won') {
    return { failure: 'not_accepted', state: { status: 'closed' } }
  }
  // The shop stopped taking purchase orders while the file uploaded.
  if (!payByOf(revision.payBy).purchaseOrder) {
    return { failure: 'not_accepted', state: { status: 'unavailable' } }
  }
  // The file was checked in time, but the quote may have run out while it uploaded.
  const { expiresAt } = await manager.findOneByOrFail(Quote, { id: revision.quoteId })
  if (expiresAt && isQuoteExpired(expiresAt)) {
    return {
      failure: 'not_accepted',
      state: { status: 'expired', expiresAt: expiresAt.toISOString() },
    }
  }
  const parts = (
    await manager.find(Part, {
      relations: { assembly: true },
      where: { revisionId, assembly: { noQuote: false } },
    })
  ).filter(partMade)
  /*
    An assembly added, left off or no longer signed off, or a part of one added, taken off or
    counted otherwise: the quote is being reworked. Still signed off, in Quote, by the stamps every
    withdrawal clears under this same hold: an approval taken back or a stock change clears its
    assembly's.
  */
  const reworked = { failure: 'not_accepted', state: { status: 'not_ready' } } as const
  // `partsByAssembly` makes a group only for a part, so each has a first.
  const signedOff = partsByAssembly(parts).every((members) => {
    const { assembly } = members[0]!
    return assembly.stage === 'quote' && assembly.completedAt !== null
  })
  return signedOff && sameMembers(choice.lines, parts) ? null : reworked
}

/** `assembly/part×count` for each part, sorted: what an order and the parts made must agree on. */
const memberList = (
  members: ReadonlyArray<{ assemblyId: string; partId: string; count: number }>,
): string =>
  members
    .map((member) => `${member.assemblyId}/${member.partId}×${member.count}`)
    .sort()
    .join(',')

/**
 * Whether an order's lines name exactly the parts made now, each in the same assembly at the same
 * count. Since quote options an assembly can have several lines, so its parts are gathered first.
 */
const sameMembers = (
  lines: ReadonlyArray<Pick<PaidLine, 'assemblyId' | 'parts'>>,
  made: ReadonlyArray<
    Pick<
      Part,
      'id' | 'assemblyId' | 'shapeCount' | 'stockBodiesTaken' | 'countOverride' | 'unmarked'
    >
  >,
): boolean =>
  memberList(
    lines.flatMap((line) => line.parts.map((part) => ({ assemblyId: line.assemblyId, ...part }))),
  ) ===
  memberList(
    made.map((part) => ({
      assemblyId: part.assemblyId,
      partId: part.id,
      count: countPerAssembly(part),
    })),
  )

/** Every part an order's lines name: one assembly can have several lines since quote options. */
const orderedParts = (lines: ReadonlyArray<Pick<PaidLine, 'parts'>>): Array<PaidPart> =>
  lines.flatMap((line) => line.parts)

/** The option an order names of every part, or null where a line was kept before quote options. */
const orderedSelection = (lines: ReadonlyArray<PaidLine>): PaySelection | null => {
  const parts = orderedParts(lines)
  if (!parts.every(namesOption)) {
    return null
  }
  return Object.fromEntries(
    parts.map(({ partId, quantityId, deliveryId }) => [partId, { quantityId, deliveryId }]),
  )
}

/** Whether every part ordered is still made at the count it was ordered at. */
const sameCounts = (
  ordered: ReadonlyArray<PaidPart>,
  made: ReadonlyMap<string, OrderedPartFacts>,
): boolean => ordered.every((part) => made.get(part.partId)?.count === part.count)

/**
 * Whether a revision, priced as it is now, still comes to exactly what the customer ordered: the
 * same currency, the same option still offered of every part made (`quantityId`, `deliveryId`),
 * each part at the same count, and the same amount in minor units.
 *
 * An order kept before quote options names no option, so it never matches: its payment is
 * refunded, or its purchase order refused, as `changed`.
 */
export const stillPricedAsOrdered = (
  priced: PricedRevision,
  order: { currency: string; lines: ReadonlyArray<StoredPaidLine> },
  amount: number,
): boolean => {
  if (priced.currency !== order.currency) {
    return false
  }
  const lines = paidLinesOf(order.lines)
  const repriced = pricedOrder(priced, orderedSelection(lines))
  return (
    repriced !== null &&
    sameCounts(orderedParts(lines), priced.parts) &&
    toMinorUnits(repriced.total, priced.currency) === amount
  )
}

/** Why a purchase order could not be confirmed. */
export type PurchaseOrderConfirmFailure =
  | 'not_found'
  /** The revision has been revised since: the order answers an offer no longer open. */
  | 'superseded'
  /** The revision is paid for already. */
  | 'ordered'
  /** The shop marked the quote lost. A payment for a lost quote is given back; this is refused. */
  | 'closed'
  /** A part was reopened or lost its times since the order arrived. */
  | 'not_priced'
  /** The parts or charges were re-priced since the order arrived, so it no longer adds up. */
  | 'changed'

/**
 * Accept a customer's purchase order, the way a payment accepts a quote: the quote is won and the
 * revision is closed to editing at the prices the customer ordered.
 *
 * Refused when those prices are no longer the revision's — confirming would lock in figures the
 * order does not show. The revision is held for the check, so no edit can land between the check
 * and the stamp. Confirming twice is confirming once.
 */
export const confirmPurchaseOrder = async (
  workspaceId: string,
  quoteId: string,
  revisionId: string,
): Promise<PurchaseOrderSummary | PurchaseOrderConfirmFailure> => {
  const found = await findWorkspacePurchaseOrder(workspaceId, quoteId, revisionId)
  if (!found) {
    return 'not_found'
  }
  const db = await getDb()
  return db.transaction(async (manager) => {
    const hold = await holdRevision(manager, revisionId)
    const order = await manager.findOne(QuotePurchaseOrder, { where: { id: found.id } })
    if (!order) {
      return 'not_found'
    }
    if (order.confirmedAt) {
      return purchaseOrderSummary(order)
    }
    if (hold === 'locked') {
      return 'superseded'
    }
    if (hold === 'ordered') {
      return 'ordered'
    }
    const revision = await manager.findOneByOrFail(QuoteRevision, { id: revisionId })
    if (revision.outcome === 'lost') {
      return 'closed'
    }
    const priced = await priceRevision(revision, workspaceId, manager)
    if (typeof priced === 'string') {
      return 'not_priced'
    }
    const amount = toMinorUnits(
      payTotal(order.lines, order.charges, order.expedite),
      order.currency,
    )
    if (!stillPricedAsOrdered(priced, order, amount)) {
      return 'changed'
    }
    const now = new Date()
    // Only a row still there and still unconfirmed: a remove that landed since the read wins.
    const { affected } = await manager.update(
      QuotePurchaseOrder,
      { id: order.id, confirmedAt: IsNull() },
      { confirmedAt: now },
    )
    if (affected !== 1) {
      return 'not_found'
    }
    revision.outcome = 'won'
    revision.sentAt ??= now
    await manager.save(revision)
    order.confirmedAt = now
    return purchaseOrderSummary(order)
  })
}

/**
 * Give a payment back, and keep the trace of having done so.
 *
 * Throws when Stripe refuses the refund, leaving the row as it was: the next report of the same
 * session — the page's next check, or Stripe retrying the webhook — tries again.
 */
const refundPayment = async (
  payment: QuotePayment,
  session: Stripe.Checkout.Session,
  reason: RefundReason,
): Promise<'refunded'> => {
  log.warn('Refunding a Checkout Session', {
    checkoutSessionId: session.id,
    amount: session.amount_total,
    currency: session.currency,
    revisionId: payment.revisionId,
    reason,
  })
  await refundCheckoutSession(session)
  payment.refundedAt = new Date()
  payment.refundReason = reason
  await payment.save()
  return 'refunded'
}

/**
 * Mark a session paid, if nothing else has: whether this call is the one that did.
 *
 * One conditional update rather than a read and then a write. The browser and the webhook can
 * report the same session at the same instant; both read it unpaid, and a plain write would let
 * both record it — and both email the business. Postgres makes the second update wait for the
 * first and then finds nothing left to change.
 */
export const claimPaid = async (
  manager: Pick<EntityManager, 'update'>,
  paymentId: string,
  now: Date,
): Promise<boolean> => {
  const result = await manager.update(
    QuotePayment,
    { id: paymentId, paidAt: IsNull() },
    { paidAt: now },
  )
  return result.affected === 1
}

/** Postgres' unique violation: here, the partial index that allows one paid row per revision. */
const isUniqueViolation = (err: unknown): boolean =>
  typeof err === 'object' && err !== null && (err as { code?: string }).code === '23505'

/**
 * Record a session as paid, if Stripe says it is — or refund it, if it should not have been.
 *
 * The one path by which a revision becomes paid, whether the browser reported the form finishing
 * or Stripe's webhook reported the session completing — and neither report is trusted on its own.
 * The session is fetched from Stripe with the secret key, and only `paid` from that fetch, for the
 * amount this app asked for, writes anything.
 *
 * Paying is winning: the revision is stamped won, and sent if it was not already, and its parts
 * signed off — the same three things the menu's Won does, because it is the same fact. Idempotent,
 * so the browser and the webhook can both report the same session and the second is a no-op.
 *
 * A revision is paid once. Money taken by a second session — two tabs, or a form paid again after
 * the first payment went unrecorded — is refunded, as is money taken for a revision that has since
 * been revised, lost or re-priced. Once a payment is recorded, every other session still open on
 * the revision is closed, so the customer cannot pay again, and the business is emailed — once,
 * since {@link claimPaid} lets only one report of a payment reach `paid`.
 */
export const recordPaidSession = async (
  sessionId: string,
): Promise<'paid' | 'already_paid' | 'refunded' | 'unpaid' | 'unknown'> => {
  await getDb()
  const payment = await QuotePayment.findOne({ where: { stripeSessionId: sessionId } })
  if (!payment) {
    return 'unknown'
  }
  if (payment.paidAt !== null) {
    return 'already_paid'
  }
  if (payment.refundedAt !== null) {
    return 'refunded'
  }
  const session = await retrieveCheckoutSession(sessionId)
  if (session.status === 'expired') {
    if (payment.expiredAt === null) {
      payment.expiredAt = new Date()
      await payment.save()
    }
    return 'unpaid'
  }
  if (session.payment_status !== 'paid') {
    return 'unpaid'
  }
  if (
    session.amount_total !== payment.amount ||
    (session.currency ?? '').toUpperCase() !== payment.currency.toUpperCase()
  ) {
    // Stripe charged something other than what was asked for, which this app cannot explain and
    // must not paper over by recording the quote as paid.
    log.error('A Checkout Session paid other than what was asked', {
      checkoutSessionId: sessionId,
      paid: session.amount_total,
      paidCurrency: session.currency,
      expected: payment.amount,
      expectedCurrency: payment.currency,
    })
    return 'unpaid'
  }

  const db = await getDb()
  const now = new Date()
  let outcome: 'paid' | 'already_paid' | RefundReason
  try {
    outcome = await db.transaction(async (manager) => {
      /*
        Asked here rather than only when the form opened, because a form can stay open while the
        shop revises the quote, marks it lost or re-prices it. Held, so a revise, a Lost, a
        confirmed purchase order or an edit to a count, a quantity or an estimate that landed while
        the form was open is seen here, and none of them can land before this commits.
      */
      const hold = await holdRevision(manager, payment.revisionId)
      const already = await manager.findOne(QuotePayment, {
        where: { revisionId: payment.revisionId, paidAt: Not(IsNull()) },
      })
      if (already) {
        // This same session, recorded by the other report a moment ago — or a different session,
        // which is a second payment for one revision.
        return already.id === payment.id ? 'already_paid' : 'duplicate'
      }
      if (hold === 'locked') {
        return 'superseded'
      }
      // A purchase order that arrived first is the order, confirmed yet or not.
      if (await hasPurchaseOrder(manager, payment.revisionId)) {
        return 'duplicate'
      }
      const revision = await manager.findOneOrFail(QuoteRevision, {
        where: { id: payment.revisionId },
        relations: { quote: true },
      })
      // Lost, or won by hand: a payment for it would be a second order, the one before it having
      // been found above.
      if (revision.outcome === 'lost' || revision.outcome === 'won') {
        return 'closed'
      }
      // The shop stopped taking cards while the form was open.
      if (!payByOf(revision.payBy).card) {
        return 'changed'
      }
      // The customer's choices must still come to exactly what was charged, read under the hold.
      const priced = await priceRevision(revision, revision.quote.workspaceId, manager)
      if (typeof priced === 'string' || !stillPricedAsOrdered(priced, payment, payment.amount)) {
        return 'changed'
      }
      if (!(await claimPaid(manager, payment.id, now))) {
        // The other report of this same session was recording it, and has.
        return 'already_paid'
      }

      revision.outcome = 'won'
      revision.sentAt ??= now
      await manager.save(revision)
      await completeParts(manager, revision.id, now)
      return 'paid'
    })
  } catch (err) {
    // Two sessions for one revision recorded at the same instant: the partial unique index lets
    // the first through and refuses this one, which makes it the duplicate.
    if (!isUniqueViolation(err)) {
      throw err
    }
    outcome = 'duplicate'
  }
  if (outcome !== 'paid' && outcome !== 'already_paid') {
    return refundPayment(payment, session, outcome)
  }
  if (outcome === 'paid') {
    // First, so nothing after it can stop it. Not awaited, and it never throws: the payment stands
    // whether or not the email goes, and a failed send is logged rather than retried.
    void notifyBusinessOfPayment(payment.id)
    await expireOpenSessions(payment.revisionId)
  }
  return outcome
}

/**
 * Why a shop's refund was refused: no such revision, nothing paid on it, given back already — or
 * Stripe would not give it back.
 */
export type ShopRefundFailure = 'not_found' | 'not_paid' | 'already_refunded' | 'stripe_refused'

/**
 * Ask Stripe to give back everything a session took, and say whether the money is back. A charge
 * already refunded from Stripe's own dashboard is back; any other refusal is logged and is not.
 */
const refundInStripe = async (sessionId: string): Promise<boolean> => {
  try {
    const session = await retrieveCheckoutSession(sessionId)
    log.warn('Refunding a Checkout Session', {
      checkoutSessionId: session.id,
      amount: session.amount_total,
      currency: session.currency,
      reason: 'shop',
    })
    // A key of its own, so pressing Refund again after a failure asks Stripe again.
    await refundCheckoutSession(session, randomUUID())
    return true
  } catch (err) {
    if (isAlreadyRefunded(err)) {
      return true
    }
    log.error('Stripe refused the refund of a Checkout Session', {
      checkoutSessionId: sessionId,
      ...failure(err),
    })
    return false
  }
}

/**
 * Give back, in full, what a customer paid for a revision — the shop's Refund button.
 *
 * Stripe first, then the database: a refund Stripe refused writes nothing, so the button can be
 * pressed again. Stripe refuses a second full refund of one charge, so two presses at once give
 * the money back once, and the second is counted as done.
 *
 * The payment stays recorded as paid and gains a refund beside it. That keeps the revision locked
 * — it is still the record of what was bought and given back — and marks it lost, the same as
 * the menu's Lost, because the sale did not happen.
 */
export const refundPaidRevision = async (
  workspaceId: string,
  quoteId: string,
  revisionId: string,
): Promise<'refunded' | ShopRefundFailure> => {
  const db = await getDb()
  const revision = await QuoteRevision.createQueryBuilder('revision')
    .innerJoin('revision.quote', 'quote')
    .where('revision.id = :revisionId', { revisionId })
    .andWhere('revision.quoteId = :quoteId', { quoteId })
    .andWhere('quote.workspaceId = :workspaceId', { workspaceId })
    .getOne()
  if (!revision) {
    return 'not_found'
  }
  const payment = await paidPayment(revision.id)
  if (!payment) {
    return 'not_paid'
  }
  if (payment.refundedAt !== null) {
    return 'already_refunded'
  }

  if (!(await refundInStripe(payment.stripeSessionId))) {
    return 'stripe_refused'
  }
  await db.transaction(async (manager) => {
    await manager.update(
      QuotePayment,
      { id: payment.id, refundedAt: IsNull() },
      { refundedAt: new Date(), refundReason: 'shop' },
    )
    await manager.update(QuoteRevision, { id: revision.id }, { outcome: 'lost' })
  })
  return 'refunded'
}

/** Sessions that might yet take money: not paid, not refunded, not known to be closed. */
const openSessionsWhere = { paidAt: IsNull(), refundedAt: IsNull(), expiredAt: IsNull() }

/**
 * Close every session still open on the given rows, so none of their forms can take money.
 *
 * Best effort, one at a time. Stripe refuses to expire a session that has already completed, and
 * a completed session may be a payment nobody has reported yet — so a refusal is followed by
 * asking what became of it, which records it or refunds it like any other report.
 */
const expireSessions = async (payments: ReadonlyArray<QuotePayment>): Promise<void> => {
  for (const payment of payments) {
    try {
      await expireCheckoutSession(payment.stripeSessionId)
      payment.expiredAt = new Date()
      await payment.save()
    } catch (_error) {
      await recordPaidSession(payment.stripeSessionId).catch((err: unknown) =>
        log.error('A Checkout Session could not be settled', {
          checkoutSessionId: payment.stripeSessionId,
          ...failure(err),
        }),
      )
    }
  }
}

/** Close the open sessions of one revision. */
export const expireOpenSessions = async (revisionId: string): Promise<void> => {
  await getDb()
  await expireSessions(await QuotePayment.find({ where: { revisionId, ...openSessionsWhere } }))
}

/**
 * Close the open sessions of every revision of a quote — after it is revised or marked lost, when
 * a form opened on it must stop offering the old price. A payment that slips through anyway is
 * refunded when it is reported; this keeps that from being the ordinary path.
 */
export const expireQuoteSessions = async (quoteId: string): Promise<void> => {
  if (!paymentsEnabled()) {
    return
  }
  await getDb()
  const open = await QuotePayment.createQueryBuilder('payment')
    .innerJoin('payment.revision', 'revision')
    .where('revision.quoteId = :quoteId', { quoteId })
    .andWhere('payment.paidAt IS NULL')
    .andWhere('payment.refundedAt IS NULL')
    .andWhere('payment.expiredAt IS NULL')
    .getMany()
  await expireSessions(open)
}

/**
 * The browser says the form finished: check the sessions opened for this revision.
 *
 * The page does not name a session, so every one that might have taken money is asked about — not
 * just the newest, and without stopping at the first paid: an earlier session paid and never
 * reported is exactly the payment that would otherwise go unnoticed, and a second one is a
 * payment to give back. Answers with the page's state afterwards, which is what the page shows
 * next, and whether any money was refunded along the way, so the page can say so.
 */
export const completeCheckout = async (
  token: string,
): Promise<{ state: PayState; refunded: boolean } | null> => {
  const revision = await findRevisionByToken(token)
  if (!revision) {
    return null
  }
  const pending = await QuotePayment.find({
    where: { revisionId: revision.id, ...openSessionsWhere },
    order: { createdAt: 'ASC' },
  })
  let refunded = false
  for (const payment of pending) {
    try {
      refunded = (await recordPaidSession(payment.stripeSessionId)) === 'refunded' || refunded
    } catch (err) {
      // One session Stripe could not be asked about, or refunded for, should not hide the rest.
      log.error('A Checkout Session could not be settled', {
        checkoutSessionId: payment.stripeSessionId,
        ...failure(err),
      })
    }
  }
  const current = await findRevisionById(revision.id)
  return {
    state: await stateOf(current, await priceRevision(current, current.quote.workspaceId)),
    refunded,
  }
}
