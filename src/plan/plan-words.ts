import {
  type ConfirmCheck,
  type CoverageKind,
  type DescribedClause,
  type DraftRef,
  type DraftSetup,
  type FeatureState,
  framesOf,
  type MachineProcess,
  type MaxTiltOf,
  type PlanCheck,
  type PlanDirection,
  type Refusal,
  type RefusalClause,
  refusalClauses,
  sameDirection,
  type SetupProcess,
  tiltOf,
} from '@toolpath/plan'
import {
  isPermanentPlanFailure,
  REGION_PLAN_REFUSALS,
  STOCK_BODY_MISFIT,
  STOCK_BODY_REFUSALS,
} from '@toolpath/quoting/inputs'
import { directionName, tiltName } from './direction-name'

/*
  What the Plan page says of the plan, in this app's words. `@toolpath/plan` answers kinds and
  their facts — a coverage kind, why a feature is left, why an edit was refused, what a check
  found — and this module words each one in the page's words: "Pinned", "Ignored", and "setup"
  and "frame" for the plan's levels. The package's groups — setups one after another on one
  machine with one tool crib and workholding — are never named: the page says that instead.
*/

/** Each process as the page names it: a setup's choices, and what a machine runs. */
export const PROCESS_WORDS: Record<MachineProcess, string> = {
  '3axis': '3 axis',
  '3+2': '3+2',
}

/** Each coverage kind as the page names it. */
export const COVERAGE_LABELS: Record<CoverageKind, string> = {
  assigned: 'Pinned',
  atShape: 'At shape in stock',
  done: 'Ignored',
  open: 'Toolpath Decides',
  machined: 'Machined',
  notMachined: 'Not machined',
}

/**
 * Why a feature is left unmachined, as every list groups it: Toolpath's own cause where it gave one
 * (`notMachinedReason`), else what the feature's flag says of the tool or the corner, else what the
 * plan did with it. In the order the lists show them.
 */
export const NOT_MACHINED_REASONS = [
  'library',
  'sharpCorner',
  'noRoom',
  'leftOut',
  'planned',
  'withPocket',
  'unmeasured',
  'noFeature',
  'notFinished',
] as const

export type NotMachinedReason = (typeof NOT_MACHINED_REASONS)[number]

/** Each reason as a group, a tooltip or a callout heads it: `No tool in your libraries fits`. */
export const REASON_TITLE: Record<NotMachinedReason, string> = {
  library: 'No tool in your libraries fits',
  sharpCorner: 'Inside corner too tight',
  noRoom: 'No room for any cutter',
  leftOut: 'Left out of the plan',
  planned: 'Planned, but no pass cuts it',
  withPocket: 'Cut with a pocket from another direction',
  unmeasured: 'Could not be measured',
  noFeature: 'Not part of any feature',
  notFinished: 'Roughed, not finished',
}

/** Each reason in a few words, for a chip or a count: `2 · left out`. */
export const REASON_SHORT: Record<NotMachinedReason, string> = {
  library: 'no tool fits',
  sharpCorner: 'corner too tight',
  noRoom: 'no room for a cutter',
  leftOut: 'left out',
  planned: 'planned, not cut',
  withPocket: 'cut with a pocket',
  unmeasured: 'not measured',
  noFeature: 'not a feature',
  notFinished: 'not finished',
}

/** `3 · no tool fits, 2 · left out`: how many features each reason leaves, worst first. */
export const reasonCounts = (
  counts: ReadonlyArray<{ reason: NotMachinedReason; count: number }>,
): string => counts.map(({ reason, count }) => `${count} · ${REASON_SHORT[reason]}`).join(', ')

/**
 * What a group of regions is called — a tray row, a status note: its region ids, ascending.
 * "Region 4", or "Regions 4, 6" for a feature's regions. Never a feature's name.
 */
export const regionLabel = (regions: ReadonlyArray<number>): string => {
  const ids = [...regions].sort((a, b) => a - b)
  return `${ids.length === 1 ? 'Region' : 'Regions'} ${ids.join(', ')}`
}

/** What a choice says of a feature beside its name: how many faces, and where it is now (`stateText`). */
export const readingDetail = (faces: number, state: string): string =>
  `${faces} face${faces === 1 ? '' : 's'} · ${state}`

/**
 * Where a feature is, in the glossary's words, from the open setup or frame (`openId`): Pinned (in
 * a setup or frame, or part of a larger feature pinned there), Ignored, or Toolpath Decides (open).
 * Faces in several places name the first, and how many more; the open one is not named.
 */
