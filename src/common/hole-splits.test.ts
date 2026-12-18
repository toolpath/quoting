import { describe, expect, it } from 'vitest'
import { parseHoleSplits } from './hole-splits'

describe('parseHoleSplits', () => {
  it('reads splits back as saved, faces in order', () => {
    expect(
      parseHoleSplits([
        { regions: [4, 3, 3], preparationId: 'p1', from: 'f1' },
        { regions: [7], preparationId: 'p1', from: null },
      ]),
    ).toEqual([
      { regions: [3, 4], preparationId: 'p1', from: 'f1' },
      { regions: [7], preparationId: 'p1', from: null },
    ])
  })

  it('drops each malformed split whole, and reads anything else as none', () => {
    expect(
      parseHoleSplits([
        null,
        { regions: [], preparationId: 'p1' },
        { regions: [1.5, -1], preparationId: 'p1' },
        { regions: [2, '3'], preparationId: 'p1' },
        { regions: [2] },
        { regions: [2], preparationId: '' },
        { regions: [2], preparationId: 'p1', from: 3 },
        { regions: [2], preparationId: 'p1' },
      ]),
    ).toEqual([{ regions: [2], preparationId: 'p1', from: null }])
    expect(parseHoleSplits(undefined)).toEqual([])
    expect(parseHoleSplits('[]')).toEqual([])
  })

  it('drops a split too large to be a hole, or with an id too long to be one', () => {
    const faces = Array.from({ length: 65 }, (_, index) => index)
    const long = 'x'.repeat(129)
    expect(
      parseHoleSplits([
        { regions: faces, preparationId: 'p1' },
        { regions: faces.slice(0, 64), preparationId: 'p1' },
        { regions: [1], preparationId: long },
        { regions: [1], preparationId: 'p1', from: long },
      ]),
    ).toHaveLength(1)
  })

  it('keeps at most 5000 splits', () => {
    const many = Array.from({ length: 5001 }, (_, index) => ({
      regions: [index],
      preparationId: 'p',
    }))
    expect(parseHoleSplits(many)).toHaveLength(5000)
  })
})
