import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState, type FC } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import '../../test/helpers/ui-matchers'
import type { ProfileDeliveries, ProfileDelivery } from '../quotes/offer'
import { DeliveryPanel } from './profile-delivery-panel'

const option = (
  id: string,
  name: string,
  change: Partial<ProfileDelivery> = {},
): ProfileDelivery => ({
  id,
  name,
  businessDays: 10,
  markupPercent: 0,
  onNewQuotes: true,
  ...change,
})

const DELIVERIES: ProfileDeliveries = {
  useDefaults: true,
  options: [
    option('p1', 'Standard', { businessDays: 15 }),
    option('p2', 'Rush', { markupPercent: 25, onNewQuotes: false }),
    option('p3', 'Economy', { businessDays: 30, markupPercent: -10, onNewQuotes: false }),
  ],
}

const numbered = (count: number, change: Partial<ProfileDelivery> = {}): Array<ProfileDelivery> =>
  Array.from({ length: count }, (_, at) => option(`p${at + 1}`, `Delivery ${at + 1}`, change))

const saved = vi.fn<(next: ProfileDeliveries) => void>()

/** The panel as its row holds it: what it saves is what it shows next. */
const Harness: FC<{ start: ProfileDeliveries }> = ({ start }) => {
  const [deliveries, setDeliveries] = useState(start)
  return (
    <DeliveryPanel
      profileName="Default Aluminum"
      deliveries={deliveries}
      onChange={(next) => {
        saved(next)
        setDeliveries(next)
      }}
    />
  )
}

const open = (start: ProfileDeliveries = DELIVERIES) => render(<Harness start={start} />)

const field = (name: string | RegExp) => screen.getByRole('textbox', { name })

const retype = async (name: string | RegExp, text: string) => {
  await userEvent.clear(field(name))
  await userEvent.type(field(name), text)
}

const lastSaved = (): ProfileDeliveries => saved.mock.lastCall?.[0] as ProfileDeliveries

beforeEach(() => {
  saved.mockReset()
})

describe('DeliveryPanel', () => {
  it('lists each option with its tick, name, lead time and markup, and Unspecified lead time fixed', () => {
    open()
    expect(screen.getByRole('checkbox', { name: 'On new quotes: Standard' })).toHaveAttribute(
      'aria-checked',
      'true',
    )
    expect(screen.getByRole('checkbox', { name: 'On new quotes: Rush' })).toHaveAttribute(
      'aria-checked',
      'false',
    )
    expect(field('Default lead time of Standard, in business days')).toHaveValue('15')
    expect(field('Default markup of Rush, in percent')).toHaveValue('25')
    expect(screen.getByText('Unspecified lead time')).toBeInTheDocument()
    expect(
      screen.getByText('Used when nothing above is ticked; always in the delivery checklist'),
    ).toBeInTheDocument()
  })

  it('reads a reduction as −10, never +-10', () => {
    open()
    expect(field('Default markup of Economy, in percent')).toHaveValue('−10')
  })

  it('saves the switch, hides the list while it is off and keeps the options', async () => {
    open()
    await userEvent.click(screen.getByRole('switch', { name: 'Use default delivery options' }))
    expect(lastSaved()).toEqual({ ...DELIVERIES, useDefaults: false })
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
    // What off means is the help's, beside the heading, not a paragraph under it.
    expect(screen.queryByText(/start at Unspecified lead time/)).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'About Delivery options' }))
    expect(
      await screen.findByText(/Off, quotes start at Unspecified lead time/),
    ).toBeInTheDocument()
  })

  it('saves a tick', async () => {
    open()
    await userEvent.click(screen.getByRole('checkbox', { name: 'On new quotes: Rush' }))
    expect(lastSaved().options[1]).toMatchObject({ id: 'p2', onNewQuotes: true })
  })

  it('saves a name on Enter and on leaving the field, and restores it on Escape', async () => {
    open()
    await retype('Name of Rush', 'Hot{Enter}')
    expect(lastSaved().options[1]!.name).toBe('Hot')

    await retype('Name of Hot', 'Hotter')
    await userEvent.tab()
    expect(lastSaved().options[1]!.name).toBe('Hotter')

    saved.mockClear()
    await retype('Name of Hotter', 'Dropped{Escape}')
    expect(saved).not.toHaveBeenCalled()
    expect(field('Name of Hotter')).toHaveValue('Hotter')
  })

  it('reverts a blank name and one another option has, ignoring case', async () => {
    open()
    await retype('Name of Rush', '   {Enter}')
    await retype('Name of Rush', 'standard{Enter}')
    expect(saved).not.toHaveBeenCalled()
    expect(field('Name of Rush')).toHaveValue('Rush')
  })

  it('rounds days and keeps them within 1 to 365', async () => {
    open()
    await retype('Default lead time of Rush, in business days', '900{Enter}')
    expect(lastSaved().options[1]!.businessDays).toBe(365)
    await retype('Default lead time of Rush, in business days', '0{Enter}')
    expect(lastSaved().options[1]!.businessDays).toBe(1)
    await retype('Default lead time of Rush, in business days', '7.6{Enter}')
    expect(lastSaved().options[1]!.businessDays).toBe(8)
  })

  it('keeps markup within −100 to 1000, reads a typed sign and reverts text', async () => {
    open()
    await retype('Default markup of Rush, in percent', '5000%{Enter}')
    expect(lastSaved().options[1]!.markupPercent).toBe(1000)
    await retype('Default markup of Rush, in percent', '-250{Enter}')
    expect(lastSaved().options[1]!.markupPercent).toBe(-100)

    saved.mockClear()
    await retype('Default markup of Rush, in percent', 'lots{Enter}')
    expect(saved).not.toHaveBeenCalled()
    expect(field('Default markup of Rush, in percent')).toHaveValue('−100')
  })

  it('deletes an option without asking', async () => {
    open()
    await userEvent.click(screen.getByRole('button', { name: 'Delete Rush' }))
    expect(lastSaved().options.map(({ id }) => id)).toEqual(['p1', 'p3'])
  })

  it('adds "New delivery" at 10 business days and 0%, ticked, under a name nobody has', async () => {
    vi.spyOn(crypto, 'randomUUID')
      .mockReturnValueOnce('00000000-0000-4000-8000-000000000001')
      .mockReturnValueOnce('00000000-0000-4000-8000-000000000002')
    open()
    const add = screen.getByRole('button', { name: 'Delivery option' })
    await userEvent.click(add)
    await userEvent.click(add)
    expect(lastSaved().options.slice(3)).toEqual([
      option('00000000-0000-4000-8000-000000000001', 'New delivery'),
      option('00000000-0000-4000-8000-000000000002', 'New delivery 2'),
    ])
  })

  it('hides "+ Delivery option" at 8 options', () => {
    open({ useDefaults: true, options: numbered(8, { onNewQuotes: false }) })
    expect(screen.queryByRole('button', { name: 'Delivery option' })).not.toBeInTheDocument()
  })

  it('disables the 7th tick, and adds an option unticked once 6 are', async () => {
    open({
      useDefaults: true,
      options: [...numbered(6), option('p7', 'Seventh', { onNewQuotes: false })],
    })
    expect(screen.getByRole('checkbox', { name: 'On new quotes: Seventh' })).toBeDisabled()
    expect(screen.getByRole('checkbox', { name: 'On new quotes: Delivery 1' })).not.toBeDisabled()

    await userEvent.click(screen.getByRole('button', { name: 'Delivery option' }))
    expect(lastSaved().options[7]).toMatchObject({ name: 'New delivery', onNewQuotes: false })
  })
})
