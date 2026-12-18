import {
  MILLING_RULES,
  featureIs,
  featureMeasure as packageFeatureMeasure,
  type DfmFeature,
  type FeatureSheet,
} from '@toolpath/dfm/model'
import {
  NOT_MACHINED_ID,
  OPERATION_RULES,
  breaks,
  compareColors,
  metricInfo,
  overshoot,
  ruleFields,
  ruleWords,
  toolIsSubject,
  type RuleMetric,
} from '@toolpath/rules'
import type {
  PartEstimateResponse,
  PlanAction,
  PlanSetup,
  SyntheticTool,
} from '../estimate/adapter'
import { operationName, planCaseOf } from '../estimate/adapter'
import { rulesUnits, vocabularyFor, type DfmRuleRef, type DfmTarget } from './dfm-rule-sets'
import {
  featureRow,
  featureTypeLabel,
  tagKey,
  trimmedByTag,
  trimmedOrigin,
  type NotMachinedFeature,
  type NotMachinedWhy,
  type PlanDirection,
  type PlanPart,
} from '@toolpath/plan'
import type { Units } from '@toolpath/quoting/units'
import type { NotMachinedReason } from '../plan/plan-words'

/*
  DFM flags: what a part breaks of its shop's rules, worked out by the server from Toolpath's times
  and the part's feature datasheets whenever the part is priced, and stored with its estimate. Every
  page reads the stored flags; none works them out again.
*/

/** A feature as the DFM rules read it: which it is, what kind, and the way it is machined. */
export interface GeometryFeature {
  tag: string
  /** Toolpath's id for it, which its datasheet is asked for by. Absent on geometry kept before. */
  featureId?: string
  featureType: string
  machiningDirection: PlanDirection
  /** The faces it covers, as region indices. Absent on geometry kept before they were. */
  regionIdxs?: Array<number>
}

/** One face of the part, as its report has it: what coverage is measured in. */
export interface GeometryRegion {
  idx: number
  /** mm². */
  area: number
  shapeKind: string
}

/**
 * A part's features and their datasheets (feature tag, lower-cased → sheet), and its faces. The DFM
 * rules read a handful of each sheet's figures; the plan page's feature details read the rest.
 */
export interface FeatureGeometry {
  /** A kept copy's version (`GEOMETRY_VERSION`, `server/lib/part-dfm.ts`). Absent on older ones. */
  version?: number
  features: Array<GeometryFeature>
  /**
   * The features of its tilt directions, apart from `features`: no rule, count or coverage reads
   * them, only one's details. Absent on geometry kept before they were.
   */
  tiltFeatures?: Array<GeometryFeature>
  /**
   * Each feature's sheet: the report's features', then those Toolpath measured of features the
   * report does not list, a plan's stated and trimmed ones, read as a check needs them.
   */
  sheets: Record<string, FeatureSheet>
  /**
   * What Toolpath measured of features the report does not list, by lower-cased tag, as sent: what
   * one's details read once Toolpath drops the part. Server-side only. Absent on older copies.
   */
  datasheets?: Record<string, unknown>
  /**
   * The tags Toolpath was asked of for the plan `planId` and had no datasheet for, so not asked
   * again for that plan. Absent where none were.
   */
  noSheet?: { planId: string; tags: Array<string> }
  /** Every face of the part. Absent on geometry kept before faces were. */
  regions?: Array<GeometryRegion>
  /**
   * The report it was read from. A part analyzed from more directions has a newer report with more
   * features; absent on geometry kept before this was recorded.
   */
  reportId?: string
  /**
   * The region space the report's indices are in (`preparationId`, Engine API 1.41): null for a
   * report made before; absent on geometry kept before this was recorded.
   */
  preparationId?: string | null
  /**
   * How many directions analyses had ended for the part when this was read; absent on older
   * copies, which read as 0.
   */
  directionsVersion?: number
}

/**
 * How much of the part's surface the priced plan machines: its faces, the surface's area and what
 * of it is cut (mm²), and the faces left uncut (region indices) — what the viewer paints red. A face
 * marked done counts as cut.
 */
export interface PartCoverage {
  faces: number
  total: number
  cut: number
  gaps: Array<number>
  /** What nothing machines, gathered under features (`groupFaces`): what every page lists. */
  notMachined?: Array<NotMachinedFeature>
  /** What a pass roughs but none finishes: machined, so not in `gaps`, but owed a finish. */
  notFinished?: Array<NotMachinedFeature>
}

/** One rule a feature, tool or operation broke, with the figure that broke it. */
export interface DfmHit {
  rule: DfmRuleRef
  /** The rule's metric key — {@link UNMACHINED_METRIC} for a feature nothing machines. */
  metric: string
  /** What was measured, canonical. */
  value: number
  /** How far past the line: 1 at it, 2 twice past it. Only for wording the furthest hit. */
  over: number
  /** For an L/D: against a drill's bore rather than the widest cutter. */
  drilling?: boolean
  /** For a tool made past the crib (`outsideCrib`): the kernel's reasons none of the libraries' tools fit. */
  reasons?: Array<string>
}

/** A feature, a tool or an operation that broke at least one rule. */
export interface DfmFlag {
  /** Unique in the list: the feature's tag, `tool:` and the tool's name, or `op:` and an action id. */
  key: string
  target: DfmTarget
  /** What the row is called: `Through hole`, the tool's name, or the pass. */
  label: string
  /** A feature's own tag. */
  tag?: string
  /** The features to pick out on the model: the feature, or everything the tool or pass cuts. */
  tags: Array<string>
  /** Its worst hit's rule's palette colour: rank-1 red for what nothing machines. */
  color: string
  /** Worst first (see {@link worse}), then in the rules' order; one per rule broken (a rule in two sets once). */
  hits: Array<DfmHit>
  /** Nothing in Toolpath's plan machines it — shown whatever the rules say, first. */
  unmachined?: true
  /** For an operation's flag: the Engine's id for the action. */
  actionId?: string
  /** For a tool's flag: what a machinist calls it, as the label is only the tool's key. */
  tool?: { kind: string; diameter: number }
}

