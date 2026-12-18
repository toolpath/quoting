import { describe, expect, it } from 'vitest'
import { namesOption } from '../../../src/pay/ordered-lines'
import { paidLineOf, paidLinesOf, type PaidPart } from './quote-payment'

/** As kept before assemblies: a part, in pieces. */
const LEGACY = { partId: 'part-1', name: 'Bracket', quantity: 10, priceEach: 5, total: 50 }

/** As kept before quote options: an assembly, in assemblies, with each part's share. */
const ASSEMBLY = {
  assemblyId: 'asm-1',
  name: 'Fixture',
  quantity: 3,
  priceEach: 33.33,
  total: 100,
  parts: [
    { partId: 'base', name: 'Base', count: 1, pieces: 3, priceEach: 20, total: 60 },
    { partId: 'pin', name: 'Pin', count: 4, pieces: 12, priceEach: 3.33, total: 40 },
  ],
}

/** As kept since quote options: the option chosen of the part, and its delivery as it read. */
const OPTION = {
  assemblyId: 'asm-2',
  name: 'Plate',
  quantity: 50,
  priceEach: 5,
  total: 250,
  parts: [
    {
      partId: 'plate',
      name: 'Plate',
      count: 1,
      pieces: 50,
      priceEach: 5,
      total: 250,
      quantityId: 'q2',
      deliveryId: 'd3',
      delivery: { name: 'Rush', businessDays: 10 },
      note: 'Deburred',
    },
  ],
}

describe('paidLineOf', () => {
  it('still reads a legacy and an assembly-shaped paid line', () => {
    expect(paidLineOf(LEGACY)).toEqual({
      assemblyId: 'part-1',
      name: 'Bracket',
      quantity: 10,
      priceEach: 5,
      total: 50,
      parts: [{ partId: 'part-1', name: 'Bracket', count: 1, pieces: 10, priceEach: 5, total: 50 }],
    })
    expect(paidLineOf(ASSEMBLY)).toEqual(ASSEMBLY)
  })

  it('reads a line of options as it was kept, with the option, delivery and note', () => {
    expect(paidLinesOf([LEGACY, ASSEMBLY, OPTION])[2]).toEqual(OPTION)
  })
})

describe('namesOption', () => {
  it('is true only of a part kept since quote options', () => {
    const anyNamesOption = (parts: Array<PaidPart>) => parts.some((part) => namesOption(part))
    expect(OPTION.parts.every((part) => namesOption(part))).toBe(true)
    expect(anyNamesOption(ASSEMBLY.parts)).toBe(false)
    expect(anyNamesOption(paidLineOf(LEGACY).parts)).toBe(false)
  })
})
