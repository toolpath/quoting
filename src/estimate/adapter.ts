import { profileLineKey } from './profile-line-items'
import type { PlanIssue, TrimmedFeature } from '@toolpath/plan'
import type { RotatingToolAssembly } from '@toolpath/tool-support'
import type { PlanStock } from '@toolpath/quoting/inputs'
import type { BaselineLine, EstimateSettings } from './types'
import type { DfmTimeAdjustment } from '../common/dfm-time'
import { toolNumber } from './tool-format'
import { resolvedStock, type EngineStock } from './stock'
import { isRecord } from '../quotes/offer/guards'

/**
 * Turning what the Toolpath API says about a part into the estimate's baseline lines.
 *
 * The shape here is `MachiningTimeResponse` from the Engine API
 * (`GET /v1/plans/{planId}/machining-time`): a rollup plus every action's calculated machining
 * time, grouped by setup, in machining order.
 *
 * There is one fidelity now. A plan on its own carries no times — the API used to offer the
 * planner's rough guess as well, and no longer does — so every number here comes from a cut
 * toolpath's programmed feeds. That makes the estimate better founded and the analysis more
 * expensive, which is why calculating it is metered where planning alone was not.
 *
 * The lines it builds mirror the design's four groups. Machining Time holds one row per setup,
 * each holding its actions; Setup Charges is one quote-scoped row per setup; Materials and Other
 * Items start empty for a person to fill in, because neither is something the analysis knows.
 */

/**
 * The kernel's synthesized tool for an action — the "syntheticTool" — as the server caches it on the
 * baseline. Only `name/key/kind/diameter/fluteLength` are always present; the rest exist only for the
 * tool kinds that have them (a drill's tip angle, a tap's pitch). `kind` is a tool-head enum
 * (`FlatEndmill`, `BallEndmill`, `DrillBit`, …); lengths are mm.
 */
export interface SyntheticTool {
  name: string
  key: string
  kind: string
  diameter: number
  fluteLength: number
  /** How many flutes it has — used to derive chip load. Absent on a tool from a pre-0.14 plan. */
  fluteCount?: number
  /** How far it reaches below its holder, mm. Absent on a tool from a pre-0.14 plan. */
  stickout?: number
  cornerRadius?: number
  roundingRadius?: number
  tipAngleDeg?: number
  threadPitch?: number
  undercutReach?: number
  /**
   * Made past the part's tool crib, for a pass no tool of its libraries could play (Engine API
   * 1.21, `fallbackTools`): its time is real, but the tool is one the libraries don't allow.
   */
  outsideCrib?: OutsideCrib
  /**
   * The shop's uploaded tool library it came from, as the plan was read: one of its entries became
   * this tool. Absent on a synthesized tool, and on a tool stored before libraries were read.
   */
  library?: ToolLibraryOf
  /**
   * The tool as it is put in the spindle, as the plan states it (Engine API 1.47, `tools`): for a
   * library tool the library's own statement of it — its holder and stickout, its T number, vendor
   * and product — which may differ from the planned numbers above. Those stay what the estimate,
   * the rows and the cut read; this draws the tool in its holder and names what it is. Absent on a
   * tool stored before plans stated it, and on one the plan states none for.
   */
  assembly?: RotatingToolAssembly
}

/** An uploaded tool library a tool came from: its name, and which version, where known. */
export interface ToolLibraryOf {
  name: string
  version: number | null
}

/** Why a tool was made past the crib: the kernel's `Rejection`s for its pass's features, each once. */
export interface OutsideCrib {
  reasons: Array<string>
}

/**
 * What an action runs at, as the Engine resolves it (`PlannedAction.feedSpeed`). Spindle speed in
 * rev/min, cutting feed in mm/min, step depths in mm. Surface speed and chip load are derived from
 * these plus the tool's diameter and flute count.
 */
export interface FeedSpeed {
  spindleSpeed: number
  cuttingFeedRate: number
  stepdown?: number
  stepover?: number
}

