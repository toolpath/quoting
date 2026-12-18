import {
  featureTypeLabel,
  holeKindOf,
  type HoleThreadSize,
  type NotMachinedFeature,
  type NotMachinedWhy,
  type PlanIssue,
  type PlanIssueFeature,
} from '@toolpath/plan'
import { formatLength, type Units } from '@toolpath/quoting/units'
import { type DfmFlag, isOutsideCrib, outsideLibraryShort, reasonOf } from '../../common/dfm-flags'
import { featureProfile, type FeatureSheet } from '@toolpath/dfm/model'
import { holeName, holeShapeOf } from '../../common/hole-names'
import { directionName } from '../../plan/direction-name'
import { NOT_MACHINED_REASONS, type NotMachinedReason } from '../../plan/plan-words'

/**
 * Why Toolpath left a feature out of play (`PlanIssueFeature.cause`), as the reason the lists group
 * it by. Each is of a feature no setup was given. Codes may grow: one not here is left out of the
 * plan, said in its own words (`notMachinedDetail`).
 */
const CAUSE_REASONS: Partial<Record<string, NotMachinedReason>> = {
  ToolsRefused: 'library',
  Revoked: 'withPocket',
  RefusesEveryTool: 'noRoom',
  MeasurementFailed: 'unmeasured',
  Unmeasured: 'unmeasured',
}

/** A code in words: `FallbackNotNeeded` → `fallback not needed`. */
const codeWords = (code: string): string => code.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase()

/** The cause a list reads of a feature: a tool refused, as the more telling, else the first. */
const causeOf = (causes: ReadonlyArray<PlanIssueFeature>): PlanIssueFeature | undefined =>
  causes.find((each) => each.cause === 'ToolsRefused') ?? causes[0]

/**
 * Why a feature is left unmachined, as every list groups it: for one left out of every setup,
 * Toolpath's cause where its plan gives one; else what its flag says of the tool or the corner, as
 * the more telling; else what the plan did with it.
 */
export const notMachinedReason = ({
  why,
  flag,
  causes,
}: {
  why: NotMachinedWhy
  flag: Pick<DfmFlag, 'hits'> | undefined
  causes: ReadonlyArray<PlanIssueFeature>
}): NotMachinedReason => {
  const cause = why.kind === 'leftOut' ? causeOf(causes) : undefined
  return (cause && CAUSE_REASONS[cause.cause]) ?? reasonOf(why, flag)
}

/**
 * What a feature's own line adds to its reason, in a few words, or null for nothing: the limits no
 * library tool met (`L/D over library`), or a cause the reasons don't name.
 */
export const notMachinedDetail = ({
  reason,
  why,
  flag,
  causes,
}: {
  reason: NotMachinedReason
  why: NotMachinedWhy
  flag: Pick<DfmFlag, 'hits'> | undefined
  causes: ReadonlyArray<PlanIssueFeature>
}): string | null => {
  const cause = why.kind === 'leftOut' ? causeOf(causes) : undefined
  if (reason === 'library') {
    const rejections =
      (cause?.cause === 'ToolsRefused' ? cause.rejections : undefined) ??
      flag?.hits.find(isOutsideCrib)?.reasons ??
      []
    return rejections.length > 0 ? outsideLibraryShort(rejections) : null
  }
  if (reason === 'leftOut' && cause) {
    return cause.cause === 'FallbackNotNeeded'
      ? 'only a fallback tool cuts it'
      : `Toolpath says “${codeWords(cause.cause)}”`
  }
  return null
}

/** The causes Toolpath gives for the feature `tag` left out of every setup, of that exact tag. */
export const causesOf = (
  tag: string | null,
  issues: ReadonlyArray<PlanIssue> | null | undefined,
): Array<PlanIssueFeature> => {
  if (tag === null) {
    return []
  }
  const key = tag.toLowerCase()
  return (issues ?? []).flatMap((issue) =>
    (issue.features ?? []).filter((feature) => feature.featureTag.toLowerCase() === key),
  )
}

