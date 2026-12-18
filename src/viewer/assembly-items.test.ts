import { describe, expect, it } from 'vitest'
import type { AssemblyBody } from '../api'
import {
  copiesLabel,
  copiesOf,
  copyId,
  countLabel,
  IDENTITY,
  isIdentity,
  placementKey,
  NOT_MADE_OPACITY,
  overviewAppearance,
  partModeAppearance,
  STOCK_APPEARANCE,
  STOCK_OPACITY,
} from './assembly-items'

describe('an assembly’s parts in the viewer', () => {
  it('marks the stock body’s shape among them, still of the assembly, in the stock’s amber', () => {
    expect(partModeAppearance(true, 0x123456)).toBe(STOCK_APPEARANCE)
    expect(STOCK_APPEARANCE).toEqual({
      opacity: STOCK_OPACITY,
      theme: { part: 0xf59e0b, edgeOpacity: 0.5 },
    })
  })

  it('draws the other parts in their own colour, as in assembly mode, keeping the assembly’s opacity', () => {
    // Only its colour: the viewer draws the rest of the assembly round the part planned.
    expect(partModeAppearance(false, 0x123456)).toEqual({ theme: { part: 0x123456 } })
  })

  it('draws each part in assembly mode in its own colour, lit under the pointer, in list order', () => {
    expect(overviewAppearance({ count: 1 }, 0x123456, 2)).toEqual({
      theme: { part: 0x123456 },
      opacity: 1,
      display: 'solid',
      depthLayer: 2,
      hover: true,
    })
  })

  it('fades a part not made (count 0) among the parts, still there to be picked', () => {
    const notMade = overviewAppearance({ count: 0 }, 0x123456, 0)
    expect(notMade.opacity).toBe(NOT_MADE_OPACITY)
    expect(notMade.opacity).toBeLessThan(1)
    expect(notMade.hover).toBe(true)
    // Its copies make no difference to how a part made is drawn.
    expect(overviewAppearance({ count: 4 }, 0x123456, 0).opacity).toBe(1)
  })

  it('follows a part’s name with its count ×N, and a part of one copy or none not at all', () => {
    expect(countLabel(4)).toBe('×4')
    expect(countLabel(2)).toBe('×2')
    expect(countLabel(1)).toBeNull()
    expect(countLabel(0)).toBeNull()
  })

  it('labels a part in the viewer only where its copies drawn don’t show its count', () => {
    expect(copiesLabel(5, 3)).toBe('×5')
    expect(copiesLabel(3, 1)).toBe('×3')
    expect(copiesLabel(3, 3)).toBeNull()
    expect(copiesLabel(1, 1)).toBeNull()
    expect(copiesLabel(0, 3)).toBeNull()
  })
})

const TURNED = {
  location: { x: 27, y: 30, z: -3 },
  axis: { x: -1, y: 0, z: 0 },
  refDirection: { x: 0, y: -1, z: 0 },
}
const RAISED = {
  location: { x: 30, y: 3, z: 27 },
  axis: { x: 0, y: 1, z: 0 },
  refDirection: { x: 0, y: 0, z: -1 },
}
/** A body of `partId`'s shape; the one it was made of where `own`. */
const body = (
  index: number,
  partId: string | null,
  placements: AssemblyBody['placements'],
  stockFor: Array<string> = [],
  own = false,
): AssemblyBody => ({
  index,
  name: `Body ${index + 1}`,
  shapeIndex: index,
  partId,
  marked: partId !== null,
  made: true,
  ownPartId: own ? partId : null,
  stockFor,
  placements,
  meshStatus: null,
  meshJobId: null,
})

/*
  The l-form of the example assembly as the Engine placed it: float noise, not round numbers.
*/
const NOISY_IDENTITY = {
  location: { x: 0, y: -4.163336342344337e-17, z: 1e-12 },
  axis: { x: 4.163336342344337e-17, y: 0, z: 0.9999999999999999 },
  refDirection: { x: 0.9999999999999999, y: -0, z: 4.163336342344337e-17 },
}
const NOISY_TURNED = {
  location: { x: 27.000000000000004, y: 29.999999999999996, z: -2.999999999999965 },
  axis: { x: -0.9999999999999999, y: 2.220446049250313e-16, z: 0 },
  refDirection: { x: -4.163336342344337e-17, y: -1, z: 0 },
}

