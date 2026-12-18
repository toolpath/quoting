import { describe, expect, it } from 'vitest'
import {
  addDeliveryToAssembly,
  alignDeliveries,
  assemblyDeliveries,
  assemblyQuantitiesOf,
  removeDeliveryFromAssembly,
  renameDeliveryInAssembly,
  setDaysInAssembly,
  setQuantitiesForAssembly,
  type AssemblyMember,
  type MemberOffers,
} from './assembly'
import {
  TOO_MANY_DELIVERIES,
  assemblyChecklist,
  deliveryChecklist,
  toggleAssemblyDelivery,
  toggleDelivery,
} from './checklist'
import { builtInChoices, customChoice } from './deliveries'
import {
  addDelivery,
  changeOption,
  edited,
  quantityOverridden,
  removeOption,
  resetQuantity,
  retypeQuantity,
  setQuantities,
} from './edits'
import { deliveryIdentity, optionKey, type PartOffer, type ProfileDeliveries } from './model'
import {
  PROFILE,
  RICH_PROFILE,
  SWITCHED_OFF,
  UNSPECIFIED_NAME,
  deliveryNames,
  optionAt,
  partAlone,
  partInAssembly,
  quantitiesOf,
} from './offer-fixtures'

const BRACKET = 'bracket'
const BOLT = 'bolt'

/** A bracket ×1 and a bolt ×4, quoted for 50 assemblies. */
const assembly = (profile: ProfileDeliveries = PROFILE): Array<AssemblyMember> => [
  { partId: BRACKET, count: 1, profile, offer: partInAssembly(50, 1, profile) },
  { partId: BOLT, count: 4, profile, offer: partInAssembly(50, 4, profile) },
]

const withOffers = (members: Array<AssemblyMember>, offers: MemberOffers): Array<AssemblyMember> =>
  members.map((member) => ({ ...member, offer: offers[member.partId] ?? member.offer }))

const editMember = (
  members: Array<AssemblyMember>,
  partId: string,
  edit: (offer: PartOffer) => PartOffer,
): Array<AssemblyMember> =>
  members.map((member) =>
    member.partId === partId ? { ...member, offer: edited(member.offer, edit) } : member,
  )

const offerOfPart = (members: Array<AssemblyMember>, partId: string): PartOffer =>
  members.find((member) => member.partId === partId)!.offer

const RUSH = builtInChoices(PROFILE)[1]
const identityOf = (offer: PartOffer, name: string): string =>
  deliveryIdentity(offer.deliveries.find((delivery) => delivery.name === name)!)

describe('the quantities of an assembly', () => {
  it('sets every part to each quantity times its count', () => {
    const members = assembly()
    const set = withOffers(members, setQuantitiesForAssembly(members, [10, 50]))

    expect(quantitiesOf(offerOfPart(set, BRACKET))).toEqual([10, 50])
    expect(quantitiesOf(offerOfPart(set, BOLT))).toEqual([40, 200])
    expect(assemblyQuantitiesOf(set)).toEqual([10, 50])
  })

  it('keeps a typed-over row in its assembly option when the list is set again', () => {
    const typed = editMember(assembly(), BOLT, (offer) =>
      retypeQuantity(offer, offer.quantities[0]!.id, 250),
    )
    const set = withOffers(typed, setQuantitiesForAssembly(typed, [10, 50]))
    const bolt = offerOfPart(set, BOLT)

    expect(quantitiesOf(bolt)).toEqual([40, 250])
    expect(quantityOverridden(bolt.quantities[1]!, 4)).toBe(true)
    expect(assemblyQuantitiesOf(set)).toEqual([10, 50])
  })

  it('puts a cleared row back at its assembly quantity times the count', () => {
    const typed = edited(partInAssembly(50, 4), (offer) =>
      retypeQuantity(offer, offer.quantities[0]!.id, 250),
    )

    expect(quantitiesOf(resetQuantity(typed, typed.quantities[0]!.id, 4))).toEqual([200])
  })

  it('reads no assembly quantities once the parts lists differ', () => {
    const members = editMember(assembly(), BOLT, (offer) =>
      setQuantities(offer, [200, 400], PROFILE),
    )

    expect(assemblyQuantitiesOf(members)).toBeNull()
  })
})