export const stateText = (state: FeatureState, openId: string): string => {
  const said =
    state.kind === 'partOf' ? `Part of ${state.whole.label}` : COVERAGE_LABELS[state.kind]
  const first = state.places[0]
  const where = !first || first.id === openId ? '' : ` in ${first.name}`
  const more = state.places.length > 1 ? ` +${state.places.length - 1}` : ''
  return `${said}${where}${more}`
}

/**
 * What a refusal's words can name beyond its own facts: the machine an edit chose, by name, and the
 * setups it was refused on with each machine's tilt, for what a setup reaches (`beyondTilt`).
 */
export interface RefusalContext {
  machine?: string | undefined
  setups?: ReadonlyArray<DraftSetup> | undefined
  maxTiltOf?: MaxTiltOf | undefined
}

/**
 * The machine an edit chose can't run the setup's process (`machineLacksProcess`): "DMU 50 can't
 * run 3+2. Change this setup's process type first."
 */
export const machineLacksText = (process: SetupProcess, machine = 'That machine'): string =>
  `${machine} can’t run ${PROCESS_WORDS[process]}. Change this setup’s process type first.`

/**
 * Why a setup doesn't reach a feature's direction (`beyondTilt`), by what stands in its way: 3 axis,
 * no machine yet, or its machine's max tilt. The direction is said once, as the person reads it.
 */
export const beyondTiltText = (
  ref: DraftRef,
  direction: PlanDirection,
  { setups, maxTiltOf }: RefusalContext = {},
): string => {
  const setup = setups?.find((each) => each.id === ref.id)
  if (setup?.process === '3axis') {
    return `${ref.name} is 3 axis. Make it 3+2, or use a setup held that way.`
  }
  if (setup && !setup.machineProfileId) {
    return `Choose a machine for ${ref.name} first.`
  }
  const where = setup ? tiltName(setup.direction, direction) : directionName(direction)
  const tilt = setup ? tiltOf(setup, maxTiltOf) : null
  return tilt === null
    ? `${ref.name} can’t reach ${where}.`
    : `${ref.name} can’t reach ${where}: its machine tilts at most ${tilt}°.`
}

/**
 * What dropping a setup on a 3+2 setup does, from the setup `before` and `after` the drop: the
 * frames it adds ("Add as Frame 2", "Add as Frames 2–3"), or, adding none, the one frame it adds to
 * ("Add to Frame 1"), else the setup ("Add to On end").
 */
export const joinText = (before: DraftSetup, after: DraftSetup): string => {
  const had = framesOf(before)
  const frames = framesOf(after)
  const added = frames.flatMap((frame, at) =>
    had.some((each) => sameDirection(each.direction, frame.direction)) ? [] : [at + 1],
  )
  const [first] = added
  if (first !== undefined) {
    const last = added[added.length - 1]!
    return added.length === 1
      ? `Add as Frame ${first}`
      : last - first === added.length - 1
        ? `Add as Frames ${first}–${last}`
        : `Add as Frames ${added.join(', ')}`
  }
  const grown = frames.filter(
    (frame) =>
      frame.features.length >
      (had.find((each) => sameDirection(each.direction, frame.direction))?.features.length ?? 0),
  )
  return grown.length === 1 ? `Add to ${grown[0]!.name}` : `Add to ${after.name}`
}

/** Why a setup stating no features can't be dropped on a 3+2 setup: nothing would be added. */
export const nothingToJoinText = (name: string): string => `${name} has no features to add.`

/**
 * Why an edit was refused, in words to show the person: what stands in the way, naming the setup,
 * and what to do. `context` names what the refusal's own facts don't.
 */
