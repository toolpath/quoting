import { describe, expect, it } from 'vitest'
import { frameIdOf } from '@toolpath/plan'
import {
  chosenColor,
  isRow,
  MAX_DIRECTION_COLORS,
  MAX_ROW_LENGTH,
  readDirectionColors,
  readRowColors,
  withRowColor,
} from './direction-colors'

const up = { x: 0, y: 0, z: 1 }
const side = { x: 1, y: 0, z: 0 }

describe('direction colours', () => {
  it('finds the colour given to a direction, none for another', () => {
    const colors = [
      { direction: up, color: 1 },
      { direction: side, color: 2 },
    ]
    expect(chosenColor(colors, side)).toBe(2)
    expect(chosenColor(colors, { x: 0, y: 1, z: 0 })).toBeUndefined()
  })

  it('matches a direction bit for bit, as Toolpath serves it', () => {
    expect(chosenColor([{ direction: up, color: 1 }], { x: 0, y: 0, z: 0.9999999 })).toBeUndefined()
  })

  it('drops what is stored that is not a direction and a colour', () => {
    expect(
      readDirectionColors([
        { direction: up, color: 0xff0000 },
        { direction: up, color: 0x1000000 },
        { direction: { x: 'a', y: 0, z: 1 }, color: 1 },
        null,
      ]),
    ).toEqual([{ direction: up, color: 0xff0000 }])
    expect(readDirectionColors(null)).toEqual([])
  })
})

describe('row colours', () => {
  it('sets, replaces and takes back one row’s colour, the others kept, the latest last', () => {
    const two = withRowColor(withRowColor([], 's1', 1), 's2', 2)
    expect(withRowColor(two, 's1', 3)).toEqual([
      { row: 's2', color: 2 },
      { row: 's1', color: 3 },
    ])
    expect(withRowColor(two, 's1', null)).toEqual([{ row: 's2', color: 2 }])
  })

  it('lets the colour set longest ago go past the bound, one set again kept longest', () => {
    const full = Array.from({ length: MAX_DIRECTION_COLORS }, (_, i) => ({
      row: `s${i}`,
      color: i,
    }))
    expect(withRowColor(full, 'new', 1)).toEqual([...full.slice(1), { row: 'new', color: 1 }])
    expect(withRowColor(full, 's0', 1)).toEqual([...full.slice(1), { row: 's0', color: 1 }])
  })

  it('takes a setup id or a frame id as a row, never a control character', () => {
    expect(isRow('3f1c2a8e-2b6d-4c7e-8f90-1a2b3c4d5e6f')).toBe(true)
    expect(isRow('s\u0000')).toBe(false)
    expect(isRow('a\tb')).toBe(false)
    expect(isRow('a\u007fb')).toBe(false)
  })

  it('bounds a frame id of real directions well within a row’s length', () => {
    const id = '3f1c2a8e-2b6d-4c7e-8f90-1a2b3c4d5e6f'
    const longest = { x: -0.5773502691896258, y: -0.5773502691896258, z: -0.5773502691896258 }
    const frame = frameIdOf(id, longest)
    expect(frame.length).toBeLessThan(MAX_ROW_LENGTH / 2)
    expect(isRow(frame)).toBe(true)
    expect(isRow(frameIdOf(id, { x: 1e-17, y: -2.220446049250313e-16, z: 1 }))).toBe(true)
  })

  it('drops what is stored that is not a row and a colour', () => {
    expect(
      readRowColors([
        { row: 's1', color: 0xff0000 },
        { row: '', color: 1 },
        { row: 'x'.repeat(MAX_ROW_LENGTH + 1), color: 1 },
        { row: 's2', color: -1 },
        { row: 7, color: 1 },
        null,
      ]),
    ).toEqual([{ row: 's1', color: 0xff0000 }])
    expect(readRowColors(undefined)).toEqual([])
  })
})