/** One action, as `MachiningTimeResponse` reports it. */
export interface PlanAction {
  actionId: string
  idx: number
  /**
   * What kind of pass it is — `WholePartRoughing`, `Finish`. The published contract (1.12.1) still
   * requires it, but the API now answers with {@link PlanAction.intent} in its place, so either may
   * be missing. Read through {@link planCaseOf}.
   */
  planCase?: string
  /** `Rough`, `Finish`: what the API sends where it no longer sends `planCase`. */
  intent?: string
  toolName: string
  /**
   * What this action runs at, or null when its tool carries no feeds for the pass. Absent on a
   * baseline from before the Engine served feeds & speeds — the panel omits the section.
   */
  feedSpeed?: FeedSpeed | null
  /**
   * The action's tool, referenced into {@link PartEstimateResponse.tools} by its plan-scoped key.
   * Absent on a baseline cached before tools were captured — the panel degrades to `toolName` only.
   */
  toolKey?: string | null
  /** Feature tags this action machines. Empty for whole-part roughing and facing. */
  featureTags?: Array<string>
  /**
   * The direction its tool points from, merged in from the plan by the server (Engine API 1.53): its
   * setup's, or in a 3+2 setup one of its tilts. Absent on a baseline cached before, which reads as
   * its setup's.
   */
  direction?: { x: number; y: number; z: number }
  /**
   * Calculated from the cut toolpath's programmed feeds — links and rapids included, tool change
   * excluded — or null where the runner refused the action.
   */
  machiningTime: number | null
  cuttingLength?: number | null
  pathLength?: number | null
}

export interface PlanSetup {
  idx: number
  actions: Array<PlanAction>
  /**
   * The tool direction this setup is machined from, merged in from the plan by the server. Turning
   * the model to face it is what "show me this setup" means to a machinist, so the row carries it.
   */
  direction?: { x: number; y: number; z: number }
  /**
   * Features this setup was meant to machine that no pass in it does, merged in from the plan by
   * the server. Absent on a baseline cached before it was.
   */
  unmachined?: Array<string>
}

/** `MachiningTimeResponse`. Named for what this app does with it rather than for its endpoint. */
export interface PartEstimateResponse {
  /** Where the accepted plan falls short, and why for what it left out (`PlanIssue.features`). */
  issues?: Array<PlanIssue>
  partId: string
  planId: string
  kernelVersion?: string
  totalMachiningTimeSeconds?: number
  setupCount?: number
  actionCount?: number
  /**
   * Actions the runner refused, which contribute nothing to the totals. Nonzero means the
   * machining time covers only part of the plan, so a quote built on it is short — the page says
   * so rather than presenting a partial number as the whole job.
   */
  refusedCount?: number
  /** Engine 1.21 stock envelope, or legacy geometry cached before that release. */
  stock?: EngineStock | null
  setups: Array<PlanSetup>
  /**
   * Each distinct tool the plan's actions use, stored once and keyed by its plan-scoped
   * {@link SyntheticTool.key} — actions reference it by that key rather than inlining the spec. Absent
   * on a baseline cached before tools were captured.
   */
  tools?: Record<string, SyntheticTool>
  /**
   * Toolpath's setups grouped into the holds of the part's plan, as the server grouped them: each
   * belongs to the stated setup it came from, so a 3+2 setup is one hold to charge for, however many
   * tilts or setups Toolpath planned it as. Absent, each of Toolpath's setups is a hold of its own.
   */
  holds?: Array<{
    key: string
    name: string
    setupIdxs: Array<number>
    /** The machine it runs on. Absent, its part's: on no machine, or kept before holds named one. */
    machineProfileId?: string
  }>
  /**
   * The features the plan's tags name that the report does not list — what ignored faces or a
   * pinned feature left of a report feature — merged in from the plan by the server. Absent on a
   * baseline cached before it was, which reads as none (`planFeaturesOf`, `rulesTagOf`): its
   * trimmed tags read as gaps until the part is planned again.
   */
  trimmedFeatures?: ReadonlyArray<TrimmedFeature> | null
  /**
   * The region space the plan's indices are in (`planSpec.preparationId`, Engine API 1.41), merged
   * in from the plan by the server: its stock's material-free regions name the report's faces only
   * where the report's `preparationId` is the same (`materialFreeRegions`). Absent from a plan made
   * before, or a baseline cached before it was merged, which leaves none at shape.
   */
  preparationId?: string
  /**
   * What the shop's DFM rules do to a pass's cutting time, by `actionId` — worked out by the server
   * whenever the part is priced and kept with the times, so every price read from them agrees and a
   * locked revision keeps the adjustments it was priced with. See `dfmTimeAdjustments`.
   */
  dfmAdjustments?: Record<string, DfmTimeAdjustment>
  /**
   * Priced without a plan, somebody's way past a part stuck planning (see
   * {@link blankBaseline}): these are not times Toolpath planned for the part as it stands — none
   * at all, or an earlier plan's. Gone once a plan's own times replace the baseline.
   */
  withoutPlan?: true
}

