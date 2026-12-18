import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import type { CustomerLine, CustomerOption } from '../quotes/offer'
import { OptionsPicker, pickerTotal, unchosenCount } from './options-picker'

const option = (
  quantity: number,
  deliveryName: string | null,
  businessDays: number | null,
  total: number,
  extra: Partial<CustomerOption> = {},
): CustomerOption => ({
  key: `${quantity}.${deliveryName ?? 'unspecified'}`,
  quantity,
  deliveryName,
  businessDays,
  total,
  notes: [],
  parts: [],
  picks: {},
  ...extra,
})

const line = (
  id: string,
  options: Array<CustomerOption>,
  extra: Partial<CustomerLine> = {},
): CustomerLine => ({ id, name: id, kind: 'part', options, rows: [], ...extra })

/** Quantity × delivery, with 50 · Rush not offered and a lead time typed on 10 · Rush. */
const bracket = line('Bracket', [
  option(10, 'Standard', 15, 800),
  option(10, 'Rush', 12, 1000),
  option(50, 'Standard', 15, 3000),
])

const shares = (pieces: number, amount: number) => [
  { partId: 'insert', name: 'insert1', pieces: pieces * 3, amount },
  { partId: 'body', name: 'Body 3', pieces, amount },
]

const fixture = line(
  'Fixture',
  [
    option(25, 'Standard', 15, 500, { parts: shares(25, 250) }),
    option(25, 'Rush', 10, 700, { parts: shares(25, 350) }),
    option(50, 'Standard', 15, 900, { parts: shares(50, 450) }),
    option(50, 'Rush', 10, 1300, { parts: shares(50, 650) }),
  ],
  { kind: 'assembly' },
)

const show = (
  lines: Array<CustomerLine>,
  selection: Record<string, string> = {},
  props: { readOnly?: boolean } = {},
) => {
  const onSelect = vi.fn()
  render(
    <OptionsPicker
      lines={lines}
      currency="USD"
      selection={selection}
      onSelect={onSelect}
      {...props}
    />,
  )
  return onSelect
}

