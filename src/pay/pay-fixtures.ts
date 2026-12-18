import {
  customerLines,
  setQuantities,
  type CustomerAssembly,
  type CustomerLine,
  type CustomerPart,
  type PartOffer,
} from '../quotes/offer'
import {
  RICH_PROFILE,
  partAlone,
  partInAssembly,
  unspecifiedOnly,
} from '../quotes/offer/offer-fixtures'

/** The customer lines the pay tests share, made by `customerLines` from real offers. Test support only. */

/** $10 a piece, marked up by the option's delivery: easy to add up by hand. */
export const TEN_EACH: CustomerPart['totalOf'] = (option, quantity) =>
  Math.round(quantity.quantity * 10 * (100 + option.markupPercent)) / 100

export const customerPart = (partId: string, count: number, offer: PartOffer): CustomerPart => ({
  partId,
  name: partId,
  count,
  offer,
  totalOf: TEN_EACH,
})

const alone = (partId: string, offer: PartOffer): CustomerAssembly => ({
  id: partId,
  name: partId,
  single: true,
  deliveryMode: null,
  parts: [customerPart(partId, 1, offer)],
})

/** A bracket at 10 or 50, Standard (12 days) or Rush (7 days, +30%): four options, ids q1/q4 × d2/d3. */
export const BRACKET_OFFER = setQuantities(partAlone(10, RICH_PROFILE), [10, 50], RICH_PROFILE)

/** A plate at 5, Unspecified lead time: one option, already chosen. */
export const PLATE_OFFER = unspecifiedOnly(5)

/** A fixture ×5 of a base and four pins, Standard or Rush for the whole of it: two options. */
export const FIXTURE: CustomerAssembly = {
  id: 'fixture',
  name: 'Fixture',
  single: false,
  deliveryMode: 'assembly',
  parts: [
    customerPart('base', 1, partInAssembly(5, 1, RICH_PROFILE)),
    customerPart('pin', 4, partInAssembly(5, 4, RICH_PROFILE)),
  ],
}

export const BRACKET = alone('bracket', BRACKET_OFFER)
export const PLATE = alone('plate', PLATE_OFFER)

export const linesOf = (...assemblies: Array<CustomerAssembly>): Array<CustomerLine> =>
  customerLines(assemblies)