/** A baseline of no setups: the four empty groups, for an estimate filled in by hand. */
export const blankBaseline = (partId: string, planId: string): PartEstimateResponse => ({
  partId,
  planId,
  setups: [],
  withoutPlan: true,
})

/**
 * A stored baseline read as the Engine response it was saved from, or null for none. The payload
 * types it as loose JSON; what pricing walks, and so what every baseline the server writes has, is
 * its setups. An old one stored without them is read as stating none, as the server prices it, so
 * the page, the quote and checkout all price it the same way.
 */
export const estimateResponseOf = (baseline: unknown): PartEstimateResponse | null => {
  if (isEstimateResponse(baseline)) {
    return baseline
  }
  if (isRecord(baseline) && baseline.setups === undefined) {
    const statingNone = { ...baseline, setups: [] }
    return isEstimateResponse(statingNone) ? statingNone : null
  }
  return null
}

const isEstimateResponse = (value: unknown): value is PartEstimateResponse =>
  isRecord(value) && Array.isArray(value.setups)

/** Whether a stored baseline was priced without a plan (see {@link PartEstimateResponse.withoutPlan}). */
export const isWithoutPlan = (baseline: unknown): boolean =>
  typeof baseline === 'object' &&
  baseline !== null &&
  'withoutPlan' in baseline &&
  baseline.withoutPlan === true

/**
 * The seconds to charge for an action.
 *
 * A refused action has no toolpath and so no time, and is priced at nothing. That is not the same
 * as being free: {@link PartEstimateResponse.refusedCount} is what says the total is partial, and
 * quietly inventing a number here would hide exactly the thing a quoter needs to know about.
 */
export const actionSeconds = (action: PlanAction): number => action.machiningTime ?? 0

/**
 * Whether this action has to change tool before it can cut.
 *
 * The first action of a setup does unless the tool is already in the spindle — carried over from
 * the setup before it in the same hold, whose part is only turned, not re-held. After that it is a
 * change only when the tool differs from the one before, so a run of operations sharing a tool is
 * charged one change between them and not one each.
 */
export const changesTool = (
  actions: Array<PlanAction>,
  position: number,
  /** The tool left in the spindle by the setup before, in the same hold. */
  carried?: string,
): boolean =>
  position === 0
    ? carried === undefined || carried !== actions[0]?.toolName
    : actions[position - 1]?.toolName !== actions[position]?.toolName

/**
 * An action's cutting time with its DFM adjustment applied, never below nothing. A refused action
 * has no time to adjust and stays at nothing; the tool change is the spindle's and is not adjusted.
 */
export const adjustedSeconds = (
  action: PlanAction,
  adjustments: PartEstimateResponse['dfmAdjustments'],
): number => {
  const adjustment = adjustments?.[action.actionId]
  return adjustment && action.machiningTime !== null
    ? Math.max(0, action.machiningTime * adjustment.factor + adjustment.addSeconds)
    : actionSeconds(action)
}

/**
 * How long an action occupies the machine: its cut time, plus the tool change it needed.
 *
 * The Engine API's machining times are cut times from programmed feeds and exclude tool changes
 * outright, so a shop whose carousel takes eight seconds is under-quoting by eight seconds an
 * operation until it sets this. Zero by default, which reproduces the old behaviour exactly.
 */
const billedSeconds = (
  actions: Array<PlanAction>,
  position: number,
  toolChangeSeconds: number,
  feedOverride: number,
  adjustments: PartEstimateResponse['dfmAdjustments'],
  carried?: string,
): number =>
  adjustedSeconds(actions[position]!, adjustments) / feedOverride +
  (changesTool(actions, position, carried) ? toolChangeSeconds : 0)

/**
 * What kind of pass an action is: its `planCase`, or the `intent` the API has started sending in its
 * place — or plain "Operation" when it says neither, rather than failing the whole estimate over a
 * name.
 */
export const planCaseOf = (action: { planCase?: string; intent?: string }): string =>
  [action.planCase, action.intent].find((name) => name !== undefined && name !== '') ?? 'Operation'

