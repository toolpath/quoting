import {
  builtInChoices,
  deliveryDefault,
  deliveryName,
  profileChoices,
  sourceAllowed,
  type DeliveryChoice,
} from './deliveries'
import {
  addDelivery,
  changeOption,
  edited,
  fillDelivery,
  removeDelivery,
  renameDelivery,
  setAssemblyQuantities,
} from './edits'
import {
  deliveryId,
  deliveryIdentity,
  optionKey,
  type OfferDelivery,
  type OfferOption,
  type PartOffer,
  type ProfileDeliveries,
} from './model'

/**
 * An assembly's options. Each part keeps its own offer (D-24); these read an assembly's line from
 * its parts and make an assembly-wide edit on every part at once (D-26, D-30).
 */

/** One part made of an assembly, with what its offer is edited against. */
export interface AssemblyMember {
  partId: string
  offer: PartOffer
  /** The part's count per assembly. */
  count: number
  /** The part's own estimate profile's deliveries. */
  profile: ProfileDeliveries
}

export type MemberOffers = Record<string, PartOffer>

const editEach = (
  members: ReadonlyArray<AssemblyMember>,
  edit: (member: AssemblyMember) => PartOffer,
): MemberOffers =>
  Object.fromEntries(
    members.map((member) => [member.partId, edited(member.offer, () => edit(member))]),
  )

const sameList = (left: Array<number>, right: Array<number>): boolean =>
  left.length === right.length && left.every((value, at) => value === right[at])

/**
 * The assembly's quantities, read from its parts' rows (D-26), or null once the parts' lists
 * differ. Never stored.
 */
export const assemblyQuantitiesOf = (
  members: ReadonlyArray<AssemblyMember>,
): Array<number> | null => {
  const lists = members.map(({ offer }) =>
    offer.quantities
      .map((row) => row.assemblyQuantity)
      .filter((quantity): quantity is number => quantity !== undefined)
      .sort((left, right) => left - right),
  )
  const [first] = lists
  const agree =
    first !== undefined &&
    members.every(({ offer }, at) => lists[at]!.length === offer.quantities.length) &&
    lists.every((list) => sameList(list, first))
  return agree ? first : null
}

/** A-1: every part's rows set to each assembly quantity × its count. */
export const setQuantitiesForAssembly = (
  members: ReadonlyArray<AssemblyMember>,
  assemblyQuantities: Array<number>,
): MemberOffers =>
  editEach(members, ({ offer, count, profile }) =>
    setAssemblyQuantities(offer, count, assemblyQuantities, profile),
  )

const deliveryOf = (offer: PartOffer, identity: string): OfferDelivery | null =>
  offer.deliveries.find((delivery) => deliveryIdentity(delivery) === identity) ?? null

/** A delivery as the assembly's line and checklist list it. */
export interface AssemblyDelivery {
  identity: string
  name: string
  delivery: OfferDelivery
  /** Offered at every quantity of every part. Otherwise the checklist shows it mixed. */
  onEveryPart: boolean
  /** On some parts only: the checklist suffixes it "(some parts)". */
  onSomeParts: boolean
}

const offeredAtEveryQuantity = (offer: PartOffer, delivery: OfferDelivery): boolean =>
  offer.quantities.every((row) =>
    offer.options.some(
      (option) => option.quantityId === row.id && option.deliveryId === delivery.id,
    ),
  )

/** The deliveries across an assembly's parts, in column order, each once. */
export const assemblyDeliveries = (
  members: ReadonlyArray<AssemblyMember>,
): Array<AssemblyDelivery> => {
  const seen = new Map<string, OfferDelivery>()
  for (const { offer } of members) {
    for (const delivery of offer.deliveries) {
      const identity = deliveryIdentity(delivery)
      if (!seen.has(identity)) {
        seen.set(identity, delivery)
      }
    }
  }
  return [...seen].map(([identity, delivery]) => {
    const holders = members.flatMap(({ offer }) => {
      const held = deliveryOf(offer, identity)
      return held === null ? [] : [{ offer, held }]
    })
    return {
      identity,
      name: deliveryName(delivery),
      delivery,
      onSomeParts: holders.length < members.length,
      onEveryPart:
        holders.length === members.length &&
        holders.every(({ offer, held }) => offeredAtEveryQuantity(offer, held)),
    }
  })
}

/** The choice as one part takes it: its own profile's days and markup where it has that delivery. */
const choiceForPart = (choice: DeliveryChoice, profile: ProfileDeliveries): DeliveryChoice =>
  [...builtInChoices(profile), ...profileChoices(profile)].find(
    (own) => own.source !== null && own.source === choice.source,
  ) ?? choice

/**
 * The id a delivery takes on every part: past the highest counter among them, so it is free on
 * all and, once each part's counter moves past it, never handed out again (D-34).
 */
