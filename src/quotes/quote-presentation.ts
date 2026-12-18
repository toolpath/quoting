import type { EstimateStatePayload, PartSummary, QuoteDetail } from '../api'
import {
  bodyBlockOf,
  estimateResponseOf,
  toBaselineLines,
  type BodyBlock,
  type PartEstimateResponse,
} from '../estimate/adapter'
import { billedLines, costCategoryIn, resolveEstimate } from '../estimate/domain'
import type { LoadedEstimate } from '../estimate/load-estimate'
import { estimateStateFrom } from '../estimate/profile-settings'
import type { EstimateSettings, EstimateState } from '../estimate/types'
import { costsOf } from './quote-lines'
import { countPerAssembly, piecesOf } from '@toolpath/quoting'
import { deliveryWording, type CustomerLine } from './offer'
import { sumMoney, type PartCosts } from './quote-pricing'
import type {
  QuoteCostDetail,
  QuoteOptionLine,
  QuotePresentationLine,
  QuotePresentationModel,
} from '../quote-templates/model'

/** The displayed part-cost columns, summed from the same billed lines used by exports. */
export const quoteCostTotals = (
  details: Array<QuoteCostDetail>,
): Record<QuoteCostDetail['category'], number> => {
  const cents = { material: 0, machining: 0, setup: 0, other: 0 }
  for (const detail of details) {
    cents[detail.category] += Math.round(detail.amount * 100)
  }
  return {
    material: cents.material / 100,
    machining: cents.machining / 100,
    setup: cents.setup / 100,
    other: cents.other / 100,
  }
}

type QuotePresentationSource = Pick<
  QuoteDetail,
  'reference' | 'createdAt' | 'expiresAt' | 'fromName' | 'fromAddress' | 'customerNote' | 'customer'
> & { revision: Pick<QuoteDetail['revision'], 'number'> }

export interface QuoteLineSource {
  response: PartEstimateResponse
  settings: EstimateSettings
  state: EstimateState
  sizeMm: EstimateStatePayload['sizeMm']
  /** Where it is cut from a body of its file, the block it is weighed as instead. */
  body?: BodyBlock | null
}

/** A part priced for the quote: its line, and what it takes to price it at another quantity. */
export type PricedPresentationLine = QuotePresentationLine & {
  costs: PartCosts
  details: Array<QuoteCostDetail>
}

export const pricePresentationLine = (
  fields: Pick<QuotePresentationLine, 'id' | 'name' | 'material' | 'size'>,
  source: QuoteLineSource,
  quantity: number,
): PricedPresentationLine => {
  const state = { ...source.state, quantity }
  const baseline = toBaselineLines(
    source.response,
    source.settings,
    quantity,
    source.sizeMm,
    source.body,
  )
  const estimate = resolveEstimate(baseline, state, source.settings)
  const categoryOf = costCategoryIn(estimate.lines)
  return {
    ...fields,
    priceEach: estimate.totals.perPart,
    quantity: estimate.totals.quantity,
    total: estimate.totals.extended,
    costs: costsOf(estimate, source.settings.ratePerHour),
    details: billedLines(estimate.lines)
      .filter((line) => line.total !== 0)
      .map((line) => ({
        id: line.sourceKey,
        name: line.name,
        category: categoryOf(line),
        durationSeconds: line.valueMode === 'duration' ? line.durationSeconds : null,
        scope: line.totalScope,
        amount:
          Math.round(
            line.total * (line.totalScope === 'perPart' ? estimate.totals.quantity : 1) * 100,
          ) / 100,
      })),
  }
}

/**
 * An assembly to present: its quantity, in assemblies, and each part made, priced at its pieces
 * (`pricePresentationLine` at the quantity times its count) with its count per assembly.
 */
export interface PricedAssembly {
  id: string
  name: string
  quantity: number
  parts: Array<PricedPresentationLine & { count: number }>
}

