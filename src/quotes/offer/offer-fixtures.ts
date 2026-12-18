import {
  DEFAULT_PROFILE_DELIVERIES,
  UNSPECIFIED,
  type OfferOption,
  type PartOffer,
  type ProfileDeliveries,
} from './model'
import { startingOffer } from './starting'

/** Offers and profiles the offer tests share. Test support only. */

/** A profile with the switch on: Standard ticked, Rush and Expedite offered. */
export const PROFILE: ProfileDeliveries = { ...DEFAULT_PROFILE_DELIVERIES, useDefaults: true }

export const SWITCHED_OFF: ProfileDeliveries = { ...PROFILE, useDefaults: false }

export const NOTHING_TICKED: ProfileDeliveries = {
  useDefaults: true,
  options: PROFILE.options.map((option) => ({ ...option, onNewQuotes: false })),
}

/** Standard and Rush ticked, and an Economy delivery of the shop's own. */
export const RICH_PROFILE: ProfileDeliveries = {
  useDefaults: true,
  options: [
    { id: 'p1', name: 'Standard', businessDays: 12, markupPercent: 0, onNewQuotes: true },
    { id: 'p2', name: 'Rush', businessDays: 7, markupPercent: 30, onNewQuotes: true },
    { id: 'p9', name: 'Economy', businessDays: 30, markupPercent: -10, onNewQuotes: false },
  ],
}

/** A part alone ×1 at `pieces`, never saved. */
export const partAlone = (pieces: number, profile: ProfileDeliveries = PROFILE): PartOffer =>
  startingOffer({ assemblyQuantity: pieces, count: 1, inAssembly: false, profile })

/** A part of an assembly, `count` per assembly, never saved. */
export const partInAssembly = (
  assemblyQuantity: number,
  count: number,
  profile: ProfileDeliveries = PROFILE,
): PartOffer => startingOffer({ assemblyQuantity, count, inAssembly: true, profile })

/** One quantity priced only at Unspecified lead time. */
export const unspecifiedOnly = (pieces = 10): PartOffer => partAlone(pieces, SWITCHED_OFF)

export const optionAt = (offer: PartOffer, quantity: number, deliveryName: string): OfferOption => {
  const row = offer.quantities.find((candidate) => candidate.quantity === quantity)
  const column = offer.deliveries.find((candidate) => candidate.name === deliveryName)
  const option = offer.options.find(
    (candidate) => candidate.quantityId === row?.id && candidate.deliveryId === column?.id,
  )
  if (!option) {
    throw new Error(`No option at ${quantity} × ${deliveryName}`)
  }
  return option
}

export const deliveryNames = (offer: PartOffer): Array<string> =>
  offer.deliveries.map((delivery) => delivery.name)

export const quantitiesOf = (offer: PartOffer): Array<number> =>
  offer.quantities.map((row) => row.quantity)

export const UNSPECIFIED_NAME = UNSPECIFIED.name
