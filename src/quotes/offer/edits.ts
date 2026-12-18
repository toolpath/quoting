import { newOptionValues, type DeliveryChoice } from './deliveries'
import {
  COST_BUCKETS,
  OFFER_LIMITS,
  deliveryId,
  optionKey,
  quantityId,
  withoutFields,
  type CostBucket,
  type OfferDelivery,
  type OfferOption,
  type OfferQuantity,
  type PartOffer,
  type ProfileDeliveries,
} from './model'
import { roundMoney } from '../quote-pricing'
import { normalizeOffer } from './normalize'

/**
 * Every edit the quote page makes to one part's offer, as a pure function of the offer. Each
 * returns the offer as asked for; `edited` then applies the rules, so the page shows and sends
 * what the server will store.
 */

/** An edit applied, with the offer's rules kept. */
export const edited = (offer: PartOffer, edit: (offer: PartOffer) => PartOffer): PartOffer =>
  normalizeOffer(edit(offer), offer)

/** Two amounts closer than this are the same to the cent. */
export const HALF_CENT = 0.005

/**
 * A typed quantity list as quantities: commas and spaces separate, decimals round, anything not a
 * positive whole number is dropped, duplicates go, and the list is sorted.
 */
export const parseQuantityList = (text: string): Array<number> => {
  const numbers = text
    .split(/[\s,]+/)
    .filter((token) => token !== '')
    .map((token) => Math.round(Number(token)))
    .filter((quantity) => Number.isSafeInteger(quantity) && quantity > 0)
  return [...new Set(numbers)].sort((left, right) => left - right)
}

/** The options a new quantity starts with: one at every delivery the part has. */
const optionsForNewQuantity = (
  offer: PartOffer,
  row: OfferQuantity,
  profile: ProfileDeliveries,
): Array<OfferOption> =>
  offer.deliveries.map((delivery) => ({
    quantityId: row.id,
    deliveryId: delivery.id,
    ...newOptionValues(offer, delivery, profile),
  }))

/**
 * The offer with exactly these rows. A row already on the offer keeps its options; a new one is
 * offered at every delivery; one left out goes with its options.
 */
const withRows = (
  offer: PartOffer,
  rows: Array<OfferQuantity>,
  nextId: number,
  profile: ProfileDeliveries,
): PartOffer => {
  const had = new Set(offer.quantities.map((quantity) => quantity.id))
  const kept = new Set(rows.map((row) => row.id))
  const added = rows.filter((row) => !had.has(row.id))
  return {
    ...offer,
    nextId,
    quantities: rows,
    options: [
      ...offer.options.filter((option) => kept.has(option.quantityId)),
      ...added.flatMap((row) => optionsForNewQuantity(offer, row, profile)),
    ],
  }
}

/**
 * B-2: a part alone gets exactly these quantities, in pieces. An empty list changes nothing, since
 * at least one quantity stays.
 */
export const setQuantities = (
  offer: PartOffer,
  pieces: Array<number>,
  profile: ProfileDeliveries,
): PartOffer => {
  if (pieces.length === 0) {
    return offer
  }
  let nextId = offer.nextId
  const rows = pieces.map((quantity): OfferQuantity => {
    const kept = offer.quantities.find((row) => row.quantity === quantity)
    return kept ?? { id: quantityId(nextId++), quantity, discountPercent: 0 }
  })
  return withRows(offer, rows, nextId, profile)
}

/** Whether a part's row was typed over its assembly quantity × count (D-26): it shows blue. */
export const quantityOverridden = (row: OfferQuantity, count: number): boolean =>
  row.assemblyQuantity !== undefined && row.quantity !== row.assemblyQuantity * count

const hasDuplicatePieces = (rows: Array<OfferQuantity>): boolean =>
  new Set(rows.map((row) => row.quantity)).size !== rows.length

const atAssemblyPieces = (row: OfferQuantity, count: number): OfferQuantity =>
  row.assemblyQuantity === undefined ? row : { ...row, quantity: row.assemblyQuantity * count }

