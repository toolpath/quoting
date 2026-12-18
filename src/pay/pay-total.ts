/**
 * What an order comes to, and the lines it keeps.
 *
 * Shared by the payment page and the server. The server prices the options a customer chose and
 * keeps them as lines; the page, the shop's invoice and the purchase order review read those lines
 * back. A browser cannot send a total of its own, only the options chosen (`pay-order.ts`).
 */
import { roundMoney } from '../quotes/quote-pricing'

/** A charge quoted once for the order — freight, a fee — which the customer does not choose. */
export interface PayCharge {
  name: string
  quantity: number
  unitPrice: number
  total: number
}

/** The delivery an option was ordered at: its name, or null for Unspecified lead time, and days. */
export interface ChosenDelivery {
  name: string | null
  businessDays: number | null
}

/**
 * A part of an ordered line: its count per assembly, its pieces and their price. An order kept
 * since quote options also names the option chosen of it, its delivery as it read then, and the
 * note under it.
 */
export interface ChosenPart {
  partId: string
  name: string
  count: number
  pieces: number
  /** Only on an order kept before quote options: none is sent for one kept since (D-19). */
  priceEach?: number
  total: number
  quantityId?: string
  deliveryId?: string
  delivery?: ChosenDelivery
  note?: string
}

/**
 * A line as it was ordered, with its parts' share of its price. Before quote options a line was a
 * whole assembly, in assemblies. Since, it is what the customer chose on: a part alone in pieces,
 * an assembly's combined parts in assemblies, or a part priced apart from its assembly in pieces.
 */
export interface ChosenLine {
  assemblyId: string
  name: string
  quantity: number
  /** Only on an order kept before quote options. */
  priceEach?: number
  total: number
  parts: Array<ChosenPart>
}

/**
 * The lines as ordered, every charge, and the markup for a faster lead time on an order kept when
 * one could be taken — what is owed. Only the lines' totals are read, so a line kept in any stored
 * shape adds up the same.
 */
export const payTotal = (
  chosen: ReadonlyArray<Pick<ChosenLine, 'total'>>,
  charges: ReadonlyArray<PayCharge>,
  expedite: { amount: number } | null = null,
): number =>
  roundMoney(
    chosen.reduce((sum, line) => sum + line.total, 0) +
      charges.reduce((sum, charge) => sum + charge.total, 0) +
      (expedite?.amount ?? 0),
  )
