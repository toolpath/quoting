import { describe, expect, it } from 'vitest'
import { discoveredDirectionsIn, plannableDirections } from './part-directions'

const top = { x: 0, y: 0, z: 1 }
const side = { x: 1, y: 0, z: 0 }
const back = { x: 0, y: -1, z: 0 }

describe('discoveredDirectionsIn', () => {
  it('reads every detected direction, and nothing from a report that does not say', () => {
    expect(discoveredDirectionsIn({ discoveredDirections: [top] })).toEqual([top])
    expect(discoveredDirectionsIn({ discoveredDirections: null })).toBeNull()
    expect(discoveredDirectionsIn({})).toBeNull()
    expect(discoveredDirectionsIn(null)).toBeNull()
    expect(discoveredDirectionsIn({ discoveredDirections: [{ x: 0 }] })).toBeNull()
  })
})

describe('plannableDirections', () => {
  it('keeps the analyzed first, as indexed, then the others detected in the report’s order', () => {
    const report = { discoveredDirections: [side, top, back] }
    expect(plannableDirections([top], report)).toEqual([top, side, back])
  })

  it('is the analyzed alone for a report that lists no others', () => {
    expect(plannableDirections([top, side], {})).toEqual([top, side])
  })
})