/**
 * A-1: a part's rows set from its assembly's quantities, one per assembly quantity at it × the
 * part's count. A row already for an assembly quantity keeps its pieces, typed over or not, unless
 * that would give two rows the same pieces: then every row goes back to its assembly's.
 */
export const setAssemblyQuantities = (
  offer: PartOffer,
  count: number,
  assemblyQuantities: Array<number>,
  profile: ProfileDeliveries,
): PartOffer => {
  if (assemblyQuantities.length === 0) {
    return offer
  }
  let nextId = offer.nextId
  const rows = assemblyQuantities.map((assemblyQuantity): OfferQuantity => {
    const kept = offer.quantities.find((row) => row.assemblyQuantity === assemblyQuantity)
    return (
      kept ?? {
        id: quantityId(nextId++),
        quantity: assemblyQuantity * count,
        discountPercent: 0,
        assemblyQuantity,
      }
    )
  })
  const distinctRows = hasDuplicatePieces(rows)
    ? rows.map((row) => atAssemblyPieces(row, count))
    : rows
  return withRows(offer, distinctRows, nextId, profile)
}

/**
 * B-25: a row's pieces typed over. A quantity another row already has changes nothing. The row's
 * typed cost lines go back to the estimate's: they were typed for the pieces it had (D-31).
 */
export const retypeQuantity = (offer: PartOffer, rowId: string, pieces: number): PartOffer => {
  const quantity = Math.max(1, Math.round(pieces))
  const current = offer.quantities.find((row) => row.id === rowId)
  const taken = offer.quantities.some((row) => row.id !== rowId && row.quantity === quantity)
  if (!current || current.quantity === quantity || taken || !Number.isSafeInteger(quantity)) {
    return offer
  }
  return {
    ...offer,
    quantities: offer.quantities.map((row) => (row.id === rowId ? { ...row, quantity } : row)),
    options: offer.options.map((option) =>
      option.quantityId === rowId ? withoutFields(option, ...COST_BUCKETS) : option,
    ),
  }
}

/** A cleared row in an assembly goes back to its assembly quantity × the part's count. */
export const resetQuantity = (offer: PartOffer, rowId: string, count: number): PartOffer => {
  const row = offer.quantities.find((candidate) => candidate.id === rowId)
  return row?.assemblyQuantity === undefined
    ? offer
    : retypeQuantity(offer, rowId, row.assemblyQuantity * count)
}

export const setDiscount = (
  offer: PartOffer,
  rowId: string,
  discountPercent: number,
): PartOffer => ({
  ...offer,
  quantities: offer.quantities.map((row) => (row.id === rowId ? { ...row, discountPercent } : row)),
})

/** A quantity removed with its options. The last one stays. */
export const removeQuantity = (offer: PartOffer, rowId: string): PartOffer => {
  if (offer.quantities.length <= 1) {
    return offer
  }
  return {
    ...offer,
    quantities: offer.quantities.filter((row) => row.id !== rowId),
    options: offer.options.filter((option) => option.quantityId !== rowId),
  }
}

const hasOption = (offer: PartOffer, rowId: string, columnId: string): boolean =>
  offer.options.some((option) => option.quantityId === rowId && option.deliveryId === columnId)

/**
 * B-4: a delivery added at every quantity, at the days and markup given. `id` is passed when an
 * assembly hands every part the same one; otherwise the part's next id is taken.
 */
export const addDelivery = (
  offer: PartOffer,
  choice: DeliveryChoice,
  id: string = deliveryId(offer.nextId),
): PartOffer => ({
  ...offer,
  nextId: offer.nextId + 1,
  deliveries: [...offer.deliveries, { id, source: choice.source, name: choice.name }],
  options: [
    ...offer.options,
    ...offer.quantities.map((row) => ({
      quantityId: row.id,
      deliveryId: id,
      businessDays: choice.businessDays,
      markupPercent: choice.markupPercent,
    })),
  ],
})

