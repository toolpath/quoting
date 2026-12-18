import { describe, expect, it } from 'vitest'
import {
  DEFAULT_PROFILE_DELIVERIES,
  edited,
  removeOption,
  setAssemblyQuantities,
  startingOffer,
  withTypedTotal,
  type OptionCosts,
  type PartOffer,
} from '../offer'
import { typedDays, typedMarkup, typedNre, typedPriceEach, typedTotal } from './option-edits'
import {
  assemblyBar,
  customerAssembliesOf,
  deliveryNames,
  hoursText,
  noteCounter,
  optionTitle,
  partFigures,
  partTags,
  pricedOptions,
  rangeText,
  type OptionsAssembly,
  type OptionsPart,
} from './options-view'
import { readTypedNumber } from './typed-input'

const PROFILE = { ...DEFAULT_PROFILE_DELIVERIES, useDefaults: true }
/** $2 material and $10 machining a piece, $50 of setup and $20 of NRE a run. */
const COSTS: OptionCosts = {
  material: { each: 2, run: 0 },
  machining: { each: 10, run: 0 },
  setup: { each: 0, run: 50 },
  other: { each: 0, run: 0 },
  nre: 20,
  machiningSecondsEach: 600,
}
const dollars = (value: number) => `$${value.toFixed(2)}`

const memberOffer = (count: number, assemblyQuantities: Array<number>): PartOffer =>
  edited(startingOffer({ assemblyQuantity: 1, count, inAssembly: true, profile: PROFILE }), (o) =>
    setAssemblyQuantities(o, count, assemblyQuantities, PROFILE),
  )

const part = (partId: string, fields: Partial<OptionsPart> = {}): OptionsPart => ({
  partId,
  name: partId,
  count: 1,
  profile: PROFILE,
  profileName: 'Default',
  costs: COSTS,
  offer: memberOffer(1, [1, 50]),
  basedOn: null,
  notMachined: null,
  ...fields,
})

const assembly = (
  parts: Array<OptionsPart>,
  fields: Partial<OptionsAssembly> = {},
): OptionsAssembly => ({
  id: 'fixture',
  name: 'Fixture',
  single: false,
  noQuote: false,
  deliveryMode: null,
  parts,
  ...fields,
})

describe('a bar’s figures', () => {
  it('reads low – high, one figure when the ends round alike, "—" for none', () => {
    expect(rangeText([3, 1, 2], dollars)).toBe('$1.00 – $3.00')
    expect(rangeText([1, 1.004], dollars)).toBe('$1.00')
    expect(rangeText([], dollars)).toBe('—')
  })

  it('reads "—" while the part has no price, and keeps its options', () => {
    const priced = pricedOptions(part('shim', { costs: null }))
    expect(priced).toHaveLength(2)
    expect(partFigures(priced, dollars)).toEqual({ priceEach: '—', total: '—', single: false })
  })

  it('names Unspecified lead time short in the cell and in full in the tooltip', () => {
    const offer = startingOffer({
      assemblyQuantity: 1,
      count: 1,
      inAssembly: false,
      profile: { useDefaults: false, options: [] },
    })
    expect(deliveryNames([offer])).toEqual({ short: 'Unspecified', full: 'Unspecified lead time' })
    expect(optionTitle(pricedOptions({ offer, costs: COSTS })[0]!)).toBe('Qty 1')
  })

  it('tags a part with its count per assembly and its options', () => {
    expect(partTags(part('bolt', { count: 4 }), true)).toBe('×4 per assembly · 2 options')
    expect(partTags(part('bolt', { offer: memberOffer(1, [1]) }), false)).toBe('')
  })
})