/** A part's flags as stored with its estimate, and the rules they were found with. */
export interface PartDfm {
  /** A fingerprint of the rules checked: when the part's rules no longer give it, they changed. */
  rulesKey: string
  checkedAt: string
  /** Whether the feature datasheets were read: without them only times and tools are checked. */
  geometry: boolean
  /** How many rules, from how many sets, it was checked against. Absent on flags found before. */
  checked?: { rules: number; sets: number }
  flags: Array<DfmFlag>
  /** How much of the surface the plan machines; absent where the part's faces could not be read. */
  coverage?: PartCoverage
  /**
   * Found before the part's latest times landed, and kept because those times could not be checked
   * (the datasheets could not be read, D-31): stale whatever the rules, until it is checked again.
   */
  timesChanged?: true
}

/** What a list shows of a part's flags. */
export interface DfmSummary {
  /** Features nothing in the plan machines. */
  unmachined: number
  /** The other flags, counted by their worst rule's colour, worst first. */
  byColor: Array<DfmColorCount>
  /** The rules the part would be checked against now are not the ones it was. */
  stale: boolean
  /** The share of the surface the plan machines, 0 to 1, or null where it is not known. */
  machined: number | null
  /** How many faces nothing machines. */
  unmachinedFaces: number
  /** Each rule the part breaks, with how many of its features, tools and operations break it. */
  rules: Array<DfmRuleCount>
}

/** How many flags a colour leads. */
export interface DfmColorCount {
  /** A palette id. */
  color: string
  count: number
}

/** A rule a part breaks, and on how many things: one per flagged feature, tool or operation. */
export interface DfmRuleCount {
  rule: DfmRuleRef
  count: number
}

const machinedPercent = (share: number, gaps: number): number =>
  gaps > 0 ? Math.min(99, Math.floor(share * 100)) : 100

/**
 * `92% machined`: the share as a whole percent, rounded down and never 100 while any face is left,
 * so a part with a sliver uncut still says it is short.
 */
export const machinedLabel = (share: number, gaps: number): string =>
  `${machinedPercent(share, gaps)}% machined`

/** `8% not machined`: the rest of {@link machinedLabel}'s share, so the two always add to 100. */
export const notMachinedLabel = (share: number, gaps: number): string =>
  `${100 - machinedPercent(share, gaps)}% not machined`

/** The share of the surface the plan machines, 0 to 1, or null for a part of no surface. */
export const machinedShare = (coverage: PartCoverage): number | null =>
  coverage.total > 0 ? coverage.cut / coverage.total : null

/** Not a rule a shop sets but one every part is held to: a feature nothing machines. */
export const UNMACHINED_METRIC: RuleMetric = {
  key: 'unmachined',
  label: 'not machined',
  group: 'Built in',
  quantity: 'flag',
  op: 'gte',
  start: { mm: 0, inch: 0 },
  hint: 'No pass in Toolpath’s plan machines it',
}

const UNMACHINED_RULE: DfmRuleRef = {
  setId: 'builtin',
  id: 'unmachined',
  enabled: true,
  target: 'feature',
  subject: 'any',
  metric: UNMACHINED_METRIC.key,
  op: 'gte',
  value: 0,
  // Rank 1, told apart from a rule of that colour by its own line and its octagon.
  color: NOT_MACHINED_ID,
  note: 'No pass in Toolpath’s plan machines it, so the time and the price leave it out.',
  materialIds: [],
}

/** How far past an unmachined feature is: past everything, and finite, so it survives JSON. */
const UNMACHINED_OVER = 1e9

/** The tool measure of a tool the plan made past the part's crib (Engine API 1.21, `outsideCrib`). */
export const OUTSIDE_CRIB_METRIC = 'outsideCrib'

/** Whether a hit is of a rule about tools made past the crib, which names the libraries' reasons. */
export const isOutsideCrib = (hit: Pick<DfmHit, 'rule' | 'metric'>): boolean =>
  hit.metric === OUTSIDE_CRIB_METRIC && hit.rule.target === 'tool'

/** Each kernel `Rejection` as the reason a quoter reads, and in a few words. */
const REJECTIONS: Record<string, { long: string; short: string }> = {
  LengthOverDiameterTooHigh: {
    long: 'needs a longer reach (L/D) than your libraries allow',
    short: 'L/D over library',
  },
  StickoutTooLong: {
    long: 'needs more stickout than your libraries allow',
    short: 'stickout over library',
  },
  FluteLengthTooLong: {
    long: 'needs longer flutes than your libraries allow',
    short: 'flute length over library',
  },
  DiameterTooSmall: {
    long: 'needs a smaller tool than your libraries make',
    short: 'diameter under library',
  },
  DiameterTooLarge: {
    long: 'needs a larger tool than your libraries make',
    short: 'diameter over library',
  },
  ToolTypeExcluded: {
    long: 'needs a kind of tool your libraries don’t list',
    short: 'tool type not in library',
  },
  CannotSynthesizeDrill: {
    long: 'no drill in your libraries’ sizes fits',
    short: 'no library drill fits',
  },
  ThreadNotOnGrid: {
    long: 'its thread isn’t a size your taps come in',
    short: 'thread not in tap sizes',
  },
  ClearanceAtSharpCorner: {
    long: 'a sharp corner leaves no room for your libraries’ tools',
    short: 'sharp corner too tight',
  },
  ShankDiameterTooSmall: {
    long: 'needs a slimmer neck than your libraries make',
    short: 'neck too slim for library',
  },
  UndercutTooDeep: {
    long: 'its undercut is deeper than your libraries’ cutters reach',
    short: 'undercut too deep for library',
  },
}

