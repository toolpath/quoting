import { frameIdOf, type DraftSetup, type PlanDirection } from '@toolpath/plan'
import { describe, expect, it } from 'vitest'
import type { RowColor } from '../common/direction-colors'
import {
  looseColorsOf,
  pickMovesOf,
  rowColorKey,
  rowColorsOf,
  withPickMove,
  type RowSetup,
} from './row-colors'

const up = { x: 0, y: 0, z: 1 }
const side = { x: 1, y: 0, z: 0 }
const front = { x: 0, y: -1, z: 0 }
const tilted = { x: 0.5, y: 0, z: 0.8 }
/** 18 colours, as the viewer's palette has: each its index + 1. */
const palette = Array.from({ length: 18 }, (_, i) => i + 1)
const candidates = [up, side, front]
const indexOf = (direction: PlanDirection) =>
  candidates.findIndex(
    (each) => each.x === direction.x && each.y === direction.y && each.z === direction.z,
  )
const none = { rows: [], directions: [] }

const axis3 = (id: string, direction: PlanDirection): RowSetup => ({
  id,
  process: '3axis',
  direction,
  frames: [],
})
const tilting = (id: string, direction: PlanDirection, frames: Array<PlanDirection>): RowSetup => ({
  id,
  process: '3+2',
  direction,
  frames,
})

describe('rowColorKey', () => {
  it('keeps a 3+2 setup’s colour and its frame’s facing its way under the setup’s id', () => {
    const setup = tilting('s1', up, [up, side])
    expect(rowColorKey(setup)).toBe('s1')
    expect(rowColorKey(setup, up)).toBe('s1')
    expect(rowColorKey(setup, side)).toBe(frameIdOf('s1', side))
    expect(rowColorKey(axis3('s2', side), up)).toBe('s2')
  })
})

describe('rowColorsOf', () => {
  it('colours 3 axis setups facing different ways by their directions, as always', () => {
    const colors = rowColorsOf([axis3('a', up), axis3('b', front)], none, palette, indexOf)
    expect([...colors]).toEqual([
      ['a', 1],
      ['b', 3],
    ])
  })

  it('gives every row a colour no other row has: frames facing one way, a setup facing a frame’s', () => {
    const setups = [tilting('a', up, [up, side]), tilting('b', front, [side]), axis3('c', side)]
    const colors = rowColorsOf(setups, none, palette, indexOf)
    expect(colors.get('a')).toBe(1)
    expect(colors.get(frameIdOf('a', side))).toBe(2)
    expect(colors.get('b')).toBe(3)
    // +X's own colour is the first frame's: the second and the 3 axis setup take the first free.
    expect(colors.get(frameIdOf('b', side))).toBe(4)
    expect(colors.get('c')).toBe(5)
    expect(new Set(colors.values()).size).toBe(colors.size)
  })

  it('gives a frame of a tilt direction, none of the part’s, the first colour free', () => {
    const colors = rowColorsOf([tilting('a', up, [tilted])], none, palette, indexOf)
    expect(colors.get(frameIdOf('a', tilted))).toBe(2)
  })

  it('keeps a row its colour as rows are added after it, and its own as rows go before it', () => {
    const before = rowColorsOf([axis3('a', up), axis3('b', side)], none, palette, indexOf)
    const added = rowColorsOf(
      [axis3('a', up), axis3('b', side), axis3('c', side)],
      none,
      palette,
      indexOf,
    )
    expect(added.get('b')).toBe(before.get('b'))
    expect(rowColorsOf([axis3('b', side)], none, palette, indexOf).get('b')).toBe(before.get('b'))
  })

  it('gives a picked colour its row, pushing the row whose own it was to the first free', () => {
    const picked = { rows: [{ row: 'a', color: 2 }], directions: [] }
    const colors = rowColorsOf([axis3('a', up), axis3('b', side)], picked, palette, indexOf)
    expect(colors.get('a')).toBe(2)
    expect(colors.get('b')).toBe(1)
  })

  it('gives a direction’s old pick to the first row facing it with none of its own', () => {
    const setups = [tilting('a', up, [side]), axis3('b', side)]
    const old = { rows: [], directions: [{ direction: side, color: 7 }] }
    const colors = rowColorsOf(setups, old, palette, indexOf)
    expect(colors.get(frameIdOf('a', side))).toBe(7)
    expect(colors.get('b')).toBe(2)
    const own = { ...old, rows: [{ row: frameIdOf('a', side), color: 9 }] }
    const overridden = rowColorsOf(setups, own, palette, indexOf)
    expect(overridden.get(frameIdOf('a', side))).toBe(9)
    expect(overridden.get('b')).toBe(7)
  })

  it('wraps past the palette, keeping a 3+2 setup’s frames apart where it can', () => {
    // 17 3 axis setups along ways none of the part's take 1 to 17; a 3+2 setup the last, 18, and
    // its two frames, none left, the first colours its setup has not: 1 and 2.
    const way = (i: number) => ({ x: i, y: 1, z: 0 })
    const many = Array.from({ length: 17 }, (_, i) => axis3(`s${i}`, way(i)))
    const setups = [...many, tilting('t', way(17), [way(18), way(19)])]
    const colors = rowColorsOf(setups, none, palette, indexOf)
    expect(colors.size).toBe(20)
    expect([...colors.values()].slice(0, 18)).toEqual(palette)
    expect([colors.get(frameIdOf('t', way(18))), colors.get(frameIdOf('t', way(19)))]).toEqual([
      1, 2,
    ])
  })
})

