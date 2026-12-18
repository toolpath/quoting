import { describe, expect, it } from 'vitest'
import { payTotal } from './pay-total'

const FREIGHT = { name: 'Freight', quantity: 1, unitPrice: 85.1, total: 85.1 }
const FIXTURES = { name: 'Fixtures', quantity: 3, unitPrice: 0.2, total: 0.6 }

describe('payTotal', () => {
  it('adds the ordered lines and every charge, to the cent', () => {
    expect(payTotal([{ total: 100 }, { total: 100 }], [FREIGHT, FIXTURES])).toBe(285.7)
  })

  it('adds the faster lead time an order kept before quote options was charged', () => {
    expect(payTotal([{ total: 100 }, { total: 100 }], [FREIGHT], { amount: 40 })).toBe(325.1)
  })

  it('comes to the charges alone where nothing is ordered', () => {
    expect(payTotal([], [FREIGHT])).toBe(85.1)
  })
})