/**
 * Why a tool is outside the libraries: the kernel's reasons, each once, as phrases (`needs a longer
 * reach (L/D) than your libraries allow`) or in a few words (`L/D over library`).
 */
const outsideLibrary = (reasons: ReadonlyArray<string>, form: 'long' | 'short'): Array<string> =>
  reasons.length === 0
    ? [form === 'long' ? 'no tool in your libraries fits it' : 'no library tool fits']
    : [
        ...new Set(
          reasons.map(
            (reason) =>
              REJECTIONS[reason]?.[form] ??
              reason.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase(),
          ),
        ),
      ]

export const outsideLibraryShort = (reasons: ReadonlyArray<string>): string =>
  outsideLibrary(reasons, 'short').join(' · ')

/** The kernel's rejection codes as the phrases a quoter reads, each once: `outsideLibrary`'s long form. */
export const rejectionPhrases = (reasons: ReadonlyArray<string>): Array<string> =>
  reasons.length === 0 ? [] : outsideLibrary(reasons, 'long')

/**
 * The one reason a list leads with (see {@link NotMachinedReason}): for a feature no pass cuts, what
 * its own flag says of the tool or the corner, as the more telling, else what the plan did with it.
 * One roughed but not finished, or a face no feature includes, is that whatever its flags say.
 */
export const reasonOf = (
  why: NotMachinedWhy,
  flag: Pick<DfmFlag, 'hits'> | undefined,
): NotMachinedReason => {
  if (why.kind === 'notFinished' || why.kind === 'noFeature') {
    return why.kind
  }
  if (flag?.hits.some(isOutsideCrib)) {
    return 'library'
  }
  if (flag?.hits.some((hit) => hit.metric === 'sharpCorner')) {
    return 'sharpCorner'
  }
  return why.kind
}

/** A hit's metric, for saying it: the rule's own, or not machined's. */
export const hitMetric = (hit: Pick<DfmHit, 'rule' | 'metric'>): RuleMetric | undefined =>
  hit.metric === UNMACHINED_METRIC.key
    ? UNMACHINED_METRIC
    : metricInfo(hit.metric, vocabularyFor(hit.rule.target))

/* ---------- What the plan does ---------- */

/** A pass as the rules read it, with what it cuts and the tool it runs. */
interface Pass {
  action: PlanAction
  label: string
  tags: Array<string>
  tool: SyntheticTool | undefined
  family: string
  /** Its setup's tool direction, where the server merged it in. */
  direction?: { x: number; y: number; z: number }
}

/**
 * The report's features as DFM reads a tag (`featureRow`): its type, and its label, which is the
 * kind alone, as a flag names a feature (`featureName`).
 */
const dfmPartOf = (
  geometry: Pick<FeatureGeometry, 'features'> | null,
): Pick<PlanPart, 'featureLabel' | 'featureType'> => {
  const types = new Map(
    (geometry?.features ?? []).map((feature) => [tagKey(feature.tag), feature.featureType]),
  )
  return {
    featureType: (tag) => types.get(tagKey(tag)),
    featureLabel: (tag) => {
      const type = types.get(tagKey(tag))
      return type ? featureTypeLabel(type) : 'Feature'
    },
  }
}

/**
 * The feature whose rules and geometry a tag is measured by. A trimmed feature (`trimmedFeatures`)
 * that Toolpath measured has a sheet of its own, and is itself. Else it is measured by the report
 * feature it borrows from (`trimmedOrigin`); where the trimming changed its type, or the report
 * lacks that feature, by itself, as its own type with no datasheet; and one cut from no single
 * feature is null, which no feature rule reads. Any other tag — one the report lists too — is
 * itself. Only the rules are read so: the flag, its tags and its time stay the trimmed feature's own.
 */
export const rulesTagOf = (
  times: Pick<PartEstimateResponse, 'trimmedFeatures'>,
  geometry: (Pick<FeatureGeometry, 'features'> & Partial<Pick<FeatureGeometry, 'sheets'>>) | null,
): ((tag: string) => string | null) => {
  const part = dfmPartOf(geometry)
  const trimmed = trimmedByTag(times, part)
  return (tag) => {
    const feature = trimmed.get(tagKey(tag))
    if (!feature || geometry?.sheets?.[tagKey(tag)]) {
      return tag
    }
    if (feature.fromFeatureTag === null) {
      return null
    }
    return trimmedOrigin(feature, (each) => part.featureType?.(each)) ?? tag
  }
}

/**
 * The plan's setups, or none: the server reads stored times as this type without checking them,
 * so an old payload can come without any.
 */
export const setupsOf = (times: { setups?: Array<PlanSetup> | undefined }): Array<PlanSetup> =>
  times.setups ?? []

/** Every pass in the plan, in order, each named as the Estimate names its setup and operation. */
const passesOf = (times: PartEstimateResponse): Array<Pass> =>
  [...setupsOf(times)]
    .sort((a, b) => a.idx - b.idx)
    .flatMap((setup, setupIndex) =>
      setup.actions.map((action, actionIndex) => {
        const tool = action.toolKey ? times.tools?.[action.toolKey] : undefined
        return {
          action,
          label: `Setup ${setupIndex + 1} · Op ${actionIndex + 1} — ${operationName(action)}`,
          tags: [...new Set(action.featureTags ?? [])],
          tool,
          family: toolFamilyOf(tool?.kind ?? action.toolName),
          ...(setup.direction ? { direction: setup.direction } : {}),
        }
      }),
    )

/**
 * Feature tag, lower-cased → seconds spent cutting it: each pass's time shared evenly among the
 * features it machines. Even is a guess: Toolpath times a pass, not a feature.
 */
