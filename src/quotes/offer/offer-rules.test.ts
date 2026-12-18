import { describe, expect, it } from 'vitest'
import {
  customChoice,
  builtInChoices,
  deliveryDefault,
  parseProfileDeliveries,
  profileChoices,
  sourceAllowed,
  startingSummary,
} from './deliveries'
import {
  addDelivery,
  edited,
  offerAt,
  parseQuantityList,
  removeDelivery,
  removeOption,
  removeQuantity,
  retypeQuantity,
  setQuantities,
  withCalculatedTotal,
  withCost,
  withNote,
  withNre,
  withTypedTotal,
  changeOption,
} from './edits'
import { CUSTOM_DEFAULT, UNSPECIFIED, optionKey, type PartOffer } from './model'
import { normalizeOffer } from './normalize'
import {
  NOTHING_TICKED,
  PROFILE,
  RICH_PROFILE,
  SWITCHED_OFF,
  UNSPECIFIED_NAME,
  deliveryNames,
  optionAt,
  partAlone,
  partInAssembly,
  quantitiesOf,
  unspecifiedOnly,
} from './offer-fixtures'
import { parseOffer, reusesRetiredId } from './parse'

const RUSH = builtInChoices(PROFILE)[1]

describe('a starting offer', () => {
  it('starts a part at its pieces with the ticked deliveries of its profile', () => {
    const offer = partAlone(25, RICH_PROFILE)

    expect(quantitiesOf(offer)).toEqual([25])
    expect(deliveryNames(offer)).toEqual(['Standard', 'Rush'])
    expect(optionAt(offer, 25, 'Rush')).toMatchObject({ businessDays: 7, markupPercent: 30 })
  })

  it('starts at Unspecified lead time when nothing is ticked or the switch is off', () => {
    expect(deliveryNames(partAlone(5, NOTHING_TICKED))).toEqual([UNSPECIFIED_NAME])
    expect(deliveryNames(partAlone(5, SWITCHED_OFF))).toEqual([UNSPECIFIED_NAME])
    expect(optionAt(unspecifiedOnly(5), 5, UNSPECIFIED_NAME)).toMatchObject({
      businessDays: null,
      markupPercent: 0,
    })
  })

  it('starts an assembly part at the assembly quantity times its count', () => {
    const [row] = partInAssembly(50, 4).quantities

    expect(row).toMatchObject({ quantity: 200, assemblyQuantity: 50 })
  })

  it('hands parts of one assembly the same ids in the same order', () => {
    const bracket = partInAssembly(10, 1, RICH_PROFILE)
    const bolt = partInAssembly(10, 4, RICH_PROFILE)

    expect(bolt.deliveries).toEqual(bracket.deliveries)
    expect(bolt.nextId).toBe(bracket.nextId)
  })
})

describe('the delivery defaults', () => {
  it('offers the built-ins at built-in values, with no markup, while the switch is off', () => {
    expect(builtInChoices(SWITCHED_OFF)).toEqual([
      { source: 'standard', name: 'Standard', businessDays: 15, markupPercent: 0 },
      { source: 'rush', name: 'Rush', businessDays: 10, markupPercent: 0 },
      { source: 'expedite', name: 'Expedite', businessDays: 5, markupPercent: 0 },
    ])
    expect(profileChoices({ ...RICH_PROFILE, useDefaults: false })).toEqual([])
  })

  it('uses the profile values for a built-in it names, ignoring case', () => {
    const profile = {
      useDefaults: true,
      options: [
        { id: 'p4', name: ' rush ', businessDays: 3, markupPercent: 80, onNewQuotes: false },
      ],
    }

    expect(builtInChoices(profile)[1]).toEqual({
      source: 'rush',
      name: 'Rush',
      businessDays: 3,
      markupPercent: 80,
    })
  })

  it('resets a delivery its profile no longer has to the custom default', () => {
    const economy = { id: 'd5', source: 'p9', name: 'Economy' }

    expect(deliveryDefault(economy, RICH_PROFILE)).toEqual({ businessDays: 30, markupPercent: -10 })
    expect(deliveryDefault(economy, PROFILE)).toEqual({
      businessDays: CUSTOM_DEFAULT.businessDays,
      markupPercent: CUSTOM_DEFAULT.markupPercent,
    })
  })

  it('names customs "Custom", then "Custom 2"', () => {
    const first = edited(partAlone(1), (offer) => addDelivery(offer, customChoice(offer)))

    expect(customChoice(partAlone(1)).name).toBe('Custom')
    expect(customChoice(first).name).toBe('Custom 2')
  })

  it('allows only sources of the part profile, the built-ins and custom', () => {
    expect(sourceAllowed('p9', RICH_PROFILE)).toBe(true)
    expect(sourceAllowed('p9', PROFILE)).toBe(false)
    expect(sourceAllowed('rush', PROFILE)).toBe(true)
    expect(sourceAllowed(null, PROFILE)).toBe(true)
  })

  it('summarises what new quotes start with', () => {
    expect(startingSummary(RICH_PROFILE)).toBe('Standard 12 d · Rush 7 d +30%')
    expect(startingSummary(SWITCHED_OFF)).toBe('Unspecified lead time')
    expect(
      startingSummary({
        useDefaults: true,
        options: [{ ...RICH_PROFILE.options[2]!, onNewQuotes: true }],
      }),
    ).toBe('Economy 30 d −10%')
  })
})

