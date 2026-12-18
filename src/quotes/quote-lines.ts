import type { EstimateStatePayload } from '../api'
import {
  bodyBlockOf,
  estimateResponseOf,
  toBaselineLines,
  type BodyBlock,
  type PartEstimateResponse,
} from '../estimate/adapter'
import { billedLines, costCategoryIn, resolveEstimate } from '../estimate/domain'
import { estimateStateFrom } from '../estimate/profile-settings'
import type { EstimateSettings, EstimateState, ResolvedEstimate } from '../estimate/types'
import { optionCostsOf, type OptionCosts } from './offer/pricing'
import type { PartCosts } from './quote-pricing'

/**
 * Turning a part's estimate into a line of the quote.
 *
 * Pure, and shared: the quote document and checkout both use `costsOf` to turn an estimate into
 * quantity-break prices. Nothing here touches the DOM or the network, so it runs on both sides.
 */

/** One line of the quote: a part, and what it comes to at the quantity it is quoted for. */
export interface QuoteLine {
  id: string
  name: string
  priceEach: number
  quantity: number
  total: number
  /** What it takes to re-price this part at another quantity, for the price-break table. */
  costs: PartCosts
}

/**
 * What a line needs to be priced again without going back to the server.
 *
 * Held so changing a quantity re-prices in the hand rather than after a round trip. The estimate
 * is a pure function of these three and the quantity, so recomputing is exact — this is the same
 * `resolveEstimate` the part page runs, not an approximation of it.
 */
export interface LineSource {
  response: PartEstimateResponse | null
  settings: EstimateSettings
  state: EstimateState
  /** The part's measured size, which is what its stock line weighs. */
  sizeMm: EstimateStatePayload['sizeMm']
  /** Where it is cut from a body of its file, the block it is weighed as instead. */
  body?: BodyBlock | null
}

/** A part's stored estimate as a line to price: the same four things every surface prices from. */
export const lineSourceFrom = (
  payload: Pick<
    EstimateStatePayload,
    'quantity' | 'patches' | 'userLines' | 'baseline' | 'sizeMm' | 'stock' | 'stockBodySizeMm'
  >,
  settings: EstimateSettings,
): LineSource => ({
  response: estimateResponseOf(payload.baseline),
  settings,
  state: estimateStateFrom(payload),
  sizeMm: payload.sizeMm,
  body: bodyBlockOf(payload),
})

/**
 * Split one part's estimate into the three things a price break treats differently. The totals
 * already include per-part material in `perPart`; only quote-scoped material needs to be divided
 * by the estimated quantity to recover its per-part cost when pricing another quantity.
 */
export const costsOf = (estimate: ResolvedEstimate, ratePerHour: number): PartCosts => {
  const { totals, lines } = estimate
  const quantity = Math.max(1, totals.quantity)
  const categoryOf = costCategoryIn(lines)
  const quoteScoped = billedLines(lines).filter((line) => line.totalScope === 'quote')
  const quoteMaterial = quoteScoped
    .filter((line) => categoryOf(line) === 'material')
    .reduce((sum, line) => sum + line.total, 0)
  return {
    machining: totals.machining,
    otherPerPart: totals.perPart - totals.machining + quoteMaterial / quantity,
    // What a run costs once however long it is: the setups, and anything else quote-scoped.
    perRun: quoteScoped
      .filter((line) => categoryOf(line) !== 'material')
      .reduce((sum, line) => sum + line.total, 0),
    ratePerHour,
    machiningSeconds: lines
      .filter((line) => line.valueMode === 'duration' && !line.parentSourceKey)
      .reduce((sum, line) => sum + (line.durationSeconds ?? 0), 0),
  }
}

/** Price one part at a quantity for checkout and quote editing. */
export const priceLine = (
  id: string,
  name: string,
  source: LineSource,
  quantity: number,
): QuoteLine => {
  const state = { ...source.state, quantity }
  // Rebuilt rather than reused: the stock line's quantity is the run, so the baseline itself
  // depends on how many are being made.
  const baseline = source.response
    ? toBaselineLines(source.response, source.settings, quantity, source.sizeMm, source.body)
    : []
  const estimate = resolveEstimate(baseline, state, source.settings)
  const { totals } = estimate
  return {
    id,
    name,
    priceEach: totals.perPart,
    quantity: totals.quantity,
    total: totals.extended,
    costs: costsOf(estimate, source.settings.ratePerHour),
  }
}

/**
 * A part's estimate as the costs every option scales (D-32): resolved once, at the pieces its
 * Estimate page prices.
 */
export const optionCostsFor = (source: LineSource, pieces: number): OptionCosts => {
  const baseline = source.response
    ? toBaselineLines(source.response, source.settings, pieces, source.sizeMm, source.body)
    : []
  return optionCostsOf(
    resolveEstimate(baseline, { ...source.state, quantity: pieces }, source.settings),
  )
}