const featureSeconds = (passes: ReadonlyArray<Pass>): Map<string, number> => {
  const seconds = new Map<string, number>()
  for (const { action, tags } of passes) {
    const keys = new Set(tags.map((tag) => tag.toLowerCase()))
    if (keys.size === 0 || action.machiningTime === null) {
      continue
    }
    for (const key of keys) {
      seconds.set(key, (seconds.get(key) ?? 0) + action.machiningTime / keys.size)
    }
  }
  return seconds
}

/** One tool as the plan runs it: what the plan says of it, its time, and everything it cuts. */
interface ToolUse {
  name: string
  family: string
  /** What the plan says of the tool; absent where it carried none. */
  spec?: SyntheticTool
  /** How many passes run it. */
  passes: number
  seconds: number
  tags: Array<string>
}

const toolUses = (passes: ReadonlyArray<Pass>): Array<ToolUse> => {
  const uses = new Map<string, ToolUse>()
  for (const { action, tool, family, tags } of passes) {
    const use = uses.get(action.toolName) ?? {
      name: action.toolName,
      family,
      ...(tool ? { spec: tool } : {}),
      passes: 0,
      seconds: 0,
      tags: [],
    }
    use.passes += 1
    use.seconds += action.machiningTime ?? 0
    use.tags.push(...tags.filter((tag) => !use.tags.includes(tag)))
    uses.set(action.toolName, use)
  }
  return [...uses.values()]
}

/** The features each setup leaves unmachined, every setup's once, as the plan spells them. */
export const unmachinedTags = (times: PartEstimateResponse): Array<string> => {
  const seen = new Map<string, string>()
  for (const tag of setupsOf(times).flatMap((setup) => setup.unmachined ?? [])) {
    seen.set(tag.toLowerCase(), seen.get(tag.toLowerCase()) ?? tag)
  }
  return [...seen.values()]
}

/* ---------- Plan words ---------- */

/** The kinds of operation a pass is, by its name and its tool: `roughing`, `drilling`… */
export const operationKinds = (name: string, toolFamily?: string): Set<string> => {
  const n = name.toLowerCase()
  const kinds = new Set<string>()
  if (/rough/.test(n)) {
    kinds.add('roughing')
  }
  if (/fac(e|ing)/.test(n) || toolFamily === 'faceMill') {
    kinds.add('facing')
  }
  if (/thread|tap/.test(n) || toolFamily === 'tap') {
    kinds.add('threading')
  } else if (/drill|peck|bore/.test(n) || toolFamily === 'drill') {
    kinds.add('drilling')
  }
  if (/chamfer/.test(n) || toolFamily === 'chamfer') {
    kinds.add('chamfering')
  }
  if (/finish/.test(n) || !kinds.has('roughing')) {
    kinds.add('finishing')
  }
  return kinds
}

/** A tool-head kind (`FlatEndmill`, `DrillBit`) as the family tool rules name: `flatEndmill`, `drill`. */
export const toolFamilyOf = (kind: string): string => {
  const k = kind.toLowerCase()
  if (k.includes('face')) {
    return 'faceMill'
  }
  if (k.includes('ball')) {
    return 'ballEndmill'
  }
  if (k.includes('radius') || k.includes('bull')) {
    return 'bullNose'
  }
  if (k.includes('cornerround')) {
    return 'cornerRounding'
  }
  if (k.includes('chamfer') || k.includes('countersink')) {
    return 'chamfer'
  }
  if (k.includes('tap') || k.includes('thread')) {
    return 'tap'
  }
  // Drilling (D-8): drills, reamers and boring drills; taps above. A counterbore mills its step.
  if (k.includes('drill') || k.includes('ream') || k.includes('boring')) {
    return 'drill'
  }
  if (k.includes('keyseat') || k.includes('slot')) {
    return 'keyseat'
  }
  return 'flatEndmill'
}

/**
 * A pass's intent as operation rules name it: what the plan says, a renamed one (`Rough3d`) read
 * as what replaced it.
 */
const intentOf = (action: PlanAction): string => {
  const intent = planCaseOf(action)
  return OPERATION_RULES.renamedSubjects?.[intent] ?? intent
}

/* ---------- Measuring ---------- */

/** A figure, or null where it is no number. */
const figure = (value: number | null | undefined): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null

/** A quotient, or null where either side is missing or it would divide by nothing. */
const over = (top: number | null | undefined, bottom: number | null | undefined): number | null => {
  const dividend = figure(top)
  const divisor = figure(bottom)
  return dividend !== null && divisor !== null && divisor !== 0 ? dividend / divisor : null
}

/**
 * A feature's figure for a metric, or null where its sheet (or the times) do not say: the
 * package's measure, but cutting time from the plan, and a thread's pitch from the sheet, as the raw
 * datasheets the package reads it from are not kept.
 */
const featureMeasure = (
  key: string,
  features: ReadonlyArray<DfmFeature>,
  feature: DfmFeature,
  sheets: FeatureGeometry['sheets'],
  regionAreas: ReadonlyMap<number, number>,
  seconds: number | undefined,
): { value: number; drilling?: boolean } | null => {
  if (key === 'cutTime') {
    return seconds === undefined ? null : { value: seconds }
  }
  if (key === 'threadPitch') {
    const threading = sheets[feature.tag.toLowerCase()]?.threading
    return threading ? { value: threading.threadPitch } : null
  }
  const metric = metricInfo(key, MILLING_RULES)
  return metric
    ? packageFeatureMeasure(metric, features, feature, { sheets, datasheets: {}, regionAreas })
    : null
}