describe('parseProfileDeliveries', () => {
  const option = (n: number, onNewQuotes = false) => ({
    id: `p${n}`,
    name: `Delivery ${n}`,
    businessDays: 10,
    markupPercent: 0,
    onNewQuotes,
  })
  const withOptions = (options: Array<unknown>) => ({ useDefaults: true, options })

  it('reads a profile as sent, trimming names', () => {
    const parsed = parseProfileDeliveries(withOptions([{ ...option(1), name: ' Economy ' }]))

    expect(parsed?.options[0]!.name).toBe('Economy')
  })

  it.each([
    ['a 9th option', withOptions(Array.from({ length: 9 }, (_, n) => option(n + 1)))],
    ['a 7th tick', withOptions(Array.from({ length: 7 }, (_, n) => option(n + 1, true)))],
    ['a duplicate name', withOptions([option(1), { ...option(2), name: 'delivery 1' }])],
    ['a duplicate id', withOptions([option(1), { ...option(2), id: 'p1' }])],
    ['a reserved id', withOptions([{ ...option(1), id: 'rush' }])],
    ['a blank name', withOptions([{ ...option(1), name: '  ' }])],
    ['days out of range', withOptions([{ ...option(1), businessDays: 366 }])],
    ['fractional days', withOptions([{ ...option(1), businessDays: 2.5 }])],
    ['markup out of range', withOptions([{ ...option(1), markupPercent: -101 }])],
    ['no switch', { options: [] }],
  ])('refuses %s', (_case, value) => {
    expect(parseProfileDeliveries(value)).toBeNull()
  })
})

describe('parseOffer', () => {
  const valid = (): PartOffer =>
    edited(partAlone(10, RICH_PROFILE), (offer) => setQuantities(offer, [10, 25], RICH_PROFILE))
  const withOption = (change: Record<string, unknown>) => {
    const offer = valid()
    return { ...offer, options: [{ ...offer.options[0], ...change }, ...offer.options.slice(1)] }
  }

  it('reads back an offer the rules made', () => {
    expect(parseOffer(JSON.parse(JSON.stringify(valid())))).toEqual(valid())
  })

  it('reads back an option with every cost line typed over', () => {
    const typed = withOption({ material: 12.5, machining: 0, setup: 30, other: 4 })

    expect(parseOffer(JSON.parse(JSON.stringify(typed)))).toEqual(typed)
  })

  it.each([
    ['days outside 1–365', withOption({ businessDays: 0 })],
    ['null days off Unspecified', withOption({ businessDays: null })],
    ['markup outside −100…1000', withOption({ markupPercent: 1001 })],
    ['a total of 0', withOption({ total: 0 })],
    ['a negative NRE', withOption({ nre: -1 })],
    ['a negative cost line', withOption({ machining: -1 })],
    ['a cost line finer than a cent', withOption({ material: 1.005 })],
    ['a note over 280 characters', withOption({ note: 'x'.repeat(281) })],
    ['an option of a missing quantity', withOption({ quantityId: 'q99' })],
    ['a duplicate option', { ...valid(), options: [valid().options[0], valid().options[0]] }],
    ['a dotted id', { ...valid(), quantities: [{ ...valid().quantities[0], id: 'q1.d2' }] }],
    [
      'a duplicate quantity',
      { ...valid(), quantities: valid().quantities.map((row) => ({ ...row, quantity: 10 })) },
    ],
    [
      'more than 10 quantities',
      {
        ...valid(),
        quantities: Array.from({ length: 11 }, (_, n) => ({
          id: `q${n + 20}`,
          quantity: n + 100,
          discountPercent: 0,
        })),
      },
    ],
    [
      'more than 6 deliveries',
      {
        ...valid(),
        deliveries: Array.from({ length: 7 }, (_, n) => ({
          id: `d${n + 20}`,
          source: null,
          name: `Custom ${n}`,
        })),
      },
    ],
    ['an unknown version', { ...valid(), version: 2 }],
  ])('refuses %s', (_case, value) => {
    expect(parseOffer(value)).toBeNull()
  })
})