export const refusalText = (refusal: Refusal, context: RefusalContext = {}): string => {
  switch (refusal.kind) {
    case 'gone':
      return 'That setup or frame is no longer in the plan.'
    case 'tooManyGroups':
      return `A plan can change machine, tool crib or workholding at most ${refusal.max - 1} times. Give more setups in a row the same ones.`
    case 'tooManySetups':
      return `A plan holds at most ${refusal.max} setups. Remove a setup first.`
    case 'idTaken':
      return 'That id is taken: each setup needs an id of its own.'
    case 'notAnAction':
      return 'That is not a plan action.'
    case 'noTool':
      return 'No tool can cut that feature, so a pin machines nothing.'
    case 'needsSaved':
      return 'This needs the plan as applied.'
    case 'notEmpty':
      return 'Start from Toolpath’s plan while the plan holds no setups.'
    case 'notWholeMove':
      return 'A setup moves a whole number of places.'
    case 'directionTaken':
      return `${refusal.setup.name} already holds the part that way, on the same machine, tool crib and workholding. Use it, or change one setup’s workholding.`
    case 'notByRegion':
      return 'Analyzed before regions could make features: analyze it again.'
    case 'staleFeature':
      return 'Made on an older analysis: re-create it.'
    case 'directionsJoined':
      return `${refusal.setup.name} and ${refusal.other.name} would hold the part the same way, one after the other on the same machine, tool crib and workholding. Change one’s direction or workholding first.`
    case 'tooManyLibraries':
      return `A tool crib holds at most ${refusal.max} libraries. Remove some first.`
    case 'tooManyFusionLibraries':
      return `The setups’ tool cribs hold at most ${refusal.max} Fusion libraries in all. Remove some first.`
    case 'tooManyFeatures':
      return `A setup holds at most ${refusal.max} features. Unpin some first.`
    case 'machineLacksProcess':
      return machineLacksText(refusal.process, context.machine)
    case 'processNotOnMachine':
      return `This setup’s machine can’t run ${PROCESS_WORDS[refusal.process]}. Pick a process it runs, or change the setup’s machine.`
    case 'beyondTilt':
      return beyondTiltText(refusal.setup, refusal.direction, context)
    case 'tiltedFeatures':
      return `${refusal.setup.name} has tilted features. Remove them first.`
    case 'tiltOnVacuumTable':
      return `${refusal.setup.name} is on a vacuum table, which doesn’t tilt. Change its workholding first.`
  }
}

/**
 * The statements Toolpath refused of a stated plan (`refusalClauses`), from the error its job failed
 * with. A stock body's refusal (`STOCK_BODY_REFUSALS`), a part outside its stock body
 * (`STOCK_BODY_MISFIT`), a plan stated by region refused before it was sent (`REGION_PLAN_REFUSALS`),
 * or a failure no run gets past (`isPermanentPlanFailure`) is recorded in its words already, and is
 * one clause.
 */
export const planRefusalClauses = (error: string | null): Array<RefusalClause> | null =>
  error !== null &&
  (error === STOCK_BODY_MISFIT ||
    Object.values(STOCK_BODY_REFUSALS).includes(error) ||
    Object.values<string>(REGION_PLAN_REFUSALS).includes(error) ||
    isPermanentPlanFailure(error))
    ? [{ kind: 'clause', text: error }]
    : refusalClauses(error)

/**
 * One statement Toolpath refused of the plan, in words for the Results banner: a clause as it is,
 * named (`describeClause`) where it could be, and the rest in the page's words.
 */
export const refusalClauseText = (clause: RefusalClause | DescribedClause): string => {
  switch (clause.kind) {
    case 'staleRegions':
      return 'Toolpath was updated since this part was analyzed. Try again to analyze it again.'
    case 'unknownRegions':
      return 'Some ignored faces are not on this part’s current analysis. Clear them, then ignore them again.'
    case 'notOffered':
      return `${clause.text} could not be measured, so Toolpath cannot plan it — unpin it, or pin its faces as another feature`
    case 'clause':
      return plainClause(clause.text)
  }
}

/** A direction as Toolpath writes it in a clause: `[0, 0.5, 0.866]`. */
const CLAUSE_DIRECTION = String.raw`\[(-?[\d.e+-]+), (-?[\d.e+-]+), (-?[\d.e+-]+)\]`

/** Toolpath's clause for a feature its setup doesn't reach, naming the setup's machine's field. */
const BEYOND_REACH = new RegExp(
  String.raw`is machined from direction ${CLAUSE_DIRECTION}, which is not one its setup, along ${CLAUSE_DIRECTION}, machines: beyond its machine's \`maxTiltDeg\`, or on a vacuum table, which does not tilt`,
  'g',
)

/**
 * A clause Toolpath wrote in the page's words where it names what the person never sees: a feature
 * its setup doesn't reach says the direction by name and the machine's max tilt.
 */
export const plainClause = (text: string): string =>
  text.replace(
    BEYOND_REACH,
    (_whole, x: string, y: string, z: string) =>
      `is cut from ${directionName({ x: Number(x), y: Number(y), z: Number(z) })}, which its setup doesn’t reach: beyond its machine’s max tilt, or on a vacuum table`,
  )

