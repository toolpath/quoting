import { deliveryRank } from './deliveries'
import {
  COST_BUCKETS,
  UNSPECIFIED,
  deliveryId,
  idNumber,
  isUnspecified,
  type OfferDelivery,
  type OfferOption,
  type OptionalOptionField,
  type PartOffer,
} from './model'

/**
 * The offer's rules, in one place. Every write passes through `normalizeOffer` with the offer it
 * replaces: in the browser before sending and on the server before storing.
 */

const unspecifiedIds = (offer: PartOffer): Set<string> =>
  new Set(offer.deliveries.filter(isUnspecified).map((delivery) => delivery.id))

/** Whether the part was priced at Unspecified lead time alone: the case conversion applies to. */
const pricedOnlyUnspecified = (offer: PartOffer): boolean => {
  const unspecified = unspecifiedIds(offer)
  return (
    offer.options.length > 0 && offer.options.every((option) => unspecified.has(option.deliveryId))
  )
}

/** The first real delivery an edit added that has options, or null. */
const addedDelivery = (next: PartOffer, previous: PartOffer): OfferDelivery | null => {
  const before = new Set(previous.deliveries.map((delivery) => delivery.id))
  const offered = new Set(next.options.map((option) => option.deliveryId))
  return (
    next.deliveries.find(
      (delivery) =>
        !before.has(delivery.id) && !isUnspecified(delivery) && offered.has(delivery.id),
    ) ?? null
  )
}

/** The typed fields an Unspecified option hands to the delivery that replaces it. */
const CARRIED: ReadonlyArray<OptionalOptionField> = [
  'total',
  'totalBasis',
  'nre',
  'note',
  ...COST_BUCKETS,
]

const carriedFields = (option: OfferOption): Partial<OfferOption> =>
  Object.fromEntries(
    CARRIED.filter((field) => option[field] !== undefined).map((field) => [field, option[field]]),
  )

/**
 * B-4a: the first real delivery on a part priced only at Unspecified lead time converts those
 * options instead of sitting beside them, keeping each one's typed total, basis, NRE and note.
 */
const convertUnspecified = (next: PartOffer, previous: PartOffer | undefined): PartOffer => {
  if (!previous || !pricedOnlyUnspecified(previous)) {
    return next
  }
  const added = addedDelivery(next, previous)
  if (!added) {
    return next
  }
  const unspecified = unspecifiedIds(next)
  const carried = new Map(
    next.options
      .filter((option) => unspecified.has(option.deliveryId))
      .map((option) => [option.quantityId, carriedFields(option)]),
  )
  return {
    ...next,
    options: next.options
      .filter((option) => !unspecified.has(option.deliveryId))
      .map((option) =>
        option.deliveryId === added.id ? { ...option, ...carried.get(option.quantityId) } : option,
      ),
  }
}

/** B-3: a part always offers something. With no option left, every quantity is Unspecified. */
const fallBackToUnspecified = (offer: PartOffer): PartOffer => {
  if (offer.options.length > 0) {
    return offer
  }
  const existing = offer.deliveries.find(isUnspecified)
  const unspecified = existing ?? {
    id: deliveryId(offer.nextId),
    source: UNSPECIFIED.source,
    name: UNSPECIFIED.name,
  }
  return {
    ...offer,
    nextId: existing ? offer.nextId : offer.nextId + 1,
    deliveries: existing ? offer.deliveries : [...offer.deliveries, unspecified],
    options: offer.quantities.map((quantity) => ({
      quantityId: quantity.id,
      deliveryId: unspecified.id,
      businessDays: null,
      markupPercent: 0,
    })),
  }
}

/** A delivery no option uses is dropped, and the columns stand in checklist order. */
const usedDeliveriesInOrder = (offer: PartOffer): Array<OfferDelivery> => {
  const used = new Set(offer.options.map((option) => option.deliveryId))
  return offer.deliveries
    .filter((delivery) => used.has(delivery.id))
    .sort((left, right) => deliveryRank(left) - deliveryRank(right))
}

/** Unspecified lead time promises no days and carries no markup. */
const withUnspecifiedValues = (offer: PartOffer): Array<OfferOption> => {
  const unspecified = unspecifiedIds(offer)
  return offer.options.map((option) =>
    unspecified.has(option.deliveryId)
      ? { ...option, businessDays: null, markupPercent: 0 }
      : option,
  )
}

const highestId = (offer: PartOffer): number =>
  Math.max(0, ...[...offer.quantities, ...offer.deliveries].map((row) => idNumber(row.id)))

/**
 * The offer an edit comes to. `previous` is the offer before the edit, because conversion applies
 * only where the part was priced at Unspecified lead time alone before it.
 *
 * Nothing out of range is repaired here: `parseOffer` refuses it on the server, and the page
 * clamps what is typed before it gets this far.
 */
export const normalizeOffer = (next: PartOffer, previous?: PartOffer): PartOffer => {
  const settled = fallBackToUnspecified(convertUnspecified(next, previous))
  const quantities = [...settled.quantities]
    .sort((left, right) => left.quantity - right.quantity)
    .map((quantity) => (quantity.quantity === 1 ? { ...quantity, discountPercent: 0 } : quantity))
  return {
    version: 1,
    revision: settled.revision,
    nextId: Math.max(settled.nextId, previous?.nextId ?? 1, highestId(settled) + 1),
    quantities,
    deliveries: usedDeliveriesInOrder(settled),
    options: withUnspecifiedValues(settled),
  }
}
