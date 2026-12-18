import { describe, expect, it } from 'vitest'
import {
  lineItemTotal,
  lineItemsTotal,
  newQuoteLineItem,
  NEW_ITEM_NAME,
  toQuoteLineItems,
} from './quote-line-items'

describe('a charge the quote carries beyond its parts', () => {
  it('starts at one of nothing, so adding one prices nothing until it is priced', () => {
    expect(newQuoteLineItem('c1')).toEqual({
      id: 'c1',
      name: NEW_ITEM_NAME,
      quantity: 1,
      unitPrice: 0,
    })
  })

  it('comes to quantity times price', () => {
    expect(lineItemTotal({ id: 'c1', name: 'Fixtures', quantity: 3, unitPrice: 120 })).toBe(360)
  })

  it('rounds to the cent, so three thirds of a dollar is not $0.9999999', () => {
    expect(lineItemTotal({ id: 'c1', name: 'Freight', quantity: 3, unitPrice: 0.3333 })).toBe(1)
  })

  it('totals the charges to the cent rather than accumulating the rounding', () => {
    expect(
      lineItemsTotal([
        { id: 'c1', name: 'Freight', quantity: 1, unitPrice: 85.5 },
        { id: 'c2', name: 'Expedite', quantity: 2, unitPrice: 12.345 },
      ]),
    ).toBe(110.19)
  })
})

describe('reading back what was stored', () => {
  it('takes the charges as they were written', () => {
    expect(toQuoteLineItems([{ id: 'c1', name: 'Freight', quantity: 2, unitPrice: 42.5 }])).toEqual(
      [{ id: 'c1', name: 'Freight', quantity: 2, unitPrice: 42.5 }],
    )
  })

  it('has no charges to read out of a column that holds something else', () => {
    expect(toQuoteLineItems(null)).toEqual([])
    expect(toQuoteLineItems({ shipping: 20 })).toEqual([])
  })

  it('drops a row with no id, which nothing could edit or delete', () => {
    expect(toQuoteLineItems([{ name: 'Freight', quantity: 1, unitPrice: 20 }])).toEqual([])
  })

  it('names and prices a row that arrived without either', () => {
    // A document printed for a customer is the wrong place to find out the column was schemaless:
    // an unreadable row would print as a blank line reading $NaN.
    expect(toQuoteLineItems([{ id: 'c1', name: '  ', unitPrice: 'lots' }])).toEqual([
      { id: 'c1', name: NEW_ITEM_NAME, quantity: 1, unitPrice: 0 },
    ])
  })

  it('refuses a charge that would pay the customer', () => {
    expect(toQuoteLineItems([{ id: 'c1', name: 'Freight', quantity: -2, unitPrice: -5 }])).toEqual([
      { id: 'c1', name: 'Freight', quantity: 0, unitPrice: 0 },
    ])
  })
})
