import {
  regionsKey,
  sameDirection,
  tagKey,
  type FaceDirection,
  type HoleGroup,
  type HoleShape,
  type PlanDirection,
  type PlanSetupView,
  type StatedThread,
} from '@toolpath/plan'
import type { Units } from '@toolpath/quoting/units'
import { bareLength, threadLabel } from '../common/hole-names'
import { UNANALYZED_ARROW_COLOR } from '../viewer/plan-arrows'
import type { HolesBoxRow } from './hole-groups'
import type { HolesRowView } from './holes-box'
import { cssColor } from './plan-tree'
import { cutsFrom, type SessionFrame, type SessionReading } from './region-session'
import type { ThreadView } from './threads'

/*
  The Holes box's rows as the Plan page shows them (D-11), made from plain inputs: the page makes
  them again only as what they read changes, never for a hover over the box.
*/

/** Said where threads are only read: Review Plan (D-7). */
export const THREADS_IN_PLAN_PART = 'Threads are set in Plan Part.'

/** Why a hole's thread can't be set here — a locked plan, Review Plan, no analysis — or null. */
export const threadLockOf = (
  lockedTip: string | null,
  inResults: boolean,
  preparationId: string | null,
): string | null =>
  lockedTip ??
  (inResults ? THREADS_IN_PLAN_PART : null) ??
  (preparationId ? null : 'Analyze the part again to set threads.')

/** What a hole's thread is read from. */
export interface ThreadContext {
  /** The thread stated on a hole, by its faces (`statedThreadLookup`). */
  statedOn: (regions: ReadonlyArray<number>) => StatedThread | null | undefined
  /** Whether threads stated on an earlier analysis are kept (`staleThreadsOf`). */
  stale: boolean
  /** `threadLockOf`. */
  locked: string | null
}

/** A hole's thread as its feature box and its Holes row show it (D-10, D-18). */
export const threadViewOf = (
  regions: ReadonlyArray<number>,
  drawn: HoleShape,
  context: ThreadContext,
): ThreadView => ({
  holeDiameter: drawn.diameter,
  stated: context.statedOn(regions),
  modeled: drawn.thread,
  locked: context.locked,
  // On every hole, as any thread set there clears them all (`setThreadsEdit`): an entry's regions
  // may be on no hole of this analysis.
  stale: context.stale,
})

/** A setup or frame, as its dot is drawn: in the colour its row in the tree is drawn in. */
type Coloured = Pick<PlanSetupView, 'id' | 'setupId' | 'isFrame'> & {
  orientations: ReadonlyArray<FaceDirection>
}

/** A setup's or frame's colour, as its row in the tree draws it; null for one with no direction. */
export type RowColorOf = (row: Coloured) => number | null

/** A setup's or frame's dot colour (`RowColorOf`); grey for none, or one with no direction. */
export const dotColor = (each: Coloured | undefined, colorOf: RowColorOf): string =>
  cssColor((each ? colorOf(each) : null) ?? UNANALYZED_ARROW_COLOR)

/** The session's readings by their faces (`regionsKey`): a hole read two ways is under one key. */
export const readingsByFaces = (
  readings: ReadonlyArray<SessionReading>,
): Map<string, Array<SessionReading>> => {
  const byFaces = new Map<string, Array<SessionReading>>()
  for (const reading of readings) {
    const key = regionsKey(reading.regions)
    const listed = byFaces.get(key)
    if (listed) {
      listed.push(reading)
    } else {
      byFaces.set(key, [reading])
    }
  }
  return byFaces
}

/** The reading of the hole with these faces from `direction` (`readingsByFaces`); undefined for none. */
export const readingFacing = (
  readings: ReadonlyMap<string, ReadonlyArray<SessionReading>>,
  regions: ReadonlyArray<number>,
  direction: PlanDirection,
): SessionReading | undefined =>
  readings.get(regionsKey(regions))?.find((each) => sameDirection(each.direction, direction))

/** The reading of these faces a folder cuts from (`cutsFrom`): what it pins of them. */
export const readingCutBy = (
  readings: ReadonlyMap<string, ReadonlyArray<SessionReading>>,
  regions: ReadonlyArray<number>,
  folder: SessionFrame,
): SessionReading | undefined =>
  readings.get(regionsKey(regions))?.find((each) => cutsFrom(folder, each.direction))

