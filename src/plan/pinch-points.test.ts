import { PINCH_TOOL_MM } from '@toolpath/dfm/model'
import { describe, expect, it } from 'vitest'
import {
  NO_ROOM,
  pinchDrawings,
  pinchPointsOf,
  shownPinchPoints,
  type PinchDrawing,
} from './pinch-points'

const at = (x: number) => ({ x, y: 0, z: 0 })
const setup = {
  unmachined: ['A1', 'b2'],
  pinchPoints: [
    { featureTag: 'a1', point: at(1), diameter: 3 },
    { featureTag: 'A1', point: at(2), diameter: 0 },
    { featureTag: 'B2', point: at(3), diameter: 6 },
    // Not one the setup leaves: never marked.
    { featureTag: 'c3', point: at(4), diameter: 1 },
  ],
}

describe('pinch points', () => {
  it('takes a feature’s pinch points only from a setup that leaves it unmachined', () => {
    expect(pinchPointsOf(setup, 'a1').map((pinch) => pinch.point.x)).toEqual([1, 2])
    expect(pinchPointsOf(setup, 'c3')).toEqual([])
    expect(pinchPointsOf({ unmachined: ['a1'] }, 'a1')).toEqual([])
  })
  it('marks the selected feature’s, or every unmachined feature’s while the list is open', () => {
    expect(shownPinchPoints(setup, 'A1', false).map((pinch) => pinch.point.x)).toEqual([1, 2])
    expect(shownPinchPoints(setup, 'c3', false)).toEqual([])
    expect(shownPinchPoints(setup, null, false)).toEqual([])
    expect(shownPinchPoints(setup, null, true).map((pinch) => pinch.point.x)).toEqual([1, 2, 3])
    expect(shownPinchPoints(setup, 'b2', true).map((pinch) => pinch.point.x)).toEqual([1, 2, 3])
  })
})

describe('pinch drawings', () => {
  // A 10 × 20 × 30 mm part, its bottom corner at (-5, 0, 0).
  const bounds = { min: { x: -5, y: 0, z: 0 }, max: { x: 5, y: 20, z: 30 } }
  const pinch = (diameter: number, point = { x: 1, y: 2, z: 10 }, featureTag = 'A1') => ({
    featureTag,
    point,
    diameter,
  })
  const tool = (drawing: PinchDrawing | undefined) =>
    drawing?.kind === 'tool' ? drawing.marks[0] : undefined

  it('stands the tool on the point, up the setup’s direction, to the top of the part', () => {
    const up = pinchDrawings({ points: [pinch(6)], direction: { x: 0, y: 0, z: 2 } }, bounds, 'mm')
    expect(up).toEqual([
      {
        key: 'a1@1,2,10',
        kind: 'tool',
        marks: [
          {
            base: { x: 1, y: 2, z: 10 },
            axis: { x: 0, y: 0, z: 1 },
            diameter: 6,
            height: 20,
            label: '⌀ 6 mm',
            note: 'widest tool',
          },
        ],
      },
    ])
    // From below, the part's top is its bottom: the tool points down, out of the part.
    const down = tool(
      pinchDrawings({ points: [pinch(6)], direction: { x: 0, y: 0, z: -1 } }, bounds, 'mm')[0],
    )
    expect(down?.axis).toEqual({ x: 0, y: 0, z: -1 })
    expect(down?.height).toBe(10)
    const side = tool(
      pinchDrawings({ points: [pinch(6.35)], direction: { x: -1, y: 0, z: 0 } }, bounds, 'in')[0],
    )
    expect(side?.height).toBe(6)
    expect(side?.label).toBe('⌀ 0.25"')
  })
  it('still stands a tool at the very top of the part', () => {
    const top = tool(
      pinchDrawings(
        { points: [pinch(6, { x: 0, y: 0, z: 30 })], direction: { x: 0, y: 0, z: 1 } },
        bounds,
        'mm',
      )[0],
    )
    expect(top?.height).toBeGreaterThan(0)
  })
  it('says no cutter fits where the room is none, or narrower than a tool', () => {
    const point = { x: 1, y: 2, z: 10 }
    const drawn = pinchDrawings(
      {
        points: [pinch(0, point), pinch(PINCH_TOOL_MM / 2, point, 'b2'), pinch(PINCH_TOOL_MM)],
        direction: { x: 0, y: 0, z: 1 },
      },
      bounds,
      'mm',
    )
    expect(drawn.map((drawing) => drawing.kind)).toEqual(['none', 'none', 'tool'])
    expect(drawn[0]).toEqual({ key: 'a1@1,2,10', kind: 'none', at: point })
    expect(NO_ROOM).toBe('No room for a cutter')
  })
  it('draws no tool for a setup without a direction, and still says where none fits', () => {
    const drawn = pinchDrawings({ points: [pinch(6), pinch(0)], direction: null }, bounds, 'mm')
    expect(drawn.map((drawing) => drawing.kind)).toEqual(['none'])
  })
})
