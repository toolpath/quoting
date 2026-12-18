import { describe, expect, it } from 'vitest'
import type { FixedStock, StockOption } from '@toolpath/quoting/inputs'
import type { PlanDirection } from '@toolpath/plan'
import {
  initialFixedStock,
  NO_FIRST_SETUP_NOTE,
  stockPreviewNote,
  stockPreviewOptions,
  TILTED_SETUP_NOTE,
} from './stock-preview'

const size = { length: 20, width: 10, height: 5 }
/** The part's model box: 20 × 10 × 5 from the origin. */
const part = { min: { x: 0, y: 0, z: 0 }, max: { x: 20, y: 10, z: 5 } }
const vec = (x: number, y: number, z: number) => ({ x, y, z })
const PLUS_Z = vec(0, 0, 1)
const MINUS_Y = vec(0, -1, 0)
const PLUS_X = vec(1, 0, 0)
const box = (
  dimensions: { x: number; y: number; z: number },
  position: FixedStock['position'] = 'modelCentered',
  positionOffset?: number,
): FixedStock => ({
  mode: 'fixedBox',
  dimensions,
  position,
  ...(positionOffset === undefined ? {} : { positionOffset }),
})
const preview = (
  policy: StockOption,
  first: PlanDirection | null,
  placed?: PlanDirection | null,
  around = part,
) => stockPreviewOptions({ policy, first, ...(placed === undefined ? {} : { placed }) }, around)
const flatBar: StockOption = {
  mode: 'automaticFlatBar',
  oversizeX: 1,
  oversizeY: 2,
  oversizeZTop: 1,
  oversizeZBottom: 3,
  snapX: 5,
  snapY: 0,
  snapZ: 5,
}
const round = (verticalAxis?: boolean): StockOption => ({
  mode: 'automaticRoundStock',
  radialOversize: 1,
  axialOversize: 2,
  gripStock: 3,
  diaRoundToNearest: 5,
  lengthRoundToNearest: 0,
  ...(verticalAxis === undefined ? {} : { verticalAxis }),
})
const cylinder = (
  position: FixedStock['position'],
  positionOffset?: number,
): Extract<StockOption, { mode: 'fixedCylinder' }> => ({
  mode: 'fixedCylinder',
  diameter: 25,
  length: 15,
  position,
  ...(positionOffset === undefined ? {} : { positionOffset }),
})

describe('a fixed box previewed', () => {
  it('places it in model axes from the first setup, centred across it', () => {
    expect(preview(box(vec(30, 12, 9)), PLUS_Z)).toEqual({
      shape: 'placedBox',
      lower: vec(-5, -1, -2),
      upper: vec(25, 11, 7),
    })
  })

  it('measures top and bottom along the first setup’s direction, whichever way it faces', () => {
    const placed = (position: FixedStock['position'], first: PlanDirection) =>
      preview(box(vec(20, 10, 9), position, 1), first)
    // Facing +Z, the top is the part's +Z face; facing −Z, its −Z face.
    expect(placed('offsetFromTop', PLUS_Z)).toMatchObject({ lower: { z: -3 }, upper: { z: 6 } })
    expect(placed('offsetFromTop', vec(0, 0, -1))).toMatchObject({
      lower: { z: -1 },
      upper: { z: 8 },
    })
    expect(placed('offsetFromBottom', PLUS_Z)).toMatchObject({ lower: { z: -1 }, upper: { z: 8 } })
    expect(placed('offsetFromBottom', vec(0, 0, -1))).toMatchObject({
      lower: { z: -3 },
      upper: { z: 6 },
    })
  })

  it('places the 203.2 × 31.75 × 82.55 box around a part whose first setup faces −Y', () => {
    const tall = { min: vec(0, 0, 0), max: vec(203.2, 30.48, 76.2) }
    const placed = preview(box(vec(203.2, 31.75, 82.55)), MINUS_Y, null, tall)
    expect(placed?.shape).toBe('placedBox')
    const { lower, upper } = placed as { lower: typeof part.min; upper: typeof part.max }
    expect([lower.x, lower.y, lower.z]).toEqual([0, expect.closeTo(-0.635), expect.closeTo(-3.175)])
    expect([upper.x, upper.y, upper.z]).toEqual([
      203.2,
      expect.closeTo(31.115),
      expect.closeTo(79.375),
    ])
  })

  it('turns the box as Toolpath does, its longer side across the direction along the part’s', () => {
    expect(preview(box(vec(12, 30, 9)), PLUS_Z)).toEqual({
      shape: 'placedBox',
      lower: vec(-5, -1, -2),
      upper: vec(25, 11, 7),
    })
  })

  it('previews none without a first setup facing along an axis, whatever the last run placed', () => {
    expect(preview(box(vec(30, 12, 9)), null)).toBeNull()
    expect(preview(box(vec(30, 12, 9)), null, PLUS_Z)).toBeNull()
    expect(preview(box(vec(30, 12, 9)), vec(0, 0.6, 0.8))).toBeNull()
  })
})