/** A tool's figure for a measure of `TOOL_RULES`, or null where the plan says nothing of it. */
const toolMeasure = (
  key: string,
  tool: ToolUse,
): { value: number; reasons?: Array<string> } | null => {
  const spec = tool.spec
  const value = ((): number | null => {
    switch (key) {
      case 'diameter':
        return figure(spec?.diameter)
      case 'fluteLength':
        return figure(spec?.fluteLength)
      case 'fluteCount':
        return figure(spec?.fluteCount)
      case 'cornerRadius':
        return figure(spec?.cornerRadius)
      case 'roundingRadius':
        return figure(spec?.roundingRadius)
      case 'tipAngle':
        return figure(spec?.tipAngleDeg)
      case 'threadPitch':
        return figure(spec?.threadPitch)
      case 'undercutReach':
        return figure(spec?.undercutReach)
      case 'ld':
        return over(spec?.stickout, spec?.diameter)
      case 'stickout':
        return figure(spec?.stickout)
      case OUTSIDE_CRIB_METRIC:
        return spec ? (spec.outsideCrib ? 1 : 0) : null
      case 'fromLibrary':
        return spec ? (spec.library ? 1 : 0) : null
      case 'passes':
        return tool.passes
      case 'cutTime':
        return tool.seconds
      default:
        return null
    }
  })()
  if (value === null) {
    return null
  }
  return key === OUTSIDE_CRIB_METRIC && spec?.outsideCrib
    ? { value, reasons: spec.outsideCrib.reasons }
    : { value }
}

const TILT = 1e-6

/** An operation's figure for a measure of `OPERATION_RULES`, or null where the plan says nothing of it. */
const operationMeasure = (key: string, pass: Pass): number | null => {
  const { action, tool, direction } = pass
  const feed = action.feedSpeed
  switch (key) {
    case 'cutTime':
      return figure(action.machiningTime)
    case 'pathLength':
      return figure(action.pathLength)
    case 'cuttingLength':
      return figure(action.cuttingLength)
    case 'airLength': {
      const path = figure(action.pathLength)
      const cutting = figure(action.cuttingLength)
      return path === null || cutting === null ? null : path - cutting
    }
    case 'feedRate':
      return figure(feed?.cuttingFeedRate)
    case 'spindleSpeed':
      return figure(feed?.spindleSpeed)
    case 'stepdown':
      return figure(feed?.stepdown)
    case 'stepover':
      return figure(feed?.stepover)
    case 'stepdownPercent': {
      const share = over(feed?.stepdown, tool?.diameter)
      return share === null ? null : share * 100
    }
    case 'stepoverPercent': {
      const share = over(feed?.stepover, tool?.diameter)
      return share === null ? null : share * 100
    }
    case 'chipLoad': {
      const speed = figure(feed?.spindleSpeed)
      const flutes = figure(tool?.fluteCount)
      const turns = speed !== null && flutes !== null ? speed * flutes : null
      return over(feed?.cuttingFeedRate, turns)
    }
    case 'surfaceSpeed': {
      // m/min: π × diameter (mm) × rev/min, over a thousand.
      const diameter = figure(tool?.diameter)
      const speed = figure(feed?.spindleSpeed)
      return diameter !== null && speed !== null ? (Math.PI * diameter * speed) / 1000 : null
    }
    case 'featureCount':
      // Whole-part roughing and facing name none: no count to hold it to.
      return pass.tags.length > 0 ? pass.tags.length : null
    case 'tilted':
      return direction
        ? [direction.x, direction.y, direction.z].filter((each) => Math.abs(each) > TILT).length > 1
          ? 1
          : 0
        : null
    default:
      return null
  }
}

/* ---------- Flagging ---------- */

/** A feature's cutting time as a figure, where the metric is cutting time and the plan times it. */
const cutTimeOf = (metric: string, seconds: number | undefined): { value: number } | null =>
  metric === 'cutTime' && seconds !== undefined ? { value: seconds } : null

/**
 * Worse first: what nothing machines, then the rule's colour by its rank. Equal otherwise, so a
 * stable sort keeps the rules' own order.
 */
export const worse = (
  a: Pick<DfmHit, 'rule' | 'metric'>,
  b: Pick<DfmHit, 'rule' | 'metric'>,
): number => {
  const unmachined =
    Number(b.metric === UNMACHINED_METRIC.key) - Number(a.metric === UNMACHINED_METRIC.key)
  return unmachined !== 0 ? unmachined : compareColors(a.rule.color, b.rule.color)
}

/** What a rule says, whichever set holds it: its own fields bar its id. */
const ruleSays = (rule: DfmRuleRef): string => JSON.stringify({ ...ruleFields(rule), id: null })

/**
 * One hit per rule broken, as the hits come: two sets' copies of one rule say the same thing, so
 * they are one line.
 */
const oneEachRule = (hits: ReadonlyArray<DfmHit>): Array<DfmHit> => {
  const kept = new Map<string, DfmHit>()
  for (const hit of hits) {
    const says = ruleSays(hit.rule)
    if (!kept.has(says)) {
      kept.set(says, hit)
    }
  }
  return [...kept.values()]
}

/**
 * A subject's flag: each rule it breaks, worst first and then in the rules' order; its colour is
 * the worst rule's.
 */
const flagOf = (
  base: Omit<DfmFlag, 'hits' | 'color'>,
  hits: ReadonlyArray<DfmHit>,
  everyRule: boolean,
): DfmFlag | null => {
  if (hits.length === 0) {
    return null
  }
  const sorted = [...hits].sort(worse)
  const kept = everyRule ? sorted : oneEachRule(sorted)
  return {
    ...base,
    hits: kept,
    color: kept[0]!.rule.color,
    ...(kept.some((hit) => hit.metric === UNMACHINED_METRIC.key)
      ? { unmachined: true as const }
      : {}),
  }
}

