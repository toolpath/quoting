import {
  BUILT_IN_DELIVERIES,
  CUSTOM_DEFAULT,
  OFFER_LIMITS,
  PROFILE_LIMITS,
  UNSPECIFIED,
  UNSPECIFIED_SOURCE,
  builtInByName,
  builtInBySource,
  isCustom,
  isUnspecified,
  sameName,
  type DeliveryDefault,
  type OfferDelivery,
  type PartOffer,
  type ProfileDeliveries,
  type ProfileDelivery,
} from './model'
import { allPresent, distinct, inRange, isRecord } from './guards'

/**
 * Where a delivery's days and markup come from: the part's estimate profile, the built-ins, or
 * the part itself for a custom one. The quote page's blue, its "clear to reset", its checklist and
 * every new option read these, as the profile is now.
 */

/** A delivery a part can take: what a tick in the checklist, or a starting offer, adds. */
export interface DeliveryChoice extends DeliveryDefault {
  source: string | null
  name: string
}

const RESERVED_SOURCES: ReadonlySet<string> = new Set([
  UNSPECIFIED_SOURCE,
  ...BUILT_IN_DELIVERIES.map((builtIn) => builtIn.source),
])

/** The profile's options a quote reads: none while its switch is off. */
const activeOptions = (profile: ProfileDeliveries): Array<ProfileDelivery> =>
  profile.useDefaults ? profile.options : []

const choiceOf = (option: ProfileDelivery): DeliveryChoice => {
  const builtIn = builtInByName(option.name)
  return {
    source: builtIn?.source ?? option.id,
    name: builtIn?.name ?? option.name,
    businessDays: option.businessDays,
    markupPercent: option.markupPercent,
  }
}

export const UNSPECIFIED_CHOICE: DeliveryChoice = { ...UNSPECIFIED }

/** Standard, Rush and Expedite at the profile's values where it names one, else built in (D-23). */
export const builtInChoices = (profile: ProfileDeliveries): Array<DeliveryChoice> => {
  const active = activeOptions(profile)
  return BUILT_IN_DELIVERIES.map((builtIn) => {
    const named = active.find((option) => sameName(option.name, builtIn.name))
    return named ? choiceOf(named) : { ...builtIn }
  })
}

/** The profile's deliveries that are not a built-in's name, while its switch is on. */
export const profileChoices = (profile: ProfileDeliveries): Array<DeliveryChoice> =>
  activeOptions(profile)
    .filter((option) => !builtInByName(option.name))
    .map(choiceOf)

/** What a new part starts with: the profile's ticked deliveries, in the profile's order. */
export const startingChoices = (profile: ProfileDeliveries): Array<DeliveryChoice> =>
  activeOptions(profile)
    .filter((option) => option.onNewQuotes)
    .map(choiceOf)

/** "Custom", then "Custom 2", and so on: the first name no delivery on the part has. */
export const customChoice = (offer: PartOffer): DeliveryChoice => {
  const taken = (name: string) => offer.deliveries.some((delivery) => sameName(delivery.name, name))
  let n = 1
  const nameAt = (at: number) => (at === 1 ? CUSTOM_DEFAULT.name : `${CUSTOM_DEFAULT.name} ${at}`)
  while (taken(nameAt(n))) {
    n += 1
  }
  return {
    source: null,
    name: nameAt(n),
    businessDays: CUSTOM_DEFAULT.businessDays,
    markupPercent: CUSTOM_DEFAULT.markupPercent,
  }
}

/** The profile's or built-in's values behind a delivery, or null where nothing stands behind it. */
const backingChoice = (
  delivery: Pick<OfferDelivery, 'source'>,
  profile: ProfileDeliveries,
): DeliveryChoice | null => {
  if (isUnspecified(delivery)) {
    return UNSPECIFIED_CHOICE
  }
  const all = [...builtInChoices(profile), ...profileChoices(profile)]
  return all.find((choice) => choice.source === delivery.source) ?? null
}

/** Whether nothing stands behind the delivery's values but the part itself. */
export const isSelfBacked = (delivery: OfferDelivery, profile: ProfileDeliveries): boolean =>
  backingChoice(delivery, profile) === null

/**
 * What the page would fill a delivery's days and markup with now: what blue compares against and
 * what clearing a field restores.
 */
export const deliveryDefault = (
  delivery: OfferDelivery,
  profile: ProfileDeliveries,
): DeliveryDefault => {
  const backing = backingChoice(delivery, profile)
  return {
    businessDays: backing ? backing.businessDays : CUSTOM_DEFAULT.businessDays,
    markupPercent: backing ? backing.markupPercent : CUSTOM_DEFAULT.markupPercent,
  }
}