describe('looseColorsOf', () => {
  it('colours a direction no row states by its own colour, else the first neither a row nor it has', () => {
    // A row holds 1, +Z's own: +X and −Y keep theirs, and +Z takes the first free.
    expect(looseColorsOf(3, [1], palette)).toEqual([4, 2, 3])
    expect(looseColorsOf(3, [], palette)).toEqual([1, 2, 3])
  })

  it('falls back to its own with the palette spent', () => {
    expect(looseColorsOf(2, [1, 2], [1, 2])).toEqual([1, 2])
  })
})

describe('rows Toolpath made in Review Plan', () => {
  it('colours every stated row first, as Plan Part does, then its tilts and its added setups', () => {
    const stated = [{ ...tilting('a', up, []), tilted: [front] }, axis3('b', front)]
    const colors = rowColorsOf(
      [...stated, { ...axis3('t', side), added: true }],
      none,
      palette,
      indexOf,
    )
    // B keeps −Y's own 3, as in Plan Part; A's −Y tilt and Toolpath's +X setup take what is left:
    // +X's own 2 is free for Toolpath's setup, and the tilt the first colour none has.
    const inPlanPart = rowColorsOf(
      [tilting('a', up, []), axis3('b', front)],
      none,
      palette,
      indexOf,
    )
    expect(colors.get('b')).toBe(3)
    expect(colors.get('b')).toBe(inPlanPart.get('b'))
    expect(colors.get('t')).toBe(2)
    expect(colors.get(frameIdOf('a', front))).toBe(4)
  })
})

describe('pickMovesOf', () => {
  const setup = (
    frames: Array<PlanDirection>,
    features: DraftSetup['features'] = [],
  ): DraftSetup => ({
    id: 's1',
    name: 'Folder 1',
    machineProfileId: 'dmu',
    toolCrib: [],
    workholding: 'syntheticVise',
    process: '3+2',
    direction: up,
    features,
    frames,
  })
  const turned = (from: Array<PlanDirection>, to: Array<PlanDirection>, picks: Array<RowColor>) =>
    pickMovesOf([setup(from)], [setup(to)], picks)
  const sideId = frameIdOf('s1', side)

  it('moves an empty frame’s pick to its new id as it turns, in its place', () => {
    expect(turned([side, tilted], [front, tilted], [{ row: sideId, color: 9 }])).toEqual([
      { row: frameIdOf('s1', front), color: 9, from: sideId },
    ])
  })

  it('gives the setup the pick of a frame turned to face its way, where it has none, else drops it', () => {
    expect(turned([side], [up], [{ row: sideId, color: 9 }])).toEqual([
      { row: 's1', color: 9, from: sideId },
    ])
    expect(
      turned(
        [side],
        [up],
        [
          { row: sideId, color: 9 },
          { row: 's1', color: 4 },
        ],
      ),
    ).toEqual([{ row: sideId, color: null }])
  })

  it('leaves the setup its colour as its frame turns away from its way, and moves no pick of none', () => {
    expect(turned([up], [side], [{ row: 's1', color: 4 }])).toEqual([])
    expect(turned([side], [front], [])).toEqual([])
  })

  it('sees no turn where frames were added, removed, or more than one moved', () => {
    const picks = [{ row: sideId, color: 9 }]
    expect(turned([side], [side, front], picks)).toEqual([])
    expect(turned([side, tilted], [front, up], picks)).toEqual([])
  })

  it('sees no turn of a frame holding features: its features name its way', () => {
    const before = setup([side], [{ tag: 'a', direction: side }])
    const after = setup([front], [{ tag: 'a', direction: front }])
    expect(pickMovesOf([before], [after], [{ row: sideId, color: 9 }])).toEqual([])
  })
})

describe('withPickMove', () => {
  it('sets a row’s colour, clearing the row it was in the same change', () => {
    const was = [
      { row: 'x', color: 9 },
      { row: 'y', color: 1 },
    ]
    expect(withPickMove(was, { row: 'z', color: 9, from: 'x' })).toEqual([
      { row: 'y', color: 1 },
      { row: 'z', color: 9 },
    ])
    expect(withPickMove(was, { row: 'y', color: null })).toEqual([{ row: 'x', color: 9 }])
  })
})