/** Each hit of these rules, of this target, on one subject: in the rules' order. */
const hitsOf = (
  rules: ReadonlyArray<DfmRuleRef>,
  target: DfmTarget,
  applies: (rule: DfmRuleRef) => boolean,
  measure: (
    metric: string,
  ) => { value: number; drilling?: boolean; reasons?: Array<string> } | null,
): Array<DfmHit> =>
  rules.flatMap((rule): Array<DfmHit> => {
    const info = rule.target === target ? metricInfo(rule.metric, vocabularyFor(target)) : undefined
    const measured = info && applies(rule) ? measure(rule.metric) : null
    if (!info || !measured || !breaks(rule, info, measured.value)) {
      return []
    }
    return [
      {
        rule,
        metric: rule.metric,
        value: measured.value,
        over: overshoot(rule, info, measured.value) ?? 1,
        ...(measured.drilling !== undefined ? { drilling: measured.drilling } : {}),
        ...(measured.reasons ? { reasons: measured.reasons } : {}),
      },
    ]
  })

/**
 * The features, tools and passes worth a look before quoting: every feature nothing machines,
 * whatever the rules, and whatever breaks one of the part's rules. Worst first: not machined, then
 * by the colour of each flag's worst rule, then in the rules' order.
 *
 * "Planned" is Toolpath's plan: the features its passes cut, which on a stated plan are the ones
 * the plan states. A deep feature nobody machines is not a cost on this quote, so it is flagged as
 * unmachined, not measured. Without the datasheets only what the times say is checked: cutting
 * time on any feature, and every tool and pass rule.
 */
export const dfmFlags = (
  times: PartEstimateResponse,
  geometry: FeatureGeometry | null,
  rules: ReadonlyArray<DfmRuleRef>,
  {
    everyRule = false,
    notMachined,
  }: {
    /**
     * Every set's copy of a rule the subject breaks, not one line per rule — for time adjustments,
     * where a rule in each of two sets counts twice.
     */
    everyRule?: boolean
    /**
     * The features nothing machines, as coverage finds them (plan mode's Not machined): flagged as
     * not machined in place of the setups' own `unmachined` lists, which miss what no setup took on.
     */
    notMachined?: ReadonlyArray<string>
  } = {},
): Array<DfmFlag> => {
  const passes = passesOf(times)
  const tools = toolUses(passes)
  const seconds = featureSeconds(passes)
  // Lower-cased tag → the tool families that cut it, and the plan's own spelling of it.
  const families = new Map<string, Set<string>>()
  const spelled = new Map<string, string>()
  for (const { tags, family } of passes) {
    for (const tag of tags) {
      const key = tag.toLowerCase()
      families.set(key, (families.get(key) ?? new Set()).add(family))
      spelled.set(key, spelled.get(key) ?? tag)
    }
  }
  const uncut = new Map(
    (notMachined ?? unmachinedTags(times)).map((tag) => [tag.toLowerCase(), tag]),
  )
  const uncutHit: DfmHit = {
    rule: UNMACHINED_RULE,
    metric: UNMACHINED_METRIC.key,
    value: 1,
    over: UNMACHINED_OVER,
  }
  const flags: Array<DfmFlag> = []
  const pushFlag = (flag: DfmFlag | null) => flag && flags.push(flag)

  // Features: each planned one measured, each unmachined one flagged.
  const listed = new Map<string, GeometryFeature>(
    (geometry?.features ?? []).map((feature) => [feature.tag.toLowerCase(), feature]),
  )
  // The report's features as the package measures them: a feature's L/D reads its neighbours.
  const asDfmFeature = (feature: GeometryFeature): DfmFeature => ({
    tag: feature.tag,
    featureType: feature.featureType,
    machiningDirection: feature.machiningDirection,
    regionIdxs: feature.regionIdxs ?? [],
    number: 0,
  })
  const dfmFeatures = (geometry?.features ?? []).map(asDfmFeature)
  const regionAreas = new Map((geometry?.regions ?? []).map((region) => [region.idx, region.area]))
  const planned = new Set([...families.keys(), ...uncut.keys()])
  // A trimmed feature is flagged as itself, measured by the feature it borrows from (`rulesTagOf`),
  // and named as the Plan page's rows name it (`featureRow`), by kinds.
  const part = dfmPartOf(geometry)
  const trimmed = trimmedByTag(times, part)
  const rulesTag = rulesTagOf(times, geometry)
  for (const key of planned) {
    const cut = trimmed.get(key)
    const rulesKey = rulesTag(key)?.toLowerCase() ?? null
    // One measured as itself is read by its own type and direction.
    const feature =
      rulesKey === null
        ? undefined
        : (listed.get(rulesKey) ??
          (cut
            ? {
                tag: cut.featureTag,
                featureType: cut.featureType,
                machiningDirection: cut.machiningDirection,
                regionIdxs: cut.regionIdxs,
              }
            : undefined))
    const tag = (cut ? undefined : feature?.tag) ?? spelled.get(key) ?? uncut.get(key) ?? key
    const sheet = rulesKey === null ? undefined : geometry?.sheets[rulesKey]
    // One cut from no single feature has no feature's rules: only what nothing machines.
    const measured =
      families.has(key) && rulesKey !== null
        ? hitsOf(
            rules,
            'feature',
            (rule) =>
              feature
                ? featureIs(rule.subject, feature.featureType, sheet, families.get(key))
                : // Unlisted, a feature is known only by the tools that cut it.
                  ['any', 'milled', 'drilled'].includes(rule.subject) &&
                  featureIs(rule.subject, '', undefined, families.get(key)),
            (metric) =>
              feature && geometry
                ? featureMeasure(
                    metric,
                    dfmFeatures,
                    asDfmFeature(feature),
                    geometry.sheets,
                    regionAreas,
                    seconds.get(key),
                  )
                : cutTimeOf(metric, seconds.get(key)),
          )
        : []
    pushFlag(
      flagOf(
        {
          key: tag,
          target: 'feature',
          label: cut
            ? featureRow(part, trimmed, key).label
            : feature
              ? featureTypeLabel(feature.featureType)
              : 'Feature',
          tag,
          tags: [tag],
        },
        uncut.has(key) ? [uncutHit, ...measured] : measured,
        everyRule,
      ),
    )
  }

  // A tool's or a pass's features, as the feature flags spell them: the report's, where it lists
  // one and the plan did not trim it, so its flag finds them, folds into them and lights them.
  const asFeatures = (tags: ReadonlyArray<string>): Array<string> =>
    tags.map((tag) => {
      const key = tag.toLowerCase()
      return (trimmed.has(key) ? undefined : listed.get(key)?.tag) ?? tag
    })

  for (const tool of tools) {
    pushFlag(
      flagOf(
        {
          key: `tool:${tool.name}`,
          target: 'tool',
          label: tool.name,
          tags: asFeatures(tool.tags),
          ...(tool.spec ? { tool: { kind: tool.spec.kind, diameter: tool.spec.diameter } } : {}),
        },
        hitsOf(
          rules,
          'tool',
          (rule) => toolIsSubject(rule.subject, tool.family),
          (metric) => toolMeasure(metric, tool),
        ),
        everyRule,
      ),
    )
  }

  for (const pass of passes) {
    const { action, label, tags, family } = pass
    const kinds = operationKinds(planCaseOf(action), family)
    const intent = intentOf(action)
    const flag = flagOf(
      { key: `op:${action.actionId}`, target: 'operation', label, tags: asFeatures(tags) },
      hitsOf(
        rules,
        'operation',
        (rule) => rule.subject === 'any' || rule.subject === intent || kinds.has(rule.subject),
        (metric) => {
          const value = operationMeasure(metric, pass)
          return value === null ? null : { value }
        },
      ),
      everyRule,
    )
    pushFlag(flag && { ...flag, actionId: action.actionId })
  }

  // Within a colour, in the rules' order: the order the flag's worst rule has among them.
  const order = new Map(rules.map((rule, index) => [`${rule.setId}:${rule.id}`, index]))
  const orderOf = (hit: DfmHit): number => order.get(`${hit.rule.setId}:${hit.rule.id}`) ?? -1
  return flags.sort((a, b) => {
    const byColor = worse(a.hits[0]!, b.hits[0]!)
    return byColor !== 0 ? byColor : orderOf(a.hits[0]!) - orderOf(b.hits[0]!)
  })
}

