import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { FC } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import '../../../test/helpers/ui-matchers'
import { ApiError } from '../../api'
import { money } from '../../common/currencies'
import {
  DEFAULT_PROFILE_DELIVERIES,
  addDelivery,
  builtInChoices,
  changeOption,
  edited,
  optionKey,
  priceOption,
  removeOption,
  setQuantities,
  startingOffer,
  type OptionCosts,
  type PartOffer,
  type ProfileDeliveries,
} from '../offer'
import { OptionsTable } from './options-table'
import type { OptionsAssembly, OptionsPart } from './options-view'
import { CHANGED_ELSEWHERE, usePartOffers } from './use-part-offers'
import type * as ApiModule from '../../api'

/*
  The options table against fixed offers and costs, its saves mocked at the API: what the bars
  read, what each control saves, and what stays open or closes.
*/

const api = vi.hoisted(() => ({
  savePartOffer: vi.fn<typeof ApiModule.savePartOffer>(),
  saveAssemblyOffers: vi.fn<typeof ApiModule.saveAssemblyOffers>(),
  fetchPartEstimate: vi.fn(),
}))

vi.mock('../../api', async (original) => ({
  ...(await original<typeof ApiModule>()),
  ...api,
}))

const PROFILE = { ...DEFAULT_PROFILE_DELIVERIES, useDefaults: true }
/** A profile with its switch off: a new part starts at Unspecified lead time. */
const PLAIN: ProfileDeliveries = { useDefaults: false, options: [] }

/** $2 material and $10 machining a piece, $50 of setup and $20 of NRE a run. */
const COSTS: OptionCosts = {
  material: { each: 2, run: 0 },
  machining: { each: 10, run: 0 },
  setup: { each: 0, run: 50 },
  other: { each: 0, run: 0 },
  nre: 20,
  machiningSecondsEach: 600,
}

const usd = (value: number) => money(value, 'USD')
const [, RUSH] = builtInChoices(PROFILE)

const startOf = (profile: ProfileDeliveries, count = 1, inAssembly = false) =>
  startingOffer({ assemblyQuantity: 1, count, inAssembly, profile })

/** 1 and 5 pieces, each at Standard and Rush; the Rush days at 5 pieces typed over to 7. */
const bracketOffer = (): PartOffer => {
  const offer = [
    (current: PartOffer) => setQuantities(current, [1, 5], PROFILE),
    (current: PartOffer) => addDelivery(current, RUSH!),
  ].reduce(edited, startOf(PROFILE))
  const typed = offer.options.find(
    (option) => option.quantityId === offer.quantities[1]!.id && option.businessDays === 10,
  )!
  return edited(offer, (current) =>
    changeOption(current, `${typed.quantityId}.${typed.deliveryId}`, (option) => ({
      ...option,
      businessDays: 7,
    })),
  )
}

const part = (partId: string, name: string, fields: Partial<OptionsPart> = {}): OptionsPart => ({
  partId,
  name,
  count: 1,
  profile: PROFILE,
  profileName: 'Default Aluminum',
  costs: COSTS,
  offer: startOf(PROFILE),
  basedOn: null,
  notMachined: null,
  ...fields,
})

const alone = (member: OptionsPart): OptionsAssembly => ({
  id: `assembly-${member.partId}`,
  name: member.name,
  single: true,
  noQuote: false,
  deliveryMode: null,
  parts: [member],
})

const BRACKET = () =>
  part('bracket', 'Bracket', {
    offer: bracketOffer(),
    notMachined: { share: 0.9, gaps: 1 },
  })
const PLATE = () => part('plate', 'Plate', { profile: PLAIN, offer: startOf(PLAIN) })
const SHIM = () => part('shim', 'Shim', { costs: null })
const FIXTURE = (): OptionsAssembly => ({
  id: 'fixture',
  name: 'Fixture',
  single: false,
  noQuote: false,
  deliveryMode: null,
  parts: [
    part('bolt', 'Bolt', { count: 4, offer: startOf(PROFILE, 4, true) }),
    part('clamp', 'Clamp', { offer: startOf(PROFILE, 1, true) }),
  ],
})
const SPARE: OptionsAssembly = {
  id: 'spare',
  name: 'Spare',
  single: true,
  noQuote: true,
  deliveryMode: null,
  parts: [],
}