/** `WholePartRoughing` → `Whole part roughing`: a name in sentence case, not a symbol. */
const humanize = (planCase: string): string => {
  const words = planCase
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .trim()
    .toLowerCase()
  return words.charAt(0).toUpperCase() + words.slice(1)
}

/** What kind of pass an action is, as every page names it: `Adaptive rough`, `Finish wall`. */
export const operationName = (action: { planCase?: string; intent?: string }): string =>
  humanize(planCaseOf(action))

/** Stable across re-planning, so an edit survives the part being analyzed again. */
const setupKey = (setupIdx: number): string => `setup:${setupIdx}`
/** A hold of several of Toolpath's setups, keyed by its first so a re-group keeps what it can. */
const holdKey = (setupIdx: number): string => `hold:${setupIdx}`
const actionKey = (setupIdx: number, actionIdx: number): string => `action:${setupIdx}:${actionIdx}`
/** The setup a setup row stands for, or a hold's first, by Toolpath's `idx`; null for any other row. */
export const setupIdxOfKey = (sourceKey: string): number | null => {
  const match = /^(?:setup|hold):(\d+)$/.exec(sourceKey)
  return match ? Number(match[1]) : null
}

/** The stock line — the one row in the estimate that is about the block rather than the part. */
export const MATERIAL_STOCK_KEY = 'material:stock'

export const MACHINING_KEY = 'group:machining'
export const MATERIALS_KEY = 'group:materials'
export const SETUP_CHARGES_KEY = 'group:setup-charges'
export const OTHER_KEY = 'group:other'
/** The part's NRE line: a one-time charge the quote's options never mark up or discount. */
export const NRE_KEY = 'other:nre'

/**
 * Whether a line comes from the plan: machining time and setup charges — the groups and every
 * setup, hold, action and setup-charge line under them. The rest of an estimate — materials, other
 * costs, hand-added lines — is the person's, and nothing that replaces the plan's lines clears it.
 */
export const isPlanLineKey = (sourceKey: string): boolean =>
  sourceKey === MACHINING_KEY ||
  sourceKey === SETUP_CHARGES_KEY ||
  ['setup:', 'hold:', 'action:', 'setup-charge:'].some((prefix) => sourceKey.startsWith(prefix))

/**
 * The four top-level groups, always present.
 *
 * They exist even when empty because they are where a person adds rows: the design's `+` sits on
 * the group, so a quote with no materials still needs a Materials line to add the first one to.
 */
const groups = (): Array<BaselineLine> => [
  {
    sourceKey: MACHINING_KEY,
    type: 'group',
    enabled: true,
    name: 'Machining Time',
    durationSeconds: 0,
    quantity: 1,
    ratePerHour: null,
    unitPrice: null,
    valueMode: 'duration',
    totalScope: 'perPart',
    sortOrder: 0,
    parentSourceKey: null,
  },
  {
    sourceKey: MATERIALS_KEY,
    // Typed as material, not as a plain group, so that when it rolls its children up it is still
    // the rolled-up group that the summary counts as material — the same reason Setup Charges
    // below is typed as a setup.
    type: 'material',
    enabled: true,
    name: 'Materials',
    durationSeconds: null,
    quantity: 1,
    ratePerHour: null,
    unitPrice: 0,
    valueMode: 'price',
    // Stock is bought for the run, and the lines under here are counted at the run quantity. A
    // per-part group would multiply them by the quantity a second time when the totals extend.
    totalScope: 'quote',
    sortOrder: 1000,
    parentSourceKey: null,
  },
  {
    sourceKey: SETUP_CHARGES_KEY,
    type: 'setup',
    enabled: true,
    name: 'Setup Charges',
    durationSeconds: null,
    quantity: 1,
    ratePerHour: null,
    unitPrice: 0,
    valueMode: 'price',
    // Paid once however many parts are made, which is what makes a longer run cheaper each.
    totalScope: 'quote',
    sortOrder: 2000,
    parentSourceKey: null,
  },
  {
    sourceKey: OTHER_KEY,
    type: 'generic',
    enabled: true,
    name: 'Other Items',
    durationSeconds: null,
    quantity: 1,
    ratePerHour: null,
    unitPrice: 0,
    valueMode: 'price',
    totalScope: 'quote',
    sortOrder: 3000,
    parentSourceKey: null,
  },
]

