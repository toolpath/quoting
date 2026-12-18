import type { EstimateStatePayload } from '../../api'
import {
  HALF_CENT,
  DEFAULT_PROFILE_DELIVERIES,
  UNSPECIFIED,
  assemblyQuantitiesOf,
  customerLines,
  deliveriesById,
  deliveryName,
  isUnspecified,
  offerOf,
  optionKey,
  priceOption,
  quantitiesById,
  type AssemblyMember,
  type CustomerAssembly,
  type DeliveryMode,
  type OfferDelivery,
  type OfferOption,
  type OfferQuantity,
  type OptionCosts,
  type OptionPrice,
  type PartOffer,
  type ProfileDeliveries,
} from '../offer'

/**
 * What the quote page's options table shows, read from each part's offer and estimate. Pure: the
 * components draw these, and the tests check them without a page.
 */

/** One part made of a quoted assembly, with what its options are edited and priced against. */
export interface OptionsPart {
  partId: string
  name: string
  /** Its count per assembly. */
  count: number
  profile: ProfileDeliveries
  profileName: string
  /** Its estimate as scalable costs, or null while it has no price. */
  costs: OptionCosts | null
  offer: PartOffer
  /** The stored offer's `revision`, or null while only its starting offer exists. */
  basedOn: number | null
  /** Its machined share where its plan leaves faces unmachined, or null. */
  notMachined: { share: number; gaps: number } | null
}

/** One line of the parts list: an assembly and its parts, or a part alone. */
export interface OptionsAssembly {
  id: string
  name: string
  /** A part alone ×1: it reads as that part, with no parent line. */
  single: boolean
  /** Set to No quote: named, and not offered. */
  noQuote: boolean
  deliveryMode: DeliveryMode | null
  parts: Array<OptionsPart>
}

const DEFAULT_PROFILE_NAME = 'the default profile'

type OfferPayload = Pick<
  EstimateStatePayload,
  'offer' | 'assemblyQuantity' | 'count' | 'estimateProfile'
>

export const profileDeliveriesOf = (payload: Pick<OfferPayload, 'estimateProfile'>) =>
  payload.estimateProfile?.deliveries ?? DEFAULT_PROFILE_DELIVERIES

export const profileNameOf = (payload: Pick<OfferPayload, 'estimateProfile'>): string =>
  payload.estimateProfile?.name ?? DEFAULT_PROFILE_NAME

/** The offer a part's payload shows: its stored one, or its starting offer until it is saved. */
export const offerFromPayload = (payload: OfferPayload, inAssembly: boolean): PartOffer =>
  offerOf(payload.offer, {
    assemblyQuantity: payload.assemblyQuantity,
    count: payload.count,
    inAssembly,
    profile: profileDeliveriesOf(payload),
  })

export const membersOf = (assembly: OptionsAssembly): Array<AssemblyMember> =>
  assembly.parts.map(({ partId, offer, count, profile }) => ({ partId, offer, count, profile }))

/** Whether deliveries are set once for every part: an assembly not switched to per-part mode. */
export const sharesDeliveries = (assembly: OptionsAssembly): boolean =>
  !assembly.single && assembly.deliveryMode !== 'parts'

export interface PricedOption {
  key: string
  option: OfferOption
  quantity: OfferQuantity
  delivery: OfferDelivery
  /** Null while the part has no price. */
  price: OptionPrice | null
}

/** Every option of a part with its row, its column and its price. */
export const pricedOptions = (part: Pick<OptionsPart, 'offer' | 'costs'>): Array<PricedOption> => {
  const quantities = quantitiesById(part.offer)
  const deliveries = deliveriesById(part.offer)
  return part.offer.options.flatMap((option) => {
    const quantity = quantities.get(option.quantityId)
    const delivery = deliveries.get(option.deliveryId)
    if (!quantity || !delivery) {
      return []
    }
    const price = part.costs
      ? priceOption(part.costs, quantity.quantity, quantity.discountPercent, option)
      : null
    return [{ key: optionKey(option), option, quantity, delivery, price }]
  })
}

const NOTHING = '—'

/** "$35.09 – $351.49": one figure when the ends round to the same cent, "—" for none. */
export const rangeText = (values: Array<number>, format: (value: number) => string): string => {
  if (values.length === 0) {
    return NOTHING
  }
  const low = Math.min(...values)
  const high = Math.max(...values)
  return high - low < HALF_CENT ? format(low) : `${format(low)} – ${format(high)}`
}

/** "1, 5, 10": a bar's quantities. */
export const quantityListText = (quantities: Array<number>): string => quantities.join(', ')

const shortName = (delivery: OfferDelivery): string =>
  isUnspecified(delivery) ? 'Unspecified' : deliveryName(delivery)

const distinct = <T>(values: Array<T>): Array<T> => [...new Set(values)]

/** A bar's Delivery cell: short in the cell ("Unspecified"), in full in its tooltip. */
export const deliveryNames = (offers: Array<PartOffer>): { short: string; full: string } => {
  const deliveries = offers.flatMap((offer) => offer.deliveries)
  return {
    short: distinct(deliveries.map(shortName)).join(' · ') || NOTHING,
    full: distinct(deliveries.map(deliveryName)).join(' · ') || NOTHING,
  }
}

