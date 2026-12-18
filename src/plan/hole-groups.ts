import {
  holeGroupsOf,
  regionsKey,
  sameDirection,
  sameHoleShape,
  tagKey,
  type FeatureBore,
  type HoleGroup,
  type PlacedHole,
  type PlanDirection,
} from '@toolpath/plan'
import { countedName } from '../common/hole-names'
import type { HoleSplit } from '../common/hole-splits'
import { sameSet } from './region-session'

/*
  The part's holes as the page treats them: identical holes in one place — one folder, ignored,
  left to Toolpath, or in Review Plan one of Toolpath's setups — are one group (D-12), which a
  click on any of them selects, names and acts on whole. Toolpath is still sent each hole.
*/

/** The part's hole groups, and the lookups the page reads them by. */
export interface HoleIndex {
  groups: ReadonlyArray<HoleGroup>
  /** The group of the hole with this tag, in any case; null for a tag that is no hole. */
  groupOf: (tag: string) => HoleGroup | null
  /**
   * The other holes of the group of the hole with these faces, read from `direction`, each by its
   * faces: `SessionWorld.holeGroupOf`.
   */
  othersOf: (
    regions: ReadonlyArray<number>,
    direction: PlanDirection,
  ) => Array<ReadonlyArray<number>>
}

/** Every face of a group's holes. */
export const groupRegions = (group: HoleGroup): Array<number> => [
  ...new Set(group.holes.flatMap((hole) => hole.regions)),
]

/**
 * The part's features' holes — those whose shape is read (`FeatureBore.hole`) — as groups, each
 * hole placed by `placeOf`.
 */
export const holeIndexOf = (
  features: Iterable<{
    tag: string
    regions: ReadonlyArray<number>
    bore?: FeatureBore | undefined
  }>,
  placeOf: (tag: string) => string,
): HoleIndex => {
  const groups = holeGroupsOf(
    [...features].flatMap(({ tag, regions, bore }) =>
      bore?.hole ? [{ tag, regions, hole: bore.hole, place: placeOf(tag) }] : [],
    ),
  )
  const byTag = new Map(
    groups.flatMap((group) => group.holes.map((hole) => [tagKey(hole.tag), group] as const)),
  )
  // Each hole by its faces: a hole read from two directions is there twice.
  const byFaces = new Map<string, Array<{ group: HoleGroup; hole: PlacedHole }>>()
  for (const group of groups) {
    for (const hole of group.holes) {
      const key = regionsKey(hole.regions)
      const listed = byFaces.get(key)
      if (listed) {
        listed.push({ group, hole })
      } else {
        byFaces.set(key, [{ group, hole }])
      }
    }
  }
  return {
    groups,
    groupOf: (tag) => byTag.get(tagKey(tag)) ?? null,
    othersOf: (regions, direction) => {
      const found = byFaces
        .get(regionsKey(regions))
        ?.find(
          ({ hole }) =>
            hole.hole.direction !== null && sameDirection(hole.hole.direction, direction),
        )
      return found
        ? found.group.holes.filter((each) => each !== found.hole).map((each) => each.regions)
        : []
    },
  }
}

/**
 * Adopt's staged list as its box shows it (D-19): the holes of one group staged alike as one row,
 * named for them all (`nameOf` the hole's own name, `countedName` the count's); anything else a
 * row of its own.
 */
export const adoptRowsOf = <
  T extends { key: string; op: string; regions: Array<number>; label: string },
>(
  items: ReadonlyArray<T>,
  groupOf: (tag: string) => HoleGroup | null,
  nameOf: (tag: string, count: number) => string,
): Array<T> => {
  const rows: Array<{ item: T; tags: Array<string>; regions: Array<number> }> = []
  const byGroup = new Map<string, (typeof rows)[number]>()
  for (const item of items) {
    const group = groupOf(item.key)
    const key = group ? `${item.op}|${group.key}` : null
    const row = key === null ? undefined : byGroup.get(key)
    if (row) {
      row.tags.push(item.key)
      row.regions.push(...item.regions)
      continue
    }
    const own = { item, tags: [item.key], regions: [...item.regions] }
    rows.push(own)
    if (key !== null) {
      byGroup.set(key, own)
    }
  }
  return rows.map(({ item, tags, regions }) =>
    groupOf(item.key)
      ? {
          ...item,
          label: nameOf(item.key, tags.length),
          regions: [...new Set(regions)].sort((a, b) => a - b),
        }
      : item,
  )
}

/**
 * Where a hole is, as a group's place: a hole taken out of its group by hand (`HoleSplit`, of this
 * analysis) is a group of its own, its place naming where it was taken from; any other is `place`.
 */
export const placeWithSplits = (
  tag: string,
  regions: ReadonlyArray<number>,
  place: string,
  splits: ReadonlyArray<HoleSplit>,
  preparationId: string | null,
): string => {
  const split = splitOf(regions, splits, preparationId)
  return split ? splitPlace(split.from ?? OPEN_PLACE, tag) : place
}

