import { describe, expect, it } from 'vitest'
import { resolvedStock } from './stock'

const cylinder = {
  shape: 'cylinder',
  origin: { x: 0, y: 0, z: 0 },
  axis: { x: 0, y: 0, z: 1 },
  diameter: 40,
  length: 100,
}

describe('resolved stock validation', () => {
  it.each([
    undefined,
    null,
    1,
    {},
    { input: { mode: 'automaticFlatBar' }, resolved: null },
    { shape: 'box', lower: {} },
    { ...cylinder, diameter: 0 },
    { ...cylinder, length: Number.NaN },
    { ...cylinder, axis: { x: 0, y: 0, z: 0 } },
    { ...cylinder, origin: { x: Infinity, y: 0, z: 0 } },
  ])('treats missing or invalid geometry as unavailable: %j', (stock) => {
    expect(resolvedStock(stock)).toBeNull()
  })

  it('reads the cylinder geometry rather than the requested policy dimensions', () => {
    expect(
      resolvedStock({
        input: { mode: 'fixedCylinder', diameter: 30, length: 80 },
        resolved: cylinder,
      }),
    ).toEqual(cylinder)
  })
})