describe('a part’s copies', () => {
  it('draws each placement of each body of its shape, in body order', () => {
    const bodies = [
      body(1, 'pin', [IDENTITY], [], true),
      body(0, 'l-form', [IDENTITY, TURNED, RAISED], ['blank'], true),
    ]
    expect(copiesOf('l-form', bodies)).toEqual([
      // Its own copy: the first of the body it was made of.
      { body: 0, n: 0, placement: IDENTITY, own: true, stockFor: ['blank'] },
      // A stock body is its first copy: one off its shape's count.
      { body: 0, n: 1, placement: TURNED, own: false, stockFor: [] },
      { body: 0, n: 2, placement: RAISED, own: false, stockFor: [] },
    ])
    expect(copiesOf('l-form', bodies).map((copy) => copyId('l-form', copy))).toEqual([
      // Its own copy keeps the part's id.
      'l-form',
      'l-form:0:1',
      'l-form:0:2',
    ])
  })

  it('draws copies placed alike once, as a file read before placements, with their stock', () => {
    const bodies = [
      body(0, 'bolt', [IDENTITY]),
      body(1, 'bolt', [IDENTITY], ['bracket']),
      body(2, 'bolt', [{ ...IDENTITY, location: { x: -0, y: 0, z: 0 } }]),
    ]
    expect(copiesOf('bolt', bodies)).toEqual([
      // No body the bolt was made of: the copy at the identity is its own.
      { body: 0, n: 0, placement: IDENTITY, own: true, stockFor: ['bracket'] },
    ])
  })

  it('draws copies the Engine placed alike but for float noise once, and copies a mm apart apart', () => {
    const bodies = [
      body(0, 'l-form', [NOISY_IDENTITY, NOISY_TURNED], [], true),
      body(1, 'l-form', [IDENTITY, TURNED, { ...TURNED, location: { x: 28, y: 30, z: -3 } }]),
    ]
    expect(copiesOf('l-form', bodies)).toEqual([
      { body: 0, n: 0, placement: NOISY_IDENTITY, own: true, stockFor: [] },
      { body: 0, n: 1, placement: NOISY_TURNED, own: false, stockFor: [] },
      {
        body: 1,
        n: 2,
        placement: { ...TURNED, location: { x: 28, y: 30, z: -3 } },
        own: false,
        stockFor: [],
      },
    ])
  })

  it('makes the part’s own copy the one its body was made of, however it is placed', () => {
    const copies = copiesOf('l-form', [
      body(0, 'l-form', [TURNED, IDENTITY, RAISED], [], true),
      body(1, 'l-form', [IDENTITY], ['pin']),
    ])
    // Placed alike, the copy at the identity is one, with the stock: not the part's own.
    expect(copies.map(({ own, placement }) => ({ own, placement }))).toEqual([
      { own: true, placement: TURNED },
      { own: false, placement: IDENTITY },
      { own: false, placement: RAISED },
    ])
    expect(copies.map((copy) => copyId('l-form', copy))).toEqual([
      'l-form',
      'l-form:0:1',
      'l-form:0:2',
    ])
  })

  it('makes the copy at the identity its own where no body is the one the part was made of', () => {
    const copies = copiesOf('l-form', [
      body(0, 'l-form', [TURNED, NOISY_IDENTITY]),
      body(1, 'l-form', [RAISED]),
    ])
    expect(copies.map(({ own, placement }) => ({ own, placement }))).toEqual([
      { own: false, placement: TURNED },
      { own: true, placement: NOISY_IDENTITY },
      { own: false, placement: RAISED },
    ])
    // So part mode leaves it to the part's page, by the part's own id.
    expect(copies.map((copy) => copyId('l-form', copy))).toEqual([
      'l-form:0:0',
      'l-form',
      'l-form:1:0',
    ])
  })

  it('keeps the own copy’s id as the bodies land, so it is not drawn afresh', () => {
    const [before] = copiesOf('l-form', null)
    const [after] = copiesOf('l-form', [body(0, 'l-form', [IDENTITY, TURNED], [], true)])
    expect(copyId('l-form', before!)).toBe('l-form')
    expect(copyId('l-form', after!)).toBe('l-form')
  })

  it('draws a part once at the identity while the bodies are read, or where none is its', () => {
    const alone = [{ body: null, n: 0, placement: IDENTITY, own: true, stockFor: [] }]
    expect(copiesOf('bolt', null)).toEqual(alone)
    expect(copiesOf('bolt', [body(0, 'other', [TURNED])])).toEqual(alone)
    expect(copyId('bolt', alone[0]!)).toBe('bolt')
  })

  it('knows the identity, however its zeros are signed', () => {
    expect(isIdentity(IDENTITY)).toBe(true)
    expect(isIdentity({ ...IDENTITY, location: { x: -0, y: 0, z: 0 } })).toBe(true)
    expect(isIdentity(TURNED)).toBe(false)
    // As the Engine answers it, with float noise.
    expect(isIdentity(NOISY_IDENTITY)).toBe(true)
    expect(isIdentity({ ...IDENTITY, location: { x: 0.001, y: 0, z: 0 } })).toBe(false)
    expect(placementKey(NOISY_TURNED)).toBe(placementKey(TURNED))
  })
})