describe('OptionsPicker', () => {
  it('shows a line with one option as a plain row, already chosen, with no radio', () => {
    const plate = line('Plate', [option(5, 'Rush', 10, 250)])
    show([plate])

    expect(screen.queryByRole('radio')).toBeNull()
    expect(screen.getByText('Rush · 10 business days')).toBeTruthy()
    expect(screen.getByText('$250.00')).toBeTruthy()
    expect(screen.queryByText(/choose/)).toBeNull()
    expect(unchosenCount([plate], {})).toBe(0)
  })

  it('lists options that vary in one thing as radios, and picks through one', async () => {
    const shaft = line('Shaft', [option(5, 'Rush', 10, 250), option(20, 'Rush', 10, 900)])
    const onSelect = show([shaft])

    expect(screen.getByText('· choose one')).toBeTruthy()
    expect(screen.queryByText('Lead time')).toBeNull()
    const radios = screen.getAllByRole('radio')
    expect(radios).toHaveLength(2)
    await userEvent.click(radios[1]!)

    expect(onSelect).toHaveBeenCalledWith('part:Shaft', '20.Rush')
  })

  it('says how many of a part one assembly holds, before how to choose', () => {
    const bolt = line('Bolt', [option(5, 'Rush', 10, 250), option(20, 'Rush', 10, 900)], {
      perAssembly: 4,
    })
    show([line('Clamp', [], { kind: 'assembly', rows: [bolt] })])

    expect(screen.getByText('4 per assembly · choose one')).toBeTruthy()
  })

  it('gives the parts of one assembly the same delivery columns', () => {
    const body = line('Body', [
      option(1, 'Standard', 15, 100),
      option(1, 'Rush', 10, 120),
      option(1, 'Expedite', 5, 150),
      option(10, 'Standard', 15, 800),
      option(10, 'Rush', 10, 900),
      option(10, 'Expedite', 5, 950),
    ])
    const lid = line('Lid', [
      option(1, 'Standard', 15, 50),
      option(1, 'Expedite', 5, 70),
      option(10, 'Standard', 15, 400),
      option(10, 'Expedite', 5, 500),
    ])
    show([line('Box', [], { kind: 'assembly', rows: [body, lid] })])

    const lidGroup = within(screen.getByRole('radiogroup', { name: 'Lid options' }))
    // Rush stays a column on the part that does not offer it, and reads "—" at each quantity.
    expect(lidGroup.getByText('Rush')).toBeTruthy()
    expect(lidGroup.getAllByTitle('Not offered')).toHaveLength(2)
    expect(lidGroup.getAllByRole('radio')).toHaveLength(4)
  })

  it('heads a shared Standard column by its name when another part names a second delivery', () => {
    const plate = line('Plate', [
      option(1, 'Standard', 15, 100),
      option(1, null, null, 90),
      option(10, 'Standard', 15, 800),
      option(10, null, null, 700),
    ])
    const lid = line('Lid', [
      option(1, 'Standard', 15, 50),
      option(1, 'Rush', 10, 70),
      option(10, 'Standard', 15, 400),
      option(10, 'Rush', 10, 500),
    ])
    show([line('Box', [], { kind: 'assembly', rows: [plate, lid] })])

    const plateGroup = within(screen.getByRole('radiogroup', { name: 'Plate options' }))
    expect(plateGroup.getByText('Standard')).toBeTruthy()
    expect(plateGroup.queryByText('Lead time')).toBeNull()
  })

  it('shows a choice grid only for a line varying in quantity and delivery', () => {
    show([bracket])

    expect(screen.getByText('· choose a quantity and delivery')).toBeTruthy()
    const group = within(screen.getByRole('radiogroup', { name: 'Bracket options' }))
    // One column per delivery name, each cell showing its own days under its total.
    expect(group.getByText('Standard')).toBeTruthy()
    expect(group.getByText('Rush')).toBeTruthy()
    expect(group.getAllByText('15 business days')).toHaveLength(2)
    expect(group.getByText('12 business days')).toBeTruthy()
    // 50 · Rush is not offered: it reads "—" and can't be picked.
    expect(group.getAllByRole('radio')).toHaveLength(3)
    expect(group.getByTitle('Not offered').textContent).toBe('—')
  })

  it('picks through a grid cell as through a radio, and shades the chosen cell', async () => {
    const onSelect = show([bracket], { 'part:Bracket': '10.Standard' })

    const rush = screen.getByRole('radio', { name: '10 · Rush' })
    await userEvent.click(rush.closest('label') as HTMLElement)

    expect(onSelect).toHaveBeenCalledWith('part:Bracket', '10.Rush')
    const chosen = screen.getByRole('radio', { name: '10 · Standard' }) as HTMLInputElement
    expect(chosen.checked).toBe(true)
    expect(chosen.closest('label')?.className).toContain('bg-gray-100')
  })

  it('lists what each assembly quantity holds, and the chosen cell’s amounts per part', () => {
    const { rerender } = render(<OptionsPicker lines={[fixture]} currency="USD" selection={{}} />)

    expect(screen.getByText('Assembly')).toBeTruthy()
    expect(screen.getByText('insert1 ×75')).toBeTruthy()
    expect(screen.getAllByText('Body 3 ×50')).toHaveLength(1)
    expect(screen.getByText('Choose an option to see what each part costs.')).toBeTruthy()

    rerender(
      <OptionsPicker
        lines={[fixture]}
        currency="USD"
        selection={{ 'assembly:Fixture': '50.Rush' }}
      />,
    )

    expect(screen.queryByText(/Choose an option to see/)).toBeNull()
    expect(screen.getAllByText('$650.00')).toHaveLength(2)
  })

  it('puts two options that would share a cell back in a radio list, with a Parts column', () => {
    const twins = line(
      'Twins',
      [
        option(10, 'Custom', 20, 100, { key: 'a', parts: shares(10, 50) }),
        option(10, 'Custom', 25, 120, { key: 'b', parts: shares(10, 60) }),
        option(20, 'Custom', 20, 180, { key: 'c', parts: shares(20, 90) }),
      ],
      { kind: 'assembly' },
    )
    show([twins])

    expect(screen.getByText('· choose one')).toBeTruthy()
    expect(screen.getByText('Parts')).toBeTruthy()
    expect(screen.getAllByText('$50.00')).toHaveLength(2)
  })

  it('names no delivery on a Standard-only line and shows no lead time for Unspecified', () => {
    const standard = line('Cover', [
      option(1, null, null, 40),
      option(1, 'Standard', 15, 50),
      option(5, 'Standard', 15, 200),
    ])
    show([standard, line('Pin', [option(3, null, null, 30)])])

    const group = within(screen.getByRole('radiogroup', { name: 'Cover options' }))
    expect(group.getByText('Lead time')).toBeTruthy()
    expect(group.queryByText('Standard')).toBeNull()
    // The Unspecified cell shows its price alone.
    expect(group.getAllByText('15 business days')).toHaveLength(2)
    expect(screen.queryByText(/Unspecified/)).toBeNull()
  })

  it('prints a note under its option, as text even with HTML in it', () => {
    const noted = line('Bracket', [
      option(50, 'Standard', 15, 3000, { notes: ['Includes <b>first-article</b> inspection'] }),
      option(50, 'Rush', 10, 4000),
    ])
    const { container } = render(<OptionsPicker lines={[noted]} currency="USD" selection={{}} />)

    expect(
      screen.getByText(
        '50 · Standard · 15 business days: Includes <b>first-article</b> inspection',
      ),
    ).toBeTruthy()
    expect(container.querySelector('b')).toBeNull()
  })

  it('lists a part that differs as its own line under a name-only assembly line', () => {
    const assembly = line('Clamp', [], {
      kind: 'assembly',
      rows: [line('Bolt', [option(4, 'Rush', 10, 20)]), line('Jaw', [option(1, 'Rush', 10, 60)])],
    })
    show([assembly])

    expect(screen.getByText('Clamp')).toBeTruthy()
    expect(screen.getByText('Assembly')).toBeTruthy()
    expect(screen.getByText('Bolt')).toBeTruthy()
    expect(screen.getByText('$60.00')).toBeTruthy()
  })

  it('shows the customer no price per piece, savings or cost lines', () => {
    const { container } = render(
      <OptionsPicker lines={[bracket, fixture]} currency="USD" selection={{}} />,
    )

    expect(container.textContent).not.toMatch(
      /price ea|per piece|save|material|machining|setup|not machined|\/hr/i,
    )
    expect(screen.queryByText('Price ea.')).toBeNull()
  })

  it('ignores clicks when read-only', async () => {
    const onSelect = show([bracket], {}, { readOnly: true })

    const radio = screen.getByRole('radio', { name: '10 · Rush' }) as HTMLInputElement
    await userEvent.click(radio.closest('label') as HTMLElement)

    expect(radio.disabled).toBe(true)
    expect(onSelect).not.toHaveBeenCalled()
  })
})

describe('pickerTotal', () => {
  const plate = line('Plate', [option(5, 'Rush', 10, 250.1)])
  const charges = [{ total: 19.95 }]

  it('is null until every line with a choice is chosen', () => {
    expect(pickerTotal([plate, bracket], {}, charges)).toBeNull()
    expect(unchosenCount([plate, bracket], {})).toBe(1)
  })

  it('sums the chosen options and the charges in cents', () => {
    expect(pickerTotal([plate, bracket], { 'part:Bracket': '10.Rush' }, charges)).toBe(1270.05)
  })

  it('counts an assembly’s own rows, and not a name-only line', () => {
    const assembly = line('Clamp', [], { kind: 'assembly', rows: [plate, bracket] })

    expect(pickerTotal([assembly], { 'part:Bracket': '50.Standard' }, [])).toBe(3250.1)
    expect(pickerTotal([assembly], { 'part:Bracket': 'gone' }, [])).toBeNull()
  })
})
