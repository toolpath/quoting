import { describe, expect, it } from 'vitest'
import { isRenderable } from './report-ready'

/** The report of a cube: six faces tiling twelve triangles. */
const complete = {
  meshTriangleCount: 12,
  regions: [
    { idx: 0, triangleStart: 0, triangleEnd: 2 },
    { idx: 1, triangleStart: 2, triangleEnd: 12 },
  ],
}

describe('isRenderable', () => {
  it('accepts a report whose regions tile the mesh', () => {
    expect(isRenderable(complete)).toBe(true)
  })

  it('rejects a report written before its regions were', () => {
    // The failure this exists for: the row carries its mesh counts first, so a read landing
    // mid-analysis sees every triangle and no region that indexes them.
    expect(isRenderable({ meshTriangleCount: 4874, regions: [] })).toBe(false)
  })

  it('rejects regions that stop short of the mesh', () => {
    expect(
      isRenderable({ ...complete, regions: [{ idx: 0, triangleStart: 0, triangleEnd: 2 }] }),
    ).toBe(false)
  })

  it('rejects anything that is not a report at all', () => {
    for (const value of [null, undefined, 'a report', 42, {}]) {
      expect(isRenderable(value)).toBe(false)
    }
  })
})