describe('a whole-assembly delivery edit', () => {
  it('adds a delivery to every part under one id free on all of them', () => {
    const members = editMember(assembly(), BRACKET, (offer) =>
      addDelivery(offer, customChoice(offer)),
    )
    const highest = Math.max(...members.map(({ offer }) => offer.nextId))
    const added = withOffers(members, addDeliveryToAssembly(members, RUSH!))
    const ids = added.map(
      ({ offer }) => offer.deliveries.find((delivery) => delivery.name === 'Rush')!.id,
    )

    expect(ids).toEqual([`d${highest}`, `d${highest}`])
    expect(added.every(({ offer }) => offer.nextId > highest)).toBe(true)
  })

  it('adds it at each part own profile default markup', () => {
    const [bracket, bolt] = assembly()
    const members = [bracket!, { ...bolt!, profile: RICH_PROFILE }]
    const added = withOffers(members, addDeliveryToAssembly(members, RUSH!))

    expect(optionAt(offerOfPart(added, BRACKET), 50, 'Rush')).toMatchObject({
      businessDays: 10,
      markupPercent: 25,
    })
    expect(optionAt(offerOfPart(added, BOLT), 200, 'Rush')).toMatchObject({
      businessDays: 7,
      markupPercent: 30,
    })
  })

  it('converts a part priced only at Unspecified lead time', () => {
    const members = assembly(SWITCHED_OFF)
    const added = withOffers(members, addDeliveryToAssembly(members, RUSH!))

    expect(added.map(({ offer }) => deliveryNames(offer))).toEqual([['Rush'], ['Rush']])
  })

  it('removes and renames a delivery on every part, keeping typed values elsewhere', () => {
    const members = assembly()
    const custom = withOffers(
      members,
      addDeliveryToAssembly(members, customChoice(members[0]!.offer)),
    )
    const typed = editMember(custom, BOLT, (offer) =>
      changeOption(offer, optionKey(optionAt(offer, 200, 'Standard')), (option) => ({
        ...option,
        total: 900,
        totalBasis: 800,
        note: 'Zinc plated',
      })),
    )
    const identity = identityOf(typed[0]!.offer, 'Custom')
    const renamed = withOffers(typed, renameDeliveryInAssembly(typed, identity, 'Next week'))
    const removed = withOffers(renamed, removeDeliveryFromAssembly(renamed, identity))

    expect(renamed.map(({ offer }) => deliveryNames(offer))).toEqual([
      ['Standard', 'Next week'],
      ['Standard', 'Next week'],
    ])
    expect(removed.map(({ offer }) => deliveryNames(offer))).toEqual([['Standard'], ['Standard']])
    expect(optionAt(offerOfPart(removed, BOLT), 200, 'Standard')).toMatchObject({
      total: 900,
      totalBasis: 800,
      note: 'Zinc plated',
    })
  })

  it('sets typed days at the same assembly quantity on every part, and nowhere else', () => {
    const members = assembly()
    const two = withOffers(members, setQuantitiesForAssembly(members, [10, 50]))
    const identity = identityOf(two[0]!.offer, 'Standard')
    const dayed = withOffers(two, setDaysInAssembly(two, identity, 50, 12))

    expect(optionAt(offerOfPart(dayed, BRACKET), 50, 'Standard').businessDays).toBe(12)
    expect(optionAt(offerOfPart(dayed, BOLT), 200, 'Standard').businessDays).toBe(12)
    expect(optionAt(offerOfPart(dayed, BOLT), 40, 'Standard').businessDays).toBe(15)
  })

  it('gives every part the first part deliveries and days under fresh shared ids', () => {
    const members = assembly()
    const perPart = editMember(
      editMember(members, BRACKET, (offer) => {
        const rushed = addDelivery(offer, RUSH!)
        return changeOption(rushed, optionKey(rushed.options.at(-1)!), (option) => ({
          ...option,
          businessDays: 8,
          markupPercent: 60,
        }))
      }),
      BOLT,
      (offer) => addDelivery(offer, customChoice(offer)),
    )
    const retired = perPart.flatMap(({ offer }) => offer.deliveries.map((delivery) => delivery.id))
    const aligned = withOffers(perPart, alignDeliveries(perPart))
    const [bracket, bolt] = aligned.map(({ offer }) => offer)

    expect(deliveryNames(bolt!)).toEqual(['Standard', 'Rush'])
    expect(bolt!.deliveries).toEqual(bracket!.deliveries)
    expect(bolt!.deliveries.some((delivery) => retired.includes(delivery.id))).toBe(false)
    expect(optionAt(bolt!, 200, 'Rush')).toMatchObject({ businessDays: 8, markupPercent: 25 })
    expect(optionAt(bracket!, 50, 'Rush')).toMatchObject({ businessDays: 8, markupPercent: 25 })
  })
})

