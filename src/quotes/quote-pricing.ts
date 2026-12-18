/**
 * Quoting a run at several quantities.
 *
 * Ported from the Toolpath frontend's unit-cost breakdown. A quote is presented one of two ways:
 * at the single quantity each part was estimated for, or as a price break — the same part at 1,
 * 10, 100 — so a customer can see what ordering more does to the unit price.
 *
 * What the discount applies to is the whole point. Only *labour* is discounted: a longer run buys
 * efficiency in the shop, not cheaper aluminium. Material and any flat per-part charge stay per
 * part, and charges paid once for the run — setups, other quote items — are spread across it,
 * which is what makes the unit price fall on its own before any discount is applied at all.
 */

export const QUOTE_MODES = ['single', 'byQuantity'] as const
export type QuoteMode = (typeof QUOTE_MODES)[number]

export interface QuotePricing {
  mode: QuoteMode
  /** The price breaks to show, in the order they are shown. */
  quantities: Array<number>
  /** The discount at the largest quantity. Every row below it is interpolated toward this. */
  maxDiscountPercent: number
}

/** The frontend's own defaults, so a quote here reads like a quote there. */
export const DEFAULT_QUANTITIES = [1, 5, 10, 25, 50, 100, 250, 500, 1000]
export const DEFAULT_MAX_DISCOUNT_PERCENT = 50

export const DEFAULT_PRICING: QuotePricing = {
  mode: 'single',
  quantities: DEFAULT_QUANTITIES,
  maxDiscountPercent: DEFAULT_MAX_DISCOUNT_PERCENT,
}

export const clampPercent = (value: number): number => Math.max(0, Math.min(100, value))

const roundPercent = (value: number): number => Math.round(value * 100) / 100
/** An amount to the cent: every stored or summed amount is rounded this way. */
export const roundMoney = (value: number): number => Math.round(value * 100) / 100

/**
 * `1, 10, 100` → `[1, 10, 100]`, or null when it is not a list of quantities.
 *
 * Null rather than a best effort: a typo in this field silently dropping a price break is worse
 * than being told the field is wrong. Duplicates are collapsed and the order typed is kept, since
 * that is the order the rows appear in and the order the discount interpolates along.
 */
export const parseQuantities = (value: string): Array<number> | null => {
  const normalized = value.replace(/\s+/g, '')
  if (!normalized) {
    return null
  }
  const quantities: Array<number> = []
  const seen = new Set<number>()
  for (const token of normalized.split(',')) {
    if (!/^\d+$/.test(token)) {
      return null
    }
    const quantity = Number(token)
    if (!Number.isSafeInteger(quantity) || quantity <= 0) {
      return null
    }
    if (!seen.has(quantity)) {
      quantities.push(quantity)
      seen.add(quantity)
    }
  }
  return quantities
}

export const formatQuantities = (quantities: Array<number>): string => quantities.join(', ')

/**
 * The discount at one row: nothing at the first, the maximum at the last, straight line between.
 *
 * Straight-line because it is explainable. A shop asked why quantity 50 is discounted 25% can say
 * "it is halfway to our biggest break", which is a sentence a customer accepts; a curve fitted to
 * nothing is not.
 */
export const interpolatedDiscount = (
  index: number,
  rowCount: number,
  maxDiscountPercent: number,
): number =>
  index <= 0 || rowCount <= 1
    ? 0
    : roundPercent((clampPercent(maxDiscountPercent) * index) / (rowCount - 1))

/** What one part costs, split into the parts a price break treats differently. */
export interface PartCosts {
  /** Labour at the undiscounted shop rate. The only figure the discount touches. */
  machining: number
  /** Everything else charged per part: material per part, a base cost. */
  otherPerPart: number
  /** Charged once for the run however many are made: setups and other quote-scoped items. */
  perRun: number
  /** The undiscounted shop rate, shown beside each row so the discount is legible. */
  ratePerHour: number
  /** Machining time for one part. Unchanged by the discount — the rate moves, not the clock. */
  machiningSeconds: number
}

export interface BreakdownRow {
  quantity: number
  discountPercent: number
  hourlyRate: number
  machiningSeconds: number
  priceEach: number
  total: number
}

/**
 * One part priced at each quantity.
 *
 * `perRun / quantity` is what spreads a setup across the run. It is why the unit price at 100 is
 * lower than at 1 even with the discount set to zero, and why quoting one part of a four-setup
 * job looks so expensive: that quote is carrying the whole fixturing on its own.
 */
export const breakdownRows = (costs: PartCosts, pricing: QuotePricing): Array<BreakdownRow> =>
  pricing.quantities.map((quantity, index) => {
    const discountPercent = interpolatedDiscount(
      index,
      pricing.quantities.length,
      pricing.maxDiscountPercent,
    )
    const factor = 1 - discountPercent / 100
    const priceEach =
      costs.machining * factor + costs.otherPerPart + (quantity > 0 ? costs.perRun / quantity : 0)
    return {
      quantity,
      discountPercent,
      hourlyRate: roundMoney(costs.ratePerHour * factor),
      machiningSeconds: costs.machiningSeconds,
      priceEach: roundMoney(priceEach),
      total: roundMoney(priceEach * quantity),
    }
  })

/*
  An assembly — one uploaded file — is quoted in assemblies, and priced by one roll-up that the
  documents, the CSV and checkout all read: each part made is priced at its pieces (the assembly's
  quantity times its count), its run's costs its own; the assembly's total is its parts' totals,
  summed in cents so the parts shown add to it exactly; and its price each that total over the
  assembly's quantity, rounded to the cent, so price each × quantity can miss the total by a cent and
  the total stands. An assembly of one part ×1 (`isSinglePart`, `@toolpath/quoting`) is that part's
  line, figure for figure.
*/

/** Amounts summed in cents, so a total of rounded amounts is exactly theirs. */
export const sumMoney = (amounts: ReadonlyArray<number>): number =>
  amounts.reduce((cents, amount) => cents + Math.round(amount * 100), 0) / 100

/** An assembly's total, its parts' summed, and its price each, that total over its quantity. */
export const assemblyPrice = (
  quantity: number,
  parts: ReadonlyArray<{ total: number }>,
): { priceEach: number; total: number } => {
  const total = sumMoney(parts.map((part) => part.total))
  return { priceEach: roundMoney(total / Math.max(1, quantity)), total }
}

/**
 * One part of an assembly at each price break, the breaks counted in assemblies: the part at the
 * break times its count, so its run's costs are spread over every piece of it made.
 */
export const partBreakdownRows = (
  costs: PartCosts,
  pricing: QuotePricing,
  count: number,
): Array<BreakdownRow> =>
  breakdownRows(costs, {
    ...pricing,
    quantities: pricing.quantities.map((quantity) => quantity * count),
  })