/** B-4b: a delivery offered at some quantities, added at the rest. */
export const fillDelivery = (
  offer: PartOffer,
  delivery: OfferDelivery,
  profile: ProfileDeliveries,
): PartOffer => {
  const values = newOptionValues(offer, delivery, profile)
  const missing = offer.quantities.filter((row) => !hasOption(offer, row.id, delivery.id))
  return {
    ...offer,
    options: [
      ...offer.options,
      ...missing.map((row) => ({ quantityId: row.id, deliveryId: delivery.id, ...values })),
    ],
  }
}

/** B-5: a delivery removed at every quantity. `normalizeOffer` then drops its column. */
export const removeDelivery = (offer: PartOffer, columnId: string): PartOffer => ({
  ...offer,
  options: offer.options.filter((option) => option.deliveryId !== columnId),
})

export const renameDelivery = (offer: PartOffer, columnId: string, name: string): PartOffer => {
  const trimmed = name.trim().slice(0, OFFER_LIMITS.nameLength)
  if (trimmed === '') {
    return offer
  }
  return {
    ...offer,
    deliveries: offer.deliveries.map((delivery) =>
      delivery.id === columnId ? { ...delivery, name: trimmed } : delivery,
    ),
  }
}

/** B-7, "+ Offer": a delivery the part has, added at one quantity. */
export const offerAt = (
  offer: PartOffer,
  rowId: string,
  delivery: OfferDelivery,
  profile: ProfileDeliveries,
): PartOffer => {
  if (hasOption(offer, rowId, delivery.id)) {
    return offer
  }
  const values = newOptionValues(offer, delivery, profile)
  return {
    ...offer,
    options: [...offer.options, { quantityId: rowId, deliveryId: delivery.id, ...values }],
  }
}

/** B-6: one option removed, with its typed values (D-37). */
export const removeOption = (offer: PartOffer, key: string): PartOffer => ({
  ...offer,
  options: offer.options.filter((option) => optionKey(option) !== key),
})

export const changeOption = (
  offer: PartOffer,
  key: string,
  change: (option: OfferOption) => OfferOption,
): PartOffer => ({
  ...offer,
  options: offer.options.map((option) => (optionKey(option) === key ? change(option) : option)),
})

/**
 * B-14: a typed Total, rounded to the cent, with the calculation it was typed against. One within
 * half a cent of the calculation stores nothing, and clears a total typed before.
 */
export const withTypedTotal = (
  option: OfferOption,
  typed: number,
  calculated: number,
): OfferOption => {
  const total = roundMoney(typed)
  if (Math.abs(total - calculated) < HALF_CENT) {
    return withoutFields(option, 'total', 'totalBasis')
  }
  return { ...option, total, totalBasis: calculated }
}

/** A cleared Total goes back to the calculation. The option's own NRE and cost lines stay. */
export const withCalculatedTotal = (option: OfferOption): OfferOption =>
  withoutFields(option, 'total', 'totalBasis')

/** B-13: this option's NRE, typed over the part's; the part's own stores nothing. */
export const withNre = (option: OfferOption, nre: number, partNre: number): OfferOption =>
  Math.abs(nre - partNre) < HALF_CENT
    ? withoutFields(option, 'nre')
    : { ...option, nre: roundMoney(nre) }

/** A cost line typed over the estimate's, to the cent; the estimate's own stores nothing (D-31). */
export const withCost = (
  option: OfferOption,
  bucket: CostBucket,
  amount: number,
  estimated: number,
): OfferOption =>
  Math.abs(amount - estimated) < HALF_CENT
    ? withoutFields(option, bucket)
    : { ...option, [bucket]: roundMoney(amount) }

/** B-20: the note to the customer, trimmed and cut to its limit; blank removes it. */
export const withNote = (option: OfferOption, text: string): OfferOption => {
  const note = text.trim().slice(0, OFFER_LIMITS.noteLength)
  return note === '' ? withoutFields(option, 'note') : { ...option, note }
}