describe('a Flat Bar previewed', () => {
  it.each([
    // Its long side, x, along X; y along Y; the grip below the part's −Z face, rounding on top.
    ['+Z', PLUS_Z, vec(-2.5, -2, -3), vec(22.5, 12, 7)],
    // Standing along −Y: x along X, y along Z, the grip past the part's +Y face.
    ['−Y', MINUS_Y, vec(-2.5, -2, -2), vec(22.5, 13, 7)],
    // Standing along +X: the part's longer side across it is Y, so x lies along Y and y along Z.
    ['+X', PLUS_X, vec(-3, -2.5, -2), vec(22, 12.5, 7)],
  ])('facing %s, it is sized and placed in that setup’s frame', (_name, first, lower, upper) => {
    expect(preview(flatBar, first)).toEqual({ shape: 'placedBox', lower, upper })
  })

  it('lays its x oversize along the part’s longer side across the direction', () => {
    const deep = { min: vec(0, 0, 0), max: vec(10, 20, 5) }
    const unsnapped = { ...flatBar, snapX: 0, snapZ: 0 }
    expect(preview(unsnapped, PLUS_Z, null, deep)).toEqual({
      shape: 'placedBox',
      lower: vec(-2, -1, -3),
      upper: vec(12, 21, 6),
    })
  })

  it('rounds up as the kernel does, reading a size a hair over a multiple as on it', () => {
    const exact = { min: vec(0, 0, 0), max: vec(19.05, 10, 5) }
    const placed = preview(
      { mode: 'automaticFlatBar', oversizeX: 0, snapX: 6.35 },
      PLUS_Z,
      null,
      exact,
    ) as { lower: typeof part.min; upper: typeof part.max }
    // 19.05 / 6.35 reads 3.0000000000000004; a plain ceiling would make it 25.4.
    expect(placed.upper.x - placed.lower.x).toBeCloseTo(19.05, 9)
  })
})

describe('a fixed cylinder previewed', () => {
  it.each([
    ['+Z', PLUS_Z, vec(10, 5, -1)],
    ['−Y', MINUS_Y, vec(10, 11, 2.5)],
    ['+X', PLUS_X, vec(-1, 5, 2.5)],
  ])(
    'facing %s, it stands along the direction, its base 1 below the part',
    (_name, first, origin) => {
      expect(preview(cylinder('offsetFromBottom', 1), first)).toEqual({
        shape: 'placedCylinder',
        origin,
        axis: first,
        diameter: 25,
        length: 15,
      })
    },
  )

  it('measures its top and middle along the direction too', () => {
    // Along −Y, 15 long: its top 1 past the part's −Y face, so its base at Y 14.
    expect(preview(cylinder('offsetFromTop', 1), MINUS_Y)).toMatchObject({ origin: { y: 14 } })
    expect(preview(cylinder('modelCentered'), MINUS_Y)).toMatchObject({ origin: { y: 12.5 } })
  })
})

describe('Round Stock previewed', () => {
  it('stands along the direction with verticalAxis, the grip at its base', () => {
    expect(preview(round(true), PLUS_Z)).toEqual({
      shape: 'placedCylinder',
      origin: vec(10, 5, -3),
      axis: PLUS_Z,
      diameter: 25,
      length: 10,
    })
    expect(preview(round(true), MINUS_Y)).toEqual({
      shape: 'placedCylinder',
      origin: vec(10, 13, 2.5),
      axis: MINUS_Y,
      diameter: 25,
      length: 15,
    })
  })

  it('lies along the part’s longer side across the direction otherwise, as by default', () => {
    expect(preview(round(), PLUS_Z)).toEqual({
      shape: 'placedCylinder',
      origin: vec(-3, 5, 2.5),
      axis: PLUS_X,
      diameter: 15,
      length: 25,
    })
    expect(preview(round(false), PLUS_Z)).toEqual(preview(round(), PLUS_Z))
    // Facing +X, the longer side across it is Y, which the frame runs along toward −Y.
    expect(preview(round(false), PLUS_X)).toEqual({
      shape: 'placedCylinder',
      origin: vec(10, 13, 2.5),
      axis: MINUS_Y,
      diameter: 25,
      length: 15,
    })
  })
})

describe('where a preview stands without a first setup', () => {
  it('stands along the last run’s first setup, else along Z, and says so with neither', () => {
    expect(preview(flatBar, null, MINUS_Y)).toEqual(preview(flatBar, MINUS_Y))
    expect(preview(flatBar, null)).toEqual(preview(flatBar, PLUS_Z))
    expect(stockPreviewNote({ policy: flatBar, first: null, placed: null })).toEqual({
      note: NO_FIRST_SETUP_NOTE,
    })
    expect(stockPreviewNote({ policy: flatBar, first: null, placed: MINUS_Y })).toBeNull()
    expect(stockPreviewNote({ policy: round(), first: PLUS_X })).toBeNull()
  })

  it('previews nothing along a first setup facing off the axes, and says so', () => {
    const tilted = vec(0, 0.6, 0.8)
    expect(preview(cylinder('modelCentered'), tilted)).toBeNull()
    expect(stockPreviewNote({ policy: cylinder('modelCentered'), first: tilted })).toEqual({
      note: TILTED_SETUP_NOTE,
    })
  })

  it('leaves a fixed box to its own check', () => {
    expect(stockPreviewNote({ policy: box(vec(1, 1, 1)), first: null })).toBeNull()
    expect(stockPreviewNote(null)).toBeNull()
  })
})

describe('fixed stock to start from', () => {
  it('starts fixed sizes large enough for the measured part, rounded up to a quarter inch', () => {
    expect(initialFixedStock(size, 'fixedBox')).toMatchObject({
      dimensions: { x: 25.4, y: 12.7, z: 6.35 },
    })
    expect(initialFixedStock(size, 'fixedCylinder')).toMatchObject({ diameter: 25.4, length: 6.35 })
  })
})
