import { render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { ChosenLine } from './pay-total'
import { OrderedLines, assemblyRow, orderStatusText } from './receipt'

/** Kept before quote options: a whole assembly to a line, with a price per piece. */
const bracket: ChosenLine = {
  assemblyId: 'bracket',
  name: 'Bracket',
  quantity: 10,
  priceEach: 80,
  total: 800,
  parts: [{ partId: 'bracket', name: 'Bracket', count: 1, pieces: 10, priceEach: 80, total: 800 }],
}

/** Migrated, it kept its first part's id. */
const fixture: ChosenLine = {
  assemblyId: 'base',
  name: 'Fixture',
  quantity: 3,
  priceEach: 33.33,
  total: 100,
  parts: [
    { partId: 'base', name: 'Base', count: 1, pieces: 3, priceEach: 20, total: 60 },
    { partId: 'pin', name: 'Pin', count: 4, pieces: 12, priceEach: 3.33, total: 40 },
  ],
}

const RUSH = { name: 'Rush', businessDays: 10 }
const picked = { quantityId: 'q1', deliveryId: 'd3', delivery: RUSH }

/** Kept since quote options: a part alone at the option chosen, with the note under it. */
const plate: ChosenLine = {
  assemblyId: 'plate',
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
      ...picked,
      note: 'Includes <b>first-article</b> inspection',
    },
  ],
}

/** An assembly's combined parts at one option. */
const jig: ChosenLine = {
  assemblyId: 'jig',
  name: 'Jig',
  quantity: 5,
  priceEach: 60,
  total: 300,
  parts: [
    { partId: 'body', name: 'Body', count: 1, pieces: 5, priceEach: 40, total: 200, ...picked },
    { partId: 'stud', name: 'Stud', count: 4, pieces: 20, priceEach: 5, total: 100, ...picked },
  ],
}

const order = (lines: Array<ChosenLine>) => ({
  currency: 'USD',
  lines,
  charges: [{ name: 'Freight', quantity: 1, unitPrice: 20, total: 20 }],
  expedite: null,
})

describe('assemblyRow', () => {
  it('is a part alone as its own row', () => {
    expect(assemblyRow(bracket)).toEqual({
      key: 'bracket',
      name: 'Bracket',
      priceEach: 80,
      quantity: 10,
      total: 800,
    })
  })

  it('lists a split assembly’s parts beneath it', () => {
    expect(assemblyRow(fixture).parts).toEqual([
      { key: 'base', name: 'Base', pieces: '3 assy × 1 = 3', priceEach: 20, total: 60 },
      { key: 'pin', name: 'Pin', pieces: '3 assy × 4 = 12', priceEach: 3.33, total: 40 },
    ])
  })
})

describe('OrderedLines', () => {
  it('reads Item · Delivery · Qty · Total for an order of options, with no price per piece', () => {
    render(<OrderedLines order={order([plate, jig])} />)

    for (const column of ['Item', 'Delivery', 'Qty', 'Total']) {
      expect(screen.getByText(column)).toBeTruthy()
    }
    expect(screen.queryByText('Price ea.')).toBeNull()
    expect(screen.getAllByText('Rush · 10 business days')).toHaveLength(2)
    expect(screen.getByText('$250.00')).toBeTruthy()
    expect(screen.queryByText('$5.00')).toBeNull()
    expect(screen.getByText('Freight')).toBeTruthy()
  })

  it('lists an assembly line’s parts beneath it, at their pieces and amount', () => {
    render(<OrderedLines order={order([jig])} />)

    const stud = screen.getByText('Stud').parentElement as HTMLElement
    expect(within(stud).getByText('20')).toBeTruthy()
    expect(within(stud).getByText('$100.00')).toBeTruthy()
  })

  it('shows a note under its option, and prints one with HTML in it as text', () => {
    const { container } = render(<OrderedLines order={order([plate])} />)

    expect(screen.getByText('Includes <b>first-article</b> inspection')).toBeTruthy()
    expect(container.querySelector('b')).toBeNull()
  })

  it('names no delivery for Unspecified lead time, and Standard by its days alone', () => {
    const part = plate.parts[0]!
    const at = (delivery: { name: string | null; businessDays: number | null }) => ({
      ...plate,
      parts: [{ ...part, delivery }],
    })
    render(
      <OrderedLines
        order={order([
          at({ name: 'Standard', businessDays: 15 }),
          { ...at({ name: null, businessDays: null }), assemblyId: 'other' },
        ])}
      />,
    )

    expect(screen.getByText('15 business days')).toBeTruthy()
    expect(screen.queryByText(/Standard/)).toBeNull()
  })

  it('still reads an order kept before quote options: one line per assembly, split into parts', () => {
    render(<OrderedLines order={order([bracket, fixture])} />)

    expect(screen.getByText('Price ea.')).toBeTruthy()
    expect(screen.getByText('Fixture')).toBeTruthy()
    expect(screen.getByText('3 assy × 4 = 12')).toBeTruthy()
    expect(screen.queryByText('10 assy × 1 = 10')).toBeNull()
  })
})

describe('orderStatusText', () => {
  it('reads "Purchase order received", not "Paid", for a purchase order', () => {
    const text = orderStatusText({ kind: 'order-received', uploadedAt: '2026-10-01T09:00:00.000Z' })

    expect(text).toMatch(/^Purchase order received /)
    expect(text).not.toMatch(/Paid/)
  })

  it('reads "Paid" for a payment, and nothing while there is still a way to order', () => {
    expect(orderStatusText({ kind: 'paid', paidAt: '2026-10-01T09:00:00.000Z' })).toMatch(/^Paid /)
    expect(orderStatusText({ kind: 'none' })).toBeNull()
  })
})