const Harness: FC<{ loaded: Array<OptionsAssembly>; locked?: boolean }> = ({
  loaded,
  locked = false,
}) => {
  const offers = usePartOffers(loaded, locked)
  return (
    <>
      <OptionsTable
        assemblies={offers.assemblies}
        currency="USD"
        locked={locked}
        hidden={false}
        notice={offers.notice}
        quoteId="quote"
        files={[]}
        actions={offers.actions}
      />
      <button type="button">Elsewhere</button>
    </>
  )
}

const show = (loaded: Array<OptionsAssembly>) => {
  render(<Harness loaded={loaded} />)
  return userEvent.setup()
}

const lastSaved = (): PartOffer => api.savePartOffer.mock.calls.at(-1)![1].offer

beforeEach(() => {
  api.savePartOffer.mockReset()
  api.saveAssemblyOffers.mockReset()
  api.fetchPartEstimate.mockReset()
  api.savePartOffer.mockImplementation(async (_id, write) => ({
    offer: { ...write.offer, revision: write.offer.revision + 1 },
  }))
  api.saveAssemblyOffers.mockImplementation(async (_id, write) => ({
    deliveryMode: write.deliveryMode ?? null,
    offers: {},
  }))
})

describe('the part bars', () => {
  it('fill Qty, Price ea. and Total: a range for several options, "—" without a price', () => {
    show([alone(BRACKET()), alone(PLATE()), alone(SHIM()), SPARE])
    const offer = bracketOffer()
    const totals = offer.options.map((option) => {
      const row = offer.quantities.find((quantity) => quantity.id === option.quantityId)!
      return priceOption(COSTS, row.quantity, row.discountPercent, option).total
    })
    expect(screen.getByRole('button', { name: 'Quantities of Bracket' })).toHaveTextContent('1, 5')
    expect(
      screen.getByText(`${usd(Math.min(...totals))} – ${usd(Math.max(...totals))}`),
    ).toBeInTheDocument()
    expect(screen.getByText('4 options')).toBeInTheDocument()
    // One option reads like a quote line: one figure in each column.
    const plate = priceOption(COSTS, 1, 0, startOf(PLAIN).options[0]!)
    expect(screen.getAllByText(usd(plate.total))).toHaveLength(2)
    // Not priced: its quantities stay, its money reads "—". No quote: "—" in every column.
    expect(screen.getByRole('button', { name: 'Quantities of Shim' })).toHaveTextContent('1')
    expect(screen.getByText('No quote')).toBeInTheDocument()
    expect(screen.getAllByText('—')).toHaveLength(2 + 4)
    expect(screen.getByRole('region', { name: 'Details for Qty 1 · Standard' })).toBeInTheDocument()
    expect(screen.queryByRole('group', { name: 'Plate options' })).not.toBeInTheDocument()
  })

  it('mark a part whose plan leaves faces unmachined', () => {
    show([alone(BRACKET())])
    expect(screen.getByRole('img', { name: /not machined/ })).toBeInTheDocument()
  })
})

