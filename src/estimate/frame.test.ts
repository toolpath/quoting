import { describe, expect, it } from 'vitest'
import { placeInFrame, type Frame } from './frame'

/** z = axis, x = refDirection, origin at 0 — the frame that changes nothing. */
const IDENTITY: Frame = {
  location: { x: 0, y: 0, z: 0 },
  axis: { x: 0, y: 0, z: 1 },
  refDirection: { x: 1, y: 0, z: 0 },
}

describe('placeInFrame', () => {
  it('leaves a point unchanged in the identity frame', () => {
    expect(placeInFrame(IDENTITY, [2, 3, 5])).toEqual([2, 3, 5])
  })

  it('translates by the frame origin', () => {
    const shifted: Frame = { ...IDENTITY, location: { x: 10, y: 20, z: 30 } }
    expect(placeInFrame(shifted, [1, 2, 3])).toEqual([11, 22, 33])
  })

  it('rotates by the frame axes: refDirection is x, axis × refDirection is y', () => {
    // x = +Y, z = +Z, so y = z × x = +Z × +Y = −X. A local (1,0,0) lands one unit along +Y.
    const turned: Frame = {
      location: { x: 0, y: 0, z: 0 },
      axis: { x: 0, y: 0, z: 1 },
      refDirection: { x: 0, y: 1, z: 0 },
    }
    expect(placeInFrame(turned, [1, 0, 0])).toEqual([0, 1, 0])
    expect(placeInFrame(turned, [0, 1, 0])).toEqual([-1, 0, 0])
    expect(placeInFrame(turned, [0, 0, 1])).toEqual([0, 0, 1])
  })
})