/**
 * Build the baseline for a part.
 *
 * Every line is derived from the response and the settings — nothing here is stored. That is what
 * lets a re-plan replace the whole baseline while the patches, which are keyed by `sourceKey`,
 * go on applying to the setups and actions they were made against.
 */
/** Stock extents in millimetres. Cylinders use diameter × diameter × axial length. */
export interface StockSize {
  length: number
  width: number
  height: number
}

/** A line's `metadata.stockSize` as a {@link StockSize} (mm), or null when it carries none. */
export const asStockSize = (value: unknown): StockSize | null => {
  if (!isRecord(value)) {
    return null
  }
  const { length, width, height } = value
  return typeof length === 'number' && typeof width === 'number' && typeof height === 'number'
    ? { length, width, height }
    : null
}

/**
 * The block a part cut from another body of its file is priced from: a fixed box the size of the
 * assembly's part of that body's shape (every shape is a part), or null where that part has no
 * size yet — no material line, as for a part not yet measured. Toolpath reports no figure for a
 * stock body.
 */
export interface BodyBlock {
  size: StockSize | null
}

/** A payload's stock body block (`BodyBlock`), or null for a part not cut from a body. */
export const bodyBlockOf = (payload: {
  stock?: { policy: PlanStock | null }
  stockBodySizeMm?: StockSize | null
}): BodyBlock | null =>
  payload.stock?.policy?.mode === 'body' ? { size: payload.stockBodySizeMm ?? null } : null

/**
 * The block to weigh: what the kernel squared around the part, or the part's own box. A part cut
 * from a body of its file (`body`) is weighed as that body's box, never as the part measures.
 *
 * The stock is the better answer and the reason the Engine reports it — a bounding box is the
 * part, not the block it was cut from, so it carries no machining allowance and under-weighs every
 * job. The fallback is not a preference: a plan calculated before Engine 1.13.0 has no stock on it,
 * and a part re-planned since does, so the same estimate improves without anybody doing anything.
 *
 * Millimetres throughout — the Engine's own unit, and now the app's.
 */
export const stockSize = (
  estimate: PartEstimateResponse,
  measured: StockSize | null,
  body: BodyBlock | null = null,
): StockSize | null => {
  if (body) {
    return body.size
  }
  const stock = resolvedStock(estimate.stock)
  if (!stock) {
    return measured
  }
  if (stock.shape === 'cylinder') {
    return { length: stock.diameter, width: stock.diameter, height: stock.length }
  }
  const size = {
    length: Math.abs(stock.upper.x - stock.lower.x),
    width: Math.abs(stock.upper.y - stock.lower.y),
    height: Math.abs(stock.upper.z - stock.lower.z),
  }
  // A block with no thickness is not a block. Nothing should produce one, and weighing it would
  // price the material at nothing, which is worse than falling back to what the part measures.
  return size.length > 0 && size.width > 0 && size.height > 0 ? size : measured
}

/**
 * Three decimal places, which is where the frontend rounds a stock weight.
 *
 * Enough that a small part does not weigh nothing, and few enough that the quantity cell reads as
 * a weight rather than as the tail of a floating-point multiplication.
 */
const round = (value: number, places: number): number => {
  const factor = 10 ** places
  return Math.round(value * factor) / factor
}

/**
 * Kilograms of stock for one part: the block it comes out of, at the material's density.
 *
 * The block is millimetres and the density kg/m³, so the volume is taken to cubic metres (`1e-9` per
 * mm³) before it is weighed: `L·W·H · density · 1e-9`. For a cylinder those extents
 * are diameter × diameter × length, and π/4 turns the enclosing box into cylinder volume.
 */
export const stockWeightKg = (
  size: StockSize | null,
  densityKgPerM3: number,
  shape: 'box' | 'cylinder' = 'box',
): number =>
  size === null
    ? 0
    : round(
        size.length *
          size.width *
          size.height *
          (shape === 'cylinder' ? Math.PI / 4 : 1) *
          densityKgPerM3 *
          1e-9,
        3,
      )

