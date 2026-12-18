import type { ProfileLineItem } from './profile-line-items'

/**
 * The estimate model, ported from the Toolpath frontend's estimate-v2.
 *
 * The shape that matters is **baseline plus patch**. A baseline comes from the analysis — setups,
 * actions, their times — and every edit a person makes is stored as a patch against a line's
 * `sourceKey`, never as a rewrite of the line. Re-running the analysis therefore replaces the
 * baseline while the edits survive, which is the whole reason a machinist can correct one
 * operation's time and not lose it the next time the part is re-planned.
 *
 * `resolve` merges the two into the rows the table renders.
 */

/** How a line's money is arrived at. */
export const LINE_VALUE_MODES = ['price', 'duration', 'weight'] as const
export type LineValueMode = (typeof LINE_VALUE_MODES)[number]

/** Whether a line is charged for each part made, or once for the whole quote. */
export const LINE_TOTAL_SCOPES = ['perPart', 'quote'] as const
export type LineTotalScope = (typeof LINE_TOTAL_SCOPES)[number]

export const LINE_TYPES = ['part', 'group', 'setup', 'material', 'action', 'generic'] as const
export type LineType = (typeof LINE_TYPES)[number]

/** A line as the analysis produced it, before anybody touched it. */
export interface BaselineLine {
  /**
   * Stable identity for the line across re-analyses — `setup:1`, `action:setup_1:3`. Patches are
   * keyed by it, so it must be derived from what the line *is*, never from its position.
   */
  sourceKey: string
  type: LineType
  enabled: boolean
  name: string
  durationSeconds: number | null
  quantity: number
  ratePerHour: number | null
  unitPrice: number | null
  valueMode: LineValueMode
  totalScope: LineTotalScope
  sortOrder: number
  parentSourceKey: string | null
  metadata?: Record<string, unknown>
}

/** The fields a person can override on a line. Presence is the override; absence is inherit. */
export interface LinePatch {
  enabled?: boolean
  name?: string
  durationSeconds?: number | null
  quantity?: number
  ratePerHour?: number | null
  unitPrice?: number | null
  total?: number | null
  valueMode?: LineValueMode
  totalScope?: LineTotalScope
  /** The row a hand-added line sits under. An analysis line sits where the analysis puts it. */
  parentSourceKey?: string | null
  /** Where a moved analysis line sorts among its siblings. Never set on a hand-added line. */
  sortOrder?: number
}

/** A line somebody added by hand, which has no baseline behind it. */
export interface UserLine {
  /** Stable tool identity for a charge added from the program. */
  fromTool?: string
  id: string
  /** Where it sorts among its siblings, moved or not: the one place its position is stored. */
  sortOrder: number
  patch: LinePatch & { name: string; quantity: number }
}

/**
 * What a part is priced with — its profiles' numbers, in the shape the estimate works in.
 *
 * A part points at a material and a machine, and its quote at an estimate profile, which supply
 * all of this. The defaults below are only for one that is missing, which happens when it was
 * deleted.
 */
export interface EstimateSettings {
  feedOverride: number
  currency: string
  /** The shop rate a duration line is charged at unless the line overrides it. */
  ratePerHour: number
  /** Charged once per setup, as a `quote`-scoped line rather than per part. */
  setupChargePerSetup: number
  /** Added to each action that reaches for a different tool than the one before it. */
  toolChangeSeconds: number
  /** The same for each machine the part's setups run on, by its id: a setup's own comes first. */
  toolChangeSecondsByMachine?: Readonly<Record<string, number>>
  /** The part's NRE: a one-time charge, whatever the quantity. Never marked up or discounted. */
  nre: number
  /** Each Part defaults as applied to the estimate. */
  defaultLineItems?: ReadonlyArray<ProfileLineItem>
  /**
   * What a kilogram of stock costs.
   *
   * By weight because that is how a shop buys it, and how the Toolpath frontend's estimate prices
   * it. The kilograms come from the density below and the part's own size, so the stock line is a
   * weight at a price rather than a figure somebody worked out per part.
   */
  materialPricePerKg: number
  /** Kilograms per cubic metre. Zero means nobody has said, and the stock cannot be weighed. */
  materialDensity: number
  /** Shown as the part's material: its material's name. */
  materialName: string | null
}

/** A line as the table shows it: baseline, patch applied, rolled up, totalled. */
export interface ResolvedLine extends BaselineLine {
  patch: LinePatch
  /** Which fields the person overrode — what the UI marks as edited and can reset. */
  overriddenFields: Array<keyof LinePatch>
  total: number
  isUserCreated: boolean
}

export interface EstimateTotals {
  machining: number
  material: number
  setup: number
  generic: number
  /** The same four for the whole run: per-part lines times the quantity, so they add up to `extended`. */
  run: { machining: number; material: number; setup: number; generic: number }
  /** What one part costs: everything scoped `perPart`. */
  perPart: number
  quantity: number
  /** `perPart * quantity` plus everything scoped to the whole quote. */
  extended: number
}

export interface ResolvedEstimate {
  settings: EstimateSettings
  lines: Array<ResolvedLine>
  totals: EstimateTotals
}

/** Everything stored for one part's estimate: the edits, never the baseline. */
export interface EstimateState {
  patches: Record<string, LinePatch>
  userLines: Array<UserLine>
  /** Part quantity, which multiplies every `perPart` line. */
  quantity: number
}

export const EMPTY_ESTIMATE_STATE: EstimateState = {
  patches: {},
  userLines: [],
  quantity: 1,
}

export const DEFAULT_SETTINGS: EstimateSettings = {
  feedOverride: 1,
  currency: 'USD',
  ratePerHour: 150,
  setupChargePerSetup: 150,
  toolChangeSeconds: 0,
  nre: 0,
  materialPricePerKg: 0,
  materialDensity: 0,
  materialName: null,
}
