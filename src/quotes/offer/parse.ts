import {
  COST_BUCKETS,
  OFFER_LIMITS,
  idNumber,
  isUnspecified,
  optionKey,
  type CostBucket,
  type OfferDelivery,
  type OfferOption,
  type OfferQuantity,
  type PartOffer,
} from './model'
import { allPresent, distinct, inRange, isRecord, type Range } from './guards'

const MAX_AMOUNT = 1e12
const MAX_NEXT_ID = 1e9

/**
 * An offer as a request sent it. Anything out of range is refused, never repaired: the page only
 * sends what `normalizeOffer` made, so a refusal here is a bug or a forged body.
 */

const isCount = (value: unknown, min: number): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= min

/** Money to the cent, at least `min`: a typed amount is rounded before it is sent. */
const isAmount = (value: unknown, min: number): value is number =>
  inRange(value, { min, max: MAX_AMOUNT }) && Math.round(value * 100) / 100 === value

/** `q7`, never `q007`: one spelling for each id, and a number small enough to count past. */
const CANONICAL_ID = /^[qd][1-9]\d{0,8}$/

const isId = (value: unknown, prefix: 'q' | 'd'): value is string =>
  typeof value === 'string' && value.startsWith(prefix) && CANONICAL_ID.test(value)

/** Every entry parsed, or null when the list's length or any entry is refused. */
const parseList = <T>(
  value: unknown,
  limit: Range,
  parse: (entry: unknown) => T | null,
): Array<T> | null => {
  if (!Array.isArray(value) || value.length < limit.min || value.length > limit.max) {
    return null
  }
  return allPresent(value.map(parse))
}

const parseQuantity = (value: unknown): OfferQuantity | null => {
  if (!isRecord(value)) {
    return null
  }
  const { id, quantity, discountPercent, assemblyQuantity } = value
  const valid =
    isId(id, 'q') &&
    isCount(quantity, 1) &&
    inRange(discountPercent, OFFER_LIMITS.discountPercent) &&
    (assemblyQuantity === undefined || isCount(assemblyQuantity, 1))
  if (!valid) {
    return null
  }
  return {
    id,
    quantity,
    discountPercent,
    ...(assemblyQuantity === undefined ? {} : { assemblyQuantity: assemblyQuantity }),
  }
}

const parseDelivery = (value: unknown): OfferDelivery | null => {
  if (!isRecord(value)) {
    return null
  }
  const { id, source, name } = value
  const trimmed = typeof name === 'string' ? name.trim() : ''
  const sourceValid =
    source === null || (typeof source === 'string' && source.length > 0 && source.length <= 64)
  const valid =
    isId(id, 'd') && sourceValid && trimmed.length > 0 && trimmed.length <= OFFER_LIMITS.nameLength
  return valid ? { id, source: source, name: trimmed } : null
}

const parseNote = (value: unknown): string | null => {
  const note = typeof value === 'string' ? value.trim() : ''
  return note.length > 0 && note.length <= OFFER_LIMITS.noteLength ? note : null
}

/** The typed cost lines an option carries, or null when one that is present is out of range. */
const parseTypedCosts = (value: Record<string, unknown>): Pick<OfferOption, CostBucket> | null => {
  const costs: Pick<OfferOption, CostBucket> = {}
  for (const bucket of COST_BUCKETS) {
    const amount = value[bucket]
    if (amount === undefined) {
      continue
    }
    if (!isAmount(amount, 0)) {
      return null
    }
    costs[bucket] = amount
  }
  return costs
}