/**
 * A number for every tool in the plan, by the key its actions reference it by, in the order the
 * tools are first used — setup by setup, operation by operation — so `@st-01` is the first tool in
 * the spindle and a tool used again later keeps the number it was given. One sequence, whichever
 * prefix each tool takes: `@lt-` for one from the shop's uploaded libraries (`library`), `@st-` for
 * any other, so a mixed plan reads `@lt-01`, `@st-02`, `@lt-03`. A library tool whose library
 * numbers it (`assembly.number`), with a number no other library tool in the plan has, goes by that
 * instead — `T9` — still holding its place in the sequence: `T9`, `@st-02`, `@lt-03`. A tool
 * Toolpath made never does, whatever its assembly says. Keyed by the plan's tool key, or by name on
 * a baseline captured before tools were.
 */
export const numberTools = (
  setups: PartEstimateResponse['setups'],
  tools: PartEstimateResponse['tools'] = {},
): Map<string, string> => {
  const used = new Map<string, SyntheticTool | undefined>()
  for (const setup of setups) {
    for (const action of setup.actions) {
      const key = toolKeyOf(action)
      if (!used.has(key)) {
        used.set(key, action.toolKey ? tools[action.toolKey] : undefined)
      }
    }
  }
  /** A library tool's own T number, where its library states one that is a whole number. */
  const ownNumber = (tool: SyntheticTool | undefined): number | null => {
    const number = tool?.library ? tool.assembly?.number : undefined
    return number !== undefined && Number.isSafeInteger(number) && number >= 0 ? number : null
  }
  const owners = new Map<number, number>()
  for (const tool of used.values()) {
    const own = ownNumber(tool)
    if (own !== null) {
      owners.set(own, (owners.get(own) ?? 0) + 1)
    }
  }
  return new Map(
    [...used].map(([key, tool], index) => {
      const own = ownNumber(tool)
      return [
        key,
        own !== null && owners.get(own) === 1
          ? `T${own}`
          : toolNumber(index + 1, tool?.library ? 'lt' : 'st'),
      ]
    }),
  )
}

/** What identifies an action's tool across the plan. */
const toolKeyOf = (action: PlanAction): string => action.toolKey ?? action.toolName