describe('normalizeOffer', () => {
  it('falls back to Unspecified lead time when the last delivery goes', () => {
    const offer = partAlone(10)
    const emptied = edited(offer, (current) => removeDelivery(current, current.deliveries[0]!.id))

    expect(deliveryNames(emptied)).toEqual([UNSPECIFIED_NAME])
    expect(emptied.options).toEqual([
      {
        quantityId: 'q1',
        deliveryId: emptied.deliveries[0]!.id,
        businessDays: null,
        markupPercent: 0,
      },
    ])
  })

  it('converts Unspecified options into the first delivery, keeping total, basis, NRE and note', () => {
    const typed = edited(unspecifiedOnly(10), (offer) =>
      changeOption(offer, optionKey(offer.options[0]!), (option) => ({
        ...option,
        total: 500,
        totalBasis: 480,
        nre: 40,
        note: 'First article included',
      })),
    )
    const converted = edited(typed, (offer) => addDelivery(offer, RUSH!))

    expect(deliveryNames(converted)).toEqual(['Rush'])
    expect(optionAt(converted, 10, 'Rush')).toMatchObject({
      businessDays: 10,
      total: 500,
      totalBasis: 480,
      nre: 40,
      note: 'First article included',
    })
  })

  it('adds Unspecified lead time back alongside a real delivery', () => {
    const rush = edited(unspecifiedOnly(10), (offer) => addDelivery(offer, RUSH!))
    const both = edited(rush, (offer) => addDelivery(offer, { ...UNSPECIFIED }))

    expect(deliveryNames(both)).toEqual([UNSPECIFIED_NAME, 'Rush'])
  })

  it('drops a delivery no option uses and keeps the columns in checklist order', () => {
    const offer = edited(partAlone(10, RICH_PROFILE), (current) =>
      addDelivery(addDelivery(current, customChoice(current)), builtInChoices(RICH_PROFILE)[2]!),
    )
    const trimmed = edited(offer, (current) =>
      removeDelivery(current, current.deliveries.find((d) => d.name === 'Rush')!.id),
    )

    expect(deliveryNames(offer)).toEqual(['Standard', 'Rush', 'Expedite', 'Custom'])
    expect(deliveryNames(trimmed)).toEqual(['Standard', 'Expedite', 'Custom'])
  })

  it('forces a 0% discount at quantity 1', () => {
    const offer = partAlone(1)
    const discounted = normalizeOffer(
      { ...offer, quantities: [{ ...offer.quantities[0]!, discountPercent: 20 }] },
      offer,
    )

    expect(discounted.quantities[0]!.discountPercent).toBe(0)
  })

  it('never reuses an id after a removal', () => {
    const two = edited(partAlone(10), (offer) => setQuantities(offer, [10, 25], PROFILE))
    const one = edited(two, (offer) => removeQuantity(offer, offer.quantities[1]!.id))
    const again = edited(one, (offer) => setQuantities(offer, [10, 50], PROFILE))

    expect(again.quantities.map((row) => row.id)).not.toContain(two.quantities[1]!.id)
    expect(reusesRetiredId(again, one)).toBe(false)
    expect(reusesRetiredId({ ...again, quantities: two.quantities }, one)).toBe(true)
  })
})