describe('the Qty field', () => {
  it('saves a comma list, keeping the options of the quantities kept, and unfolds the part', async () => {
    const user = show([alone(BRACKET())])
    await user.click(screen.getByRole('button', { name: 'Bracket' }))
    await user.click(screen.getByRole('button', { name: 'Quantities of Bracket' }))
    // Clicking the cell opens the field and does not unfold the part.
    expect(screen.queryByRole('group', { name: 'Bracket options' })).not.toBeInTheDocument()
    const field = screen.getByRole('textbox', { name: 'Quantities of Bracket' })
    await user.clear(field)
    await user.type(field, '5, 20{Enter}')
    await waitFor(() => expect(api.savePartOffer).toHaveBeenCalledTimes(1))
    const saved = lastSaved()
    expect(saved.quantities.map((row) => row.quantity)).toEqual([5, 20])
    const kept = saved.quantities[0]!.id
    expect(kept).toBe(bracketOffer().quantities[1]!.id)
    // The days typed at 5 pieces are still there; the new quantity starts at the default.
    expect(saved.options.filter((o) => o.quantityId === kept).map((o) => o.businessDays)).toEqual([
      15, 7,
    ])
    expect(api.savePartOffer.mock.calls[0]![1].basedOn).toBeNull()
    expect(screen.getByRole('group', { name: 'Bracket options' })).toBeInTheDocument()
  })

  it('refuses more than ten quantities and stays open', async () => {
    const user = show([alone(BRACKET())])
    await user.click(screen.getByRole('button', { name: 'Quantities of Bracket' }))
    const field = screen.getByRole('textbox', { name: 'Quantities of Bracket' })
    await user.clear(field)
    await user.type(field, '1,2,3,4,5,6,7,8,9,10,11{Enter}')
    expect(field).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByRole('textbox', { name: 'Quantities of Bracket' })).toBeInTheDocument()
    expect(api.savePartOffer).not.toHaveBeenCalled()
    // Escape cancels.
    await user.type(field, '{Escape}')
    expect(screen.getByRole('button', { name: 'Quantities of Bracket' })).toHaveTextContent('1, 5')
  })
})

describe('the delivery checklist', () => {
  it('stays open while ticking, and closes on Escape or a press outside', async () => {
    const user = show([alone(PLATE())])
    await user.click(screen.getByRole('button', { name: 'Deliveries of Plate' }))
    const list = screen.getByRole('group', { name: 'Defaults from Default Aluminum' })
    // The lone Unspecified lead time box cannot be unticked.
    expect(within(list).getByRole('checkbox', { name: 'Unspecified lead time' })).toBeDisabled()
    await user.click(within(list).getByRole('checkbox', { name: 'Standard' }))
    await user.click(within(list).getByRole('checkbox', { name: 'Rush' }))
    expect(
      screen.getByRole('group', { name: 'Defaults from Default Aluminum' }),
    ).toBeInTheDocument()
    await waitFor(() => expect(api.savePartOffer).toHaveBeenCalledTimes(2))
    expect(lastSaved().deliveries.map((delivery) => delivery.name)).toEqual(['Standard', 'Rush'])
    // Each save names the revision the one before it returned.
    expect(api.savePartOffer.mock.calls.map((call) => call[1].basedOn)).toEqual([null, 1])
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('group', { name: /Defaults from/ })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Deliveries of Plate' }))
    await user.click(screen.getByRole('button', { name: 'Elsewhere' }))
    expect(screen.queryByRole('group', { name: /Defaults from/ })).not.toBeInTheDocument()
  })

  it('fills a delivery offered at only some quantities', async () => {
    const offer = bracketOffer()
    const [first] = offer.options.filter((option) => option.businessDays === 10)
    const mixed = edited(offer, (current) => ({
      ...current,
      options: current.options.filter((option) => option !== first),
    }))
    const user = show([alone(part('bracket', 'Bracket', { offer: mixed }))])
    await user.click(screen.getByRole('button', { name: 'Deliveries of Bracket' }))
    const rush = screen.getByRole('checkbox', { name: 'Rush' })
    expect(rush).toHaveAttribute('aria-checked', 'mixed')
    await user.click(rush)
    await waitFor(() => expect(api.savePartOffer).toHaveBeenCalledTimes(1))
    expect(lastSaved().options).toHaveLength(4)
  })

  it('disables what is not ticked once the part has six deliveries', async () => {
    const six = ['A', 'B', 'C', 'D', 'E'].reduce(
      (offer, name) =>
        edited(offer, (current) =>
          addDelivery(current, { source: null, name, businessDays: 20, markupPercent: 0 }),
        ),
      startOf(PROFILE),
    )
    const user = show([alone(part('bracket', 'Bracket', { offer: six }))])
    await user.click(screen.getByRole('button', { name: 'Deliveries of Bracket' }))
    expect(screen.getByRole('checkbox', { name: 'Rush' })).toBeDisabled()
    expect(screen.getByRole('checkbox', { name: 'Standard' })).not.toBeDisabled()
    expect(screen.getByRole('button', { name: '+ Custom' })).toBeDisabled()
  })
})