/** An option's typed fields, or null when one that is present is out of range. */
const parseTypedFields = (
  value: Record<string, unknown>,
): Pick<OfferOption, 'total' | 'totalBasis' | 'nre' | 'note' | CostBucket> | null => {
  const { total, totalBasis, nre, note } = value
  const costs = parseTypedCosts(value)
  const parsedNote = note === undefined ? undefined : parseNote(note)
  const valid =
    costs !== null &&
    (total === undefined || (isAmount(total, 0) && total > 0)) &&
    (totalBasis === undefined || isAmount(totalBasis, 0)) &&
    (nre === undefined || isAmount(nre, 0)) &&
    parsedNote !== null
  if (!valid) {
    return null
  }
  return {
    ...costs,
    ...(total === undefined ? {} : { total: total }),
    ...(totalBasis === undefined ? {} : { totalBasis: totalBasis }),
    ...(nre === undefined ? {} : { nre: nre }),
    ...(parsedNote === undefined ? {} : { note: parsedNote }),
  }
}

/** Business days: null at Unspecified lead time, else a whole number in range; undefined if refused. */
const parseBusinessDays = (delivery: OfferDelivery, value: unknown): number | null | undefined => {
  if (isUnspecified(delivery)) {
    return value === null ? null : undefined
  }
  return inRange(value, OFFER_LIMITS.businessDays) && Number.isInteger(value) ? value : undefined
}

const parseOption =
  (quantityIds: ReadonlySet<string>, deliveries: ReadonlyMap<string, OfferDelivery>) =>
  (value: unknown): OfferOption | null => {
    if (!isRecord(value)) {
      return null
    }
    const { quantityId, deliveryId, markupPercent } = value
    const delivery = typeof deliveryId === 'string' ? deliveries.get(deliveryId) : undefined
    if (!delivery || typeof quantityId !== 'string' || !quantityIds.has(quantityId)) {
      return null
    }
    const businessDays = parseBusinessDays(delivery, value['businessDays'])
    const typed = parseTypedFields(value)
    if (
      businessDays === undefined ||
      !inRange(markupPercent, OFFER_LIMITS.markupPercent) ||
      typed === null
    ) {
      return null
    }
    return {
      quantityId,
      deliveryId: delivery.id,
      businessDays,
      markupPercent,
      ...typed,
    }
  }

/** The offer a request carried, or null when anything in it is out of range. */
export const parseOffer = (value: unknown): PartOffer | null => {
  if (!isRecord(value) || value.version !== 1) {
    return null
  }
  const { revision, nextId } = value
  if (!isCount(revision, 0) || !isCount(nextId, 1) || nextId > MAX_NEXT_ID) {
    return null
  }
  const quantities = parseList(
    value.quantities,
    { min: 1, max: OFFER_LIMITS.quantities },
    parseQuantity,
  )
  const deliveries = parseList(
    value.deliveries,
    { min: 1, max: OFFER_LIMITS.deliveries },
    parseDelivery,
  )
  if (!quantities || !deliveries) {
    return null
  }
  const distinctRows =
    distinct(quantities.map((quantity) => quantity.id)) &&
    distinct(quantities.map((quantity) => quantity.quantity)) &&
    distinct(deliveries.map((delivery) => delivery.id))
  if (!distinctRows) {
    return null
  }
  const options = parseList(
    value.options,
    { min: 1, max: OFFER_LIMITS.quantities * OFFER_LIMITS.deliveries },
    parseOption(
      new Set(quantities.map((quantity) => quantity.id)),
      new Map(deliveries.map((delivery) => [delivery.id, delivery])),
    ),
  )
  if (!options || !distinct(options.map(optionKey))) {
    return null
  }
  return { version: 1, revision, nextId, quantities, deliveries, options }
}

/**
 * Whether an edit hands out an id the part retired: one its stored offer does not hold, numbered
 * below the stored counter. A stale customer pick could otherwise name a different option.
 */
export const reusesRetiredId = (next: PartOffer, previous: PartOffer): boolean => {
  const held = new Set([...previous.quantities, ...previous.deliveries].map((row) => row.id))
  return [...next.quantities, ...next.deliveries].some(
    (row) => !held.has(row.id) && idNumber(row.id) < previous.nextId,
  )
}
