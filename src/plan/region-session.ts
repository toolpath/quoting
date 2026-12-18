import {
  applyDraftAction,
  featureDirection,
  isHoleType,
  isTagFeature,
  matchDirection,
  piecesOf,
  sameDirection,
  tagKey,
  type Constraints,
  type DirectionAnalysis,
  type DraftAction,
  type DraftFeature,
  type DraftSetup,
  type FeatureRef,
  type OwnFeature,
  type PlanDirection,
  type PlanRules,
} from '@toolpath/plan'
import { reversed } from '../common/part-directions'
import { facePath, type FaceGraph } from './face-path'
import { MADE_APART, refusalText, regionLabel } from './plan-words'

/*
  Plan Part's region session as plain rules, after the agreed click map
  and `docs/specs/region-plans.md`. What a click on the part takes in each place (Inspect, Adopt,
  Create/Edit, Editing, the trays), what it lights, what Adopt stages and what Confirm also does,
  the footer each staging box ends with, the leave rule's list, Escape's order, and what the
  feature box offers. No React: the page holds the state, these read it.
*/

/** The folder card's Selection Mode (D-2, D-42): one setting for the page. */
export type SelectionMode = 'adopt' | 'create'

export const isSelectionMode = (value: string): value is SelectionMode =>
  value === 'adopt' || value === 'create'
/** On overlap (D-36): one setting for the page, shown only in staging boxes. */
export type Overlap = 'takeOver' | 'keepBoth'

export const isOverlap = (value: string): value is Overlap =>
  value === 'takeOver' || value === 'keepBoth'
/** The part's tray boxes. */
export type TrayKind = 'open' | 'ignore'

/** A feature Toolpath read: its tag, regions, the direction it's read from and its type. */
export interface SessionReading {
  key: string
  regions: ReadonlyArray<number>
  direction: PlanDirection
  type: string
  label: string
  /** Toolpath plans no pass for it: not to be pinned (main's rule), so Adopt and Pin to… skip it. */
  unplannable?: boolean
  /**
   * Read from one of the report's tilt directions, which no setup is held along: a 3+2 setup
   * states it by its faces (`statedAs`), and it has no datasheet.
   */
  tilt?: boolean
}

/** A feature a folder holds: pinned by tag (`type` its type), or one of its own (`type` null). */
export interface SessionHeld {
  key: string
  ref: FeatureRef
  regions: ReadonlyArray<number>
  type: string | null
  label: string
  /** The direction it is cut from; absent, its folder's own. */
  direction?: PlanDirection
  /** One of its own made on an older analysis (D-44): numbered by it, so taken out, never edited. */
  stale?: boolean
}

/** A setup as the session reads it: a folder of features, each cut from its direction. */
export interface SessionFrame {
  id: string
  name: string
  /** The direction it is held in: what Create/Edit draws a feature from. */
  direction: PlanDirection
  /**
   * The directions its features may be cut from beside its own: a 3+2 setup's, within its machine's
   * tilt (`setupReaches`). Absent, its own alone. Adopt in such a setup only adds, each feature
   * from its own direction (`addFeatures`); its frames take them out.
   */
  reaches?: (direction: PlanDirection) => boolean
  /**
   * A frame of a 3+2 setup open (`frameWorld`): every direction its setup reaches, though the frame
   * cuts from its own alone. A feature read from one of them is no feature beyond the tilt.
   */
  setupReaches?: (direction: PlanDirection) => boolean
  /** A 3+2 setup's frame facing a direction, by name ("Frame 2"), or null: where its features are. */
  frameOf?: (direction: PlanDirection) => string | null
  /** It has region tools of its own (D-27). */
  tools: boolean
  held: ReadonlyArray<SessionHeld>
}

/** The direction a folder's feature is cut from: its own, else the folder's. */
export const heldDirection = (folder: SessionFrame, held: SessionHeld): PlanDirection =>
  held.direction ?? folder.direction

/** Whether a folder cuts from a direction: its own, or one it reaches (`SessionFrame.reaches`). */
export const cutsFrom = (folder: SessionFrame, direction: PlanDirection): boolean =>
  sameDirection(folder.direction, direction) || folder.reaches?.(direction) === true

/**
 * The world as a frame of a 3+2 setup works in it: its setup's folder cutting from the frame's
 * `direction` alone, as a 3+2 setup only adding — what Adopt offers, what
 * Create/Edit draws a feature from, and what Confirm states each from — its features named by their
 * own directions. Edits still name the setup.
 */
export const frameWorld = (
  world: SessionWorld,
  setupId: string,
  direction: PlanDirection,
): SessionWorld => ({
  ...world,
  folders: world.folders.map((folder) =>
    folder.id === setupId
      ? {
          ...folder,
          direction,
          reaches: (each: PlanDirection) => sameDirection(each, direction),
          setupReaches: (each: PlanDirection) => cutsFrom(folder, each),
          held: folder.held.map((held) => ({ ...held, direction: heldDirection(folder, held) })),
        }
      : folder,
  ),
})

/** The readings a folder works with: a 3+2 setup's include the tilt directions' (`tiltReadings`). */
export const folderReadings = (
  world: SessionWorld,
  folder: SessionFrame | null | undefined,
): ReadonlyArray<SessionReading> =>
  folder?.reaches !== undefined && world.tiltReadings !== undefined && world.tiltReadings.length > 0
    ? [...world.readings, ...world.tiltReadings]
    : world.readings

/** The plan and the part, as the session reads them. */
export interface SessionWorld {
  /** The features Toolpath read from the directions a setup can be held along. */
  readings: ReadonlyArray<SessionReading>
  /**
   * The features of the report's tilt directions (`SessionReading.tilt`): offered only to a 3+2
   * setup reaching them, by its Adopt (`folderReadings`), never anywhere else.
   */
  tiltReadings?: ReadonlyArray<SessionReading>
  folders: ReadonlyArray<SessionFrame>
  ignored: ReadonlyArray<number>
  /** A direction as a person reads it: `+Z`. */
  directionName: (direction: PlanDirection) => string
  /** The analysis the readings' regions are numbered by: what a tilt reading is stated with. */
  preparationId?: string | null
  /** The features Toolpath's plan trimmed: its own, not readings, each cut from its direction. */
  trimmed: ReadonlyArray<{ regions: ReadonlyArray<number>; direction: PlanDirection; type: string }>
  /**
   * The other holes of the group of the hole with these faces, read from `direction`, each by its
   * faces: what a click taking the hole takes with it (D-12). Empty for a hole alone, or anything
   * else; absent, no hole has a group.
   */
  holeGroupOf?: (
    regions: ReadonlyArray<number>,
    direction: PlanDirection,
  ) => ReadonlyArray<ReadonlyArray<number>>
}

/** A feature a click could mean: a reading, or a feature a folder holds. */
export interface Candidate {
  key: string
  regions: Array<number>
  type: string | null
  direction: PlanDirection
  label: string
  /** The folder holding it, for a held feature. */
  folderId?: string
  ref?: FeatureRef
}

