import { describe, expect, it } from 'vitest'
import { DEFAULT_PAY_BY, leavesAWayToOrder, parsePayBy, payByOf, takesCard } from './pay-by'

describe('how a customer may order', () => {
  it('reads two yes-or-no answers, and refuses neither or anything else', () => {
    expect(parsePayBy({ card: false, purchaseOrder: true })).toEqual({
      card: false,
      purchaseOrder: true,
    })
    expect(parsePayBy({ card: false, purchaseOrder: false })).toBeNull()
    expect(parsePayBy({ card: 'yes', purchaseOrder: true })).toBeNull()
    expect(parsePayBy(null)).toBeNull()
  })

  it('reads a revision that never chose as either way', () => {
    expect(payByOf(null)).toEqual(DEFAULT_PAY_BY)
  })

  it('takes a card only where the shop allows it and the business can take payment', () => {
    expect(takesCard(DEFAULT_PAY_BY, true)).toBe(true)
    expect(takesCard(DEFAULT_PAY_BY, false)).toBe(false)
    expect(takesCard({ card: false, purchaseOrder: true }, true)).toBe(false)
  })

  it('needs a purchase order where a card cannot be taken', () => {
    const cardOnly = { card: true, purchaseOrder: false }

    expect(leavesAWayToOrder(cardOnly, true)).toBe(true)
    expect(leavesAWayToOrder(cardOnly, false)).toBe(false)
  })
})