/**
 * What a new option of a delivery starts at: its current default, or, for a delivery with nothing
 * behind it, a copy of the lowest quantity that offers it.
 */
export const newOptionValues = (
  offer: PartOffer,
  delivery: OfferDelivery,
  profile: ProfileDeliveries,
): DeliveryDefault => {
  const fallback = deliveryDefault(delivery, profile)
  if (!isSelfBacked(delivery, profile)) {
    return fallback
  }
  const lowest = offer.quantities
    .map((quantity) =>
      offer.options.find(
        (option) => option.quantityId === quantity.id && option.deliveryId === delivery.id,
      ),
    )
    .find((option) => option !== undefined)
  return lowest
    ? { businessDays: lowest.businessDays, markupPercent: lowest.markupPercent }
    : fallback
}

/** Whether a save may add a delivery of this source to a part quoted at this profile. */
export const sourceAllowed = (source: string | null, profile: ProfileDeliveries): boolean =>
  source === null ||
  RESERVED_SOURCES.has(source) ||
  profile.options.some((option) => option.id === source)

/**
 * Where a delivery's column sits: Unspecified, the built-ins, profile deliveries, then custom
 * ones. Within a group the order they were added in stands.
 */
export const deliveryRank = (delivery: Pick<OfferDelivery, 'source'>): number => {
  if (isUnspecified(delivery)) {
    return 0
  }
  const builtIn = BUILT_IN_DELIVERIES.findIndex((item) => item.source === delivery.source)
  if (builtIn >= 0) {
    return 1 + builtIn
  }
  return isCustom(delivery) ? 5 : 4
}

/** The name a delivery shows: a built-in's own, whatever was stored. */
export const deliveryName = (delivery: OfferDelivery): string =>
  isUnspecified(delivery)
    ? UNSPECIFIED.name
    : (builtInBySource(delivery.source)?.name ?? delivery.name)

const parseProfileDelivery = (value: unknown): ProfileDelivery | null => {
  if (!isRecord(value)) {
    return null
  }
  const { id, name, businessDays, markupPercent, onNewQuotes } = value
  const trimmed = typeof name === 'string' ? name.trim() : ''
  const valid =
    typeof id === 'string' &&
    id.length > 0 &&
    id.length <= 64 &&
    !RESERVED_SOURCES.has(id) &&
    trimmed.length > 0 &&
    trimmed.length <= OFFER_LIMITS.nameLength &&
    inRange(businessDays, OFFER_LIMITS.businessDays) &&
    Number.isInteger(businessDays) &&
    inRange(markupPercent, OFFER_LIMITS.markupPercent) &&
    typeof onNewQuotes === 'boolean'
  return valid
    ? {
        id: id,
        name: trimmed,
        businessDays: businessDays,
        markupPercent: markupPercent,
        onNewQuotes: onNewQuotes,
      }
    : null
}

/**
 * A profile's deliveries as a request sent them, or null where anything is out of range: a 9th
 * option, a 7th tick, a repeated id or name, days or markup outside their ranges.
 */
export const parseProfileDeliveries = (value: unknown): ProfileDeliveries | null => {
  if (!isRecord(value) || typeof value.useDefaults !== 'boolean' || !Array.isArray(value.options)) {
    return null
  }
  if (value.options.length > PROFILE_LIMITS.options) {
    return null
  }
  const parsed = allPresent(value.options.map(parseProfileDelivery))
  if (parsed === null) {
    return null
  }
  const withinLimits =
    distinct(parsed.map((option) => option.id)) &&
    distinct(parsed.map((option) => option.name.toLowerCase())) &&
    parsed.filter((option) => option.onNewQuotes).length <= PROFILE_LIMITS.onNewQuotes
  return withinLimits ? { useDefaults: value.useDefaults, options: parsed } : null
}

/** A profile's deliveries under new ids, for a duplicated profile. */
export const copyProfileDeliveries = (
  deliveries: ProfileDeliveries,
  newId: () => string,
): ProfileDeliveries => ({
  useDefaults: deliveries.useDefaults,
  options: deliveries.options.map((option) => ({ ...option, id: newId() })),
})

/** "Standard 15 d · Rush 10 d +25%", or "Unspecified lead time": what new quotes start with. */
export const startingSummary = (profile: ProfileDeliveries): string => {
  const ticked = activeOptions(profile).filter((option) => option.onNewQuotes)
  if (ticked.length === 0) {
    return UNSPECIFIED.name
  }
  return ticked
    .map((option) => `${option.name} ${option.businessDays} d${markupSuffix(option.markupPercent)}`)
    .join(' · ')
}

const markupSuffix = (markupPercent: number): string => {
  if (markupPercent === 0) {
    return ''
  }
  return markupPercent > 0 ? ` +${markupPercent}%` : ` −${Math.abs(markupPercent)}%`
}
