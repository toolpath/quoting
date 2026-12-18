import {
  OFFER_LIMITS,
  clamp,
  totalFromPriceEach,
  withCalculatedTotal,
  withCost,
  withNre,
  withTypedTotal,
  withoutFields,
  type CostBucket,
  type DeliveryDefault,
  type OfferOption,
  type OptionPrice,
} from '../offer'

/**
 * A number typed over one of an option's figures, as the option to store (§ Throughout). `null`
 * is a cleared field: the value goes back to what the page fills in.
 */

export type Typed = number | null

export const typedDays = (option: OfferOption, typed: Typed, fallback: DeliveryDefault) => ({
  ...option,
  businessDays:
    typed === null ? fallback.businessDays : clamp(Math.round(typed), OFFER_LIMITS.businessDays),
})

export const typedMarkup = (option: OfferOption, typed: Typed, fallback: DeliveryDefault) => ({
  ...option,
  markupPercent: typed === null ? fallback.markupPercent : clamp(typed, OFFER_LIMITS.markupPercent),
})

export const typedDiscount = (typed: Typed): number =>
  typed === null ? 0 : clamp(typed, OFFER_LIMITS.discountPercent)

/** A Total of 0 or less changes nothing; a cleared one goes back to the calculation. */
export const typedTotal = (option: OfferOption, typed: Typed, price: OptionPrice): OfferOption => {
  if (typed === null) {
    return withCalculatedTotal(option)
  }
  return typed > 0 ? withTypedTotal(option, typed, price.calculated) : option
}

export const typedPriceEach = (
  option: OfferOption,
  typed: Typed,
  price: OptionPrice,
  pieces: number,
): OfferOption =>
  typedTotal(option, typed === null ? null : totalFromPriceEach(typed, pieces), price)

/** The option's own NRE, 0 or more; cleared, or typed back to the part's, it follows the part. */
export const typedNre = (option: OfferOption, typed: Typed, partNre: number): OfferOption =>
  typed === null ? withoutFields(option, 'nre') : withNre(option, Math.max(0, typed), partNre)

/** The option's own cost line, 0 or more; cleared, or typed back to the estimate's, it follows it. */
export const typedCost = (
  option: OfferOption,
  bucket: CostBucket,
  typed: Typed,
  estimated: number,
): OfferOption =>
  typed === null
    ? withoutFields(option, bucket)
    : withCost(option, bucket, Math.max(0, typed), estimated)