describe('an open part', () => {
  const openBracket = () => show([alone(BRACKET()), alone(PLATE())])

  it('selects the first offered cell when the top-left cell is empty', () => {
    const bracket = BRACKET()
    const { quantities, deliveries } = bracket.offer
    const topLeft = optionKey({ quantityId: quantities[0]!.id, deliveryId: deliveries[0]!.id })
    const offer = edited(bracket.offer, (current) => removeOption(current, topLeft))
    show([SPARE, alone({ ...bracket, offer })])

    expect(screen.getByRole('region', { name: 'Details for Qty 1 · Rush' })).toBeInTheDocument()
  })

  it('starts with one details panel, closed by ✎, Escape and folding', async () => {
    const user = openBracket()
    expect(screen.getByRole('region', { name: 'Details for Qty 1 · Standard' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Details for Bracket, 5, Rush' }))
    expect(screen.getAllByRole('region')).toHaveLength(1)
    expect(screen.getByRole('region', { name: 'Details for Qty 5 · Rush' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Details for Bracket, 5, Rush' }))
    expect(screen.queryByRole('region')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Details for Bracket, 5, Rush' }))
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('region')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Details for Bracket, 5, Rush' }))
    await user.click(screen.getByRole('button', { name: 'Bracket' }))
    await user.click(screen.getByRole('button', { name: 'Bracket' }))
    expect(screen.queryByRole('region')).not.toBeInTheDocument()
  })

  it('types over every figure, in the details panel and in the plain table', async () => {
    const user = openBracket()
    const panel = screen.getByRole('region')
    expect(
      within(panel)
        .getAllByRole('textbox')
        .map((box) => box.getAttribute('aria-label')),
    ).toEqual([
      'Qty 1 · Standard Material',
      'Qty 1 · Standard Machining',
      'Qty 1 · Standard Setup',
      'Qty 1 · Standard Other',
      'Qty 1 · Standard NRE',
      'Qty 1 · Standard price each',
      'Qty 1 · Standard total',
      'Note to customer for Qty 1 · Standard',
    ])
    const material = within(panel).getByRole('textbox', { name: 'Qty 1 · Standard Material' })
    expect(material).toHaveValue(usd(2))
    await user.clear(material)
    await user.type(material, '9{Enter}')
    const typed = screen.getByRole('textbox', { name: 'Qty 1 · Standard Material' })
    expect(typed).toHaveValue(usd(9))
    expect(typed).toHaveClass('text-blue-500')
    await user.click(screen.getByRole('button', { name: 'Plate' }))
    const table = screen.getByRole('group', { name: 'Plate options' })
    expect(
      within(table)
        .getAllByRole('textbox')
        .map((box) => box.getAttribute('aria-label')),
    ).toEqual([
      'Plate, quantity 1',
      'Plate, Qty 1 Material',
      'Plate, Qty 1 Machining',
      'Plate, Qty 1 Setup',
      'Plate, Qty 1 Other',
      'Plate, Qty 1 NRE',
      'Plate, Qty 1 price each',
      'Plate, Qty 1 total',
    ])
  })

  it('restores the default, and drops the blue, when a typed number is cleared', async () => {
    const user = openBracket()
    const days = screen.getByRole('textbox', { name: 'Bracket, 5, Rush business days' })
    expect(days).toHaveValue('7')
    expect(days).toHaveClass('text-blue-500')
    await user.clear(days)
    await user.keyboard('{Enter}')
    const cleared = screen.getByRole('textbox', { name: 'Bracket, 5, Rush business days' })
    expect(cleared).toHaveValue('10')
    expect(cleared).not.toHaveClass('text-blue-500')
    await waitFor(() => expect(api.savePartOffer).toHaveBeenCalledTimes(1))
    // Text that is not a number changes nothing.
    await user.clear(cleared)
    await user.type(cleared, 'soon{Enter}')
    expect(screen.getByRole('textbox', { name: 'Bracket, 5, Rush business days' })).toHaveValue(
      '10',
    )
    expect(api.savePartOffer).toHaveBeenCalledTimes(1)
  })

  it('flags a typed total whose calculation moved, until it is typed again or cleared', async () => {
    const offer = startOf(PROFILE)
    const stale = { ...offer, options: [{ ...offer.options[0]!, total: 100, totalBasis: 60 }] }
    const user = show([alone(part('bracket', 'Bracket', { offer: stale }))])
    expect(
      screen.getAllByRole('img', { name: 'Estimate changed since this total was typed' }),
    ).toHaveLength(2)
    const total = screen.getByRole('textbox', { name: 'Bracket, 1, Standard total' })
    expect(total).toHaveValue(usd(100))
    await user.clear(total)
    await user.keyboard('{Enter}')
    expect(screen.queryByRole('img', { name: /Estimate changed/ })).not.toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'Bracket, 1, Standard total' })).toHaveValue(
      usd(priceOption(COSTS, 1, 0, offer.options[0]!).total),
    )
  })
})

describe('an assembly', () => {
  it('asks whom delivery is set for, and sets it back for the whole assembly', async () => {
    const user = show([FIXTURE()])
    expect(screen.getByText('×4 per assembly')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Deliveries of Fixture' }))
    // Opening the question saves nothing.
    expect(api.saveAssemblyOffers).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: /^Each part/ }))
    await waitFor(() =>
      expect(api.saveAssemblyOffers).toHaveBeenCalledWith('fixture', {
        deliveryMode: 'parts',
        offers: {},
      }),
    )
    expect(screen.getByText('Delivery per part')).toBeInTheDocument()
    // Each part's Delivery cell is now its own.
    expect(screen.getByRole('button', { name: 'Deliveries of Bolt' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Deliveries of Fixture' }))
    expect(screen.getByText('Delivery is set on each part, from its own row')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Set for the whole assembly' }))
    await waitFor(() => expect(api.saveAssemblyOffers).toHaveBeenCalledTimes(2))
    expect(api.saveAssemblyOffers.mock.calls[1]![1].deliveryMode).toBe('assembly')
    expect(screen.queryByRole('button', { name: 'Deliveries of Bolt' })).not.toBeInTheDocument()
  })

  it('sets every part’s quantities from the parent line, each × its count', async () => {
    const user = show([FIXTURE()])
    await user.click(screen.getByRole('button', { name: /Assembly quantities of Fixture/ }))
    await user.type(screen.getByRole('textbox', { name: /Assembly quantities/ }), ', 50{Enter}')
    await waitFor(() => expect(api.saveAssemblyOffers).toHaveBeenCalledTimes(1))
    const { offers } = api.saveAssemblyOffers.mock.calls[0]![1]
    expect(offers.bolt!.offer.quantities.map((row) => row.quantity)).toEqual([4, 200])
    expect(offers.clamp!.basedOn).toBeNull()
  })
})

describe('a save another window beat', () => {
  it('reads the part again and says so', async () => {
    api.savePartOffer.mockRejectedValueOnce(
      new ApiError('Changed', 409, { error: 'offer_changed' }),
    )
    const theirs = { ...bracketOffer(), revision: 3 }
    api.fetchPartEstimate.mockResolvedValue({
      offer: theirs,
      assemblyQuantity: 1,
      count: 1,
      estimateProfile: null,
    })
    const user = show([alone(PLATE())])
    await user.click(screen.getByRole('button', { name: 'Quantities of Plate' }))
    await user.type(screen.getByRole('textbox', { name: 'Quantities of Plate' }), ', 9{Enter}')
    expect(await screen.findByRole('alert')).toHaveTextContent(CHANGED_ELSEWHERE)
    expect(api.fetchPartEstimate).toHaveBeenCalledWith('plate')
    expect(screen.getByRole('button', { name: 'Quantities of Plate' })).toHaveTextContent('1, 5')
  })
})
