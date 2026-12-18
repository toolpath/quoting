import { describe, expect, it } from 'vitest'
import { orderedPartRows } from './ordered-lines'

const part = (partId: string, count: number, pieces: number) => ({
  partId,
  name: partId,
  count,
  pieces,
  total: 10,
})

describe('orderedPartRows', () => {
  it('lists the parts of a line of options only where it combines several, at their pieces', () => {
    expect(orderedPartRows({ quantity: 5, parts: [part('Pin', 4, 20)] }, true)).toEqual([])
    const pin = part('Pin', 4, 20)
    const plate = part('Plate', 1, 5)
    expect(orderedPartRows({ quantity: 5, parts: [pin, plate] }, true)).toEqual([
      { key: 'Pin', name: 'Pin', pieces: '20', part: pin },
      { key: 'Plate', name: 'Plate', pieces: '5', part: plate },
    ])
  })

  it('lists the parts of a line kept before options unless it is one part ×1, at their share', () => {
    expect(orderedPartRows({ quantity: 5, parts: [part('Plate', 1, 5)] }, false)).toEqual([])
    const pin = part('Pin', 4, 20)
    expect(orderedPartRows({ quantity: 5, parts: [pin] }, false)).toEqual([
      { key: 'Pin', name: 'Pin', pieces: '5 assy × 4 = 20', part: pin },
    ])
  })
})
