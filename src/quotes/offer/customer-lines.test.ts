import { describe, expect, it } from 'vitest'
import { addDeliveryToAssembly, setQuantitiesForAssembly, type AssemblyMember } from './assembly'
import {
  choiceLayoutOf,
  choosableLines,
  customerLines,
  deliveryWording,
  type CustomerAssembly,
  type CustomerPart,
} from './customer-lines'
import { builtInChoices, customChoice } from './deliveries'
import {
  addDelivery,
  changeOption,
  edited,
  removeOption,
  retypeQuantity,
  setQuantities,
} from './edits'
import { UNSPECIFIED, optionKey, type DeliveryMode, type PartOffer } from './model'
import {
  PROFILE,
  RICH_PROFILE,
  optionAt,
  partAlone,
  partInAssembly,
  unspecifiedOnly,
} from './offer-fixtures'

const RUSH = builtInChoices(PROFILE)[1]

/** A part whose every option costs its pieces × `each`, so totals are easy to read. */
const part = (partId: string, count: number, offer: PartOffer, each = 1): CustomerPart => ({
  partId,
  name: partId,
  count,
  offer,
  totalOf: (_option, quantity) => quantity.quantity * each,
})

const alone = (offer: PartOffer): CustomerAssembly => ({
  id: 'a',
  name: 'Bracket.step',
  single: true,
  deliveryMode: null,
  parts: [part('bracket', 1, offer)],
})

const assemblyOf = (
  parts: Array<CustomerPart>,
  deliveryMode: DeliveryMode | null = null,
): CustomerAssembly => ({ id: 'asm', name: 'Clamp', single: false, deliveryMode, parts })

/** A bracket ×1 and a bolt ×4 at 10 and 50 assemblies, Standard and Rush. */
const clamp = (): Record<'bracket' | 'bolt' | 'pin', PartOffer> => {
  const members: Array<AssemblyMember> = [
    { partId: 'bracket', count: 1, profile: PROFILE, offer: partInAssembly(50, 1) },
    { partId: 'bolt', count: 4, profile: PROFILE, offer: partInAssembly(50, 4) },
    { partId: 'pin', count: 2, profile: PROFILE, offer: partInAssembly(50, 2) },
  ]
  const sized = setQuantitiesForAssembly(members, [10, 50])
  const rushed = addDeliveryToAssembly(
    members.map((member) => ({ ...member, offer: sized[member.partId]! })),
    RUSH!,
  )
  return { bracket: rushed.bracket!, bolt: rushed.bolt!, pin: rushed.pin! }
}

describe('customerLines', () => {
  it('lists a part alone as one line with every option, in pieces', () => {
    const offer = edited(partAlone(10, RICH_PROFILE), (current) =>
      setQuantities(current, [10, 25], RICH_PROFILE),
    )
    const [line] = customerLines([alone(offer)])

    expect(line).toMatchObject({ id: 'bracket', kind: 'part', rows: [] })
    expect(
      line!.options.map((option) => [option.quantity, option.deliveryName, option.total]),
    ).toEqual([
      [10, 'Standard', 10],
      [10, 'Rush', 10],
      [25, 'Standard', 25],
      [25, 'Rush', 25],
    ])
  })

  it('combines matching parts into one assembly line priced at the sum in cents', () => {
    const offers = clamp()
    const [line] = customerLines([
      assemblyOf([part('bracket', 1, offers.bracket, 0.1), part('bolt', 4, offers.bolt, 0.2)]),
    ])
    const fifty = line!.options.find(
      (option) => option.quantity === 50 && option.deliveryName === 'Rush',
    )!

    expect(line).toMatchObject({ kind: 'assembly', rows: [] })
    expect(line!.options).toHaveLength(4)
    expect(fifty.parts).toEqual([
      { partId: 'bracket', name: 'bracket', pieces: 50, amount: 5 },
      { partId: 'bolt', name: 'bolt', pieces: 200, amount: 40 },
    ])
    expect(fifty.total).toBe(45)
    expect(Object.keys(fifty.picks)).toEqual(['bracket', 'bolt'])
  })

  it('lists a part whose options differ as its own row, hiding nothing', () => {
    const offers = clamp()
    const pin = edited(offers.pin, (offer) =>
      removeOption(offer, optionKey(optionAt(offer, 100, 'Rush'))),
    )
    const [line] = customerLines([
      assemblyOf([
        part('bracket', 1, offers.bracket),
        part('bolt', 4, offers.bolt),
        part('pin', 2, pin),
      ]),
    ])

    expect(line!.options).toHaveLength(4)
    expect(line!.rows.map((row) => [row.name, row.options.length])).toEqual([['pin', 3]])
    expect(line!.rows[0]!.perAssembly).toBe(2)
    expect(line!.perAssembly).toBeUndefined()
  })

  it('keeps a typed-over quantity in its combined assembly option', () => {
    const offers = clamp()
    const bolt = edited(offers.bolt, (offer) => retypeQuantity(offer, offer.quantities[1]!.id, 250))
    const [line] = customerLines([
      assemblyOf([part('bracket', 1, offers.bracket), part('bolt', 4, bolt)]),
    ])
    const fifty = line!.options.find((option) => option.quantity === 50)!

    expect(line!.rows).toEqual([])
    expect(fifty.parts.map((share) => share.pieces)).toEqual([50, 250])
  })

  it('does not split parts on markup, and joins their notes once each', () => {
    const offers = clamp()
    const noted = (offer: PartOffer, pieces: number) =>
      edited(offer, (current) =>
        changeOption(current, optionKey(optionAt(current, pieces, 'Rush')), (option) => ({
          ...option,
          markupPercent: 70,
          note: 'Ships in two boxes',
        })),
      )
    const [line] = customerLines([
      assemblyOf([
        part('bracket', 1, noted(offers.bracket, 50)),
        part('bolt', 4, noted(offers.bolt, 200)),
      ]),
    ])
    const fifty = line!.options.find(
      (option) => option.quantity === 50 && option.deliveryName === 'Rush',
    )!

    expect(line!.rows).toEqual([])
    expect(fifty.notes).toEqual(['Ships in two boxes'])
  })

  it('lists every part under a name-only assembly line when no two match or in per-part mode', () => {
    const offers = clamp()
    const bolt = edited(offers.bolt, (offer) => addDelivery(offer, customChoice(offer)))
    const parts = [part('bracket', 1, offers.bracket), part('bolt', 4, bolt)]
    const [unmatched] = customerLines([assemblyOf(parts)])
    const [perPart] = customerLines([
      assemblyOf([part('bracket', 1, offers.bracket), part('bolt', 4, offers.bolt)], 'parts'),
    ])

    expect(unmatched!.options).toEqual([])
    expect(unmatched!.rows.map((row) => row.name)).toEqual(['bracket', 'bolt'])
    expect(perPart!.options).toEqual([])
    expect(perPart!.rows).toHaveLength(2)
    expect(perPart!.rows.map((row) => row.perAssembly)).toEqual([1, 4])
  })

  it('makes an assembly of one part ×N one line in assemblies', () => {
    const [line] = customerLines([assemblyOf([part('spacer', 4, partInAssembly(10, 4))])])

    expect(line).toMatchObject({ kind: 'assembly', rows: [] })
    expect(line!.options.map((option) => [option.quantity, option.parts[0]!.pieces])).toEqual([
      [10, 40],
    ])
  })

  it('finds every line a customer chooses on', () => {
    const offers = clamp()
    const pin = edited(offers.pin, (offer) =>
      removeOption(offer, optionKey(optionAt(offer, 100, 'Rush'))),
    )
    const lines = customerLines([
      alone(partAlone(10)),
      assemblyOf([
        part('bracket', 1, offers.bracket),
        part('bolt', 4, offers.bolt),
        part('pin', 2, pin),
      ]),
    ])

    expect(choosableLines(lines).map((line) => line.id)).toEqual(['bracket', 'asm', 'pin'])
  })
})