/** Where the part's holes are, and where they can go, as the folder cells say it. */
export interface FolderContext {
  inResults: boolean
  /** Review Plan: the setup Toolpath cuts a hole in (`PlanDetailsFind.resultSetup`). */
  resultSetupOf: (tag: string) => { id: string; name: string } | null
  /** Review Plan's setups, in the order the page numbers them. */
  resultSetups: ReadonlyArray<Coloured>
  /** Plan Part: the folder each feature is pinned in, by `tagKey`. */
  homes: ReadonlyMap<string, { id: string }>
  /** Every folder of the tree, in tree order. */
  folders: ReadonlyArray<Coloured>
  /** A folder's name with the folders it is in (`PlanDetailsFind.path`). */
  pathOf: (id: string) => string
  colorOf: RowColorOf
  /** `readingsByFaces` of the session's readings. */
  readings: ReadonlyMap<string, ReadonlyArray<SessionReading>>
  /** The session's folders: their directions, and which have tools of their own. */
  sessionFolders: ReadonlyArray<SessionFrame>
}

/** Where a hole is, as its folder cell says it: its folder, or in Review Plan Toolpath's setup. */
export const holeFolderOf = (tag: string, context: FolderContext): HolesRowView['folder'] => {
  const { inResults, resultSetups, folders, colorOf } = context
  if (inResults) {
    const setup = context.resultSetupOf(tag)
    const shown = setup ? resultSetups.find((each) => each.id === setup.id) : undefined
    return setup && shown
      ? {
          id: setup.id,
          name: setup.name,
          number: String(resultSetups.indexOf(shown) + 1),
          color: dotColor(shown, colorOf),
        }
      : null
  }
  const home = context.homes.get(tagKey(tag))
  const at = home ? folders.findIndex((folder) => folder.id === home.id) : -1
  return home && at >= 0
    ? {
        id: home.id,
        name: context.pathOf(home.id),
        number: String(at + 1),
        color: dotColor(folders[at], colorOf),
      }
    : null
}

/**
 * Where a group can be put from its folder cell (D-20): read two or more ways, the folders facing
 * one of them, and Toolpath; null for a group read one way, moved with its folder's rows.
 */
export const folderChoicesOf = (
  regions: ReadonlyArray<number>,
  context: FolderContext,
): HolesRowView['folders'] => {
  const ways = context.readings.get(regionsKey(regions)) ?? []
  const distinct = ways.filter(
    (reading, at) =>
      ways.findIndex((each) => sameDirection(each.direction, reading.direction)) === at,
  )
  if (distinct.length < 2 || context.inResults) {
    return null
  }
  return [
    ...context.sessionFolders
      .filter((folder) => folder.tools && distinct.some((each) => cutsFrom(folder, each.direction)))
      .map((folder) => ({
        id: folder.id,
        name: context.pathOf(folder.id),
        color: dotColor(
          context.folders.find((each) => each.id === folder.id),
          context.colorOf,
        ),
      })),
    { id: null, name: 'Toolpath decides', color: null },
  ]
}

/** What the Holes box's rows are made from, beside the rows themselves. */
export interface HolesRowsContext {
  units: Units
  /** Nothing can be moved from the box: the plan is locked. */
  locked: boolean
  /** A group's name: "4× M6×1 tapped hole ↧12 mm". */
  nameOf: (group: HoleGroup) => string
  /** A hole as its datasheet draws it; null for one not read yet. */
  drawnHoleOf: (tag: string) => HoleShape | null
  /** Where a hole taken out of its group by hand was taken from (`splitNote`); null for one not. */
  splitTipOf: (tag: string) => string | null
  thread: ThreadContext
  folder: FolderContext
}

/** The Holes box's rows (D-9, D-11): a row per group, named and measured by its first hole. */
export const holesRowViewsOf = (
  rows: ReadonlyArray<HolesBoxRow>,
  context: HolesRowsContext,
): Array<HolesRowView> =>
  rows.flatMap((row) => {
    const lead = row.group.holes[0]!
    const drawn = context.drawnHoleOf(lead.tag)
    if (!drawn) {
      return []
    }
    const thread = threadViewOf(lead.regions, drawn, context.thread)
    const folder = holeFolderOf(lead.tag, context.folder)
    const stated = thread.stated
    const count = row.group.holes.length
    return [
      {
        key: row.key,
        name: context.nameOf(row.group),
        count,
        diameter: bareLength(lead.hole.diameter, context.units),
        depth: bareLength(lead.hole.depth, context.units),
        sortKeys: {
          count,
          diameter: lead.hole.diameter,
          depth: lead.hole.depth,
          folder: folder?.name ?? '',
          thread: stated ? stated.name : lead.hole.thread ? threadLabel(lead.hole.thread) : '',
        },
        folder,
        folders: context.locked ? null : folderChoicesOf(lead.regions, context.folder),
        thread,
        split: context.splitTipOf(lead.tag),
      },
    ]
  })
