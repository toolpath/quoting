/**
 * The order-wide lead time from before quote options: a standard lead time in business days and
 * up to five faster ones, each for a markup on the parts. Delivery is now an option of each part
 * (`./offer`), so nothing is priced from this any more. What stays reads the rows kept then: the
 * stored lead time of an account or a revision, and the expedite an old order was placed at.
 */
import { isRecord } from './offer/guards'
import { roundMoney } from './quote-pricing'

/** One faster lead time on offer: so many business days sooner, for a percentage on the parts. */
export interface ExpediteOption {
  daysFaster: number
  markupPercent: number
}

/** The standard lead time, and the faster ones the customer may pay for. */
export interface LeadTime {
  businessDays: number
  expedite: Array<ExpediteOption>
}

/**
 * The faster lead time a customer ordered, priced.
 *
 * Kept whole on the payment and the purchase order, as the lines and charges are, so the order
 * still reads as it was placed after the shop changes its offer.
 */
export interface ChosenExpedite {
  daysFaster: number
  markupPercent: number
  /** The lead time the customer gets: the standard one less the days saved. */
  businessDays: number
  amount: number
}

export const MAX_EXPEDITE_OPTIONS = 5
export const MAX_BUSINESS_DAYS = 365
export const MAX_MARKUP_PERCENT = 1000

const isWholeDays = (value: unknown, max: number): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 1 && value <= max

const isMarkup = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= MAX_MARKUP_PERCENT

const toExpediteOption = (value: unknown, businessDays: number): ExpediteOption | null => {
  if (!isRecord(value)) {
    return null
  }
  const { daysFaster, markupPercent } = value
  if (!isWholeDays(daysFaster, businessDays - 1) || !isMarkup(markupPercent)) {
    return null
  }
  return { daysFaster, markupPercent: roundMoney(markupPercent) }
}

/**
 * A stored or submitted lead time, or null when there is none or it does not hold together.
 *
 * All or nothing. A faster option that is not faster, two options for the same day, or more
 * options than `MAX_EXPEDITE_OPTIONS` is a mistake in the whole offer, and a customer must not be charged against half of one.
 * The options come back fastest last, the order the customer reads them in.
 */
export const toLeadTime = (value: unknown): LeadTime | null => {
  if (!isRecord(value)) {
    return null
  }
  const { businessDays, expedite } = value
  if (!isWholeDays(businessDays, MAX_BUSINESS_DAYS) || !Array.isArray(expedite)) {
    return null
  }
  if (expedite.length > MAX_EXPEDITE_OPTIONS) {
    return null
  }
  const options: Array<ExpediteOption> = []
  for (const entry of expedite) {
    const option = toExpediteOption(entry, businessDays)
    if (!option || options.some((other) => other.daysFaster === option.daysFaster)) {
      return null
    }
    options.push(option)
  }
  options.sort((a, b) => a.daysFaster - b.daysFaster)
  return { businessDays, expedite: options }
}

/** "15 business days", or "1 business day". */
const formatBusinessDays = (days: number): string =>
  `${days} business ${days === 1 ? 'day' : 'days'}`

/** "+20%", without a trailing ".00" on a whole percentage. */
const formatMarkup = (percent: number): string => `+${percent}%`

/** "Expedited to 12 business days (+20%)" — a faster lead time ordered, as a line on the order. */
export const expediteLabel = (
  expedite: Pick<ChosenExpedite, 'businessDays' | 'markupPercent'>,
): string =>
  `Expedited to ${formatBusinessDays(expedite.businessDays)} (${formatMarkup(expedite.markupPercent)})`
