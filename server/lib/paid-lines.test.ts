import { describe, expect, it } from 'vitest'
import { payTotal } from '../../src/pay/pay-total'
import { paidLineOf, paidLinesOf, type PaidLine } from '../data/entities/quote-payment'

/*
  Payments and purchase orders keep their lines as charged and are never rewritten, so rows from
  before assemblies hold a part a line. Every reader takes them through `paidLineOf`.
*/

const LEGACY = { partId: 'p1', name: 'Bracket', quantity: 50, priceEach: 6.72, total: 336 }

const SPLIT: PaidLine = {
  assemblyId: 'p1',
  name: 'Fixture',
  quantity: 3,
  priceEach: 33.33,
  total: 100,
  parts: [
    { partId: 'p1', name: 'Base', count: 1, pieces: 3, priceEach: 20, total: 60 },
    { partId: 'pin', name: 'Pin', count: 4, pieces: 12, priceEach: 3.33, total: 40 },
  ],
}

describe('paidLineOf', () => {
  it('reads a part kept before assemblies as the assembly of one, under the part’s id', () => {
    expect(paidLineOf(LEGACY)).toEqual({
      assemblyId: 'p1',
      name: 'Bracket',
      quantity: 50,
      priceEach: 6.72,
      total: 336,
      parts: [{ partId: 'p1', name: 'Bracket', count: 1, pieces: 50, priceEach: 6.72, total: 336 }],
    })
  })

  it('reads an assembly line as it was kept', () => {
    expect(paidLineOf(SPLIT)).toBe(SPLIT)
  })

  it('reads a row holding both shapes, each figure as charged', () => {
    const lines = paidLinesOf([LEGACY, SPLIT])
    expect(lines.map((line) => line.assemblyId)).toEqual(['p1', 'p1'])
    // An assembly migrated with its part's id is still told apart by what it is made of.
    expect(lines.map((line) => line.parts.length)).toEqual([1, 2])
    expect(payTotal(lines, [])).toBe(payTotal([LEGACY, SPLIT], []))
  })
})
