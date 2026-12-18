import { describe, expect, it } from 'vitest'
import type { QuoteOptionLine } from './presentation'
import { sampleQuotePresentation, sampleQuotePresentationFor } from './sample'
import { chargeTable, hasChoice, optionsTable } from './tables'

describe('chargeTable', () => {
  it('lists a charge by its name, how many and what they come to, never a price each', () => {
    const table = chargeTable(sampleQuotePresentation.additionalCharges, 'USD')
    expect(table.columns.map(({ id, numeric }) => ({ id, numeric }))).toEqual([
      { id: 'name', numeric: false },
      { id: 'quantity', numeric: true },
      { id: 'total', numeric: true },
    ])
    expect(table.rows).toEqual([{ id: 'sample-charge', cells: ['Shipping', '1', '$45.00'] }])
  })
})

describe('optionsTable', () => {
  const sample = sampleQuotePresentation
  const tableOf = (lines: Array<QuoteOptionLine>, currency = 'USD') =>
    optionsTable(lines, [], currency)

  it('gives a line with one option one row, named, with its picture’s key', () => {
    expect(tableOf(sample.options).rows[0]).toEqual({
      id: 'sample-part:10-standard',
      kind: 'option',
      partId: 'sample-part',
      indented: false,
      name: 'Machined bracket',
      assembly: false,
      chooseOne: false,
      quantity: '10',
      delivery: '15 business days',
      total: '$1,250.00',
      notes: [],
      parts: [],
    })
  })

  it('tags an assembly, gives it no picture, and lists its parts with their pieces and amounts', () => {
    const table = tableOf(sample.options)
    expect(table.withParts).toBe(true)
    expect(table.rows[1]).toMatchObject({
      partId: null,
      name: 'Welding fixture',
      assembly: true,
      quantity: '10',
      total: '$1,300.00',
      parts: [
        { id: 'sample-base', label: 'Base plate ×10', amount: '$500.00' },
        { id: 'sample-clamp', label: 'Clamp ×40', amount: '$800.00' },
      ],
    })
  })

  it('puts a line’s name and picture on its heading where it has several options', () => {
    const { rows } = tableOf(sampleQuotePresentationFor('byQuantity').options)
    expect(rows.slice(0, 4).map((row) => [row.kind, row.partId, row.name, row.chooseOne])).toEqual([
      ['heading', 'sample-part', 'Machined bracket', true],
      ['option', null, '', false],
      ['option', null, '', false],
      ['option', null, '', false],
    ])
    expect(rows[2]!.notes).toEqual(['Rush needs approval by Friday.'])
  })

  it('names an assembly over parts each priced on their own, without "choose one"', () => {
    const perPart: QuoteOptionLine = {
      id: 'fixture',
      name: 'Fixture',
      kind: 'assembly',
      options: [],
      rows: [
        {
          id: 'base',
          name: 'Base',
          kind: 'part',
          options: [
            { id: 'a', quantity: 2, delivery: '', total: 10, notes: [], parts: [] },
            { id: 'b', quantity: 4, delivery: '', total: 18, notes: [], parts: [] },
          ],
          rows: [],
        },
      ],
    }
    const table = tableOf([perPart], 'EUR')
    expect(
      table.rows.map((row) => [row.kind, row.indented, row.name, row.chooseOne, row.total]),
    ).toEqual([
      ['heading', false, 'Fixture', false, ''],
      ['heading', true, 'Base', true, ''],
      ['option', true, '', false, '€10.00'],
      ['option', true, '', false, '€18.00'],
    ])
    expect(table.rows[0]!.assembly).toBe(true)
    expect(table.withParts).toBe(false)
    expect(hasChoice([perPart])).toBe(true)
  })

  it('lists the order charges as its last rows: name, how many, what they come to', () => {
    const { rows } = optionsTable(sample.options, sample.additionalCharges, 'USD')
    expect(rows.at(-1)).toMatchObject({
      id: 'charge:sample-charge',
      kind: 'charge',
      name: 'Shipping',
      quantity: '1',
      delivery: '',
      total: '$45.00',
    })
  })
})

describe('hasChoice', () => {
  it('is false while every line comes in one option', () => {
    expect(hasChoice(sampleQuotePresentation.options)).toBe(false)
    expect(hasChoice(sampleQuotePresentationFor('byQuantity').options)).toBe(true)
  })
})
