import { NRE_KEY } from '../../estimate/adapter'
import { billedLines, costCategoryIn, liveIn, type CostCategory } from '../../estimate/domain'
import type { ResolvedEstimate, ResolvedLine } from '../../estimate/types'
import { roundMoney } from '../quote-pricing'
import { COST_BUCKETS, type CostBucket, type OfferOption } from './model'

/**
 * What one option costs. The part is estimated once, at the pieces its Estimate page prices, and
 * every option scales that one estimate (D-32): material and per-piece work grow with the
 * quantity; setups, per-run lines and NRE are charged once.
 */

/** A cost that scales: so much for each piece, plus so much once for the run. */
export interface ScaledCost {
  each: number
  run: number
}

/** A part's estimate, split into what an option's quantity, discount and markup each touch. */
export interface OptionCosts {
  /** Every material line as a cost per piece, a stock line for the whole job included. */
  material: ScaledCost
  /** Per piece: the only figure the discount touches. Per run: marked up, never discounted. */
  machining: ScaledCost
  setup: ScaledCost
  /** Everything else, hand-added lines included, except NRE. */
  other: ScaledCost
  /** The part's `other:nre` line. */
  nre: number
  /** Machining time for one piece, in seconds. Setup time isn't included. */
  machiningSecondsEach: number
}

const NO_COST: ScaledCost = { each: 0, run: 0 }

const isPerRunMachining = (line: ResolvedLine, category: CostCategory): boolean =>
  category === 'other' && line.valueMode === 'duration'

/** The bucket a billed line is charged in: `costCategoryIn`'s, with per-run time kept as machining. */
const bucketOf = (line: ResolvedLine, category: CostCategory): CostCategory =>
  isPerRunMachining(line, category) ? 'machining' : category

/**
 * The part's NRE: its live `other:nre` line, capped at what is billed once under Other, so the
 * buckets always add up to the estimate even where the group above it was priced by hand.
 */
const nreOf = (lines: Array<ResolvedLine>, otherRun: number): number => {
  const line = lines.find((candidate) => candidate.sourceKey === NRE_KEY)
  if (!line || !liveIn(lines)(line)) {
    return 0
  }
  return Math.min(line.total, Math.max(0, otherRun))
}

const machiningSecondsEach = (lines: Array<ResolvedLine>): number =>
  lines
    .filter((line) => line.valueMode === 'duration' && !line.parentSourceKey)
    .reduce((sum, line) => sum + (line.durationSeconds ?? 0), 0)

/** The estimate's billed lines as buckets, at the pieces it was estimated for. */
export const optionCostsOf = (estimate: ResolvedEstimate): OptionCosts => {
  const { lines, totals } = estimate
  const estimatedPieces = Math.max(1, totals.quantity)
  const categoryOf = costCategoryIn(lines)
  const buckets: Record<CostCategory, ScaledCost> = {
    material: { ...NO_COST },
    machining: { ...NO_COST },
    setup: { ...NO_COST },
    other: { ...NO_COST },
  }
  for (const line of billedLines(lines)) {
    const bucket = buckets[bucketOf(line, categoryOf(line))]
    if (line.totalScope === 'perPart') {
      bucket.each += line.total
    } else {
      bucket.run += line.total
    }
  }
  const nre = nreOf(lines, buckets.other.run)
  return {
    // Material is a cost per piece whatever its line's scope: every quantity pays that × its pieces.
    material: { each: buckets.material.each + buckets.material.run / estimatedPieces, run: 0 },
    machining: buckets.machining,
    setup: buckets.setup,
    other: { each: buckets.other.each, run: buckets.other.run - nre },
    nre,
    machiningSecondsEach: machiningSecondsEach(lines),
  }
}

export interface OptionPrice {
  material: number
  machining: number
  setup: number
  other: number
  nre: number
  /** The estimate's own cost lines at this quantity, which a cleared field goes back to. */
  estimated: Record<CostBucket, number>
  /** What the buckets add to, before a typed total. */
  calculated: number
  total: number
  /** Shown, never stored. */
  priceEach: number
  /** Machining hours for the run. */
  machiningHours: number
  /** What the discount takes off machining, for its tooltip. */
  discount: number
  /** The calculation moved, in cents, since the total was typed (D-22). */
  stale: boolean
}

const SECONDS_PER_HOUR = 3600

const cents = (amount: number): number => Math.round(amount * 100)

const scaled = (cost: ScaledCost, pieces: number): number => cost.each * pieces + cost.run

type PricedFields = Pick<OfferOption, 'markupPercent' | 'total' | 'totalBasis' | 'nre' | CostBucket>

/** The cost lines a person typed over on the option. */
const typedCostsOf = (option: PricedFields): Partial<Record<CostBucket, number>> =>
  Object.fromEntries(
    COST_BUCKETS.filter((bucket) => option[bucket] !== undefined).map((bucket) => [
      bucket,
      option[bucket],
    ]),
  )

/**
 * One option's price. The discount takes per-piece machining only; the markup takes everything
 * but NRE, material included, because rush stock costs more. A typed cost line wins over the
 * estimate's, and a typed total wins over the sum.
 */
export const priceOption = (
  costs: OptionCosts,
  pieces: number,
  discountPercent: number,
  option: PricedFields,
): OptionPrice => {
  const markup = 1 + option.markupPercent / 100
  const undiscounted = costs.machining.each * pieces
  const discount = undiscounted * (discountPercent / 100)
  const estimated = {
    material: roundMoney(scaled(costs.material, pieces) * markup),
    machining: roundMoney((undiscounted - discount + costs.machining.run) * markup),
    setup: roundMoney(scaled(costs.setup, pieces) * markup),
    other: roundMoney(scaled(costs.other, pieces) * markup),
  }
  const { material, machining, setup, other } = {
    ...estimated,
    ...typedCostsOf(option),
  }
  const nre = option.nre ?? roundMoney(costs.nre)
  const calculated = roundMoney(material + machining + setup + other + nre)
  const total = option.total ?? calculated
  return {
    material,
    machining,
    setup,
    other,
    nre,
    estimated,
    calculated,
    total,
    priceEach: roundMoney(total / pieces),
    machiningHours: (costs.machiningSecondsEach * pieces) / SECONDS_PER_HOUR,
    discount: roundMoney(discount * markup),
    stale:
      option.total !== undefined &&
      option.totalBasis !== undefined &&
      cents(option.totalBasis) !== cents(calculated),
  }
}

/** A typed Price ea. as the total it stores: round(price each × pieces). */
export const totalFromPriceEach = (priceEach: number, pieces: number): number =>
  roundMoney(priceEach * pieces)