/** Left to Toolpath, as a group's place. */
const OPEN_PLACE = 'open'

/** A split hole's place: a group of its own, naming where it was taken from. */
const splitPlace = (from: string, tag: string): string => `split:${from}:${tagKey(tag)}`

/** Whether a group's place is `from`, or a hole's split from it (`splitPlace`). */
const isPlaceOrSplitFrom = (place: string, from: string): boolean =>
  place === from || place.startsWith(splitPlace(from, ''))

/**
 * The split taking the hole with exactly these faces out of its group, under this analysis; null
 * for none. A hole read from two directions has the same faces, so one split takes both.
 */
export const splitOf = (
  regions: ReadonlyArray<number>,
  splits: ReadonlyArray<HoleSplit>,
  preparationId: string | null,
): HoleSplit | null =>
  preparationId === null
    ? null
    : (splits.find(
        (split) => split.preparationId === preparationId && sameSet(split.regions, regions),
      ) ?? null)

/**
 * How many holes the group a split hole was taken out of held, as it was: those still in it, in
 * `from` (a folder's id, or `open`), and every one taken out of it since.
 */
export const groupBefore = (index: HoleIndex, group: HoleGroup, from: string | null): number => {
  const place = from ?? OPEN_PLACE
  const shape = group.holes[0]!.hole
  return index.groups
    .filter(
      (each) =>
        sameHoleShape(each.holes[0]!.hole, shape) &&
        each.holes.some((hole) => isPlaceOrSplitFrom(hole.place, place)),
    )
    .reduce((sum, each) => sum + each.holes.length, 0)
}

/**
 * Where a hole taken out of its group by hand was taken from, as its split mark and its feature box
 * say it (D-13, D-21): "Taken out of 4× M6×1 tapped hole in Folder 1". `label` is the hole's own
 * name; `folders` every folder of the tree, by which its folder is named while it is there.
 */
export const splitNote = (
  index: HoleIndex,
  group: HoleGroup,
  split: HoleSplit,
  label: string,
  folders: ReadonlyArray<{ id: string; name: string }>,
): string => {
  const from = split.from ? folders.find((each) => each.id === split.from) : undefined
  return `Taken out of ${countedName(label, groupBefore(index, group, split.from), true)}${
    from ? ` in ${from.name}` : ''
  }`
}

/** One row of the Holes box: a group of identical holes, each hole once. */
export interface HolesBoxRow {
  /**
   * Its first hole's tag, lower case: what the box keeps a row open and lit by. Not the group's key,
   * which a thread stated or changed moves: a row stays open through every edit.
   */
  key: string
  group: HoleGroup
  /** Every face of its holes. */
  regions: Array<number>
}

/**
 * The Holes box's rows (D-9, D-12): every group of identical holes, a hole read from two
 * directions listed once — in the group of the reading a folder holds, where one does, else the
 * first — smallest first, then shallowest.
 */
export const holesBoxRowsOf = (
  index: HoleIndex,
  pinned: (tag: string) => boolean,
): Array<HolesBoxRow> => {
  const chosen = new Map<string, string>()
  for (const group of index.groups) {
    for (const hole of group.holes) {
      const faces = regionsKey(hole.regions)
      const was = chosen.get(faces)
      if (was === undefined || (!pinned(was) && pinned(hole.tag))) {
        chosen.set(faces, hole.tag)
      }
    }
  }
  const listed = new Set(chosen.values())
  return index.groups.flatMap((group) => {
    const holes = group.holes.filter((hole) => listed.has(hole.tag))
    if (holes.length === 0) {
      return []
    }
    const kept = { ...group, holes }
    return [{ key: tagKey(holes[0]!.tag), group: kept, regions: groupRegions(kept) }]
  })
}

/** What the Holes box sorts by: a column, and which way. */
export interface HolesSort {
  by: 'count' | 'diameter' | 'depth' | 'folder' | 'thread'
  descending: boolean
}

/** What a row of the Holes box sorts by, column by column. */
export interface HolesSortKeys {
  count: number
  /** Millimetres. */
  diameter: number
  depth: number
  /** The words its folder and thread cells show. */
  folder: string
  thread: string
}

/** Rows sorted by a column — words read as people read them, "Folder 10" after "Folder 9" — ties by diameter. */
export const sortedHoles = <R>(
  rows: ReadonlyArray<R>,
  sort: HolesSort,
  keysOf: (row: R) => HolesSortKeys,
): Array<R> => {
  const by = (a: HolesSortKeys, b: HolesSortKeys): number =>
    sort.by === 'folder' || sort.by === 'thread'
      ? a[sort.by].localeCompare(b[sort.by], undefined, { numeric: true })
      : a[sort.by] - b[sort.by]
  return [...rows]
    .map((row) => ({ row, keys: keysOf(row) }))
    .sort((a, b) => {
      const bySort = sort.descending ? -by(a.keys, b.keys) : by(a.keys, b.keys)
      return bySort !== 0 ? bySort : a.keys.diameter - b.keys.diameter
    })
    .map(({ row }) => row)
}