/** A hit as a folded list reads it: a tool's hit on a feature names that tool's flag. */
export interface FoldedHit extends DfmHit {
  /** A tool's hit folded into a feature (`withToolsOnFeatures`): that tool's flag. */
  fromTool?: DfmFlag
}

/** A flag as a folded list reads it: its hits may name the tool they came from. Never stored. */
export interface FoldedFlag extends Omit<DfmFlag, 'hits'> {
  hits: Array<FoldedHit>
}

/**
 * The flags with each tool's folded into the features it cuts, where every one of them is flagged
 * already: a deep hole and the long drill that cuts it are one thing to look at, not two. A tool
 * that cuts anything unflagged keeps its own flag. Each folded hit names its tool; a feature keeps
 * the worse hit of each rule from each source, and the list is worst first again, as a folded-in
 * tool can make a feature worse.
 */
export const withToolsOnFeatures = (flags: ReadonlyArray<DfmFlag>): Array<FoldedFlag> => {
  const features = new Map(
    flags.flatMap((flag) =>
      flag.target === 'feature' && flag.tag ? [[flag.tag.toLowerCase(), flag] as const] : [],
    ),
  )
  const folded = flags.filter(
    (flag) =>
      flag.target === 'tool' &&
      flag.tags.length > 0 &&
      flag.tags.every((tag) => features.has(tag.toLowerCase())),
  )
  if (folded.length === 0) {
    return [...flags]
  }
  const extra = new Map<string, Array<FoldedHit>>()
  for (const tool of folded) {
    for (const tag of tool.tags) {
      const key = tag.toLowerCase()
      extra.set(key, [
        ...(extra.get(key) ?? []),
        ...tool.hits.map((hit) => ({ ...hit, fromTool: tool })),
      ])
    }
  }
  return flags
    .filter((flag) => !folded.includes(flag))
    .map((flag): FoldedFlag => {
      const more = flag.target === 'feature' && flag.tag ? extra.get(flag.tag.toLowerCase()) : null
      if (!more) {
        return flag
      }
      const kept = new Map<string, FoldedHit>()
      const all: Array<FoldedHit> = [...flag.hits, ...more]
      for (const hit of all.sort(worse)) {
        const key = `${hit.rule.setId}:${hit.rule.id}|${hit.metric}|${hit.fromTool?.key ?? ''}`
        if (!kept.has(key)) {
          kept.set(key, hit)
        }
      }
      const hits = [...kept.values()]
      return { ...flag, hits, color: hits[0]!.rule.color }
    })
    .sort((a, b) => worse(a.hits[0]!, b.hits[0]!))
}

/**
 * Hits gathered by the rule they break, a group per rule and kind of thing, worst first: what
 * nothing machines, then by the rule's colour, then in the order the hits name them, which is the
 * rules' own (see {@link dfmFlags}). What every per-rule summary of flags — a list row's badge, a
 * row of the Estimate table — is built from.
 */
export const byRule = <T extends { hit: DfmHit }>(items: ReadonlyArray<T>): Array<Array<T>> => {
  const groups = new Map<string, Array<T>>()
  for (const item of items) {
    const { rule, metric } = item.hit
    const key = `${rule.setId}:${rule.id}|${metric}|${rule.target}`
    groups.set(key, [...(groups.get(key) ?? []), item])
  }
  return [...groups.values()].sort((a, b) => worse(a[0]!.hit, b[0]!.hit))
}