export interface BarFigures {
  priceEach: string
  total: string
  /** One option: the bar reads like a quote line, its Total bold. */
  single: boolean
}

const NO_FIGURES: BarFigures = { priceEach: NOTHING, total: NOTHING, single: false }

/** What a part's bar puts under Price ea. and Total: low – high, or "—" without a price. */
export const partFigures = (
  priced: Array<PricedOption>,
  format: (value: number) => string,
): BarFigures => {
  const prices = priced.flatMap(({ price }) => (price ? [price] : []))
  if (prices.length < priced.length) {
    return NO_FIGURES
  }
  return {
    priceEach: rangeText(
      prices.map((price) => price.priceEach),
      format,
    ),
    total: rangeText(
      prices.map((price) => price.total),
      format,
    ),
    single: prices.length === 1,
  }
}

const plural = (count: number, word: string): string => `${count} ${word}${count === 1 ? '' : 's'}`

/** "×4 per assembly · 6 options": what follows a part's name, muted. */
export const partTags = (part: OptionsPart, inAssembly: boolean): string =>
  [
    inAssembly ? `×${part.count} per assembly` : null,
    part.offer.options.length > 1 ? plural(part.offer.options.length, 'option') : null,
  ]
    .filter((tag) => tag !== null)
    .join(' · ')

const isPriced = (assembly: OptionsAssembly): boolean =>
  !assembly.noQuote && assembly.parts.every((part) => part.costs !== null)

const totalOf =
  (costs: OptionCosts | null) =>
  (option: OfferOption, quantity: OfferQuantity): number =>
    costs ? priceOption(costs, quantity.quantity, quantity.discountPercent, option).total : 0

const customerAssemblyOf = (assembly: OptionsAssembly): CustomerAssembly => ({
  id: assembly.id,
  name: assembly.name,
  single: assembly.single,
  deliveryMode: assembly.deliveryMode,
  parts: assembly.parts.map((part) => ({
    partId: part.partId,
    name: part.name,
    count: part.count,
    offer: part.offer,
    totalOf: totalOf(part.costs),
  })),
})

/** What the customer is offered: the priced assemblies only, as `customerLines` reads them. */
export const customerAssembliesOf = (
  assemblies: ReadonlyArray<OptionsAssembly>,
): Array<CustomerAssembly> => assemblies.filter(isPriced).map(customerAssemblyOf)

export interface AssemblyBar {
  /** "3 options", "Priced per part" or "Delivery per part"; empty for one combined option. */
  tag: string
  /** Its assembly quantities, or null once the parts' lists differ. */
  quantities: Array<number> | null
  deliveries: { short: string; full: string }
  figures: BarFigures
  /** The parts the customer sees as their own rows under a combined line. */
  pricedSeparately: Array<string>
}

const assemblyTag = (assembly: OptionsAssembly, combined: number): string => {
  if (assembly.deliveryMode === 'parts') {
    return 'Delivery per part'
  }
  if (combined === 0) {
    return 'Priced per part'
  }
  return combined > 1 ? plural(combined, 'option') : ''
}

/** An assembly's parent line: what the customer is offered for its combined line. */
export const assemblyBar = (
  assembly: OptionsAssembly,
  format: (value: number) => string,
): AssemblyBar => {
  const [line] = customerLines([customerAssemblyOf(assembly)])
  const options = line?.options ?? []
  const combines = options.length > 0
  return {
    tag: assemblyTag(assembly, options.length),
    quantities: assemblyQuantitiesOf(membersOf(assembly)),
    deliveries: deliveryNames(assembly.parts.map((part) => part.offer)),
    figures:
      combines && isPriced(assembly)
        ? {
            priceEach: rangeText(
              options.map((option) => option.total / option.quantity),
              format,
            ),
            total: rangeText(
              options.map((option) => option.total),
              format,
            ),
            single: options.length === 1,
          }
        : NO_FIGURES,
    pricedSeparately: combines ? (line?.rows ?? []).map((row) => row.name) : [],
  }
}

/** "Qty 25 · Rush", or "Qty 25" for Unspecified lead time. */
export const optionTitle = ({ quantity, delivery }: PricedOption): string =>
  isUnspecified(delivery)
    ? `Qty ${quantity.quantity}`
    : `Qty ${quantity.quantity} · ${deliveryName(delivery)}`

/** "Bracket, 25, Rush": how an option's controls name it. */
export const optionLabel = (partName: string, { quantity, delivery }: PricedOption): string =>
  `${partName}, ${quantity.quantity}, ${isUnspecified(delivery) ? UNSPECIFIED.name : deliveryName(delivery)}`

const MINUTES_PER_HOUR = 60

/** "45 min" under an hour, "2.5 h" from one. */
export const hoursText = (hours: number): string =>
  hours < 1 ? `${Math.round(hours * MINUTES_PER_HOUR)} min` : `${hours.toFixed(1)} h`

const NOTE_COUNTER_FROM = 40

/** The note's counter, shown only in its last 40 characters: "262/280". */
export const noteCounter = (length: number, limit: number): string | null =>
  limit - length <= NOTE_COUNTER_FROM ? `${length}/${limit}` : null