describe('what the customer reads for a delivery', () => {
  const wordingsOf = (offer: PartOffer): Array<string> => {
    const [line] = customerLines([alone(offer)])
    return line!.options.map((option) => deliveryWording(line!, option))
  }

  it('names no delivery on a Standard-only line, Unspecified beside it or not', () => {
    const withUnspecified = edited(partAlone(10), (offer) => addDelivery(offer, { ...UNSPECIFIED }))

    expect(wordingsOf(partAlone(10))).toEqual(['15 business days'])
    expect(wordingsOf(withUnspecified)).toEqual(['', '15 business days'])
  })

  it('names the delivery once a line offers more than one, or one that is not Standard', () => {
    const rushOnly = edited(unspecifiedOnly(), (offer) => addDelivery(offer, RUSH!))

    expect(wordingsOf(partAlone(10, RICH_PROFILE))).toEqual([
      'Standard · 12 business days',
      'Rush · 7 business days',
    ])
    expect(wordingsOf(rushOnly)).toEqual(['Rush · 10 business days'])
  })

  it('shows no lead time at all for Unspecified, and says "1 business day"', () => {
    const oneDay = edited(partAlone(10), (offer) =>
      changeOption(offer, optionKey(offer.options[0]!), (option) => ({
        ...option,
        businessDays: 1,
      })),
    )

    expect(wordingsOf(unspecifiedOnly())).toEqual([''])
    expect(wordingsOf(oneDay)).toEqual(['1 business day'])
  })
})

describe('how a line is chosen from', () => {
  const layoutOf = (offer: PartOffer) => choiceLayoutOf(customerLines([alone(offer)])[0]!)
  const twoQuantities = (offer: PartOffer) =>
    edited(offer, (current) => setQuantities(current, [10, 25], RICH_PROFILE))

  it('is already chosen with one option', () => {
    expect(layoutOf(partAlone(10))).toBe('single')
  })

  it('is a list when only the quantity or only the delivery varies', () => {
    expect(layoutOf(twoQuantities(partAlone(10)))).toBe('list')
    expect(layoutOf(partAlone(10, RICH_PROFILE))).toBe('list')
  })

  it('is a grid when both vary, unless two options would share a cell', () => {
    const grid = twoQuantities(partAlone(10, RICH_PROFILE))
    const twins = edited(grid, (offer) => {
      const first = addDelivery(offer, { ...customChoice(offer), name: 'Twin' })
      return addDelivery(first, { ...customChoice(first), name: 'Twin' })
    })

    expect(layoutOf(grid)).toBe('grid')
    expect(layoutOf(twins)).toBe('list')
  })
})