export const toBaselineLines = (
  estimate: PartEstimateResponse,
  settings: EstimateSettings,
  /** How many parts are being made. The material line is the stock for all of them. */
  quantity = 1,
  /**
   * The part's own measured size (mm), or null before the analysis has taken one. Used only where
   * the plan carries no stock block of its own.
   */
  sizeMm: StockSize | null = null,
  /** Where the part is cut from a body of its file: the block it is priced from. */
  body: BodyBlock | null = null,
): Array<BaselineLine> => {
  const lines = groups()
  const toolNumbers = numberTools(estimate.setups, estimate.tools)
  /*
    The holds the setups are charged in. Toolpath may plan a 3+2 setup's tilts as setups of their
    own; the plan groups them back into one hold, which is one fixturing to charge for.
    Without that grouping, every setup is its own hold.
  */
  const holds: NonNullable<PartEstimateResponse['holds']> =
    estimate.holds ??
    estimate.setups.map((setup) => ({
      key: setupKey(setup.idx),
      name: `Setup ${setup.idx + 1}`,
      setupIdxs: [setup.idx],
    }))
  const holdOf = (setupIdx: number) => holds.find((hold) => hold.setupIdxs.includes(setupIdx))
  const bySetup = new Map(estimate.setups.map((setup) => [setup.idx, setup]))
  /** The tool the setup before, in the same hold, leaves in the spindle. */
  const carriedInto = (setupIdx: number): string | undefined => {
    const idxs = holdOf(setupIdx)?.setupIdxs ?? []
    const before = bySetup.get(idxs[idxs.indexOf(setupIdx) - 1] ?? -1)
    return before?.actions.at(-1)?.toolName
  }
  /** How long a tool change takes on the setup's own machine, or the part's where none is known. */
  const toolChangeIn = (setupIdx: number): number => {
    const machine = holdOf(setupIdx)?.machineProfileId
    const own = machine === undefined ? undefined : settings.toolChangeSecondsByMachine?.[machine]
    return own ?? settings.toolChangeSeconds
  }
  const setupSeconds = (setup: PlanSetup) =>
    setup.actions.reduce(
      (sum, _action, position) =>
        sum +
        billedSeconds(
          setup.actions,
          position,
          toolChangeIn(setup.idx),
          settings.feedOverride,
          estimate.dfmAdjustments,
          carriedInto(setup.idx),
        ),
      0,
    )

  // A hold of several setups is a row of its own under Machining Time, over its setups' rows.
  for (const hold of holds.filter((each) => each.setupIdxs.length > 1)) {
    const first = hold.setupIdxs[0]!
    lines.push({
      sourceKey: holdKey(first),
      type: 'setup',
      enabled: true,
      name: hold.name,
      durationSeconds: hold.setupIdxs.reduce((sum, idx) => {
        const setup = bySetup.get(idx)
        return sum + (setup ? setupSeconds(setup) : 0)
      }, 0),
      quantity: 1,
      ratePerHour: settings.ratePerHour,
      unitPrice: null,
      valueMode: 'duration',
      totalScope: 'perPart',
      sortOrder: 10 + first * 100 - 1,
      parentSourceKey: MACHINING_KEY,
      metadata: {},
    })
  }

  for (const setup of estimate.setups) {
    const hold = holdOf(setup.idx)
    const shared = hold !== undefined && hold.setupIdxs.length > 1
    lines.push({
      sourceKey: setupKey(setup.idx),
      type: 'setup',
      enabled: true,
      // Named as the plan names its hold, or — one of several in it — as the orientation it is.
      name: shared
        ? `Orientation ${hold.setupIdxs.indexOf(setup.idx) + 1}`
        : (hold?.name ?? `Setup ${setup.idx + 1}`),
      durationSeconds: setupSeconds(setup),
      quantity: 1,
      ratePerHour: settings.ratePerHour,
      unitPrice: null,
      valueMode: 'duration',
      totalScope: 'perPart',
      sortOrder: 10 + setup.idx * 100,
      parentSourceKey: shared ? holdKey(hold.setupIdxs[0]!) : MACHINING_KEY,
      // Carried so selecting the row can turn the part to the way it is held for this setup, and
      // so the row can say what the setup leaves unmachined.
      metadata: {
        ...(setup.direction ? { direction: setup.direction } : {}),
        ...(setup.unmachined !== undefined && setup.unmachined.length > 0
          ? { unmachined: setup.unmachined }
          : {}),
      },
    })

    for (const [position, action] of setup.actions.entries()) {
      lines.push({
        sourceKey: actionKey(setup.idx, action.idx),
        type: 'action',
        enabled: true,
        name: operationName(action),
        durationSeconds: billedSeconds(
          setup.actions,
          position,
          toolChangeIn(setup.idx),
          settings.feedOverride,
          estimate.dfmAdjustments,
          carriedInto(setup.idx),
        ),
        quantity: 1,
        ratePerHour: settings.ratePerHour,
        unitPrice: null,
        valueMode: 'duration',
        totalScope: 'perPart',
        sortOrder: 10 + setup.idx * 100 + position + 1,
        parentSourceKey: setupKey(setup.idx),
        metadata: {
          // The Engine's id for this action, so selecting its row can fetch the toolpath to draw.
          actionId: action.actionId,
          // 1-based place in the plan, for the details panel's "Setup N · Operation M" heading.
          setupNumber: setup.idx + 1,
          operationNumber: position + 1,
          // Whether this operation swaps the tool in the spindle — what the panel says out loud.
          toolChange: changesTool(setup.actions, position, carriedInto(setup.idx)),
          toolName: action.toolName,
          // The tool's number in this plan — `@st-01`, `@lt-01`, `T9` — the Tool column's lead.
          toolNumber: toolNumbers.get(toolKeyOf(action)) ?? null,
          // The full synthesized tool, resolved from the deduped dictionary by the action's key —
          // what the details panel shows. Null when the baseline predates tool capture, or the key
          // no longer resolves; the panel then degrades to the name.
          tool: action.toolKey ? (estimate.tools?.[action.toolKey] ?? null) : null,
          // What the action runs at — spindle, feed, steps — shown beside the tool. Null on a
          // baseline from before the Engine served feeds & speeds; the panel omits the section.
          feedSpeed: action.feedSpeed ?? null,
          planCase: planCaseOf(action),
          // The raw cut time, apart from the billed duration on the row (which folds in the tool
          // change) — the panel shows the change on its own line.
          machiningTime: action.machiningTime,
          // What the shop's DFM rules did to its time, for the row's chip. Absent when nothing.
          ...(estimate.dfmAdjustments?.[action.actionId]
            ? { dfmAdjustment: estimate.dfmAdjustments[action.actionId] }
            : {}),
          cuttingLength: action.cuttingLength ?? null,
          pathLength: action.pathLength ?? null,
          // The features this action machines, which is what selecting its row highlights on the
          // model. Empty for whole-part roughing and facing, which machine no named feature.
          featureTags: action.featureTags ?? [],
          // A time the runner could not calculate is the planner's guess; the table says so.
          calculated: typeof action.machiningTime === 'number',
        },
      })
    }
  }

  // One charge per hold: the fixture, the tool changes, the first-article check — once for an
  // indexed setup however many tilts it turns the part to. Priced from settings rather than from
  // the analysis, which knows nothing about what a shop charges.
  for (const hold of holds) {
    const [first] = hold.setupIdxs
    // A hold of no setups has nothing to charge for.
    if (first === undefined) {
      continue
    }
    lines.push({
      sourceKey: `setup-charge:${first}`,
      type: 'setup',
      enabled: true,
      name: hold.name,
      durationSeconds: null,
      quantity: 1,
      ratePerHour: null,
      unitPrice: settings.setupChargePerSetup,
      valueMode: 'price',
      totalScope: 'quote',
      sortOrder: 2000 + first + 1,
      parentSourceKey: SETUP_CHARGES_KEY,
      // The same setup as the row up in Machining Time — two rows about one fixturing, because a
      // shop bills the time and the setup separately. Named here so the model can answer for this
      // row the way it answers for that one: `Setup 2` means the same part held the same way
      // whichever of the two a person clicks.
      metadata: { standsFor: hold.setupIdxs.length > 1 ? holdKey(first) : setupKey(first) },
    })
  }

  /*
    The stock for the job: kilograms of material at the material's price per kilogram.

    Weighed the way the Toolpath frontend weighs it — the volume of the block the part comes out
    of, times the material's density — because a shop buys metal by the kilogram and quotes from an
    invoice that is priced that way. The block is the stock the Engine reports, which is what the
    kernel squared around the part in the direction the job cuts first; a plan too old to carry one
    falls back to the part's own bounding box, which under-weighs it by the allowance.

    Both halves come from something already on screen — the price and density from the profiles, the
    size from the part and the quantity from the input above the table — so the line is right
    without anybody completing it, and it follows the quantity as that changes.

    Quote-scoped rather than per-part *because* its quantity is the whole run's weight. A per-part
    line is multiplied by the quantity when the totals are extended, which here would square it.
  */
  const block = stockSize(estimate, sizeMm, body)
  const shape = body ? 'box' : (resolvedStock(estimate.stock)?.shape ?? 'box')
  const stockKg = round(stockWeightKg(block, settings.materialDensity, shape) * quantity, 3)
  if (settings.materialPricePerKg > 0 && stockKg > 0) {
    lines.push({
      sourceKey: MATERIAL_STOCK_KEY,
      type: 'material',
      enabled: true,
      name: settings.materialName ?? 'Material',
      durationSeconds: null,
      quantity: stockKg,
      ratePerHour: null,
      unitPrice: settings.materialPricePerKg,
      valueMode: 'weight',
      totalScope: 'quote',
      sortOrder: 1001,
      parentSourceKey: MATERIALS_KEY,
      // The raw block (mm) the charge was weighed from; the table formats it to the reader's
      // units. A note about the material, not part of its name.
      metadata: { stockSize: block, ...(shape === 'cylinder' ? { stockShape: shape } : {}) },
    })
  }

  // The part's NRE: charged once however many are made, so scoped to the quote (D-4). Omitted at
  // zero rather than shown as a nil line, since a group with no charge in it is the ordinary case.
  if (settings.nre > 0) {
    lines.push({
      sourceKey: NRE_KEY,
      type: 'generic',
      enabled: true,
      name: 'NRE',
      durationSeconds: null,
      quantity: 1,
      ratePerHour: null,
      unitPrice: settings.nre,
      valueMode: 'price',
      totalScope: 'quote',
      sortOrder: 3001,
      parentSourceKey: OTHER_KEY,
    })
  }

  for (const [index, item] of (settings.defaultLineItems ?? []).entries()) {
    lines.push({
      sourceKey: profileLineKey(item.id),
      type: 'generic',
      enabled: true,
      name: item.name,
      durationSeconds: null,
      quantity: 1,
      ratePerHour: null,
      unitPrice: item.amount,
      valueMode: 'price',
      totalScope: 'perPart',
      sortOrder: 3002 + index,
      parentSourceKey: OTHER_KEY,
    })
  }

  return lines
}