const sharedDeliveryId = (members: ReadonlyArray<AssemblyMember>, offset = 0): string =>
  deliveryId(Math.max(...members.map(({ offer }) => offer.nextId)) + offset)

/**
 * A-4: a delivery ticked on the assembly's line. A part lacking it gets it at its own profile's
 * default, under an id shared by every part; a part offering it at some quantities has the rest
 * filled. A part whose profile does not have the delivery stays without it, since a save that
 * added it would be refused for every part.
 */
export const addDeliveryToAssembly = (
  members: ReadonlyArray<AssemblyMember>,
  choice: DeliveryChoice,
): MemberOffers => {
  const id = sharedDeliveryId(members)
  const identity = deliveryIdentity({ id, source: choice.source, name: choice.name })
  return editEach(members, ({ offer, profile }) => {
    const existing = deliveryOf(offer, identity)
    if (existing) {
      return fillDelivery(offer, existing, profile)
    }
    return sourceAllowed(choice.source, profile)
      ? addDelivery(offer, choiceForPart(choice, profile), id)
      : offer
  })
}

/** A-5: a delivery removed from every part. */
export const removeDeliveryFromAssembly = (
  members: ReadonlyArray<AssemblyMember>,
  identity: string,
): MemberOffers =>
  editEach(members, ({ offer }) => {
    const delivery = deliveryOf(offer, identity)
    return delivery ? removeDelivery(offer, delivery.id) : offer
  })

/** A-5: a custom delivery renamed on every part. */
export const renameDeliveryInAssembly = (
  members: ReadonlyArray<AssemblyMember>,
  identity: string,
  name: string,
): MemberOffers =>
  editEach(members, ({ offer }) => {
    const delivery = deliveryOf(offer, identity)
    return delivery ? renameDelivery(offer, delivery.id, name) : offer
  })

/** A-5: a delivery's days typed on one option, set at that assembly quantity on every part. */
export const setDaysInAssembly = (
  members: ReadonlyArray<AssemblyMember>,
  identity: string,
  assemblyQuantity: number,
  businessDays: number,
): MemberOffers =>
  editEach(members, ({ offer }) => {
    const delivery = deliveryOf(offer, identity)
    const row = offer.quantities.find((quantity) => quantity.assemblyQuantity === assemblyQuantity)
    if (!delivery || !row) {
      return offer
    }
    const key = optionKey({ quantityId: row.id, deliveryId: delivery.id })
    return changeOption(offer, key, (option) => ({ ...option, businessDays }))
  })

/** The lead part's days for a delivery at one assembly quantity, or null where it isn't offered. */
const leadDays = (
  lead: PartOffer,
  delivery: OfferDelivery,
  assemblyQuantity: number | undefined,
): OfferOption | null => {
  const row = lead.quantities.find((quantity) => quantity.assemblyQuantity === assemblyQuantity)
  return (
    lead.options.find(
      (option) => option.deliveryId === delivery.id && option.quantityId === row?.id,
    ) ?? null
  )
}

/** One part given the lead part's deliveries and days, under the ids handed in. */
const alignedTo = (
  lead: PartOffer,
  freshIds: ReadonlyArray<string>,
  { offer, profile }: AssemblyMember,
): PartOffer => {
  const deliveries = lead.deliveries.map((delivery, at) => ({ ...delivery, id: freshIds[at]! }))
  const options = offer.quantities.flatMap((row) =>
    lead.deliveries.flatMap((leadDelivery, at): Array<OfferOption> => {
      const from = leadDays(lead, leadDelivery, row.assemblyQuantity)
      if (!from) {
        return []
      }
      const own = deliveryOf(offer, deliveryIdentity(leadDelivery))
      const kept = offer.options.find(
        (option) => option.quantityId === row.id && option.deliveryId === own?.id,
      )
      return [
        {
          ...kept,
          quantityId: row.id,
          deliveryId: deliveries[at]!.id,
          businessDays: from.businessDays,
          markupPercent: deliveryDefault(leadDelivery, profile).markupPercent,
        },
      ]
    }),
  )
  return { ...offer, deliveries, options }
}

/**
 * A-7, "Set for the whole assembly": every part takes the first part's deliveries and days, each
 * part's markup going to its own profile's default. The deliveries get fresh ids shared by every
 * part, so the old ones are retired and a stale customer pick fails.
 */
export const alignDeliveries = (members: ReadonlyArray<AssemblyMember>): MemberOffers => {
  const [lead] = members
  if (!lead) {
    return {}
  }
  const freshIds = lead.offer.deliveries.map((_delivery, at) => sharedDeliveryId(members, at))
  return editEach(members, (member) => alignedTo(lead.offer, freshIds, member))
}