describe('editing a part', () => {
  it('reads a typed quantity list', () => {
    expect(parseQuantityList(' 25, 1 5.4, x, -3, 5, 0 ')).toEqual([1, 5, 25])
    expect(parseQuantityList('abc')).toEqual([])
  })

  it('keeps the options of kept quantities and offers a new one at every delivery', () => {
    const typed = edited(partAlone(10, RICH_PROFILE), (offer) =>
      changeOption(offer, optionKey(offer.options[0]!), (option) => ({
        ...option,
        businessDays: 9,
      })),
    )
    const more = edited(typed, (offer) => setQuantities(offer, [10, 25], RICH_PROFILE))

    expect(optionAt(more, 10, 'Standard').businessDays).toBe(9)
    expect(optionAt(more, 25, 'Standard')).toMatchObject({ businessDays: 12, markupPercent: 0 })
    expect(optionAt(more, 25, 'Rush')).toMatchObject({ businessDays: 7, markupPercent: 30 })
  })

  it('copies the lowest quantity for a new quantity of a custom delivery', () => {
    const custom = edited(partAlone(10), (offer) => addDelivery(offer, customChoice(offer)))
    const typed = edited(custom, (offer) =>
      changeOption(offer, optionKey(optionAt(offer, 10, 'Custom')), (option) => ({
        ...option,
        businessDays: 33,
        markupPercent: 12,
      })),
    )
    const more = edited(typed, (offer) => setQuantities(offer, [10, 25], PROFILE))

    expect(optionAt(more, 25, 'Custom')).toMatchObject({ businessDays: 33, markupPercent: 12 })
  })

  it('keeps at least one quantity', () => {
    const offer = partAlone(10)

    expect(setQuantities(offer, [], PROFILE)).toBe(offer)
    expect(removeQuantity(offer, 'q1')).toBe(offer)
  })

  it('reverts a retyped quantity that already exists and re-sorts one that does not', () => {
    const two = edited(partAlone(10), (offer) => setQuantities(offer, [10, 25], PROFILE))

    expect(retypeQuantity(two, two.quantities[0]!.id, 25)).toBe(two)
    expect(
      quantitiesOf(edited(two, (offer) => retypeQuantity(offer, offer.quantities[0]!.id, 40))),
    ).toEqual([25, 40])
  })

  it('removes a column at every quantity, even where two columns share a name', () => {
    const twins = edited(partAlone(10), (offer) => {
      const first = addDelivery(offer, { ...customChoice(offer), name: 'Twin' })
      return addDelivery(first, { ...customChoice(first), name: 'Twin' })
    })
    const [, firstTwin] = twins.deliveries
    const one = edited(twins, (offer) => removeDelivery(offer, firstTwin!.id))

    expect(deliveryNames(twins)).toEqual(['Standard', 'Twin', 'Twin'])
    expect(deliveryNames(one)).toEqual(['Standard', 'Twin'])
    expect(one.deliveries.map((delivery) => delivery.id)).not.toContain(firstTwin!.id)
  })

  it('offers a removed option again at the delivery default, without its typed values', () => {
    const two = edited(partAlone(10, RICH_PROFILE), (offer) =>
      setQuantities(offer, [10, 25], RICH_PROFILE),
    )
    const key = optionKey(optionAt(two, 25, 'Rush'))
    const typed = edited(two, (offer) =>
      changeOption(offer, key, (option) => ({ ...option, markupPercent: 99 })),
    )
    const removed = edited(typed, (offer) => removeOption(offer, key))
    const rush = removed.deliveries.find((delivery) => delivery.name === 'Rush')!
    const back = edited(removed, (offer) =>
      offerAt(offer, offer.quantities[1]!.id, rush, RICH_PROFILE),
    )

    expect(optionAt(back, 25, 'Rush')).toMatchObject({ businessDays: 7, markupPercent: 30 })
  })

  it('stores a typed total with its basis, and nothing within half a cent of the calculation', () => {
    const [option] = partAlone(10).options

    expect(withTypedTotal(option!, 99.999, 80)).toMatchObject({ total: 100, totalBasis: 80 })
    expect(withTypedTotal({ ...option!, total: 5, totalBasis: 4 }, 80.004, 80)).toEqual(option)
    expect(withCalculatedTotal({ ...option!, total: 5, totalBasis: 4, nre: 7 })).toEqual({
      ...option,
      nre: 7,
    })
  })

  it('stores a cost line that differs from the estimate, to the cent', () => {
    const [option] = partAlone(10).options

    expect(withCost(option!, 'material', 12.345, 10)).toMatchObject({ material: 12.35 })
    expect(withCost({ ...option!, material: 12 }, 'material', 10, 10)).toEqual(option)
  })

  it('drops a row’s typed cost lines when its pieces are retyped, and keeps its NRE', () => {
    const offer = partAlone(10)
    const [row] = offer.quantities
    const typed = {
      ...offer,
      options: offer.options.map((option) => ({ ...option, material: 100, nre: 40 })),
    }

    const [retyped] = retypeQuantity(typed, row!.id, 100).options
    expect(retyped!.material).toBeUndefined()
    expect(retyped!.nre).toBe(40)
    expect(retypeQuantity(typed, row!.id, 10)).toBe(typed)
  })

  it('stores an NRE that differs from the part and a note that is not blank', () => {
    const [option] = partAlone(10).options

    expect(withNre(option!, 40, 25)).toMatchObject({ nre: 40 })
    expect(withNre({ ...option!, nre: 40 }, 25, 25)).toEqual(option)
    expect(withNote(option!, '  Includes inspection  ').note).toBe('Includes inspection')
    expect(withNote({ ...option!, note: 'x' }, '   ')).toEqual(option)
    expect(withNote(option!, 'x'.repeat(300)).note).toHaveLength(280)
  })
})