export const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`
export const ascending = (regions: Iterable<number>): Array<number> =>
  [...new Set(regions)].sort((a, b) => a - b)
/** Whether two lists hold the same regions, in any order: read in one pass each, never sorted. */
export const sameSet = (a: ReadonlyArray<number>, b: ReadonlyArray<number>): boolean => {
  const left = new Set(a)
  const right = new Set(b)
  return left.size === right.size && [...right].every((region) => left.has(region))
}
export const folderOf = (world: SessionWorld, id: string | null): SessionFrame | null =>
  id === null ? null : (world.folders.find((folder) => folder.id === id) ?? null)

/** Candidates, one per set of regions (first kept), smallest first. */
const distinct = (all: Array<Candidate>): Array<Candidate> => {
  const out: Array<Candidate> = []
  for (const each of all) {
    if (!out.some((kept) => sameSet(kept.regions, each.regions))) {
      out.push(each)
    }
  }
  return out.sort((a, b) => a.regions.length - b.regions.length)
}

/** A feature Toolpath read, as a click on it would take it. */
export const fromReading = (reading: SessionReading): Candidate => ({
  key: reading.key,
  regions: ascending(reading.regions),
  type: reading.type,
  direction: reading.direction,
  label: reading.label,
})
const fromHeld = (folder: SessionFrame, held: SessionHeld): Candidate => ({
  key: held.key,
  regions: ascending(held.regions),
  type: held.type,
  direction: heldDirection(folder, held),
  label: held.label,
  folderId: folder.id,
  ref: held.ref,
})

/**
 * What a folder holds as its own, for Adopt to take out: a 3 axis setup's or a 3+2 setup's every
 * feature; a frame's (`setupReaches`, `frameWorld`) only those cut from its direction — another
 * frame's are its setup's, which a click moves in instead.
 */
export const heldInView = (folder: SessionFrame): ReadonlyArray<SessionHeld> =>
  folder.setupReaches
    ? folder.held.filter(
        (held) => matchDirection([heldDirection(folder, held)], folder.direction).index === 0,
      )
    : folder.held

/**
 * The features a click on `region` could mean: Toolpath's readings from `direction` (any
 * direction when null), then what folders facing it hold there; one per set of regions.
 */
export const candidatesAt = (
  world: SessionWorld,
  region: number,
  direction: PlanDirection | null,
): Array<Candidate> =>
  distinct([
    ...world.readings
      .filter(
        (reading) =>
          reading.regions.includes(region) &&
          (direction === null || sameDirection(reading.direction, direction)),
      )
      .map(fromReading),
    ...world.folders.flatMap((folder) =>
      folder.held
        .filter(
          (held) =>
            held.regions.includes(region) &&
            (direction === null || sameDirection(heldDirection(folder, held), direction)),
        )
        .map((held) => fromHeld(folder, held)),
    ),
  ])

/**
 * Whether a 3+2 setup or a frame holds a reading already, from the direction it is read from
 * (within 0.1°, `matchDirection`): as the same feature, or over the same faces — a tilt reading
 * (`statedAs`), or another reading of them.
 */
const heldHere = (folder: SessionFrame, reading: SessionReading): boolean =>
  folder.held.some(
    (held) =>
      (('tag' in held.ref && tagKey(held.ref.tag) === tagKey(reading.key)) ||
        sameSet(held.regions, reading.regions)) &&
      matchDirection([heldDirection(folder, held)], reading.direction).index === 0,
  )

/**
 * Whether Adopt in a folder offers a reading: one a tool cuts, from a direction the folder cuts
 * from (`cutsFrom`) — and in a 3+2 setup or a frame, which only adds, one it does not hold from
 * that direction already (`heldHere`). One stated in another setup or frame is offered: Confirm
 * moves it here. A click and a hole's group both offer these. A tilt reading (`folderReadings`)
 * is stated by its faces (`statedAs`), and with no analysis to number its faces by
 * (`preparationId`) none can, so it is offered to none.
 */
export const offeredTo = (
  world: SessionWorld,
  folder: SessionFrame,
  reading: SessionReading,
): boolean =>
  !reading.unplannable &&
  (!reading.tilt || Boolean(world.preparationId)) &&
  cutsFrom(folder, reading.direction) &&
  (!folder.reaches || !heldHere(folder, reading))

/** The cosine of the angle between two directions. */
const cosine = (a: PlanDirection, b: PlanDirection): number =>
  (a.x * b.x + a.y * b.y + a.z * b.z) / (Math.hypot(a.x, a.y, a.z) * Math.hypot(b.x, b.y, b.z))

/**
 * A 3+2 setup's readings, best first, so the one kept of each set of faces (`distinct`) is the
 * best: the one closest to `along` (the clicked face's own direction), then the setup's own
 * direction, then the least tilted; report order breaks the rest.
 */
const bestFirst = (
  folder: SessionFrame,
  readings: Array<SessionReading>,
  along: PlanDirection | null,
): Array<SessionReading> => {
  const closeness = (direction: PlanDirection) => (along ? cosine(along, direction) : 0)
  const own = (direction: PlanDirection) => Number(sameDirection(folder.direction, direction))
  // Closest first, then the setup's own direction, then the nearest to it: each a tie-break.
  return [...readings].sort(({ direction: a }, { direction: b }) => {
    const nearer = closeness(b) - closeness(a)
    if (nearer !== 0) {
      return nearer
    }
    const owned = own(b) - own(a)
    return owned !== 0 ? owned : cosine(folder.direction, b) - cosine(folder.direction, a)
  })
}

/**
 * What Adopt can take at `region`: Toolpath's readings from the directions the folder cuts from
 * (`cutsFrom`), and — but in a 3+2 setup, whose frames take them out — the features the folder
 * already holds (to stage their removal). Never another folder's own feature. In a 3+2 setup the
 * reading kept of each set of faces is the best (`bestFirst`), `along` the clicked face's own
 * direction where a click gives one.
 */
export const adoptCandidates = (
  world: SessionWorld,
  folderId: string,
  region: number,
  along: PlanDirection | null = null,
): Array<Candidate> => {
  const folder = folderOf(world, folderId)
  if (!folder) {
    return []
  }
  const offered = folderReadings(world, folder).filter(
    (reading) => reading.regions.includes(region) && offeredTo(world, folder, reading),
  )
  return distinct([
    ...(folder.reaches ? bestFirst(folder, offered, along) : offered).map(fromReading),
    ...heldInView(folder)
      .filter((held) => held.regions.includes(region))
      .map((held) => fromHeld(folder, held)),
  ])
}

/**
 * The features folders facing `direction` hold at `region`, the active folder's first: what a
 * Create/Edit click with nothing selected opens for editing (D-9). Not a stale one (D-44).
 */
export const homesFrom = (
  world: SessionWorld,
  region: number,
  direction: PlanDirection,
  activeId: string | null,
): Array<Candidate> => {
  const order = world.folders
    .filter((folder) => folder.tools)
    .sort((a, b) => Number(b.id === activeId) - Number(a.id === activeId))
  const out: Array<Candidate> = []
  for (const folder of order) {
    for (const held of folder.held) {
      if (
        !held.stale &&
        sameDirection(heldDirection(folder, held), direction) &&
        held.regions.includes(region) &&
        !out.some((kept) => sameSet(kept.regions, held.regions))
      ) {
        out.push(fromHeld(folder, held))
      }
    }
  }
  return out
}

/** Where a click lands, as the page stands. */
export interface ClickContext {
  world: SessionWorld
  /**
   * What's open: nothing (Inspect), a folder — with `direction`, a frame of that 3+2 setup
   * (`frameWorld`) — a tray; `aim`, a Z axis being picked — for a new
   * folder (`folderId` null) or a folder's tilt; `locked`, a read-only plan.
   */
  at:
    | { kind: 'inspect' }
    | { kind: 'folder'; id: string; direction?: PlanDirection }
    | { kind: 'tray'; tray: TrayKind }
    | { kind: 'aim'; folderId: string | null }
    | { kind: 'locked' }
  mode: SelectionMode
  editing: boolean
  /** Regions selected in Create/Edit, or a tray. */
  selection: ReadonlyArray<number>
  /**
   * Regions in hand beside the selection and Adopt's list — the feature being edited: a click
   * still takes them out where the folder's direction can't reach them (D-72).
   */
  inHand?: ReadonlyArray<number>
  /**
   * Adopt's staged list: in hand too (D-72); a feature on it, or held and not staged out, is
   * mapped (D-86).
   */
  adopt?: ReadonlyArray<AdoptItem>
  /** No preparationId (D-39): Adopt only, whole features, trays take whole features. */
  noprep: boolean
  /** Which faces touch which, once the mesh is in: a click away from a selection takes the faces between. */
  adjacency?: FaceGraph | null
  /** With the part isolated, the faces drawn: the faces between are only these. */
  visible?: ReadonlySet<number> | null
  /** A hole's group being edited (D-13): a click stages one of its holes out or back. */
  group?: GroupEdit | null
}

/** A hole's group being edited (D-13, D-21): its name, and its holes, each by its tag and faces. */
export interface GroupEdit {
  /** The group's key (`HoleGroup.key`): what the edit is of. */
  key: string
  name: string
  holes: ReadonlyArray<{ tag: string; regions: ReadonlyArray<number> }>
  /**
   * The setup it is edited in, its card open (a 3+2 setup's frame's), from a pencil. Absent, a
   * box of its own, kept as the place under it changes.
   */
  into?: string
}

/** What a click does with what it took. */
export type ClickAct = 'select' | 'stageAdopt' | 'toggle' | 'edit'

/**
 * What a click on a region does: takes at once, asks in the pop-up (D-15), nothing (D-23), or
 * nothing but `NOT_ACCESSIBLE` where the folder's direction can't reach it (D-70).
 */
export type ClickOutcome =
  | {
      kind: 'take'
      act: ClickAct
      regions: Array<number>
      candidate: Candidate | null
      /** The other holes of the candidate's group, taken with it (`withHoleGroup`). */
      group?: Array<Candidate>
    }
  | { kind: 'choose'; act: ClickAct; region: number; candidates: Array<Candidate> }
  | { kind: 'miss'; region: number; direction: PlanDirection }
  | { kind: 'unreachable'; region: number }
  /** A 3+2 setup's Adopt: only features read from directions it does not reach (`beyondTilt`). */
  | { kind: 'beyond'; region: number; direction: PlanDirection }

/** What a click on a region the open folder's direction can't reach says, for a moment (D-70). */
export const NOT_ACCESSIBLE = 'Not accessible from this direction.'

/** At once where there is one candidate (or none: the region alone), else the pop-up. */
const choose = (act: ClickAct, region: number, candidates: Array<Candidate>): ClickOutcome =>
  candidates.length <= 1
    ? {
        kind: 'take',
        act,
        regions: candidates[0]?.regions ?? [region],
        candidate: candidates[0] ?? null,
      }
    : { kind: 'choose', act, region, candidates }
const single = (act: ClickAct, region: number): ClickOutcome => ({
  kind: 'take',
  act,
  regions: [region],
  candidate: null,
})

/**
 * What taking `candidate` takes, a hole's group with it (D-12): the other holes of its group, each
 * as a click in this place reads it — in a folder, as Adopt does: read from its direction, so in
 * its reach (D-70) — and every face of them all. Anything else takes its own `regions` alone.
 */
export const withHoleGroup = (
  ctx: Pick<ClickContext, 'world' | 'at'>,
  candidate: Candidate | null,
  regions: Array<number>,
): { regions: Array<number>; group: Array<Candidate> } => {
  if (!candidate) {
    return { regions, group: [] }
  }
  const { world, at } = ctx
  const members = world.holeGroupOf?.(candidate.regions, candidate.direction) ?? []
  const group = members.flatMap((faces) => {
    const [face] = faces
    if (face === undefined) {
      return []
    }
    const read =
      at.kind === 'folder'
        ? adoptCandidates(world, at.id, face)
        : candidatesAt(world, face, candidate.direction)
    const found = read.find((each) => sameSet(each.regions, faces))
    return found ? [found] : []
  })
  return group.length === 0
    ? { regions, group }
    : { regions: ascending([...regions, ...group.flatMap((each) => each.regions)]), group }
}

/** A click's outcome with a hole's group taken along where it takes one hole (`withHoleGroup`). */
const grouped = (ctx: ClickContext, outcome: ClickOutcome): ClickOutcome => {
  if (outcome.kind !== 'take' || !outcome.candidate) {
    return outcome
  }
  const { regions, group } = withHoleGroup(ctx, outcome.candidate, outcome.regions)
  return group.length === 0 ? outcome : { ...outcome, regions, group }
}

/**
 * Drawing a feature, a plain click on a hole none of whose group's faces are selected yet takes
 * every face of the group (D-19); null where it doesn't, and the click draws as ever.
 */
const freshHoleGroup = (
  ctx: ClickContext,
  candidates: ReadonlyArray<Candidate>,
): ClickOutcome | null => {
  const selected = new Set(ctx.selection)
  for (const candidate of candidates) {
    const { regions, group } = withHoleGroup(ctx, candidate, candidate.regions)
    if (group.length > 0 && regions.every((face) => !selected.has(face))) {
      return { kind: 'take', act: 'toggle', regions, candidate: null }
    }
  }
  return null
}

const UNDERCUT_WALL = 'undercut_wall'
/** A type Toolpath reads only of a whole cylinder: a hole, or a circular wall. */
const wholeCylinder = (type: string): boolean => type === 'circular_wall' || isHoleType(type)
/** Within this, degrees, two directions lie along one axis. */
const ALONG_DEGREES = 0.5
/** Whether two directions lie along one axis, either way, within `ALONG_DEGREES`. */
const alongAxis = (a: PlanDirection, b: PlanDirection): boolean =>
  Math.abs(a.x * b.x + a.y * b.y + a.z * b.z) /
    (Math.hypot(a.x, a.y, a.z) * Math.hypot(b.x, b.y, b.z)) >=
  Math.cos((ALONG_DEGREES * Math.PI) / 180)

/**
 * What a folder can reach (D-70), from the directions it cuts from (`cutsFrom`): the regions some
 * feature reads from one, a feature Toolpath's plan trimmed cuts from one, or a folder pins from
 * one — but an undercut wall, surface under material from there, only where it goes all the way
 * round: each of its faces read as part of a whole cylinder whose axis is its direction's (D-71). A
 * person's own features reach nothing more. Null where nothing at all is read from them: a
 * direction not analyzed says nothing.
 */
const reachableFrom = (world: SessionWorld, folder: SessionFrame): Set<number> | null => {
  const from = (each: { direction: PlanDirection }) => cutsFrom(folder, each.direction)
  const readings = folderReadings(world, folder).filter(from)
  if (readings.length === 0) {
    return null
  }
  const round = (direction: PlanDirection) =>
    new Set(
      world.readings
        .filter((reading) => wholeCylinder(reading.type) && alongAxis(direction, reading.direction))
        .flatMap((reading) => reading.regions),
    )
  const reaches = (each: {
    type: string | null
    regions: ReadonlyArray<number>
    direction: PlanDirection
  }) => {
    if (each.type !== UNDERCUT_WALL) {
      return true
    }
    const whole = round(each.direction)
    return each.regions.every((region) => whole.has(region))
  }
  const reached = [
    ...readings,
    ...world.trimmed.filter(from),
    ...world.folders.flatMap((each) =>
      each.held
        .map((held) => ({ ...held, direction: heldDirection(each, held) }))
        .filter((held) => 'tag' in held.ref && from(held)),
    ),
  ].filter(reaches)
  return new Set(reached.flatMap((each) => each.regions))
}

/** Whether a region is out of a direction's reach (`reachableFrom`); nothing is where it is unknown. */
const outOfReach = (reach: ReadonlySet<number> | null, region: number): boolean =>
  reach !== null && !reach.has(region)

/**
 * The open folder where its clicks stage: one of region tools (D-27), or one holding folders while
 * one of its rows is edited (D-38). Elsewhere a click selects.
 */
const stagingFolder = (
  world: SessionWorld,
  at: ClickContext['at'],
  editing: boolean,
): SessionFrame | null => {
  const folder = at.kind === 'folder' ? folderOf(world, at.id) : null
  return folder && (folder.tools || editing) ? folder : null
}

/**
 * The part's `regions` the open folder's direction can't reach, painted gray (D-70); null but where
 * its clicks stage (`stagingFolder`) and something is read from its direction.
 */
export const unreachableRegions = (
  world: SessionWorld,
  at: ClickContext['at'],
  regions: ReadonlyArray<number>,
  editing = false,
): Array<number> | null => {
  const folder = stagingFolder(world, at, editing)
  const reach = folder ? reachableFrom(world, folder) : null
  return reach ? regions.filter((region) => !reach.has(region)) : null
}

/**
 * A click drawing a feature (Create/Edit, Editing): a face away from the selection takes it and the
 * faces that join it to the selection, along the way of least resistance (`facePath`), never across
 * a face the folder's direction can't reach (D-70), and only across the faces drawn with the part
 * isolated. A face selected comes out alone; so does any face with `alone` (Alt held), or where no
 * way joins them.
 */
const drawn = (
  ctx: ClickContext,
  region: number,
  alone: boolean,
  reach: ReadonlySet<number> | null,
): ClickOutcome => {
  const visible = ctx.visible ?? null
  const within =
    reach && visible ? new Set([...visible].filter((face) => reach.has(face))) : (reach ?? visible)
  // `within` already keeps the path to what the direction reaches.
  const path =
    alone || !ctx.adjacency ? null : facePath(ctx.adjacency, ctx.selection, region, null, within)
  return path
    ? { kind: 'take', act: 'toggle', regions: path, candidate: null }
    : single('toggle', region)
}

/** A tray click's outcome, keeping only regions not open already: in a candidate, or none at all. */
const withoutOpen = (world: SessionWorld, outcome: ClickOutcome): ClickOutcome => {
  const taken = notOpen(world)
  const closed = (regions: ReadonlyArray<number>) => regions.filter((region) => taken.has(region))
  if (outcome.kind === 'take') {
    return { ...outcome, regions: closed(outcome.regions) }
  }
  if (outcome.kind === 'choose') {
    // Two that come down to the same regions are one choice.
    const candidates = distinct(
      outcome.candidates
        .map((candidate) => ({ ...candidate, regions: closed(candidate.regions) }))
        .filter((candidate) => candidate.regions.length > 0),
    )
    return candidates.length === 0
      ? { kind: 'take', act: outcome.act, regions: [], candidate: null }
      : choose(outcome.act, outcome.region, candidates)
  }
  return outcome
}

/**
 * What a click (or Shift-click) on `region` does, per the spec's Clicks table (D-9, D-15, D-23,
 * D-31): a click takes one region, a Shift-click a whole feature. Drawing a feature, a click away
 * from the selection also takes the faces between; with `alone` (Alt held), the region alone.
 * Where the open folder's direction can't reach, it takes nothing (D-70, D-72). `along`, the
 * clicked face's own direction, picks which reading of its faces a 3+2 setup's Adopt offers.
 */
export const clickOutcome = (
  ctx: ClickContext,
  region: number,
  shift: boolean,
  alone = false,
  along: PlanDirection | null = null,
): ClickOutcome => {
  const { world, at } = ctx
  // Editing a hole's group, a click stages one of its holes out or back; anything else is nothing.
  if (ctx.group) {
    const hole = ctx.group.holes.find((each) => each.regions.includes(region))
    return {
      kind: 'take',
      act: 'toggle',
      regions: hole ? ascending(hole.regions) : [],
      candidate: null,
    }
  }
  // A Z axis is picked from a face's own axis (`pickAxis`), never from what reads it.
  if (at.kind === 'aim') {
    return choose('select', region, candidatesAt(world, region, null))
  }
  // A hole selected is its group selected (D-12).
  if (at.kind === 'locked' || at.kind === 'inspect') {
    return grouped(ctx, choose('select', region, candidatesAt(world, region, null)))
  }
  if (at.kind === 'tray') {
    const outcome =
      shift || ctx.noprep
        ? grouped(ctx, choose('toggle', region, candidatesAt(world, region, null)))
        : single('toggle', region)
    // Toolpath Decides starts with every open region selected: a click adds to it, never takes an
    // open region out (D-62).
    return at.tray === 'open' ? withoutOpen(world, outcome) : outcome
  }
  const folder = stagingFolder(world, at, ctx.editing)
  // A folder holding folders has no region tools (D-27): a click selects, as in Inspect, but in
  // an edit of one of its rows (D-38).
  if (!folder) {
    return grouped(ctx, choose('select', region, candidatesAt(world, region, null)))
  }
  const direction = folder.direction
  const creating = ctx.mode === 'create' && !ctx.noprep
  // A feature a folder facing this way holds opens for editing on any of its regions, reached or
  // not (D-9).
  if (creating && !ctx.editing && !shift && ctx.selection.length === 0) {
    const homes = homesFrom(world, region, direction, at.id)
    if (homes.length > 0) {
      return choose('edit', region, homes)
    }
  }
  const reach = reachableFrom(world, folder)
  // A 3+2 setup's region read only from directions it does not reach: said as its tilt refuses it.
  const beyond = (): ClickOutcome | null => {
    const read = folder.reaches
      ? folderReadings(world, folder).find(
          (each) =>
            each.regions.includes(region) &&
            !each.unplannable &&
            !cutsFrom(folder, each.direction) &&
            folder.setupReaches?.(each.direction) !== true,
        )
      : undefined
    return read ? { kind: 'beyond', region, direction: read.direction } : null
  }
  // Out of the folder's reach, a region is not taken, only said (D-70) — but what is in hand already
  // (selected, staged, being edited, or the folder's own) still comes out, and no feature is offered
  // that would bring one in (D-72). A stale feature's regions are an older analysis's (D-44).
  const inHand = new Set([
    ...ctx.selection,
    ...(ctx.inHand ?? []),
    ...(ctx.adopt ?? []).flatMap((item) => item.regions),
    ...folder.held.filter((held) => !held.stale).flatMap((held) => held.regions),
  ])
  const takes = (face: number) => !outOfReach(reach, face) || inHand.has(face)
  if (!takes(region)) {
    return (!ctx.editing && !creating ? beyond() : null) ?? { kind: 'unreachable', region }
  }
  const reachable = (candidates: Array<Candidate>) =>
    candidates.filter((candidate) => candidate.regions.every(takes))
  if (ctx.editing || creating) {
    const read = reachable(candidatesAt(world, region, direction))
    return shift
      ? grouped(ctx, choose('toggle', region, read))
      : (freshHoleGroup(ctx, read) ?? drawn(ctx, region, alone, reach))
  }
  const read = adoptCandidates(world, at.id, region, along)
  const candidates = reachable(read)
  if (candidates.length === 0) {
    return read.length === 0
      ? (beyond() ?? { kind: 'miss', region, direction })
      : { kind: 'unreachable', region }
  }
  // A feature mapped here, as Confirm would leave the folder, comes off at once; only a region
  // with none mapped asks (D-86). A stale feature's regions name other faces now (D-44).
  const staged = (regions: ReadonlyArray<number>) =>
    ctx.adopt?.find((item) => sameSet(item.regions, regions))
  // A frame's own come off; what its setup holds in another frame is moved in (`heldInView`).
  const mapped = candidates.filter((candidate) => {
    const item = staged(candidate.regions)
    return item
      ? item.op === 'add'
      : heldInView(folder).some((held) => !held.stale && sameSet(held.regions, candidate.regions))
  })
  return grouped(ctx, choose('stageAdopt', region, mapped.length > 0 ? mapped : candidates))
}

/**
 * What hover lights for `region`: what a click would take, the region alone where it would ask,
 * and nothing where Adopt has nothing to take or the folder's direction can't reach it (D-70).
 */
export const hoverRegions = (
  ctx: ClickContext,
  region: number,
  shift: boolean,
  alone = false,
): Array<number> => {
  // Picking a Z axis lights the face under the pointer, not what reads it (D-48).
  if (ctx.at.kind === 'aim') {
    return [region]
  }
  const outcome = clickOutcome(ctx, region, shift, alone)
  return outcome.kind === 'take' ? outcome.regions : outcome.kind === 'choose' ? [region] : []
}

/** The part's features reading `region` from `direction`. */
export const readingsAt = (world: SessionWorld, region: number, direction: PlanDirection) =>
  world.readings.filter(
    (reading) => reading.regions.includes(region) && sameDirection(reading.direction, direction),
  )

/**
 * D-23: Adopt's hint where nothing at the region can be taken. No feature reads it from the
 * folder's direction: Create/Edit makes one, where the part has a preparationId (D-39). Where one
 * does, but no tool cuts it, main's refusal says so; else it is here already — a 3+2 setup or frame
 * (`folderId`) holding it from this direction (`heldHere`).
 */
export const adoptMissText = (
  world: SessionWorld,
  region: number,
  direction: PlanDirection,
  noprep: boolean,
  folderId?: string,
) => {
  const read = readingsAt(world, region, direction)
  if (read.length === 0) {
    return `No feature reads region ${region} from ${world.directionName(direction)}.${noprep ? '' : ' Use Create/Edit to make one.'}`
  }
  if (read.every((reading) => reading.unplannable)) {
    return refusalText({ kind: 'noTool' })
  }
  const folder = folderId ? folderOf(world, folderId) : undefined
  return `Already in this ${folder?.setupReaches ? 'frame' : 'setup'}.`
}

/** A feature Adopt has staged: to pin (`tag`) or to take out of the folder (`ref`). */
export interface AdoptItem {
  op: 'add' | 'remove'
  key: string
  regions: Array<number>
  label: string
  /** The direction it is cut from; absent, the folder's own. */
  direction?: PlanDirection
  tag?: string
  ref?: FeatureRef
}

/**
 * Adopt stages (D-2, D-13): a feature clicked is listed as added, or, already in this folder, as
 * removed; clicked again it comes off the list.
 */
export const stageAdopt = (
  pending: ReadonlyArray<AdoptItem>,
  folder: SessionFrame,
  candidate: Candidate,
): Array<AdoptItem> => {
  const at = pending.findIndex((item) => sameSet(item.regions, candidate.regions))
  if (at >= 0) {
    return pending.filter((_, i) => i !== at)
  }
  // In a frame, one its setup holds over the same faces from another frame is what the add moves
  // here, never a feature to take out (`heldInView`).
  const held = heldInView(folder).find((each) => sameSet(each.regions, candidate.regions))
  return [
    ...pending,
    held
      ? {
          op: 'remove',
          key: held.key,
          regions: ascending(held.regions),
          label: held.label,
          direction: heldDirection(folder, held),
          ref: held.ref,
        }
      : {
          op: 'add',
          key: candidate.key,
          regions: candidate.regions,
          label: candidate.label,
          direction: candidate.direction,
          tag: candidate.key,
        },
  ]
}

/**
 * Adopt stages a hole with its group (D-12): `candidate` as `stageAdopt` does, and every other hole
 * of its group (`withHoleGroup`) the same way — all on the list, or all off it.
 */
export const stageAdoptGroup = (
  pending: ReadonlyArray<AdoptItem>,
  folder: SessionFrame,
  candidate: Candidate,
  group: ReadonlyArray<Candidate>,
): Array<AdoptItem> => {
  const after = stageAdopt(pending, folder, candidate)
  const listed = (items: ReadonlyArray<AdoptItem>, each: Candidate) =>
    items.some((item) => sameSet(item.regions, each.regions))
  const on = listed(after, candidate)
  return group.reduce(
    (next, member) => (listed(next, member) === on ? next : stageAdopt(next, folder, member)),
    after,
  )
}

/**
 * What Create makes of a selection over holes (Q-3, Q-12): a hole every face of which is selected is
 * pinned as the folder reads it, so it stays a hole in its group (one the folder holds already is
 * left be; one Toolpath cannot plan is a face like any other); a hole partly selected is a custom
 * feature of its faces alone, one per hole, never one feature with faces of another; the rest is
 * one feature, as ever. Null where that comes to the one feature Create makes anyway, or to nothing
 * at all: its `assignRegions`.
 */
export const createActionsOf = (
  world: SessionWorld,
  folderId: string,
  selection: ReadonlyArray<number>,
  share: boolean,
): Array<DraftAction> | null => {
  const folder = folderOf(world, folderId)
  if (!folder) {
    return null
  }
  const selected = new Set(selection)
  const holes = distinct(
    world.readings
      .filter(
        (reading) =>
          isHoleType(reading.type) &&
          sameDirection(reading.direction, folder.direction) &&
          reading.regions.some((region) => selected.has(region)),
      )
      .map(fromReading),
  )
  const whole = (hole: Candidate) => hole.regions.every((region) => selected.has(region))
  const plannable = (hole: Candidate) =>
    !world.readings.find((each) => each.key === hole.key)?.unplannable
  const heldAlready = (hole: Candidate) =>
    folder.held.some((held) => sameSet(held.regions, hole.regions))
  const held = holes.filter((hole) => whole(hole) && heldAlready(hole))
  const pinned = holes.filter((hole) => whole(hole) && !heldAlready(hole) && plannable(hole))
  const partly = holes.filter((hole) => !whole(hole))
  const parts = partly.map((hole) => hole.regions.filter((region) => selected.has(region)))
  const taken = new Set([...pinned, ...held, ...partly].flatMap((hole) => hole.regions))
  const rest = selection.filter((region) => !taken.has(region))
  const features = [...parts, ...(rest.length > 0 ? [rest] : [])]
  const nothingNew = pinned.length === 0 && features.length === 0
  if (nothingNew || (pinned.length === 0 && held.length === 0 && features.length <= 1)) {
    return null
  }
  return [
    ...(pinned.length > 0
      ? [
          {
            kind: 'adopt' as const,
            setupId: folderId,
            direction: folder.direction,
            pin: pinned.map((hole) => hole.key),
            takeOut: [],
            share,
          },
        ]
      : []),
    ...features.map((regions) => ({
      kind: 'assignRegions' as const,
      setupId: folderId,
      direction: folder.direction,
      regions: ascending(regions),
      share,
    })),
  ]
}

/**
 * How a setup states the reading `tag`, as a list of none or one: by its tag, or one read from a
 * tilt direction (`tiltReadings`) by its faces and type, as one of its own — a tilt direction's
 * tags change with the tilt and the part's directions, so a tag would not last. A tilt reading with
 * no analysis to number its faces by (`preparationId`) is stated not at all, never by its tag:
 * `offeredTo` offers it nowhere.
 */
const statedAs = (
  world: SessionWorld,
  tag: string,
  from: { direction?: PlanDirection },
): Array<DraftFeature> => {
  const tilt = world.tiltReadings?.find((each) => each.key === tag)
  if (!tilt) {
    return [{ tag, ...from }]
  }
  return world.preparationId
    ? [
        {
          custom: {
            regions: ascending(tilt.regions),
            preparationId: world.preparationId,
            featureType: tilt.type,
          },
          ...from,
        },
      ]
    : []
}

/**
 * Adopt's Confirm: one edit. A 3+2 setup's adds its features, each from its own direction
 * (`addFeatures`, which stores the setup's own as absent, and moves each from wherever else it
 * was) — a frame's from the frame's; `share` keeps what they overlap elsewhere (Keep Both). Any
 * other's pins and takes out (`adopt`).
 */
export const adoptActionOf = (
  folder: SessionFrame,
  pending: ReadonlyArray<AdoptItem>,
  share: boolean,
  world: SessionWorld,
): DraftAction =>
  folder.reaches
    ? {
        kind: 'addFeatures',
        setupId: folder.id,
        features: pending.flatMap((item) =>
          item.op === 'add' && item.tag
            ? statedAs(world, item.tag, item.direction ? { direction: item.direction } : {})
            : [],
        ),
        share,
      }
    : {
        kind: 'adopt',
        setupId: folder.id,
        direction: folder.direction,
        pin: pending.flatMap((item) => (item.op === 'add' && item.tag ? [item.tag] : [])),
        takeOut: pending.flatMap((item) => (item.op === 'remove' && item.ref ? [item.ref] : [])),
        share,
      }

/**
 * Features taken out of setup `setupId` as the edits that do it, in order: its own by place, last
 * first, then pins (`remove`).
 */
export const takeOutActions = (
  setupId: string,
  refs: ReadonlyArray<FeatureRef>,
): Array<DraftAction> => {
  const own: Array<DraftAction> = refs
    .flatMap((ref) => ('custom' in ref ? [ref.custom] : []))
    .sort((a, b) => b - a)
    .map((index) => ({ kind: 'unassignCustom', setupId, index }))
  const tags = refs.flatMap((ref) => ('tag' in ref ? [ref.tag] : []))
  return tags.length > 0
    ? [...own, { kind: 'remove', ids: [], features: tags.map((tag) => ({ tag, setupId })) }]
    : own
}

/** An own feature's identity across an edit: its direction and its regions. */
const ownKey = (feature: DraftFeature, setup: Pick<DraftSetup, 'direction'>): string | null =>
  isTagFeature(feature)
    ? null
    : JSON.stringify([featureDirection(setup, feature), ascending(feature.custom.regions)])

/**
 * Adopt's Confirm as the edits it makes, in order, as one step: a 3+2 setup's or frame's features
 * staged out taken out of its setup (`takeOutActions`) and what it adds (`adoptActionOf`); any other
 * folder's, its one `adopt`. Tried on `tried`'s draft, what it adds goes first, so a frame whose
 * last feature is swapped for another keeps its place and number; what is staged out is then named
 * as the add left it (`leftOf`) — before it where that can't be told apart after it.
 */
export const adoptActionsOf = (
  folder: SessionFrame,
  pending: ReadonlyArray<AdoptItem>,
  share: boolean,
  world: SessionWorld,
  tried?: { draft: Constraints; rules: PlanRules },
): Array<DraftAction> => {
  const add = adoptActionOf(folder, pending, share, world)
  if (!folder.reaches) {
    return [add]
  }
  const out = pending.flatMap((item) => (item.op === 'remove' && item.ref ? [item.ref] : []))
  const adds = add.kind === 'addFeatures' && add.features.length === 0 ? [] : [add]
  const first = [...takeOutActions(folder.id, out), ...adds]
  if (!tried || adds.length === 0 || out.length === 0) {
    return first
  }
  const after = applyDraftAction(tried.draft, add, tried.rules)
  const before = tried.draft.setups.find((setup) => setup.id === folder.id)
  const landed = 'draft' in after ? after.draft.setups.find((s) => s.id === folder.id) : undefined
  if (!before || !landed) {
    return first
  }
  const left = leftOf(before, landed, add, tried.rules.regionsOf)
  const moved = out.map(left)
  return moved.every((refs): refs is Array<FeatureRef> => refs !== null)
    ? [...adds, ...takeOutActions(folder.id, moved.flat())]
    : first
}

/**
 * What an add taking over left of a feature a setup held: itself where it took none of it, the
 * pieces of the setup's own where it took some, none where it took it all. Null where another
 * feature cut the same way could have left one of them.
 */
const leftOf = (
  before: DraftSetup,
  landed: DraftSetup,
  add: DraftAction,
  regionsOf: PlanRules['regionsOf'],
): ((ref: FeatureRef) => Array<FeatureRef> | null) => {
  const regionsIn = (feature: DraftFeature) =>
    isTagFeature(feature) ? regionsOf(feature.tag) : feature.custom.regions
  const added = new Set(
    (add.kind === 'addFeatures' ? add.features : []).map((feature) => ownKey(feature, landed)),
  )
  const cutFrom = (piece: OwnFeature, feature: DraftFeature) => {
    const from = new Set(regionsIn(feature))
    return (
      sameDirection(featureDirection(landed, piece), featureDirection(before, feature)) &&
      piece.custom.regions.every((region) => from.has(region))
    )
  }
  return (ref) => {
    if (
      'tag' in ref &&
      landed.features.some((each) => isTagFeature(each) && tagKey(each.tag) === tagKey(ref.tag))
    ) {
      return [ref]
    }
    const was = before.features.find((each, index) =>
      'tag' in ref
        ? isTagFeature(each) && tagKey(each.tag) === tagKey(ref.tag)
        : index === ref.custom,
    )
    if (!was) {
      return null
    }
    const pieces = landed.features.flatMap((piece, custom) =>
      !isTagFeature(piece) && !added.has(ownKey(piece, landed)) && cutFrom(piece, was)
        ? [{ custom, piece }]
        : [],
    )
    // Whole still, it is itself, whatever else holds its regions.
    const whole = pieces.filter(({ piece }) => ownKey(piece, landed) === ownKey(was, before))
    if (whole.length === 1) {
      return whole.map(({ custom }) => ({ custom }))
    }
    const alone = pieces.every(
      ({ piece }) => before.features.filter((feature) => cutFrom(piece, feature)).length === 1,
    )
    return alone ? pieces.map(({ custom }) => ({ custom })) : null
  }
}

/**
 * Pin to…'s edit: `tags` stated in a folder, taking over — each from the direction it is read
 * from, a 3+2 setup's by `addFeatures`.
 */
export const pinActionOf = (
  folder: SessionFrame,
  tags: ReadonlyArray<string>,
  world: SessionWorld,
): DraftAction =>
  folder.reaches
    ? {
        kind: 'addFeatures',
        setupId: folder.id,
        features: tags.flatMap((tag) => {
          const direction = folderReadings(world, folder).find(
            (each) => each.key === tag,
          )?.direction
          return statedAs(world, tag, direction ? { direction } : {})
        }),
      }
    : {
        kind: 'adopt',
        setupId: folder.id,
        direction: folder.direction,
        pin: [...tags],
        takeOut: [],
        share: false,
      }

/** Whether two refs name the same feature of a folder: a pin by its tag, one of its own by place. */
export const sameRef = (a: FeatureRef, b: FeatureRef): boolean =>
  'tag' in a
    ? 'tag' in b && tagKey(b.tag) === tagKey(a.tag)
    : 'custom' in b && b.custom === a.custom

/** The feature a folder holds under this ref and these regions, if it still does. */
export const heldIn = (
  world: SessionWorld,
  folderId: string,
  ref: FeatureRef,
  regions: ReadonlyArray<number>,
): SessionHeld | undefined =>
  folderOf(world, folderId)?.held.find(
    (held) => sameRef(held.ref, ref) && sameSet(held.regions, regions),
  )

/**
 * What Create/Edit takes on from Adopt (D-73): its one staged feature, with the feature the open
 * folder holds for one staged for removal, to open for editing (D-9) — or a hole's group staged to
 * add, as every face of its holes (D-19). Null outside a folder, for any other staging, or for a
 * feature held on an older analysis, whose regions name other faces now (D-44).
 */
export const carryOf = (
  world: SessionWorld,
  folderId: string | null,
  adopt: ReadonlyArray<AdoptItem>,
): { item: AdoptItem; held: SessionHeld | null } | null => {
  const [item] = adopt
  if (folderId === null || !item) {
    return null
  }
  if (adopt.length > 1) {
    const folder = folderOf(world, folderId)
    if (!folder) {
      return null
    }
    const others = world.holeGroupOf?.(item.regions, folder.direction) ?? []
    const group = [item.regions, ...others]
    const wholeGroup =
      others.length === adopt.length - 1 &&
      adopt.every((each) => each.op === 'add' && group.some((hole) => sameSet(hole, each.regions)))
    return wholeGroup
      ? { item: { ...item, regions: ascending(adopt.flatMap((each) => each.regions)) }, held: null }
      : null
  }
  if (item.op === 'add') {
    return { item, held: null }
  }
  const held = item.ref ? heldIn(world, folderId, item.ref, item.regions) : undefined
  return held && !held.stale ? { item, held } : null
}

/** Whether `ref` is in the action's own list: what it takes out, or the feature it edits. */
const ownOf = (action: DraftAction, folderId: string, ref: FeatureRef): boolean => {
  const same = (other: FeatureRef) => sameRef(ref, other)
  if (action.kind === 'adopt') {
    return folderId === action.setupId && action.takeOut.some(same)
  }
  return action.kind === 'editFeature' && folderId === action.setupId && same(action.feature)
}

/** Whether a feature after the action is the one it makes: a pin it adds, or its regions as one. */
const madeBy = (
  action: DraftAction,
  folderId: string,
  ref: FeatureRef,
  regions: ReadonlyArray<number>,
): boolean => {
  if (action.kind === 'adopt' || action.kind === 'addFeatures') {
    const pinned =
      action.kind === 'adopt'
        ? action.pin
        : action.features.flatMap((feature) => (isTagFeature(feature) ? [feature.tag] : []))
    return (
      folderId === action.setupId &&
      'tag' in ref &&
      pinned.some((tag) => tagKey(tag) === tagKey(ref.tag))
    )
  }
  if (action.kind === 'assignRegions' || action.kind === 'editFeature') {
    const into = action.kind === 'editFeature' ? action.into : undefined
    return (
      (folderId === action.setupId || folderId === into) &&
      'custom' in ref &&
      sameSet(regions, action.regions)
    )
  }
  return false
}

/** What Confirm also does (D-41), as the staging box says it: see `confirmEffects`. */
export interface ConfirmEffects {
  /** One line per feature that loses regions or leaves its folder. */
  taken: Array<string>
  /** Each feature whose rest is cut into several (D-80), wherever it is. */
  split: Array<Split>
  /** What Toolpath may make of the feature Create or an edit makes (D-82); '' for none to say. */
  made: string
  unignored: string
}

/** A feature whose rest Confirm cuts into several (D-80): the regions taken from it, and its line. */
export interface Split {
  regions: Array<number>
  line: string
}

/**
 * What a staged row or region chip holding `regions` splits (D-82): the line of each feature it
 * takes regions from that is cut, a sentence each; null where it splits none.
 */
export const splitTip = (
  splits: ReadonlyArray<Split>,
  regions: ReadonlyArray<number>,
): string | null => {
  const lines = splits
    .filter((split) => split.regions.some((region) => regions.includes(region)))
    .map((split) => `${split.line}.`)
  return lines.length > 0 ? lines.join(' ') : null
}

/** Nothing staged, or an action refused: Confirm does nothing more. */
export const NO_EFFECTS: ConfirmEffects = { taken: [], split: [], made: '', unignored: '' }

/**
 * What a staging box's Confirm also does (D-41), read from the action carried out on the draft:
 * `taken`, one line for each feature but its own that leaves its folder or loses regions (its
 * folder named where that isn't the active one) — not one of the active folder's taken whole, whose
 * regions all stay there in what is added (D-76); `split`, each feature whose rest is cut into
 * several (D-80), into how many and by which regions, said wherever it is; `made`, what Toolpath may make of the feature
 * Create or an edit makes (`madeWords`); and `unignored`, the ignored regions that stop being
 * ignored, as they do either way (D-40). Nothing for an action refused.
 */
export const confirmEffects = (
  world: SessionWorld,
  draft: Constraints,
  rules: PlanRules,
  action: DraftAction,
  /**
   * On overlap is offered, listing the losses Keep Both would spare itself (`overlapLines`): not
   * said again. A feature of the active setup loses its regions either way, so is still said.
   */
  overlapListed = false,
): ConfirmEffects => {
  const read = lossesOf(world, draft, rules, action)
  if (!read) {
    return NO_EFFECTS
  }
  const listed = overlapListed && 'share' in action
  // A feature, with its folder where that isn't the active one.
  const named = (loss: Loss) =>
    `${loss.feature}${loss.folderId === read.active ? '' : ` (${loss.folderName})`}`
  return {
    taken: read.losses
      .filter((loss) => (loss.folderId === read.active ? !loss.whole : !listed))
      .map((loss) =>
        loss.whole
          ? `${loss.feature} leaves ${loss.folderName}`
          : `${named(loss)} loses ${plural(loss.regions.length, 'region')}`,
      ),
    split: read.losses
      .filter((loss) => loss.pieces > 1)
      .map((loss) => ({
        regions: loss.regions,
        line: `${named(loss)} splits into ${loss.pieces} features`,
      })),
    made: madeWords(world, read.after, rules, action),
    unignored:
      read.unignored > 0
        ? `${plural(read.unignored, 'region')} stop${read.unignored === 1 ? 's' : ''} being ignored`
        : '',
  }
}

/** One overlap a staged adopt or create makes (D-36), as the staging box lists it. */
export interface OverlapLine {
  key: string
  /** What is added: an adopted feature, or the regions selected. */
  added: string
  /** The feature in another folder it overlaps, and that folder. */
  feature: string
  folder: string
  folderId: string
}

/**
 * A staged adopt's or create's overlaps, line by line: each thing `added` and what it overlaps in
 * another setup, which Take Over takes and Keep Both shares, read as Take Over would
 * carry it out, so the lines hold under either setting. A feature Adopt takes out (`op: 'remove'`)
 * adds nothing. None for an action On overlap doesn't govern (Save always takes over; the trays).
 */
export const overlapLines = (
  world: SessionWorld,
  draft: Constraints,
  rules: PlanRules,
  action: DraftAction,
  added: ReadonlyArray<{ label: string; regions: ReadonlyArray<number>; op?: AdoptItem['op'] }>,
): Array<OverlapLine> => {
  if (!('share' in action)) {
    return []
  }
  const read = lossesOf(world, draft, rules, { ...action, share: false })
  if (!read) {
    return []
  }
  return read.losses
    .filter((loss) => loss.folderId !== read.active)
    .flatMap((loss) => {
      const lost = new Set(loss.regions)
      return added.flatMap((each, index) =>
        each.op !== 'remove' && each.regions.some((region) => lost.has(region))
          ? [
              {
                key: `${index}|${loss.folderId}|${loss.key}`,
                added: each.label,
                feature: loss.feature,
                folder: loss.folderName,
                folderId: loss.folderId,
              },
            ]
          : [],
      )
    })
}

/** Regions a feature in a folder loses to an action: all of them (`whole`), or some. */
interface Loss {
  /** The feature's key in its folder (`SessionHeld.key`). */
  key: string
  feature: string
  folderId: string
  folderName: string
  regions: Array<number>
  whole: boolean
  /** How many features what's left of it is cut into (D-80); 0 where it loses them all. */
  pieces: number
}

/** A setup's features as regions, each by its ref: its pins by tag, its own by place. */
const featuresOf = (
  setup: Constraints['setups'][number],
  rules: PlanRules,
): Array<{ ref: FeatureRef; regions: ReadonlyArray<number> }> =>
  setup.features.map((feature, custom) =>
    isTagFeature(feature)
      ? { ref: { tag: feature.tag }, regions: rules.regionsOf(feature.tag) }
      : { ref: { custom }, regions: feature.custom.regions },
  )

/**
 * What an action takes from the features it doesn't make, carried out on the draft (`after`): each
 * feature but its own that loses regions (`whole` where it loses them all, else the features what's
 * left of it becomes), and how many ignored regions stop being ignored. Null for an action refused.
 */
const lossesOf = (
  world: SessionWorld,
  draft: Constraints,
  rules: PlanRules,
  action: DraftAction,
): {
  active: string | null
  after: Constraints
  losses: Array<Loss>
  unignored: number
} | null => {
  const result = applyDraftAction(draft, action, rules)
  if ('refused' in result) {
    return null
  }
  const active =
    action.kind === 'editFeature'
      ? (action.into ?? action.setupId)
      : 'setupId' in action
        ? action.setupId
        : null
  const losses: Array<Loss> = []
  for (const folder of world.folders) {
    const setup = result.draft.setups.find((each) => each.id === folder.id)
    const features = setup ? featuresOf(setup, rules) : []
    // The regions the folder still holds in features other than the one the action makes.
    const kept = new Set(
      features.flatMap(({ ref, regions }) =>
        madeBy(action, folder.id, ref, regions) ? [] : [...regions],
      ),
    )
    for (const held of folder.held) {
      if (ownOf(action, folder.id, held.ref)) {
        continue
      }
      const lost = held.regions.filter((region) => !kept.has(region))
      if (lost.length > 0) {
        const left = new Set(held.regions.filter((region) => kept.has(region)))
        // What's left is cut into features of the folder's own, each wholly in it (D-80).
        const pieces = features.filter(
          ({ ref, regions }) =>
            'custom' in ref &&
            !madeBy(action, folder.id, ref, regions) &&
            regions.length > 0 &&
            regions.every((region) => left.has(region)),
        ).length
        losses.push({
          key: held.key,
          feature: held.label,
          folderId: folder.id,
          folderName: folder.name,
          regions: lost,
          whole: lost.length === held.regions.length,
          pieces,
        })
      }
    }
  }
  return {
    active: active ?? null,
    after: result.draft,
    losses,
    unignored: result.facts.unmarked.length,
  }
}

/**
 * What Toolpath may make of the feature Create or an edit makes, kept as drawn (D-81, D-82): where
 * its regions don't all touch, that Toolpath will read it as no feature; nothing where it is exactly
 * one reading from its folder's direction or keeps a type a plan read, nor for any other action.
 */
const madeWords = (
  world: SessionWorld,
  after: Constraints,
  rules: PlanRules,
  action: DraftAction,
): string => {
  if (
    (action.kind !== 'assignRegions' && action.kind !== 'editFeature') ||
    action.regions.length === 0
  ) {
    return ''
  }
  const folderId = action.kind === 'editFeature' ? (action.into ?? action.setupId) : action.setupId
  const folder = folderOf(world, folderId)
  const made = after.setups
    .find((setup) => setup.id === folderId)
    ?.features.flatMap((feature) => (isTagFeature(feature) ? [] : [feature.custom]))
    .find((feature) => sameSet(feature.regions, action.regions))
  if (!folder || !made || made.featureType) {
    return ''
  }
  if ((rules.readingsFrom?.(folder.direction) ?? []).some((each) => sameSet(each, made.regions))) {
    return ''
  }
  return rules.touching && piecesOf(made.regions, [], rules.touching).length > 1 ? MADE_APART : ''
}

/** A feature being edited: where it is, and where Save puts it (D-18). */
export interface Editing {
  folderId: string
  ref: FeatureRef
  key: string
  /** Its regions as the edit began. */
  regions: Array<number>
  label: string
  /** The active folder, facing the same way: a changed feature moves there on Save. */
  into: string
}

/** "Editing <feature>"'s name: with the setup it is edited from, where that is another. */
export const editingLabel = (editing: Editing, world: SessionWorld): string => {
  const from = folderOf(world, editing.folderId)?.name
  return editing.into !== editing.folderId && from
    ? `${editing.label} (from ${from})`
    : editing.label
}

/** Save's edit: the feature's regions replaced, moved into the active folder only if changed. */
export const saveActionOf = (editing: Editing, selection: ReadonlyArray<number>): DraftAction => {
  const changed = !sameSet(editing.regions, selection)
  return {
    kind: 'editFeature',
    setupId: editing.folderId,
    feature: editing.ref,
    regions: ascending(selection),
    ...(changed && editing.into !== editing.folderId ? { into: editing.into } : {}),
  }
}

/** The Ignore tray's Confirm label: "Ignore 2 regions", "Stop ignoring 1 region", "Ignore 1 · unignore 1". */
export const ignoreConfirmLabel = (
  selection: ReadonlyArray<number>,
  ignored: ReadonlyArray<number>,
): string => {
  const already = selection.filter((region) => ignored.includes(region)).length
  const fresh = selection.length - already
  if (selection.length === 0) {
    return 'Confirm'
  }
  if (fresh > 0 && already > 0) {
    return `Ignore ${fresh} · unignore ${already}`
  }
  return fresh > 0
    ? `Ignore ${plural(fresh, 'region')}`
    : `Stop ignoring ${plural(already, 'region')}`
}

/** Toolpath Decides' Confirm label: "Leave 3 to Toolpath". */
export const openConfirmLabel = (selection: ReadonlyArray<number>): string =>
  selection.length > 0 ? `Leave ${selection.length} to Toolpath` : 'Confirm'

/** The Ignore tray's Confirm: one edit, regions ignored and those ignored already let go. */
export const ignoreActionOf = (
  selection: ReadonlyArray<number>,
  ignored: ReadonlyArray<number>,
): DraftAction => ({ kind: 'ignoreRegions', ...ignoreSplit(selection, ignored) })

/** An Ignore selection split: regions to ignore, and those ignored already, to let go. */
const ignoreSplit = (
  selection: ReadonlyArray<number>,
  ignored: ReadonlyArray<number>,
): { ignore: Array<number>; unignore: Array<number> } => {
  const already = new Set(ignored)
  return {
    ignore: selection.filter((region) => !already.has(region)),
    unignore: selection.filter((region) => already.has(region)),
  }
}

/**
 * A Z axis picked on the part (spec "Picking a Z axis"): the face's own axis as the viewer read it
 * (a flat face's outward normal or a round face's axis from the end facing the camera), where it
 * came from, and whether Flip reversed it.
 */
export interface AxisPick {
  axis: PlanDirection
  from: 'plane' | 'round'
  flipped: boolean
  region: number
}

/**
 * How the box's Setup Z row reads a pick (D-60): by the face it came from — “Perpendicular to Region
 * 42” for a flat one, “Aligned with Region 17” for a round one, “, flipped” once Flip reversed it.
 */
export const pickLabel = (pick: AxisPick): string =>
  `${pick.from === 'plane' ? 'Perpendicular to' : 'Aligned with'} ${regionLabel([pick.region])}${pick.flipped ? ', flipped' : ''}`

/** The direction a pick names: its axis, reversed when flipped. */
export const pickedDirection = (pick: AxisPick): PlanDirection =>
  pick.flipped ? reversed(pick.axis) : pick.axis

/** What's staged: an edit, a selection (Create/Edit or a tray), Adopt's list, a Z axis picked. */
export interface StagedState {
  editing: Editing | null
  selection: ReadonlyArray<number>
  adopt: ReadonlyArray<AdoptItem>
  axis: AxisPick | null
  /** A hole's group being edited: its holes staged out are the selection's (D-13). */
  group: GroupEdit | null
}

/** The holes of a group being edited that are staged out: every face of each selected. */
export const groupOut = (
  staged: Pick<StagedState, 'group' | 'selection'>,
): Array<{ tag: string; regions: ReadonlyArray<number> }> =>
  (staged.group?.holes ?? []).filter((hole) =>
    hole.regions.every((region) => staged.selection.includes(region)),
  )

/** Whether something is staged and not yet confirmed. */
export const isStaged = (staged: StagedState): boolean =>
  staged.group !== null ||
  staged.editing !== null ||
  staged.selection.length > 0 ||
  staged.adopt.length > 0 ||
  staged.axis !== null

/** What a Z axis is picked for: a new setup, or a setup's workholding orientation. */
export type AimFor = 'add' | 'face' | 'addFrame' | 'turnFrame'

/** Each aim's Confirm, and what it does. */
const AIM_CONFIRM: Record<AimFor, { label: string; tip: string }> = {
  add: { label: 'Add setup', tip: 'Add a setup cut from the picked direction.' },
  face: { label: 'Set orientation', tip: 'Hold the part with the picked side facing up.' },
  addFrame: { label: 'Add frame', tip: 'Add a frame cut from the picked direction.' },
  turnFrame: { label: 'Set direction', tip: 'Cut this frame from the picked direction.' },
}

/**
 * The footer of a Z axis being picked (D-48, D-52): Add setup or a setup's workholding
 * orientation, live once something is picked that no other setup faces.
 */
export const aimFooter = (aim: AimFor, picked: boolean, taken: string | null): Footer => {
  const { label, tip } = AIM_CONFIRM[aim]
  if (!picked) {
    return { label, live: false, tip: 'Click a flat face or a round one on the part first' }
  }
  if (taken) {
    return { label, live: false, tip: `${taken} already faces this way.` }
  }
  return { label, live: true, tip }
}

/** The one footer of a staging box (D-32): Discard and Confirm named for its action. */
export interface Footer {
  label: string
  /** Disabled while nothing is staged, but Editing's, which is always live. */
  live: boolean
  /** Discard's, where it is live though Confirm is not: an edit open drops at any time. */
  discard?: boolean
  /** Confirm's tooltip: what it does, or why it is off; null for none. */
  tip: string | null
}

const SELECT_FIRST = 'Click regions on the part to select them first'

/** The footer of a box that stages. */
export const footerOf = (
  box:
    /** A setup's or a frame's. */
    { kind: 'folder'; mode: SelectionMode } | { kind: 'tray'; tray: TrayKind } | { kind: 'group' },
  staged: StagedState,
  ignored: ReadonlyArray<number>,
): Footer => {
  // A group's edit, in its own box or in the card of the setup it is edited in.
  if (box.kind === 'group' || staged.group) {
    const out = groupOut(staged).length
    return out > 0
      ? {
          label: `Take ${plural(out, 'hole')} out`,
          live: true,
          tip: 'Each a group of its own, left to Toolpath.',
        }
      : {
          label: 'Take holes out',
          live: false,
          discard: true,
          tip: 'Click holes of the group on the part, or their chips, first',
        }
  }
  if (box.kind === 'folder' && staged.editing) {
    return staged.selection.length > 0
      ? {
          label: 'Save',
          live: true,
          tip: 'Save the feature with these regions; any taken out are left open.',
        }
      : {
          label: 'Save, removing the feature',
          live: true,
          tip: 'Remove the feature: none of its regions are left.',
        }
  }
  if (box.kind === 'folder' && box.mode === 'adopt') {
    const live = staged.adopt.length > 0
    return {
      label: 'Confirm',
      live,
      tip: live
        ? 'Pin the added features here and take out the struck-through ones.'
        : 'Click features on the part to list them first',
    }
  }
  const live = staged.selection.length > 0
  if (box.kind === 'folder') {
    return {
      label: 'Create feature',
      live,
      tip: live ? 'Make the selected regions one new feature here.' : SELECT_FIRST,
    }
  }
  return box.tray === 'ignore'
    ? {
        label: ignoreConfirmLabel(staged.selection, ignored),
        live,
        tip: live
          ? 'Ignore the selected regions; struck-through ones stop being ignored.'
          : SELECT_FIRST,
      }
    : {
        label: openConfirmLabel(staged.selection),
        live,
        tip: live
          ? 'Leave the selected regions to Toolpath, out of every setup and Ignore.'
          : SELECT_FIRST,
      }
}

/** What the page has up, for Escape. */
export interface EscapeState extends StagedState {
  feature: boolean
  adding: boolean
  open: boolean
}

/**
 * Escape backs out one step (D-43): what's staged (an edit — a hole group's too, D-21 — a selection,
 * Adopt's list) as Discard
 * does, then the feature box, then Add folder, then the open box, back to Inspect. Null with nothing
 * to back out of. The pop-up and menus take Escape first, before the page reads it.
 */
export const escapeStep = (
  state: EscapeState,
): 'group' | 'editing' | 'selection' | 'adopt' | 'axis' | 'feature' | 'adding' | 'close' | null => {
  if (state.axis) {
    return 'axis'
  }
  if (state.group) {
    return 'group'
  }
  if (state.editing) {
    return 'editing'
  }
  if (state.selection.length > 0) {
    return 'selection'
  }
  if (state.adopt.length > 0) {
    return 'adopt'
  }
  if (state.feature) {
    return 'feature'
  }
  if (state.adding) {
    return 'adding'
  }
  return state.open ? 'close' : null
}

/** The box the right column shows (D-28): worked out from page state alone. */
export type BoxKind =
  | 'prompt'
  | 'feature'
  | 'group'
  | 'part'
  | 'folder'
  | 'tray'
  | 'holes'
  | 'folded'
  | 'aim'

export const boxOf = (state: {
  /** A Z axis being picked (D-48): its box, over whatever else is open. */
  aim?: boolean
  /** A hole group pinned nowhere being edited (D-21): its own box, over the feature box it opened from. */
  group?: boolean
  /** The Holes box (D-11): under a feature selected from it, as a tray box is. */
  holes?: boolean
  feature: boolean
  folder: { tools: boolean } | null
  tray: TrayKind | null
  part: boolean
  locked: boolean
}): BoxKind => {
  if (state.aim && !state.locked) {
    return 'aim'
  }
  if (state.group && !state.locked) {
    return 'group'
  }
  if (state.feature) {
    return 'feature'
  }
  if (state.folder) {
    return state.folder.tools && !state.locked ? 'folder' : 'folded'
  }
  if (state.tray) {
    return 'tray'
  }
  if (state.holes) {
    return 'holes'
  }
  return state.part ? 'part' : 'prompt'
}

/** The feature box's back link: to the folder, tray or part it replaced; null for none. */
export const backLabel = (state: {
  folderName: string | null
  tray: TrayKind | null
  /** The Holes box, which a group's feature box opened over. */
  holes?: boolean
  part: boolean
}): string | null => {
  const to =
    state.folderName ??
    (state.tray === 'ignore'
      ? 'Ignore'
      : state.tray === 'open'
        ? 'Toolpath Decides'
        : state.holes
          ? 'Holes'
          : state.part
            ? 'Part'
            : null)
  return to ? `‹ ${to}` : null
}

/** The folders holding each region, by id. */
const holdersOf = (world: SessionWorld, region: number): Array<SessionFrame> =>
  world.folders.filter((folder) => folder.held.some((held) => held.regions.includes(region)))

/** Where a folder holds what it cuts from `direction`: "Setup 2", or a 3+2 setup's "Setup 2 · Frame 1". */
const placeName = (folder: SessionFrame, direction: PlanDirection): string => {
  const frame = folder.frameOf?.(direction)
  return frame ? `${folder.name} · ${frame}` : folder.name
}

/** Where a feature's regions are now, in words: "Pinned to Folder 2 · from +Z", "Toolpath Decides". */
export const regionStatus = (world: SessionWorld, regions: ReadonlyArray<number>): string => {
  if (regions.length === 0) {
    return 'Toolpath Decides'
  }
  const ignored = new Set(world.ignored)
  const stateOf = (region: number) => {
    const folders = holdersOf(world, region).map((folder) => folder.id)
    return {
      ignored: ignored.has(region),
      folders,
      key: `${String(ignored.has(region))}|${folders.join(',')}`,
    }
  }
  const states = regions.map(stateOf)
  const first = states[0]!
  if (states.every((state) => state.key === first.key)) {
    if (first.ignored) {
      return 'Ignored'
    }
    if (first.folders.length > 0) {
      return `Pinned to ${first.folders
        .flatMap((id) => {
          const folder = folderOf(world, id)
          if (!folder) {
            return []
          }
          const held = folder.held.find((each) => each.regions.includes(regions[0]!))
          const direction = held ? heldDirection(folder, held) : folder.direction
          return [`${placeName(folder, direction)} · from ${world.directionName(direction)}`]
        })
        .join(' and ')}`
    }
    return 'Toolpath Decides'
  }
  const cut = states.filter((state) => !state.ignored && state.folders.length > 0).length
  return `Mixed: ${cut} of ${plural(regions.length, 'region')} cut`
}

/** A Pin to… item: a folder to pin the reading from its direction into, or why there's none. */
export type PinToItem =
  | { kind: 'folder'; folderId: string; label: string; sub: string; tag: string }
  | { kind: 'none'; label: string; sub: string }

/**
 * Pin to… (D-33): only folders cutting from a direction this exact feature is read from
 * (`cutsFrom`), each pinning that reading, and taking over. To cut it from another direction, use
 * Create/Edit.
 */
export const pinToMenu = (
  world: SessionWorld,
  regions: ReadonlyArray<number>,
  noprep: boolean,
): Array<PinToItem> => {
  const exact = world.readings.filter((reading) => sameSet(reading.regions, regions))
  const pinnable = exact.filter((reading) => !reading.unplannable)
  const offered = world.folders.flatMap((folder) => {
    const reading = pinnable.find((each) => cutsFrom(folder, each.direction))
    return folder.tools && reading ? [{ folder, reading }] : []
  })
  if (offered.length === 0 && exact.length > 0 && pinnable.length === 0) {
    return [{ kind: 'none', label: 'No tool can cut it', sub: 'nothing to pin' }]
  }
  if (offered.length === 0) {
    const names = [...new Set(pinnable.map((reading) => world.directionName(reading.direction)))]
    return [
      {
        kind: 'none',
        label:
          names.length > 0
            ? `No setup reaches ${names.join(' or ')}`
            : 'Not a feature Toolpath read',
        // No Create/Edit to point at without a preparationId (D-39).
        sub: noprep ? '' : 'use Create/Edit',
      },
    ]
  }
  return offered.map(({ folder, reading }) => ({
    kind: 'folder',
    folderId: folder.id,
    label: `Pin to ${folder.name}`,
    sub: regions.every((region) => folder.held.some((held) => held.regions.includes(region)))
      ? 'current'
      : `from ${world.directionName(reading.direction)}`,
    tag: reading.key,
  }))
}

/**
 * What Pin to… pins (D-33): the reading `tag`, and where it is a hole, the other holes of its group
 * as the folder reads them (D-12) — those the folder holds already left out.
 */
export const pinToTags = (world: SessionWorld, folderId: string, tag: string): Array<string> => {
  const reading = world.readings.find((each) => each.key === tag)
  if (!reading) {
    return [tag]
  }
  const candidate = fromReading(reading)
  const { group } = withHoleGroup(
    { world, at: { kind: 'folder', id: folderId } },
    candidate,
    candidate.regions,
  )
  const held = folderOf(world, folderId)?.held ?? []
  return [
    tag,
    ...group.flatMap((each) =>
      held.some((own) => sameSet(own.regions, each.regions)) ? [] : [each.key],
    ),
  ]
}

/** A pencil in the feature box: the feature a folder holds, to edit there. */
export interface EditPencil {
  folderId: string
  key: string
  ref: FeatureRef
  regions: Array<number>
  /** The feature's own name, for "Editing <feature>". */
  name: string
  label: string
}

/**
 * The feature box's pencils: one per folder holding exactly these regions (a multi-touch feature
 * has one per folder); where none holds them exactly, one per feature they overlap. None for a
 * stale feature (D-44).
 */
export const editPencils = (
  world: SessionWorld,
  regions: ReadonlyArray<number>,
): Array<EditPencil> => {
  const holders = world.folders.flatMap((folder) =>
    folder.tools
      ? folder.held
          .filter((held) => !held.stale && held.regions.some((region) => regions.includes(region)))
          .map((held) => ({ folder, held, exact: sameSet(held.regions, regions) }))
      : [],
  )
  const shown = holders.some((each) => each.exact) ? holders.filter((each) => each.exact) : holders
  return shown.map(({ folder, held, exact }) => ({
    folderId: folder.id,
    key: held.key,
    ref: held.ref,
    regions: ascending(held.regions),
    name: held.label,
    // A 3+2 setup's feature is edited in its frame: the pencil names it, as Pinned does.
    label: `Edit in ${placeName(folder, heldDirection(folder, held))}${exact ? '' : ` · ${held.label}`}`,
  }))
}

/** The directions this exact feature is read from, named: the feature box's Read from. */
export const readFrom = (world: SessionWorld, regions: ReadonlyArray<number>): string => {
  const names = [
    ...new Set(
      world.readings
        .filter((reading) => sameSet(reading.regions, regions))
        .map((reading) => world.directionName(reading.direction)),
    ),
  ]
  return names.length > 0 ? names.join(', ') : '—'
}

/** The regions not open: ignored, or in some folder's feature. */
const notOpen = (world: SessionWorld): Set<number> =>
  new Set([
    ...world.ignored,
    ...world.folders.flatMap((folder) => folder.held.flatMap((held) => held.regions)),
  ])

/** Whether every region is open: in no folder's feature and not ignored. */
export const allOpen = (world: SessionWorld, regions: ReadonlyArray<number>): boolean => {
  const taken = notOpen(world)
  return regions.every((region) => !taken.has(region))
}

/** The feature box's Ignore, or Unignore where every region is ignored already. */
export const ignoreToggleOf = (
  world: SessionWorld,
  regions: ReadonlyArray<number>,
): { label: 'Ignore' | 'Unignore'; action: DraftAction } => {
  const all = regions.every((region) => world.ignored.includes(region))
  return all
    ? { label: 'Unignore', action: { kind: 'ignoreRegions', ignore: [], unignore: [...regions] } }
    : { label: 'Ignore', action: { kind: 'ignoreRegions', ignore: [...regions], unignore: [] } }
}

/** A feature row's multi-touch tag: the other folders holding any of its regions. */
export const alsoPinnedTo = (
  world: SessionWorld,
  folderId: string,
  regions: ReadonlyArray<number>,
): Array<string> =>
  world.folders
    .filter(
      (folder) =>
        folder.id !== folderId &&
        folder.held.some((held) => held.regions.some((region) => regions.includes(region))),
    )
    .map((folder) => folder.name)

/** A pop-up row: the candidate's name, then its regions, direction (Inspect, trays) and folder. */
export const choiceRow = (
  world: SessionWorld,
  candidate: Candidate,
  withDirection: boolean,
): { label: string; sub: string } => {
  const holder = world.folders.find((folder) =>
    folder.held.some((held) => sameSet(held.regions, candidate.regions)),
  )
  return {
    label: candidate.label,
    sub: [
      plural(candidate.regions.length, 'region'),
      withDirection ? `from ${world.directionName(candidate.direction)}` : null,
      holder ? holder.name : null,
    ]
      .filter(Boolean)
      .join(' · '),
  }
}

/** A direction exactly as sent, as a key: what the page holds each ask and refusal under. */
export const directionKey = (direction: PlanDirection): string =>
  `${direction.x},${direction.y},${direction.z}`

/**
 * Where a folder's direction stands on the page (D-56, D-79): its features in; on their way; not
 * analyzed, to be asked for; or failed — Toolpath did not analyze it and is not on its way to it.
 */
export type DirectionStanding = 'analyzed' | 'analyzing' | 'unanalyzed' | 'failed'

/**
 * A direction's standing, from what the report and the part say of it (`directionAnalysis`) and
 * the page's own ask of it, `held`: none (undefined); its request out (null); or answered pending,
 * the part as the page held it then. That ask still says the direction is on its way while the part
 * is the one it held, or the report the part calls for is not in yet (`reportBehind`).
 *
 * One Toolpath never detected reads as on its way while the report held is behind the part's, or
 * none is held: never failed on a report not read yet (D-79).
 */
export const directionStanding = <Part>(
  analysis: DirectionAnalysis,
  held: Part | null | undefined,
  part: Part,
  reportBehind: boolean,
): DirectionStanding => {
  if (analysis === 'analyzed') {
    return 'analyzed'
  }
  const asking = held !== undefined && (held === null || held === part || reportBehind)
  if (analysis === 'analyzing' || (analysis === 'undetected' && reportBehind) || asking) {
    return 'analyzing'
  }
  return analysis === 'undetected' ? 'failed' : 'unanalyzed'
}

/**
 * Whether the report held is behind the one the summary calls for (`reportKey`), or none is held:
 * what it says of the directions may be from before the last analysis settled. Not once that one's
 * read has failed (`failedRead`): the part stays as it was, as it would without it.
 */
export const reportBehindOf = (
  held: { key: string | undefined } | null,
  reportKey: string,
  failedRead: { key: string } | null,
): boolean => held === null || (held.key !== reportKey && failedRead?.key !== reportKey)

/** The session's orange (D-37): staged to add or selected. */
export const PICKED_COLOR = 0xf97316
/** Light orange: what a click would take. */
export const HOVER_COLOR = 0xffb066

/** The regions the session paints over the plan's own colours (D-37). */
export interface SessionPaintInput {
  /** Selected, or staged to add with no folder open: orange. */
  picked: Iterable<number>
  /** Adopt's staged features for the open folder: in its colour, not orange (D-63). */
  own?: { regions: Iterable<number>; color: number } | undefined
  /** Staged to come out (Adopt removals, regions dropped while editing, unignored): bare (D-63). */
  dropping: Iterable<number>
  /** What a click would take, or a row lit: light orange; the pop-up open, its row in orange. */
  hover: Iterable<number>
  choosing: boolean
  /** The selection's colours where a view changes them (DFM's blue, D-78); else the oranges. */
  colors?: { picked: number; hover: number } | undefined
}

/**
 * The session's paint, over the plan's (D-37): fills for the regions it touches, and the set of
 * those regions, whose plan paint and hatch give way — a region staged to come out goes bare.
 */
export const sessionPaint = ({
  picked,
  own,
  dropping,
  hover,
  choosing,
  colors,
}: SessionPaintInput): {
  touched: Set<number>
  fills: Array<{ region: number; color: number; weight: number }>
} => {
  const pickedColor = colors?.picked ?? PICKED_COLOR
  const hoverColor = colors?.hover ?? HOVER_COLOR
  const pickedSet = new Set(picked)
  const ownSet = new Set(own?.regions ?? [])
  const hoverSet = new Set(hover)
  const touched = new Set([...pickedSet, ...ownSet, ...hoverSet, ...dropping])
  const fills: Array<{ region: number; color: number; weight: number }> = []
  for (const region of touched) {
    if (hoverSet.has(region)) {
      fills.push(
        choosing
          ? { region, color: pickedColor, weight: 0.9 }
          : { region, color: hoverColor, weight: 0.6 },
      )
    } else if (pickedSet.has(region)) {
      fills.push({ region, color: pickedColor, weight: 0.85 })
    } else if (own && ownSet.has(region)) {
      fills.push({ region, color: own.color, weight: 0.85 })
    }
  }
  return { touched, fills }
}

/**
 * A tray's regions as the session paints them (D-62): Toolpath Decides, every open region and those
 * staged to join it; Ignore, every ignored region and those staged to join, but those
 * staged to stop being ignored, which go bare — as Confirm splits them (`ignoreSplit`).
 */
export const trayPaint = (
  tray: TrayKind,
  selection: ReadonlyArray<number>,
  open: ReadonlyArray<number>,
  ignored: ReadonlyArray<number>,
): { picked: Array<number>; dropping: Array<number> } => {
  if (tray === 'open') {
    return { picked: [...open, ...selection], dropping: [] }
  }
  const { ignore, unignore } = ignoreSplit(selection, ignored)
  const stopping = new Set(unignore)
  return {
    picked: [...ignored.filter((region) => !stopping.has(region)), ...ignore],
    dropping: unignore,
  }
}
