import type { ChosenOption } from '../../src/pay/pay-order'
import { optionKey, type OptionPick, type PartOffer } from '../../src/quotes/offer'
import { namesOption } from '../../src/pay/ordered-lines'
import {
  paidLinesOf,
  type PaidLine,
  type PaidPart,
  type StoredPaidLine,
} from '../data/entities/quote-payment'

/** What an order keeps of a part made that the customer's lines do not carry. */
export interface OrderedPartFacts {
  assemblyId: string
  name: string
  /** Its count per assembly. */
  count: number
  offer: PartOffer
}

/** One part's share of a chosen option: its pieces and what they come to. */
interface PartShare {
  partId: string
  pieces: number
  amount: number
}

/** A chosen option's parts: an assembly option's shares, or the one part of a part's line. */
const sharesOf = ({ option }: ChosenOption): Array<PartShare> =>
  option.parts.length > 0
    ? option.parts
    : Object.keys(option.picks).map((partId) => ({
        partId,
        pieces: option.quantity,
        amount: option.total,
      }))

const noteOf = (offer: PartOffer, pick: OptionPick): string | undefined =>
  offer.options.find((option) => optionKey(option) === optionKey(pick))?.note

const paidPartOf = (
  share: PartShare,
  { option }: ChosenOption,
  facts: OrderedPartFacts,
): PaidPart => {
  // An option's picks and its parts' shares are made of the same entries (`customerLines`).
  const pick = option.picks[share.partId]!
  const note = noteOf(facts.offer, pick)
  return {
    partId: share.partId,
    name: facts.name,
    count: facts.count,
    pieces: share.pieces,
    total: share.amount,
    quantityId: pick.quantityId,
    deliveryId: pick.deliveryId,
    delivery: { name: option.deliveryName, businessDays: option.businessDays },
    ...(note === undefined ? {} : { note }),
  }
}

/**
 * A chosen option as the line an order keeps: what the customer chose on, at its quantity and
 * total, and each part of it with the option it names. No price per piece is kept: none goes to
 * the customer (D-19), and the receipt reads these lines back. Null where a part of it is not one the
 * revision makes, which an offer built from those same parts cannot give.
 */
export const orderedLineOf = (
  chosen: ChosenOption,
  parts: ReadonlyMap<string, OrderedPartFacts>,
): PaidLine | null => {
  const shares = sharesOf(chosen)
  const facts = shares.map((share) => parts.get(share.partId))
  const [first] = facts
  if (!first || facts.some((fact) => fact === undefined)) {
    return null
  }
  const { line, option } = chosen
  return {
    assemblyId: first.assemblyId,
    name: line.name,
    quantity: option.quantity,
    total: option.total,
    parts: shares.map((share, at) => paidPartOf(share, chosen, facts[at]!)),
  }
}

const withoutPriceEach = <T extends { priceEach?: number }>(row: T): Omit<T, 'priceEach'> => {
  const { priceEach: _priceEach, ...rest } = row
  return rest
}

/**
 * Stored lines as a receipt or a purchase order summary sends them. A line kept since quote
 * options goes without a price per piece (D-19), also where an earlier build stored one; a line
 * kept before reads as it was charged.
 */
export const customerPaidLines = (stored: ReadonlyArray<StoredPaidLine>): Array<PaidLine> =>
  paidLinesOf(stored).map((line) =>
    line.parts.every(namesOption)
      ? { ...withoutPriceEach(line), parts: line.parts.map(withoutPriceEach) }
      : line,
  )