describe('the delivery checklist', () => {
  const stateOf = (items: ReturnType<typeof deliveryChecklist>, name: string) =>
    items.find((item) => item.name === name)

  it('lists Unspecified, the built-ins, the profile others, then what the part holds', () => {
    const offer = edited(partAlone(10, RICH_PROFILE), (current) =>
      addDelivery(current, customChoice(current)),
    )

    expect(deliveryChecklist(offer, RICH_PROFILE).map((item) => [item.name, item.state])).toEqual([
      [UNSPECIFIED_NAME, 'unticked'],
      ['Standard', 'ticked'],
      ['Rush', 'ticked'],
      ['Expedite', 'unticked'],
      ['Economy', 'unticked'],
      ['Custom', 'ticked'],
    ])
  })

  it('keeps a delivery from an earlier profile in the list', () => {
    const offer = edited(partAlone(10, RICH_PROFILE), (current) =>
      addDelivery(current, {
        source: 'p9',
        name: 'Economy',
        businessDays: 30,
        markupPercent: -10,
      }),
    )

    expect(stateOf(deliveryChecklist(offer, PROFILE), 'Economy')?.state).toBe('ticked')
  })

  it('shows a delivery offered at some quantities as mixed, and a tick fills the rest', () => {
    const two = edited(partAlone(10, RICH_PROFILE), (offer) =>
      setQuantities(offer, [10, 25], RICH_PROFILE),
    )
    const partial = edited(two, (offer) =>
      removeOption(offer, optionKey(optionAt(offer, 25, 'Rush'))),
    )
    const mixed = stateOf(deliveryChecklist(partial, RICH_PROFILE), 'Rush')!
    const filled = edited(partial, (offer) => toggleDelivery(offer, mixed, RICH_PROFILE))

    expect(mixed.state).toBe('mixed')
    expect(optionAt(filled, 25, 'Rush')).toMatchObject({ businessDays: 7, markupPercent: 30 })
  })

  it('unticks a ticked delivery and disables the lone Unspecified box', () => {
    const offer = partAlone(10, RICH_PROFILE)
    const rush = stateOf(deliveryChecklist(offer, RICH_PROFILE), 'Rush')!
    const without = edited(offer, (current) => toggleDelivery(current, rush, RICH_PROFILE))
    const lone = stateOf(
      deliveryChecklist(partAlone(10, SWITCHED_OFF), SWITCHED_OFF),
      UNSPECIFIED_NAME,
    )

    expect(deliveryNames(without)).toEqual(['Standard'])
    expect(lone).toMatchObject({ state: 'ticked', disabled: true, disabledReason: null })
  })

  it('disables unticked items at six deliveries', () => {
    let offer = partAlone(10, RICH_PROFILE)
    while (offer.deliveries.length < 6) {
      offer = edited(offer, (current) => addDelivery(current, customChoice(current)))
    }
    const items = deliveryChecklist(offer, RICH_PROFILE)

    expect(stateOf(items, 'Expedite')).toMatchObject({
      disabled: true,
      disabledReason: TOO_MANY_DELIVERIES,
    })
    expect(stateOf(items, 'Rush')).toMatchObject({ disabled: false })
  })

  it('marks a delivery only some parts have, and a tick puts it on every part', () => {
    const members = editMember(assembly(), BRACKET, (offer) => addDelivery(offer, RUSH!))
    const rush = assemblyChecklist(members).find((item) => item.identity === 'rush')!
    const ticked = withOffers(members, toggleAssemblyDelivery(members, rush))

    expect(rush).toMatchObject({ name: 'Rush (some parts)', state: 'mixed' })
    expect(
      assemblyDeliveries(ticked).find((delivery) => delivery.identity === 'rush'),
    ).toMatchObject({ onEveryPart: true, onSomeParts: false })
  })
})

describe('a delivery one part profile does not have', () => {
  it('is left off that part, so the save for every part is not refused', () => {
    const weekend = {
      id: 'p9',
      name: 'Weekend',
      businessDays: 3,
      markupPercent: 80,
      ticked: false,
      onNewQuotes: false,
    }
    const [bracket, bolt] = assembly()
    const members = [
      { ...bracket!, profile: { ...PROFILE, options: [...PROFILE.options, weekend] } },
      bolt!,
    ]
    const added = withOffers(
      members,
      addDeliveryToAssembly(members, {
        source: 'p9',
        name: 'Weekend',
        businessDays: 3,
        markupPercent: 80,
      }),
    )

    expect(added.map(({ offer }) => deliveryNames(offer))).toEqual([
      ['Standard', 'Weekend'],
      ['Standard'],
    ])
  })
})
