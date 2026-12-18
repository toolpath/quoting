import { describe, expect, it } from 'vitest'
import {
  adoptRowsOf,
  groupBefore,
  groupRegions,
  holeIndexOf,
  holesBoxRowsOf,
  placeWithSplits,
  sortedHoles,
  splitOf,
  type HolesSort,
} from './hole-groups'

const up = { x: 0, y: 0, z: 1 }
const down = { x: 0, y: 0, z: -1 }
const hole = (tag: string, regions: Array<number>, direction = up) => ({
  tag,
  regions,
  bore: {
    diameter: 5,
    label: 'Blind hole Ø5 mm',
    hole: { kind: 'blind' as const, diameter: 5, depth: 8, thread: null, direction },
  },
})

describe('holeIndexOf', () => {
  const features = [
    hole('h1', [1, 2]),
    hole('h2', [3, 4]),
    hole('h3', [5, 6]),
    hole('h4', [7, 8], down),
    { tag: 'pocket', regions: [9] },
  ]
  const placeOf = (tag: string) => (tag === 'h3' ? 'f1' : 'open')

  it('groups identical holes by where each is, a tag found in any case', () => {
    const index = holeIndexOf(features, placeOf)
    expect(index.groupOf('H2')?.holes.map((each) => each.tag)).toEqual(['h1', 'h2'])
    expect(index.groupOf('h3')?.holes.map((each) => each.tag)).toEqual(['h3'])
    expect(index.groupOf('pocket')).toBeNull()
    expect(groupRegions(index.groupOf('h1')!)).toEqual([1, 2, 3, 4])
  })

  it('gives the other holes of a hole’s group by its faces and the way it is read', () => {
    const index = holeIndexOf(features, placeOf)
    expect(index.othersOf([2, 1], up)).toEqual([[3, 4]])
    expect(index.othersOf([1, 2], down)).toEqual([])
    expect(index.othersOf([5, 6], up)).toEqual([])
    expect(index.othersOf([9], up)).toEqual([])
  })
})

describe('adoptRowsOf', () => {
  const index = holeIndexOf(
    [hole('h1', [1, 2]), hole('h2', [3, 4]), hole('h3', [5, 6]), { tag: 'pocket', regions: [9] }],
    () => 'open',
  )
  const item = (key: string, op: 'add' | 'remove', regions: Array<number>) => ({
    key,
    op,
    regions,
    label: 'Blind hole',
  })

  it('lists a group’s holes staged alike as one row named for them all', () => {
    const rows = adoptRowsOf(
      [
        item('h1', 'add', [1, 2]),
        item('pocket', 'add', [9]),
        item('h2', 'add', [3, 4]),
        item('h3', 'remove', [5, 6]),
      ],
      index.groupOf,
      (tag, count) => `${count}× ${tag}`,
    )
    expect(rows.map((row) => [row.op, row.label, row.regions])).toEqual([
      ['add', '2× h1', [1, 2, 3, 4]],
      ['add', 'Blind hole', [9]],
      ['remove', '1× h3', [5, 6]],
    ])
  })
})

describe('splits', () => {
  const split = { regions: [3, 4], preparationId: 'p1', from: 'f1' }

  it('finds the split of a hole by exactly its faces, in any order, under its analysis alone', () => {
    expect(splitOf([4, 3], [split], 'p1')).toBe(split)
    // A hole sharing one face with it is another hole.
    expect(splitOf([4, 5], [split], 'p1')).toBeNull()
    expect(splitOf([3, 4], [split], 'p2')).toBeNull()
    expect(splitOf([3, 4], [split], null)).toBeNull()
  })

  it('places a split hole in a group of its own, and any other where it is', () => {
    expect(placeWithSplits('h2', [3, 4], 'f1', [split], 'p1')).not.toBe('f1')
    expect(placeWithSplits('h1', [1, 2], 'f1', [split], 'p1')).toBe('f1')
  })

  it('counts the group a hole was taken out of as it was: those in it, and those taken out', () => {
    const placeOf = (tag: string) =>
      placeWithSplits(tag, tag === 'h2' ? [3, 4] : [], 'f1', [split], 'p1')
    const index = holeIndexOf([hole('h1', [1, 2]), hole('h2', [3, 4]), hole('h3', [5, 6])], placeOf)
    const taken = index.groupOf('h2')!
    expect(taken.holes).toHaveLength(1)
    expect(groupBefore(index, taken, 'f1')).toBe(3)
    expect(groupBefore(index, taken, null)).toBe(0)
  })
})

describe('the Holes box’s rows', () => {
  const through = (tag: string, regions: Array<number>, direction: typeof up, depth = 8) => ({
    tag,
    regions,
    bore: {
      diameter: 6,
      label: 'Through hole',
      hole: { kind: 'through' as const, diameter: 6, depth, thread: null, direction },
    },
  })
  const features = [
    through('t1up', [1, 2], up),
    through('t1down', [1, 2], down),
    through('t2up', [3, 4], up),
    through('t2down', [3, 4], down),
    hole('h1', [5, 6]),
  ]

  it('lists each hole once, read from two directions, in the group a folder holds it in', () => {
    const index = holeIndexOf(features, (tag) => (tag === 't2down' ? 'f2' : 'open'))
    const rows = holesBoxRowsOf(index, (tag) => tag === 't2down')
    expect(rows.map((row) => row.group.holes.map((each) => each.tag))).toEqual([
      ['h1'],
      ['t1up'],
      ['t2down'],
    ])
    expect(rows[1]!.regions).toEqual([1, 2])
  })

  it('lists a hole taken out of its group as a row of its own', () => {
    const split = { regions: [9, 10], preparationId: 'p1', from: 'f1' }
    const holes = [hole('h1', [5, 6]), hole('h2', [7, 8]), hole('h3', [9, 10])]
    const index = holeIndexOf(holes, (tag) =>
      placeWithSplits(tag, holes.find((each) => each.tag === tag)!.regions, 'f1', [split], 'p1'),
    )
    const rows = holesBoxRowsOf(index, () => true)
    expect(
      rows
        .map((row) => row.group.holes.map((each) => each.tag))
        .sort((a, b) => a.join().localeCompare(b.join())),
    ).toEqual([['h1', 'h2'], ['h3']])
  })

  it('sorts by any column, again the other way, ties by diameter', () => {
    const keys = (count: number, diameter: number, depth: number, folder: string) => ({
      count,
      diameter,
      depth,
      folder,
      thread: '',
    })
    const rows = [keys(2, 5, 8, 'Folder 10'), keys(2, 6, 20, 'Folder 9'), keys(1, 4, 20, '')]
    const order = (sort: HolesSort) =>
      sortedHoles(rows, sort, (row) => row).map((row) => row.diameter)
    expect(order({ by: 'depth', descending: true })).toEqual([4, 6, 5])
    expect(order({ by: 'depth', descending: false })).toEqual([5, 4, 6])
    expect(order({ by: 'count', descending: false })).toEqual([4, 5, 6])
    expect(order({ by: 'folder', descending: false })).toEqual([4, 6, 5])
  })
})
