import {
  UNSPECIFIED_CHOICE,
  deliveryRank,
  startingChoices,
  type DeliveryChoice,
} from './deliveries'
import {
  OFFER_LIMITS,
  deliveryId,
  quantityId,
  type OfferDelivery,
  type PartOffer,
  type ProfileDeliveries,
} from './model'

/** What a part's starting offer is read from: nothing stored, so it follows these as they change. */
export interface StartingPart {
  /** How many assemblies the Estimate pages price. */
  assemblyQuantity: number
  /** The part's count per assembly. */
  count: number
  /** Whether it sits under an assembly's line, rather than being a part alone ×1. */
  inAssembly: boolean
  /** Its estimate profile's deliveries. */
  profile: ProfileDeliveries
}

const FIRST_DELIVERY_NUMBER = 2

const startingDeliveries = (profile: ProfileDeliveries): Array<DeliveryChoice> => {
  const ticked = startingChoices(profile).slice(0, OFFER_LIMITS.deliveries)
  return ticked.length > 0 ? ticked : [UNSPECIFIED_CHOICE]
}

/**
 * The offer of a part whose options were never saved (D-16, D-33): its pieces at each ticked
 * delivery of its profile, or at Unspecified lead time when none is ticked or the switch is off.
 * Parts of one assembly quoted at one profile get the same ids in the same order.
 */
export const startingOffer = ({
  assemblyQuantity,
  count,
  inAssembly,
  profile,
}: StartingPart): PartOffer => {
  const deliveries: Array<OfferDelivery & DeliveryChoice> = startingDeliveries(profile)
    .sort((left, right) => deliveryRank(left) - deliveryRank(right))
    .map((choice, at) => ({ ...choice, id: deliveryId(FIRST_DELIVERY_NUMBER + at) }))
  const row = quantityId(1)
  return {
    version: 1,
    revision: 0,
    nextId: FIRST_DELIVERY_NUMBER + deliveries.length,
    quantities: [
      {
        id: row,
        quantity: Math.max(1, assemblyQuantity * count),
        discountPercent: 0,
        ...(inAssembly ? { assemblyQuantity } : {}),
      },
    ],
    deliveries: deliveries.map(({ id, source, name }) => ({ id, source, name })),
    options: deliveries.map(({ id, businessDays, markupPercent }) => ({
      quantityId: row,
      deliveryId: id,
      businessDays,
      markupPercent,
    })),
  }
}

/** The offer a page shows and a save edits: the stored one, or the starting offer until then. */
export const offerOf = (stored: PartOffer | null, part: StartingPart): PartOffer =>
  stored ?? startingOffer(part)