describe('an assembly’s parent line', () => {
  const bolt = part('bolt', { count: 4, offer: memberOffer(4, [1, 50]) })
  const clamp = part('clamp')

  it('offers the combined line: its assembly quantities and each option’s total', () => {
    const bar = assemblyBar(assembly([bolt, clamp]), dollars)
    expect(bar.tag).toBe('2 options')
    expect(bar.quantities).toEqual([1, 50])
    expect(bar.deliveries.short).toBe('Standard')
    expect(bar.pricedSeparately).toEqual([])
    // 1 assembly: (4×12 + 70) + (12 + 70); 50 assemblies: (200×12 + 70) + (50×12 + 70).
    expect(bar.figures).toEqual({
      priceEach: '$62.80 – $200.00',
      total: '$200.00 – $3140.00',
      single: false,
    })
  })

  it('names a part whose options differ as priced separately', () => {
    const [dropped] = clamp.offer.options
    const differs = {
      ...clamp,
      offer: edited(clamp.offer, (o) =>
        removeOption(o, `${dropped!.quantityId}.${dropped!.deliveryId}`),
      ),
    }
    const bar = assemblyBar(assembly([bolt, differs, part('plate')]), dollars)
    expect(bar.pricedSeparately).toEqual(['clamp'])
  })

  it('reads "Delivery per part" and "—" in per-part mode, and "—" while a part has no price', () => {
    const perPart = assemblyBar(assembly([bolt, clamp], { deliveryMode: 'parts' }), dollars)
    expect(perPart.tag).toBe('Delivery per part')
    expect(perPart.figures.total).toBe('—')
    expect(perPart.pricedSeparately).toEqual([])
    const unpriced = assembly([bolt, { ...clamp, costs: null }])
    expect(assemblyBar(unpriced, dollars).figures.total).toBe('—')
    // Only what is priced goes to the customer; No quote never does.
    const noQuote = assembly([bolt], { id: 'spare', noQuote: true })
    expect(customerAssembliesOf([unpriced, noQuote])).toEqual([])
  })
})

describe('typing over a number', () => {
  const [option] = part('p').offer.options
  const price = pricedOptions(part('p'))[0]!.price!
  const fallback = { businessDays: 15, markupPercent: 0 }

  it('strips $ , % and spaces; an empty field clears; other text is invalid', () => {
    expect(readTypedNumber(' $1,250.50 ')).toEqual({ kind: 'number', value: 1250.5 })
    expect(readTypedNumber('-10%')).toEqual({ kind: 'number', value: -10 })
    expect(readTypedNumber('  ')).toEqual({ kind: 'cleared' })
    expect(readTypedNumber('soon')).toEqual({ kind: 'invalid' })
  })

  it('clamps days and markup, and restores the default when cleared', () => {
    expect(typedDays(option!, 0.4, fallback).businessDays).toBe(1)
    expect(typedDays(option!, 900, fallback).businessDays).toBe(365)
    expect(typedDays({ ...option!, businessDays: 3 }, null, fallback).businessDays).toBe(15)
    expect(typedMarkup(option!, -500, fallback).markupPercent).toBe(-100)
    expect(typedMarkup(option!, 5000, fallback).markupPercent).toBe(1000)
  })

  it('reverts a Total or Price ea. of 0 or less, and clears back to the calculation', () => {
    expect(typedTotal(option!, 0, price)).toBe(option)
    expect(typedPriceEach(option!, -1, price, 1)).toBe(option)
    const typed = typedPriceEach(option!, 99, price, 1)
    expect(typed).toMatchObject({ total: 99, totalBasis: price.calculated })
    expect(typedTotal(typed, null, price)).toEqual(option)
  })

  it('keeps an option’s own NRE when its typed Total is cleared', () => {
    const own = typedNre(withTypedTotal(option!, 500, price.calculated), -5, 20)
    expect(own.nre).toBe(0)
    expect(typedTotal(own, null, price)).toEqual({ ...option, nre: 0 })
    expect(typedNre(own, null, 20).nre).toBeUndefined()
  })
})

describe('small wording', () => {
  it('says minutes under an hour and hours from one', () => {
    expect(hoursText(0.75)).toBe('45 min')
    expect(hoursText(2.54)).toBe('2.5 h')
  })

  it('counts a note only in its last 40 characters', () => {
    expect(noteCounter(239, 280)).toBeNull()
    expect(noteCounter(240, 280)).toBe('240/280')
  })
})