/** What to change for a tool the libraries could not make, by the kernel's first telling reason. */
const toolAdvice = (rejections: ReadonlyArray<string>): string => {
  const has = (...codes: Array<string>) => codes.some((code) => rejections.includes(code))
  if (has('ClearanceAtSharpCorner')) {
    return 'Round its inside corners in the CAD model so a cutter fits, or allow smaller tools.'
  }
  if (has('DiameterTooSmall', 'ShankDiameterTooSmall')) {
    return 'Allow smaller tools in the tool library, or open the feature up in the CAD model.'
  }
  if (
    has('LengthOverDiameterTooHigh', 'StickoutTooLong', 'FluteLengthTooLong', 'UndercutTooDeep')
  ) {
    return 'Allow longer tools (reach, stickout, flutes) in the tool library, or make it shallower in the CAD model.'
  }
  if (has('DiameterTooLarge')) {
    return 'Allow larger tools in the tool library.'
  }
  if (has('ToolTypeExcluded')) {
    return 'Turn on the kind of tool it needs in the tool library.'
  }
  if (has('CannotSynthesizeDrill')) {
    return 'Allow a drill size that fits in the tool library, or change the hole size in the CAD model.'
  }
  if (rejections.some((code) => code.startsWith('Thread') || code === 'TeethLengthTooLong')) {
    return 'Use a standard thread in the CAD model, or allow a tool for it in the tool library.'
  }
  return 'Add a tool that fits it to the tool library.'
}

/**
 * How to get a feature left unmachined machined: what to change in the plan, the tool library or
 * the CAD model. Toolpath's own cause leads where it gave one (`causes`), then what the part's
 * faces and flags say, then where the plan left it: a feature no folder faces is machined from its
 * direction, or Toolpath let add folders. `folderFacing` is the folder facing the feature's
 * direction, by name; `mayAddFolders` is null where the page does not know whether Toolpath may
 * add folders.
 */
export const notMachinedAdvice = ({
  tag,
  why,
  flag,
  causes,
  directionName,
  folderFacing,
  mayAddFolders,
}: {
  tag: string | null
  why: NotMachinedWhy
  flag: DfmFlag | undefined
  causes: ReadonlyArray<PlanIssueFeature>
  directionName: string | null
  folderFacing: string | null
  mayAddFolders: boolean | null
}): string => {
  const cause = causeOf(causes)
  if (cause && why.kind === 'leftOut') {
    switch (cause.cause) {
      case 'ToolsRefused':
        return toolAdvice(cause.rejections)
      case 'Revoked':
        return 'Pin that pocket to a frame to plan it.'
      case 'RefusesEveryTool':
        return 'Open up its corners or walls in the CAD model, or ignore its faces if they need no machining.'
      case 'MeasurementFailed':
      case 'Unmeasured':
        return 'Check the model’s geometry here, or ignore its faces if they need no machining.'
      default:
        return 'Check the CAD model here, or the tool library.'
    }
  }
  if (why.kind === 'noFeature') {
    return 'Select it into a custom feature in a frame to machine it, or ignore it if it needs no machining.'
  }
  if (why.kind === 'notFinished') {
    return 'Allow a smaller or longer finishing tool, or open the feature up in the CAD model.'
  }
  const reason = reasonOf(why, flag)
  if (reason === 'library') {
    const library = flag?.hits.find(isOutsideCrib)
    return toolAdvice(library?.reasons ?? [])
  }
  if (reason === 'sharpCorner') {
    return toolAdvice(['ClearanceAtSharpCorner'])
  }
  if (why.kind === 'planned') {
    return 'Try machining it from another direction, or allow other tools in the tool library.'
  }
  // Left out of every setup, Toolpath saying no more: machine it from its own direction.
  if (tag === null || directionName === null) {
    return 'Pin it to a frame to have it planned.'
  }
  if (folderFacing !== null) {
    return `${folderFacing} faces its way: pin it there to plan it.`
  }
  if (mayAddFolders === false) {
    return `No frame faces ${directionName}, and Toolpath may only use your setups: add a setup facing ${directionName}, or turn on Toolpath may add setups.`
  }
  return `Toolpath could machine it from ${directionName} but left it out: pin it there to plan it.`
}

/** A feature left unmachined, as a list says it: why, its own few words, and how to fix it. */
export interface NotMachinedEntry<T> {
  item: T
  reason: NotMachinedReason
  detail: string | null
  advice: string
}

