import type {
  EstimateProfileSummary,
  EstimateStatePayload,
  MachineProfileSummary,
  MaterialSummary,
} from '../api'
import {
  DEFAULT_SETTINGS,
  type EstimateSettings,
  type EstimateState,
  type LinePatch,
  type UserLine,
} from './types'
import { isRecord } from '../quotes/offer/guards'
import { USER_LINE_SORT_BASE } from './user-line'

/**
 * Everything a part's estimate is resolved against: its rates, material, machine, the workspace's
 * money.
 */
export interface PartPricing {
  estimate: EstimateProfileSummary | null
  material: MaterialSummary | null
  /** The machine it runs on, or null for none — which takes the default tool change time. */
  machine: MachineProfileSummary | null
  /** How long a tool change takes on each machine its setups run on, by the machine's id. */
  toolChangeSecondsByMachine?: Record<string, number> | undefined
  /** The workspace's currency, which every figure is in. */
  currency: string
  feedOverride?: number | null
  defaultLineItems?: EstimateStatePayload['defaultLineItems']
}

/**
 * A part's profiles, as the estimate wants them.
 *
 * The shapes are deliberately separate. Profiles are records a person edits and shares between
 * parts; settings are what one estimate is resolved against. Keeping the translation in one function
 * means the estimate never reaches into a profile directly, so a profile can grow a field without
 * every line of pricing having an opinion about it.
 *
 * The rates are the estimate profile's, the stock's price and density its material's, the tool
 * change time each setup's machine's, or the part's where a setup's is not known, and the currency the workspace's — one currency for the account, so no
 * two figures on a part are in different money.
 *
 * A part whose quote has no estimate profile — it was deleted — falls back to the default rates rather than
 * refusing to price; one with no material prices its stock at nothing rather than at a guess.
 */
export const settingsFromProfiles = ({
  estimate,
  material,
  machine,
  toolChangeSecondsByMachine,
  currency,
  defaultLineItems,
  feedOverride,
}: PartPricing): EstimateSettings => ({
  currency,
  ...(defaultLineItems !== undefined && defaultLineItems.length > 0 ? { defaultLineItems } : {}),
  feedOverride: feedOverride ?? estimate?.feedOverride ?? DEFAULT_SETTINGS.feedOverride,
  ratePerHour: estimate?.machiningRatePerHour ?? DEFAULT_SETTINGS.ratePerHour,
  setupChargePerSetup: estimate?.setupCost ?? DEFAULT_SETTINGS.setupChargePerSetup,
  nre: estimate?.nre ?? DEFAULT_SETTINGS.nre,
  toolChangeSeconds: machine?.toolChangeSeconds ?? DEFAULT_SETTINGS.toolChangeSeconds,
  ...(toolChangeSecondsByMachine ? { toolChangeSecondsByMachine } : {}),
  materialPricePerKg: material?.pricePerKg ?? 0,
  materialDensity: material?.density ?? 0,
  materialName: material?.name ?? null,
})

/** A part's pricing as its estimate payload carries it. */
export const pricingOf = (payload: EstimateStatePayload): PartPricing => ({
  estimate: payload.estimateProfile,
  material: payload.material,
  machine: payload.machineProfile,
  toolChangeSecondsByMachine: payload.toolChangeSecondsByMachine,
  currency: payload.currency,
  defaultLineItems: payload.defaultLineItems,
  feedOverride: payload.feedOverride,
})

/** A stored patch: any object will do, since every field of one is optional. */
const isLinePatch = (value: unknown): value is LinePatch => isRecord(value)

/** A user line's stored patch, as the estimate reads it: any object, as for {@link isLinePatch}. */
const isUserLinePatch = (value: unknown): value is UserLine['patch'] => isRecord(value)

/**
 * A stored user line, repaired rather than dropped where it can be: the estimate saves its lines
 * whole, so a line dropped here would be deleted at the next save. One with no id gets one from
 * its place, and one with no position sorts where a new line would. Only a line with no patch,
 * which holds nothing to price, is dropped.
 */
const userLineFrom = (value: unknown, index: number): Array<UserLine> => {
  if (!isRecord(value) || !isUserLinePatch(value.patch)) {
    return []
  }
  return [
    {
      ...value,
      id: typeof value.id === 'string' ? value.id : `restored-${index}`,
      sortOrder:
        typeof value.sortOrder === 'number' ? value.sortOrder : USER_LINE_SORT_BASE + index,
      patch: value.patch,
    },
  ]
}

/** A part's stored edits as the estimate works with them; they are JSON, so each is checked. */
export const estimateStateFrom = (
  payload: Pick<EstimateStatePayload, 'quantity' | 'patches' | 'userLines'>,
): EstimateState => ({
  quantity: payload.quantity,
  patches: Object.fromEntries(
    Object.entries(payload.patches).filter((entry): entry is [string, LinePatch] =>
      isLinePatch(entry[1]),
    ),
  ),
  userLines: payload.userLines.flatMap(userLineFrom),
})
