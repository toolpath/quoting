import { describe, expect, it } from 'vitest'
import type { QuoteOptionLine } from './presentation'
import { sampleQuotePresentationFor } from './sample'

/** Amounts summed in cents, as the app's pricing sums them. */
const sumMoney = (amounts: Array<number>): number =>
  amounts.reduce((cents, amount) => cents + Math.round(amount * 100), 0) / 100

const optionsOf = (lines: Array<QuoteOptionLine>) => lines.flatMap((line) => line.options)

/*
  The sample is what a shop sees its template draw before it has a quote of its own, so its figures
  must add up as a real quote's do: an assembly option's total its parts', and the quote's total
  its options' and charges' where every line has one option.
*/
describe('the template preview sample', () => {
  it('adds up where every line has one option', () => {
    const model = sampleQuotePresentationFor('single')
    for (const option of optionsOf(model.options)) {
      if (option.parts.length > 0) {
        expect(option.total).toBe(sumMoney(option.parts.map((part) => part.amount)))
      }
    }
    expect(model.options.every((line) => line.options.length === 1)).toBe(true)
    expect(model.grandTotal).toBe(
      sumMoney([
        ...optionsOf(model.options).map((option) => option.total),
        ...model.additionalCharges.map((charge) => charge.total),
      ]),
    )
  })

  it('has a line to choose on, and so no total, in its other scenario', () => {
    const model = sampleQuotePresentationFor('byQuantity')
    expect(model.options.some((line) => line.options.length > 1)).toBe(true)
    expect(model.grandTotal).toBeNull()
  })
})
