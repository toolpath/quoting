import { describe, expect, it } from 'vitest'
import {
  assemblyPrice,
  breakdownRows,
  formatQuantities,
  interpolatedDiscount,
  parseQuantities,
  type PartCosts,
  type QuotePricing,
} from './quote-pricing'

describe('parseQuantities', () => {
  it('reads a comma-separated list', () => {
    expect(parseQuantities('1,10,100')).toEqual([1, 10, 100])
  })

  it('tolerates spaces around the commas', () => {
    expect(parseQuantities(' 1, 10 , 100 ')).toEqual([1, 10, 100])
  })

  it('keeps the order typed, which is the order the discount runs along', () => {
    expect(parseQuantities('100,1,10')).toEqual([100, 1, 10])
  })

  it('collapses a repeated quantity rather than showing the row twice', () => {
    expect(parseQuantities('1,10,10,100')).toEqual([1, 10, 100])
  })

  it.each(['', '1,,10', '1,abc', '1,-5', '1,2.5', '0', '1,0'])(
    'refuses %j rather than guessing',
    (input) => {
      expect(parseQuantities(input)).toBeNull()
    },
  )
})

describe('interpolatedDiscount', () => {
  it('gives nothing away at the smallest quantity', () => {
    expect(interpolatedDiscount(0, 5, 50)).toBe(0)
  })

  it('gives the whole discount at the largest', () => {
    expect(interpolatedDiscount(4, 5, 50)).toBe(50)
  })

  it('runs in a straight line between them', () => {
    expect([1, 2, 3].map((index) => interpolatedDiscount(index, 5, 50))).toEqual([12.5, 25, 37.5])
  })

  it('discounts nothing when there is only one quantity to quote', () => {
    expect(interpolatedDiscount(0, 1, 50)).toBe(0)
  })

  it('clamps a discount above 100%', () => {
    expect(interpolatedDiscount(1, 2, 150)).toBe(100)
  })
})

/** $100 of machining, $10 of material a part, and $600 of setup for the run. */
const COSTS: PartCosts = {
  machining: 100,
  otherPerPart: 10,
  perRun: 600,
  ratePerHour: 150,
  machiningSeconds: 2400,
}

const pricing = (overrides: Partial<QuotePricing> = {}): QuotePricing => ({
  mode: 'byQuantity',
  quantities: [1, 10, 100],
  maxDiscountPercent: 0,
  ...overrides,
})

describe('breakdownRows', () => {
  it('spreads the run charge across the quantity, before any discount', () => {
    const rows = breakdownRows(COSTS, pricing())
    // 110 of part cost, plus 600 / 1, / 10, / 100.
    expect(rows.map((row) => row.priceEach)).toEqual([710, 170, 116])
  })

  it('totals each row at its own quantity', () => {
    expect(breakdownRows(COSTS, pricing()).map((row) => row.total)).toEqual([710, 1700, 11600])
  })

  it('discounts the machining and nothing else', () => {
    const rows = breakdownRows(COSTS, pricing({ maxDiscountPercent: 50 }))
    // Last row: half of $100 machining, all $10 material, $600/100 of setup.
    expect(rows[2]!.discountPercent).toBe(50)
    expect(rows[2]!.priceEach).toBe(50 + 10 + 6)
  })

  it('reports the rate the discount implies, for the shop to read', () => {
    const rows = breakdownRows(COSTS, pricing({ maxDiscountPercent: 50 }))
    expect(rows.map((row) => row.hourlyRate)).toEqual([150, 112.5, 75])
  })

  it('leaves machining time alone — the rate moves, not the clock', () => {
    const rows = breakdownRows(COSTS, pricing({ maxDiscountPercent: 50 }))
    expect(rows.every((row) => row.machiningSeconds === 2400)).toBe(true)
  })

  it('prices a single quantity with no discount and the whole run charge', () => {
    const [row] = breakdownRows(COSTS, pricing({ quantities: [4], maxDiscountPercent: 50 }))
    expect(row).toMatchObject({ discountPercent: 0, priceEach: 110 + 150, total: (110 + 150) * 4 })
  })
})

describe('formatQuantities', () => {
  it('round-trips through the parser', () => {
    expect(parseQuantities(formatQuantities([1, 10, 100]))).toEqual([1, 10, 100])
  })
})

describe('assemblyPrice', () => {
  it('sums its parts’ totals in cents, and rounds only the price each', () => {
    // $100 over three assemblies: each $33.33, and the total stays $100, not 3 × $33.33.
    expect(assemblyPrice(3, [{ total: 60.1 }, { total: 39.9 }])).toEqual({
      priceEach: 33.33,
      total: 100,
    })
  })
})
