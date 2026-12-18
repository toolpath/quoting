import { isSinglePart } from '@toolpath/quoting'
import { STANDARD_NAME, businessDaysText } from '../quotes/offer'
import { assemblyPieces } from '../quote-templates/model'
import type { ChosenDelivery, ChosenLine, ChosenPart } from './pay-total'

/**
 * How an order's lines read on a receipt and in a notification (E-8), worked out apart from how
 * they are drawn. The payment page, the shop's invoice and its emails share it.
 */

/** What a part kept since quote options says of the option chosen of it. */
interface OptionFields {
  quantityId?: string
  deliveryId?: string
  delivery?: ChosenDelivery
}

/**
 * Whether a part of an ordered line names the option the customer chose of it, as every part kept
 * since quote options does. The one test of it, for the page and the server alike.
 */
export const namesOption = <P extends OptionFields>(part: P): part is P & Required<OptionFields> =>
  part.quantityId !== undefined && part.deliveryId !== undefined && part.delivery !== undefined

/**
 * Whether an order was kept since quote options: every part of it names the option chosen. One
 * kept before reads as it always did, a whole assembly to a line with a price per piece.
 */
export const namesOptions = (lines: ReadonlyArray<Pick<ChosenLine, 'parts'>>): boolean =>
  lines.length > 0 && lines.every((line) => line.parts.length > 0 && line.parts.every(namesOption))

/**
 * The delivery an ordered line was chosen at: nothing for Unspecified lead time, the days alone
 * for Standard, otherwise "Rush · 10 business days". Read from the line's first part: the parts of
 * one line were ordered at one delivery.
 */
export const orderedDelivery = (line: Pick<ChosenLine, 'parts'>): string => {
  const delivery = line.parts[0]?.delivery
  if (!delivery || delivery.name === null || delivery.businessDays === null) {
    return ''
  }
  const days = businessDaysText(delivery.businessDays)
  return delivery.name === STANDARD_NAME ? days : `${delivery.name} · ${days}`
}

/** The notes under an ordered line: each of its parts' notes, once. */
export const orderedNotes = (line: Pick<ChosenLine, 'parts'>): Array<string> => [
  ...new Set(line.parts.flatMap((part) => (part.note === undefined ? [] : [part.note]))),
]

/** Whether an ordered line is an assembly's combined parts, listed beneath it. */
const listsItsParts = (line: { parts: ReadonlyArray<unknown> }): boolean => line.parts.length > 1

/** A part listed beneath an ordered line: its name, the pieces of it ordered, and the part. */
export interface OrderedPartRow<P> {
  key: string
  name: string
  /** "12" on an order of options; "3 assy × 4 = 12" on one kept before them. */
  pieces: string
  part: P
}

/**
 * The parts listed beneath an ordered line, for every document that draws one. On an order of
 * options (`optioned`), an assembly's combined parts (`listsItsParts`), each at its pieces; on one
 * kept before quote options, every part unless the line is one part ×1, each at its share of the
 * assembly's quantity. The renderers add their own columns from `part`.
 */
export const orderedPartRows = <P extends Pick<ChosenPart, 'partId' | 'name' | 'count' | 'pieces'>>(
  line: { quantity: number; parts: ReadonlyArray<P> },
  optioned: boolean,
): Array<OrderedPartRow<P>> => {
  const listed = optioned ? listsItsParts(line) : !isSinglePart(line.parts)
  if (!listed) {
    return []
  }
  return line.parts.map((part) => ({
    key: part.partId,
    name: part.name,
    pieces: optioned ? String(part.pieces) : assemblyPieces(line.quantity, part.count, part.pieces),
    part,
  }))
}

/** A key for an ordered line: an assembly can have several lines, so its id is not enough. */
export const orderedLineKey = (line: Pick<ChosenLine, 'assemblyId' | 'parts'>): string =>
  `${line.assemblyId}:${line.parts.map((part) => part.partId).join('+')}`
