import {
  changeOption,
  deliveryDefault,
  deliveryIdentity,
  removeDelivery,
  removeDeliveryFromAssembly,
  renameDelivery,
  renameDeliveryInAssembly,
  setDaysInAssembly,
  type OfferDelivery,
  type OfferOption,
  type PartOffer,
  type ProfileDeliveries,
} from '../offer'
import { typedDays, type Typed } from './option-edits'
import type { PricedOption } from './options-view'
import type { OfferActions } from './use-part-offers'

/**
 * The edits an open part makes. An edit to a delivery itself (removing it, renaming it, its days)
 * reaches every part of an assembly whose delivery is set for the whole assembly (D-30); every
 * other edit is the part's own.
 */
export interface PartEdits {
  change: (edit: (offer: PartOffer) => PartOffer) => void
  changeOption: (key: string, change: (option: OfferOption) => OfferOption) => void
  removeDelivery: (delivery: OfferDelivery) => void
  renameDelivery: (delivery: OfferDelivery, name: string) => void
  setDays: (cell: PricedOption, typed: Typed) => void
}

export const partEditsFor = ({
  partId,
  assemblyId,
  shared,
  profile,
  actions,
}: {
  partId: string
  assemblyId: string
  /** The part's deliveries are its assembly's: set once, for every part. */
  shared: boolean
  profile: ProfileDeliveries
  actions: OfferActions
}): PartEdits => {
  const change: PartEdits['change'] = (edit) => actions.changePart(partId, edit)
  const changeOne: PartEdits['changeOption'] = (key, edit) =>
    change((offer) => changeOption(offer, key, edit))
  return {
    change,
    changeOption: changeOne,
    removeDelivery: (delivery) =>
      shared
        ? actions.changeAssembly(assemblyId, (members) =>
            removeDeliveryFromAssembly(members, deliveryIdentity(delivery)),
          )
        : change((offer) => removeDelivery(offer, delivery.id)),
    renameDelivery: (delivery, name) =>
      shared
        ? actions.changeAssembly(assemblyId, (members) =>
            renameDeliveryInAssembly(members, deliveryIdentity(delivery), name),
          )
        : change((offer) => renameDelivery(offer, delivery.id, name)),
    setDays: ({ key, option, quantity, delivery }, typed) => {
      const next = typedDays(option, typed, deliveryDefault(delivery, profile))
      const { assemblyQuantity } = quantity
      if (shared && assemblyQuantity !== undefined && next.businessDays !== null) {
        const days = next.businessDays
        actions.changeAssembly(assemblyId, (members) =>
          setDaysInAssembly(members, deliveryIdentity(delivery), assemblyQuantity, days),
        )
        return
      }
      changeOne(key, (current) => ({ ...current, businessDays: next.businessDays }))
    },
  }
}