/**
 * The rules a part's flags break, worst first (see {@link byRule}). A flag keeps one hit per rule
 * it breaks, so a feature counts once against each rule that stands on it.
 */
export const ruleCounts = (flags: ReadonlyArray<DfmFlag>): Array<DfmRuleCount> =>
  byRule(flags.flatMap((flag) => flag.hits.map((hit) => ({ hit })))).map((group) => {
    const { hit } = group[0]!
    return { rule: { ...hit.rule, metric: hit.metric }, count: group.length }
  })

/**
 * The features whose sharp inside corners the viewer draws: those a `sharpCorner` rule flags. The
 * rule reads `featureSheet(datasheet).sharpCorners` on the server, so these are the features the
 * README's recipe names, as far as the shop's rules ask for them; which corners matter is the
 * rules' call, not the viewer's. Read from the stored flags, which every page already has: the
 * browser never reads a datasheet itself. Each tag once, in the flags' order.
 */
export const sharpCornerFeatures = (flags: ReadonlyArray<DfmFlag>): Array<string> => [
  ...new Set(
    flags.flatMap((flag) =>
      flag.target === 'feature' && flag.tag && flag.hits.some((hit) => hit.metric === 'sharpCorner')
        ? [flag.tag]
        : [],
    ),
  ),
]

/**
 * A part's {@link sharpCornerFeatures}, or null where its check could not read the datasheets
 * (none yet, or only times and tools checked): nothing says whether its corners are sharp.
 */
export const partSharpCorners = (dfm: PartDfm | null | undefined): Array<string> | null =>
  dfm?.geometry ? sharpCornerFeatures(dfm.flags) : null

/**
 * What a list shows of stored flags, and whether the rules have moved on since. The totals count a
 * tool folded into the features it cuts once, with them (see {@link withToolsOnFeatures}); the
 * rules count every feature and tool that breaks each, as stored, so a folded tool still names its
 * own rule.
 */
export const dfmSummary = (dfm: PartDfm, currentKey: string): DfmSummary => {
  const flags = withToolsOnFeatures(dfm.flags)
  const counts = new Map<string, number>()
  for (const flag of flags) {
    if (!flag.unmachined) {
      counts.set(flag.color, (counts.get(flag.color) ?? 0) + 1)
    }
  }
  return {
    unmachined: flags.filter((flag) => flag.unmachined).length,
    byColor: [...counts]
      .map(([color, count]) => ({ color, count }))
      .sort((a, b) => compareColors(a.color, b.color)),
    stale: dfm.timesChanged === true || dfm.rulesKey !== currentKey,
    machined: dfm.coverage ? machinedShare(dfm.coverage) : null,
    unmachinedFaces: dfm.coverage?.gaps.length ?? 0,
    rules: ruleCounts(dfm.flags),
  }
}

/** A line of a DFM badge's hover: a rule, how many things break it, and its colour. */
export interface DfmBadgeLine {
  key: string
  /** The rule in words: its note, else its sentence, or not machined's own name. */
  rule: string
  /** What the count is a count of: `2 features`, `1 tool`. */
  count: string
  /** How many: what is said aloud before the rule. */
  total: number
  /** The rule's palette colour. */
  color: string
  /** The line of what nothing machines: an octagon, not a dot. */
  unmachined?: true
}

/** What a list row's DFM badge says: what nothing machines, a count per colour, and the rules. */
export interface DfmBadge {
  /** Features nothing machines, counted first. */
  unmachined: number
  /** The other flags, a count per colour, worst first. */
  colors: Array<DfmColorCount>
  lines: Array<DfmBadgeLine>
  /** All of it, for a screen reader: rule words and counts, worst first, never a colour's name. */
  label: string
  stale: boolean
}

const plural = (count: number, one: string, many: string): string =>
  `${count} ${count === 1 ? one : many}`

export const capital = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1)

/** How many of a kind of thing: `2 features`, `1 tool`. */
export const targetCount = (target: string, count: number): string =>
  target === 'tool'
    ? plural(count, 'tool', 'tools')
    : target === 'operation'
      ? plural(count, 'operation', 'operations')
      : plural(count, 'feature', 'features')

/** The rule a hit breaks, in words: its note, else its sentence (`Holes with L/D ≥ 5`), or `Not machined`. */
export const ruleName = (hit: Pick<DfmHit, 'rule' | 'metric'>, units: Units): string =>
  hit.metric === UNMACHINED_METRIC.key
    ? capital(UNMACHINED_METRIC.label)
    : ruleWords(hit.rule, rulesUnits(units), vocabularyFor(hit.rule.target))

/**
 * A part's DFM summary as a list row's badge shows it, or null when it breaks no rule: what nothing
 * machines first, then a count per colour, worst first. The hover lists each rule broken, worst
 * first, in its colour.
 */
export const dfmBadge = (summary: DfmSummary | null, units: Units): DfmBadge | null => {
  if (!summary || summary.rules.length === 0) {
    return null
  }
  const lines = summary.rules.map(({ rule, count }): DfmBadgeLine => ({
    key: `${rule.setId}:${rule.id}|${rule.metric}|${rule.target}`,
    rule: ruleName({ rule, metric: rule.metric }, units),
    count: targetCount(rule.target, count),
    total: count,
    color: rule.color,
    ...(rule.metric === UNMACHINED_METRIC.key ? { unmachined: true as const } : {}),
  }))
  return {
    unmachined: summary.unmachined,
    colors: summary.byColor,
    lines,
    label: `Rules: ${lines.map((line) => `${line.total} · ${line.rule}`).join('; ')}`,
    stale: summary.stale,
  }
}