/**
 * A refused plan spec's clause that names a setup (`refusalClauses`), in the page's words: each
 * setup it names by its frame (`folderName`, by its place in the spec as sent) and the feature it
 * names by its row's name (`featureName`), never by Toolpath's numbers. `text` is the refusal's line;
 * `reason` is what the frame or row it names says, without the place.
 */
export const specClauseWords = (
  clause: { text: string; setup: number; feature?: number | undefined },
  folderName: (setup: number) => string | null,
  featureName: string | null,
): { text: string; reason: string } => {
  const named = (text: string) =>
    plainClause(text).replace(
      /\bsetup (\d+)/g,
      (whole, at: string) => folderName(Number(at)) ?? whole,
    )
  const place = `setup ${clause.setup}:${clause.feature === undefined ? '' : ` feature ${clause.feature}`}`
  const rest = named(clause.text.slice(place.length).trim())
  const reason = `${rest.charAt(0).toUpperCase()}${rest.slice(1)}.`
  const folder = folderName(clause.setup)
  const head = [folder && `${folder}:`, featureName].filter(Boolean).join(' ')
  return { text: head ? `${head} ${rest}` : reason, reason }
}

/** What a pin's row says where the part's report has no such feature, so no plan can state it. */
export const UNSTATED_PIN = 'Not on this part’s current analysis: pin it again.'

/** What the staging box says of a feature Create or an edit makes whose regions don't all touch (D-82). */
export const MADE_APART = 'Its faces don’t all touch: Toolpath will read it as no feature.'

/**
 * Regions as a name adds them (D-83), runs of consecutive numbers joined: `region 41`,
 * `regions 41–43, 47`.
 */
export const regionsWords = (regions: ReadonlyArray<number>): string => {
  const sorted = [...new Set(regions)].sort((a, b) => a - b)
  const runs: Array<[number, number]> = []
  for (const region of sorted) {
    const last = runs.at(-1)
    if (last && region === last[1] + 1) {
      last[1] = region
    } else {
      runs.push([region, region])
    }
  }
  const words = runs.map(([from, to]) => (from === to ? `${from}` : `${from}–${to}`)).join(', ')
  return `${sorted.length === 1 ? 'region' : 'regions'} ${words}`
}

/** What a frame not yet analyzed from its direction is told, by why. */
const NOT_ANALYZED: Record<
  Extract<PlanCheck, { kind: 'notAnalyzed' }>['analysis'],
  (name: string) => string
> = {
  undetected: (name) =>
    `${name} faces a direction Toolpath could not analyze. Open ${name} and retry, or delete it.`,
  analyzing: (name) =>
    `${name}’s direction is still being analyzed. Its features arrive when it is done.`,
  unanalyzed: (name) => `${name}’s direction is not analyzed. Open ${name} and analyze it.`,
}

/** `count` features, in words: `1 feature`, `2 features`. */
const featuresCounted = (count: number): string => `${count} feature${count === 1 ? '' : 's'}`

/** A check that found something: those that passed are not said. */
export type ShownCheck = Exclude<ConfirmCheck, { severity: 'ok' }>

/** One check of the plan, or one line of the confirm checklist, in words. */
export const checkText = (check: ShownCheck): string => {
  switch (check.kind) {
    case 'unknownFeature':
      return `A feature pinned in ${check.setup.name} is not one of this part’s. Unpin it.`
    case 'notAnalyzed':
      return NOT_ANALYZED[check.analysis](check.setup.name)
    case 'otherWay':
      return `${check.feature.label} is pinned in ${check.setup.name} from another direction than it is read from. Pin it again, or unpin it.`
    case 'kernelMoved':
      return 'Features pinned before Toolpath’s last update may be refused: pin them again.'
    case 'changed':
      return 'Constraints changed since these results.'
    case 'notMachined':
      return `${featuresCounted(check.count)} nothing machines.`
    case 'cannotCut':
      return `${featuresCounted(check.count)} can’t be cut as planned.`
    case 'notFinished': {
      const them = check.count === 1 ? 'it' : 'them'
      return `${featuresCounted(check.count)} not finished: Toolpath roughs ${them}, but no pass finishes ${them}.`
    }
    case 'emptySetups':
      return check.count === 1
        ? '1 setup has nothing in it.'
        : `${check.count} setups have nothing in them.`
  }
}