/**
 * A part made, priced from its stored estimate at its pieces (its assembly's quantity times its
 * count), with its count: what the quote document and an assembly's Estimate page each price a
 * part with. Null without its times, or cut from a body of its file whose part has no size yet
 * (`stockSizePending`): its material can't be priced, so the server's documents leave it out too.
 */
export const pricedPartOf = (
  part: Pick<
    PartSummary,
    | 'id'
    | 'name'
    | 'material'
    | 'size'
    | 'assemblyQuantity'
    | 'shapeCount'
    | 'stockBodiesTaken'
    | 'countOverride'
    | 'unmarked'
  >,
  { payload, settings }: Pick<LoadedEstimate, 'payload' | 'settings'>,
): PricedAssembly['parts'][number] | null => {
  const body = bodyBlockOf(payload)
  const response = estimateResponseOf(payload.baseline)
  if (response === null || body?.size === null) {
    return null
  }
  const source: QuoteLineSource = {
    response,
    settings,
    sizeMm: payload.sizeMm,
    body,
    state: estimateStateFrom(payload),
  }
  return {
    ...pricePresentationLine(
      { id: part.id, name: part.name, material: part.material, size: part.size },
      source,
      piecesOf(part.assemblyQuantity, part),
    ),
    count: countPerAssembly(part),
  }
}

/** A customer line in the words every document prints: its delivery spelled out, no keys. */
const optionLineOf = (line: CustomerLine): QuoteOptionLine => ({
  id: line.id,
  name: line.name,
  kind: line.kind,
  options: line.options.map((option) => ({
    id: option.key,
    quantity: option.quantity,
    delivery: deliveryWording(line, option),
    total: option.total,
    notes: option.notes,
    parts: option.parts.map((part) => ({
      id: part.partId,
      name: part.name,
      pieces: part.pieces,
      amount: part.amount,
    })),
  })),
  rows: line.rows.map(optionLineOf),
})

/** What the customer is offered (`customerLines`), as the PDF, the email and the CSV list it. */
export const optionLinesOf = (lines: ReadonlyArray<CustomerLine>): Array<QuoteOptionLine> =>
  lines.map(optionLineOf)

const withRows = (lines: ReadonlyArray<QuoteOptionLine>): Array<QuoteOptionLine> =>
  lines.flatMap((line) => [line, ...withRows(line.rows)])

/**
 * E-5: the options and the charges together, where every line comes in one option; null while
 * any line has more, since there is no one total until the customer has chosen.
 */
export const quoteGrandTotal = (
  lines: ReadonlyArray<QuoteOptionLine>,
  charges: ReadonlyArray<Pick<QuotePresentationLine, 'total'>>,
): number | null => {
  const offered = withRows(lines)
  if (offered.some((line) => line.options.length > 1)) {
    return null
  }
  return sumMoney([
    ...offered.flatMap((line) => line.options.map((option) => option.total)),
    ...charges.map((charge) => charge.total),
  ])
}

/**
 * The quote as its documents present it. `lines` are what the customer is offered, each option
 * priced by `priceOption` (`customerLines`), so the page, the PDF, the email, the CSV and
 * checkout read one set of totals.
 */
export const presentationFromQuote = (
  quote: QuotePresentationSource,
  senderEmail: string | null,
  currency: string,
  lines: ReadonlyArray<CustomerLine>,
  additionalCharges: Array<QuotePresentationLine>,
  incompletePartNames: Array<string> = [],
): QuotePresentationModel => {
  const options = optionLinesOf(lines)
  return {
    reference: quote.reference,
    revisionNumber: quote.revision.number,
    createdAt: quote.createdAt,
    expiresAt: quote.expiresAt,
    sender: { name: quote.fromName, address: quote.fromAddress, email: senderEmail },
    recipient: quote.customer,
    currency,
    options,
    additionalCharges,
    grandTotal: quoteGrandTotal(options, additionalCharges),
    customerNote: quote.customerNote,
    ...(incompletePartNames.length > 0 ? { incompletePartNames } : {}),
  }
}