/** A group's line: a feature, or alike features with nothing of their own to say, read as one. */
export interface NotMachinedGroupLine<T> {
  items: Array<T>
  detail: string | null
  /** How to fix it, or null where its group says it for all. */
  advice: string | null
}

/** What one reason leaves, said once: how to fix it, and the lines it is of. */
export interface NotMachinedGroup<T> {
  reason: NotMachinedReason
  /** How to fix every feature, where each is fixed alike; else null, each line saying its own. */
  advice: string | null
  lines: Array<NotMachinedGroupLine<T>>
  /** Its features, merged lines and all. */
  count: number
}

/**
 * What is left unmachined, a group per reason in the reasons' order (`NOT_MACHINED_REASONS`), each
 * saying once the fix its features share, and a line per feature for the rest. Features `alike`
 * with nothing of their own to say read as one line.
 */
export const groupNotMachined = <T>(
  entries: ReadonlyArray<NotMachinedEntry<T>>,
  alike: (a: T, b: T) => boolean,
): Array<NotMachinedGroup<T>> =>
  NOT_MACHINED_REASONS.flatMap((reason) => {
    const of = entries.filter((entry) => entry.reason === reason)
    if (of.length === 0) {
      return []
    }
    const shared = new Set(of.map((entry) => entry.advice)).size === 1
    const lines: Array<NotMachinedGroupLine<T>> = []
    for (const entry of of) {
      const advice = shared ? null : entry.advice
      const same = lines.find(
        (line) =>
          line.detail === entry.detail &&
          line.advice === advice &&
          alike(line.items[0]!, entry.item),
      )
      if (same) {
        same.items.push(entry.item)
        continue
      }
      lines.push({ items: [entry.item], detail: entry.detail, advice })
    }
    return [{ reason, advice: shared ? of[0]!.advice : null, lines, count: of.length }]
  })

/**
 * The flags with what is not machined taken out: the table's badges say only the rules broken, as
 * the Not machined panel says the rest.
 */
export const withoutNotMachined = (flags: ReadonlyArray<DfmFlag>): Array<DfmFlag> =>
  flags.flatMap((flag) => {
    if (!flag.unmachined) {
      return [flag]
    }
    const hits = flag.hits.filter((hit) => hit.metric !== 'unmachined')
    const { unmachined: _unmachined, ...rest } = flag
    return hits.length > 0 ? [{ ...rest, hits }] : []
  })

/** One line of the panel: a feature, or alike features left for the same reason, read as one. */
export interface NotMachinedLine {
  /** Unique in the panel: what the selection names it by. */
  key: string
  features: Array<NotMachinedFeature>
  name: string
  /** Holes, counted as a group of them is ("4× Blind hole Ø5 mm"). */
  hole: boolean
  /** Its own few words beside its group's reason, or null. */
  detail: string | null
  /** How to get it machined, where its group doesn't say it for all; else null. */
  advice: string | null
  regions: Array<number>
  area: number
  /** Every feature's tag in it: what is picked out on the part. */
  tags: Array<string>
}

/** One reason's part of the panel: how to fix it, said once where it is one for all, and its lines. */
export interface NotMachinedSection {
  reason: NotMachinedReason
  advice: string | null
  count: number
  lines: Array<NotMachinedLine>
}

/** `Boss ⌀14.22 mm, 0.1 mm deep`: a round feature by its width and depth. */
const roundName = (
  label: string,
  hole: { diameter: number; depth: number },
  units: Units,
): string =>
  `${label} ⌀${formatLength(hole.diameter, units)}, ${formatLength(
    Math.round(hole.depth * 10) / 10,
    units,
  )} deep`

/**
 * A feature's name, from its sheet: a hole as the Kennametal Tool Finder names it (`holeName`), any
 * other round feature by its width and depth where its sheet says them (`featureProfile`), else its
 * type's label.
 */
export const featureName = (
  featureType: string,
  sheet: FeatureSheet | undefined,
  units: Units,
): string => {
  const hole = holeShapeOf(featureType, sheet, null)
  if (hole) {
    return holeName(hole, units)
  }
  const label = featureTypeLabel(featureType)
  const { across, depth } = featureProfile(sheet, featureType)
  return across?.kind === 'diameter' && depth !== null
    ? roundName(label, { diameter: across.width, depth }, units)
    : label
}

