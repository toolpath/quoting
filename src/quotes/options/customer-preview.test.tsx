import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import type { CustomerLine, CustomerOption } from '../offer'
import type { QuoteLineItem } from '../quote-line-items'
import { CustomerPreview, previewCharges } from './customer-preview'

const option = (quantity: number, deliveryName: string, total: number): CustomerOption => ({
  key: `${quantity}.${deliveryName}`,
  quantity,
  deliveryName,
  businessDays: 10,
  total,
  notes: [],
  parts: [],
  picks: {},
})

const plate: CustomerLine = {
  id: 'plate',
  name: 'Plate',
  kind: 'part',
  options: [option(5, 'Rush', 250)],
  rows: [],
}

const bracket: CustomerLine = {
  id: 'bracket',
  name: 'Bracket',
  kind: 'part',
  options: [option(10, 'Rush', 800), option(50, 'Rush', 3000)],
  rows: [],
}

const charge = (id: string, name: string, quantity: number, unitPrice: number): QuoteLineItem => ({
  id,
  name,
  quantity,
  unitPrice,
})

const CHARGES = [
  charge('freight', 'Freight', 2, 15),
  charge('blank', ' ', 1, 0),
  charge('unnamed', '', 1, 40),
]

const show = (lines: Array<CustomerLine>, charges: Array<QuoteLineItem> = []) => {
  const onBack = vi.fn()
  render(
    <CustomerPreview
      lines={lines}
      currency="USD"
      customerName="Acme Corp"
      charges={charges}
      onBack={onBack}
    />,
  )
  return onBack
}

describe('CustomerPreview', () => {
  it('says whose view it is, and goes back to editing', async () => {
    const onBack = show([plate])

    expect(
      screen.getByText('Preview of the customer link for Acme Corp: nothing here is editable'),
    ).toBeTruthy()
    expect(screen.queryByRole('status')).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Back to editing' }))

    expect(onBack).toHaveBeenCalledOnce()
  })

  it('lists the charges after the lines and counts them in the total', () => {
    show([plate], CHARGES)

    expect(screen.getByText('Additional charges')).toBeTruthy()
    expect(screen.getByText('Freight')).toBeTruthy()
    expect(screen.getByText('$30.00')).toBeTruthy()
    // A charge with a price but no name prints as "Line item"; one with neither is left out.
    expect(screen.getByText('Line item')).toBeTruthy()
    expect(previewCharges(CHARGES).map((listed) => listed.id)).toEqual(['freight', 'unnamed'])
    expect(screen.getByText('$320.00')).toBeTruthy()
  })

  it('selects the first option and shows its total with disabled radios', () => {
    show([plate, bracket])

    expect(screen.getByText('$1,050.00')).toBeTruthy()
    const radios = screen.getAllByRole('radio') as Array<HTMLInputElement>
    expect(radios.map((radio) => radio.checked)).toEqual([true, false])
    expect(radios.every((radio) => radio.disabled)).toBe(true)
    expect(screen.queryByRole('button', { name: /pay/i })).toBeNull()
  })

  it('shows no charges heading on a quote with none', () => {
    show([plate])

    expect(screen.queryByText('Additional charges')).toBeNull()
    expect(screen.getAllByText('$250.00')).toHaveLength(2)
  })
})
