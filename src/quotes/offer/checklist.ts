import {
  addDeliveryToAssembly,
  assemblyDeliveries,
  removeDeliveryFromAssembly,
  type AssemblyMember,
  type MemberOffers,
} from './assembly'
import {
  UNSPECIFIED_CHOICE,
  builtInChoices,
  deliveryDefault,
  deliveryName,
  profileChoices,
  type DeliveryChoice,
} from './deliveries'
import { addDelivery, fillDelivery, removeDelivery } from './edits'
import {
  OFFER_LIMITS,
  deliveryIdentity,
  onlyUnspecified,
  type OfferDelivery,
  type PartOffer,
  type ProfileDeliveries,
} from './model'

/**
 * The delivery checklist: every delivery a part, or a whole assembly, can offer, in the order the
 * matrix shows them, and what a click on each does.
 */

export type TickState = 'ticked' | 'mixed' | 'unticked'

export interface ChecklistItem {
  /** What stands for the delivery on every part (`deliveryIdentity`). */
  identity: string
  name: string
  state: TickState
  disabled: boolean
  /** Why it is disabled, for its tooltip, or null. */
  disabledReason: string | null
  /** What ticking it adds. */
  choice: DeliveryChoice
}

export const TOO_MANY_DELIVERIES = `At most ${OFFER_LIMITS.deliveries} deliveries`

const identityOfChoice = (choice: DeliveryChoice): string =>
  deliveryIdentity({ id: '', source: choice.source, name: choice.name })

/** The deliveries a profile puts in the checklist, in order: Unspecified, built-ins, its others. */
const catalogOf = (profile: ProfileDeliveries): Array<DeliveryChoice> => [
  UNSPECIFIED_CHOICE,
  ...builtInChoices(profile),
  ...profileChoices(profile),
]

const choiceOfDelivery = (delivery: OfferDelivery, profile: ProfileDeliveries): DeliveryChoice => ({
  source: delivery.source,
  name: deliveryName(delivery),
  ...deliveryDefault(delivery, profile),
})

/** What a held delivery reads in the list, and whether it still can be ticked or unticked. */
interface Held {
  identity: string
  state: TickState
  choice: DeliveryChoice
  label?: string
}

/**
 * The catalog's items, then the held deliveries it doesn't list: ones from an earlier profile,
 * then custom ones in the order added.
 */
const itemsFrom = (
  catalog: Array<DeliveryChoice>,
  held: Array<Held>,
  limits: { full: boolean; loneUnspecified: boolean },
): Array<ChecklistItem> => {
  const heldByIdentity = new Map(held.map((entry) => [entry.identity, entry]))
  const listed = new Set(catalog.map(identityOfChoice))
  const entries: Array<Held> = [
    ...catalog.map((choice): Held => {
      const identity = identityOfChoice(choice)
      return heldByIdentity.get(identity) ?? { identity, state: 'unticked', choice }
    }),
    ...held.filter((entry) => !listed.has(entry.identity)),
  ]
  return entries.map(({ identity, state, choice, label }) => {
    const lone = limits.loneUnspecified && identity === UNSPECIFIED_CHOICE.source
    const refused = state === 'unticked' && limits.full
    return {
      identity,
      name: label ?? choice.name,
      state,
      choice,
      disabled: lone || refused,
      disabledReason: refused ? TOO_MANY_DELIVERIES : null,
    }
  })
}

const stateOnPart = (offer: PartOffer, delivery: OfferDelivery): TickState => {
  const offered = offer.options.filter((option) => option.deliveryId === delivery.id).length
  return offered === offer.quantities.length ? 'ticked' : 'mixed'
}

/** The checklist under one part's Delivery cell. */
export const deliveryChecklist = (
  offer: PartOffer,
  profile: ProfileDeliveries,
): Array<ChecklistItem> =>
  itemsFrom(
    catalogOf(profile),
    offer.deliveries.map((delivery) => ({
      identity: deliveryIdentity(delivery),
      state: stateOnPart(offer, delivery),
      choice: choiceOfDelivery(delivery, profile),
    })),
    {
      full: offer.deliveries.length >= OFFER_LIMITS.deliveries,
      loneUnspecified: onlyUnspecified(offer),
    },
  )

export const canAddCustom = (offer: PartOffer): boolean =>
  offer.deliveries.length < OFFER_LIMITS.deliveries

/** A click on a part's checklist item: untick, fill a mixed one, or add it at every quantity. */
export const toggleDelivery = (
  offer: PartOffer,
  item: ChecklistItem,
  profile: ProfileDeliveries,
): PartOffer => {
  const delivery = offer.deliveries.find(
    (candidate) => deliveryIdentity(candidate) === item.identity,
  )
  if (!delivery) {
    return addDelivery(offer, item.choice)
  }
  return item.state === 'ticked'
    ? removeDelivery(offer, delivery.id)
    : fillDelivery(offer, delivery, profile)
}

/** The checklist under an assembly's Delivery cell, in whole-assembly mode. */
export const assemblyChecklist = (members: ReadonlyArray<AssemblyMember>): Array<ChecklistItem> => {
  const [lead] = members
  if (!lead) {
    return []
  }
  return itemsFrom(
    catalogOf(lead.profile),
    assemblyDeliveries(members).map(({ identity, name, delivery, onEveryPart, onSomeParts }) => ({
      identity,
      state: onEveryPart ? 'ticked' : 'mixed',
      choice: choiceOfDelivery(delivery, lead.profile),
      label: onSomeParts ? `${name} (some parts)` : name,
    })),
    {
      full: members.some(({ offer }) => !canAddCustom(offer)),
      loneUnspecified: members.every(({ offer }) => onlyUnspecified(offer)),
    },
  )
}

/** A click on an assembly's checklist item, made on every part. */
export const toggleAssemblyDelivery = (
  members: ReadonlyArray<AssemblyMember>,
  item: ChecklistItem,
): MemberOffers =>
  item.state === 'ticked'
    ? removeDeliveryFromAssembly(members, item.identity)
    : addDeliveryToAssembly(members, item.choice)