/**
 * A hole as `holeName` names it, by its thread where one is kept; one kept before threads were says
 * only that it is threaded. Anything else by its kind.
 */
const nameOf = (feature: NotMachinedFeature, units: Units): string => {
  const kind = holeKindOf(feature.type)
  if (!feature.hole || !kind) {
    return feature.type ? featureTypeLabel(feature.type) : 'Face'
  }
  const { thread, ...hole } = feature.hole
  const name = holeName({ kind, ...hole, thread: thread ?? null }, units)
  // One kept before threads were says it is threaded, its size unknown.
  return !thread && feature.type?.startsWith('threaded_')
    ? `Threaded ${name[0]!.toLowerCase()}${name.slice(1)}`
    : name
}

const directionKey = ({ direction: d }: NotMachinedFeature): string | undefined =>
  d && [d.x, d.y, d.z].map((n) => n.toFixed(4)).join()

/** Two holes' threads alike: the same size and hand, or neither threaded. */
const sameThread = (a: HoleThreadSize | undefined, b: HoleThreadSize | undefined): boolean =>
  a === undefined || b === undefined
    ? a === b
    : a.basicDiameter.toFixed(4) === b.basicDiameter.toFixed(4) &&
      a.threadPitch.toFixed(4) === b.threadPitch.toFixed(4) &&
      a.leftHand === b.leftHand

/**
 * Two features alike: one kind, from one direction, and — holes — one bore to four places, one
 * thread, depths within 5 %. A face no feature includes is like nothing: each is listed alone.
 */
const alikeFeatures = (a: NotMachinedFeature, b: NotMachinedFeature): boolean => {
  if (a.tag === null || b.tag === null || a.type !== b.type) {
    return false
  }
  if (directionKey(a) !== directionKey(b)) {
    return false
  }
  if (a.hole === undefined || b.hole === undefined) {
    return a.hole === b.hole
  }
  return (
    a.hole.diameter.toFixed(4) === b.hole.diameter.toFixed(4) &&
    sameThread(a.hole.thread, b.hole.thread) &&
    Math.abs(a.hole.depth - b.hole.depth) <= 0.05 * Math.max(a.hole.depth, b.hole.depth)
  )
}

/**
 * The panel's groups, a group per reason (`groupNotMachined`): what nothing machines and what is
 * roughed but not finished, each line named — a hole by its bore and depth — with alike features
 * left for the same reason read as one. The estimate offers no edits: its fixes are made on the
 * Plan page.
 */
export const notMachinedLines = (
  features: ReadonlyArray<NotMachinedFeature>,
  flags: ReadonlyArray<DfmFlag>,
  units: Units,
  issues?: ReadonlyArray<PlanIssue> | null,
): Array<NotMachinedSection> => {
  const flagOf = (tag: string | null) =>
    tag ? flags.find((flag) => flag.tag?.toLowerCase() === tag.toLowerCase()) : undefined
  const groups = groupNotMachined(
    features.map((feature): NotMachinedEntry<NotMachinedFeature> => {
      const flag = flagOf(feature.tag)
      const causes = causesOf(feature.tag, issues)
      const reason = notMachinedReason({ why: feature.why, flag, causes })
      return {
        item: feature,
        reason,
        detail: notMachinedDetail({ reason, why: feature.why, flag, causes }),
        advice: notMachinedAdvice({
          tag: feature.tag,
          why: feature.why,
          flag,
          causes,
          directionName: feature.direction ? directionName(feature.direction) : null,
          // The estimate does not read the constraints: their folders are the Plan page's to say.
          folderFacing: null,
          mayAddFolders: null,
        }),
      }
    }),
    alikeFeatures,
  )
  return groups.map(({ reason, advice, count, lines }) => ({
    reason,
    advice,
    count,
    lines: lines.map(({ items, detail, advice: own }) => ({
      key: `${reason}:${items[0]!.tag ?? `face:${String(items[0]!.regions[0])}`}`,
      features: items,
      name: nameOf(items[0]!, units),
      hole: holeKindOf(items[0]!.type) !== null,
      detail,
      advice: own,
      regions: items.flatMap((each) => each.regions),
      area: items.reduce((sum, each) => sum + each.area, 0),
      tags: items.flatMap((each) => (each.tag ? [each.tag] : [])),
    })),
  }))
}
