import type { PayableQuote, PaymentReceipt, PurchaseOrderSummary } from '../api'
import {
  lineKeyOf,
  chosenOptionOf,
  pickerTotal,
  unchosenCount,
  type PickerSelection,
} from './options-picker-model'
import { selectionOf, type PaySelection } from './pay-order'
import { choosableLines, type CustomerLine } from '../quotes/offer'

/**
 * What the payment page shows, worked out from where the quote stands and what the customer has
 * chosen — kept out of the component so each case can be read, and tested, as a table.
 */

/** What closes the page, under the quote: the one thing to do about it, or to know. */
export type PayFooter =
  | { kind: 'refunded' }
  | { kind: 'paid'; paidAt: string }
  | { kind: 'order-confirmed'; confirmedAt: string }
  | { kind: 'order-received'; uploadedAt: string }
  /**
   * The ways to order: Pay, a purchase order, or both (C-5). Until every line has an option
   * (C-4) there is no total and no selection to send: Pay is disabled, and the purchase order
   * hidden.
   */
  | {
      kind: 'order'
      card: boolean
      purchaseOrder: boolean
      total: number | null
      /** The option chosen of every part made, as the server takes it; null while a line is unchosen. */
      selection: PaySelection | null
      /** "Choose an option for 2 more items", or null once every line is chosen. */
      hint: string | null
    }
  | { kind: 'none' }

export interface PayPageView {
  /** What was ordered — a payment or a purchase order — at the figures kept with it. */
  order: Pick<PaymentReceipt, 'currency' | 'lines' | 'charges' | 'expedite'> | null
  /** Whether the customer can still pick an option: only while there is a way to order. */
  canChoose: boolean
  showDownloadPdf: boolean
  /** The total under the quote; null while a line is still unchosen. */
  total: { amount: number; currency: string } | null
  footer: PayFooter
}

type PayPageQuote = Pick<
  PayableQuote,
  'state' | 'currency' | 'lines' | 'charges' | 'purchaseOrder' | 'ways'
>

/** "Choose an option for 1 more item" (C-4). */
export const unchosenHint = (count: number): string | null =>
  count === 0 ? null : `Choose an option for ${count} more ${count === 1 ? 'item' : 'items'}`

/**
 * The option chosen of every part made, as the server takes it, or null while a line that asks
 * for a choice has none (C-4).
 */
export const orderSelection = (
  lines: ReadonlyArray<CustomerLine>,
  selection: PickerSelection,
): PaySelection | null => {
  const chosen = choosableLines(lines).map((line) => chosenOptionOf(line, selection))
  return chosen.every((option) => option !== null) ? selectionOf(chosen) : null
}

/**
 * The picks that still name an option of their line: one the shop has since removed is dropped,
 * so the page asks for that line again after a reload (C-6).
 */
export const keptSelection = (
  lines: ReadonlyArray<CustomerLine>,
  selection: PickerSelection,
): PickerSelection =>
  Object.fromEntries(
    choosableLines(lines).flatMap((line) => {
      const lineKey = lineKeyOf(line)
      const key = selection[lineKey]
      return key !== undefined && line.options.some((option) => option.key === key)
        ? [[lineKey, key]]
        : []
    }),
  )

export const payPageView = (quote: PayPageQuote, selection: PickerSelection): PayPageView => {
  const { state, ways } = quote
  const paid = 'receipt' in state ? state.receipt : null
  // A purchase order is the order only while nothing outranks it: not on a revised or lost quote.
  const purchaseOrder = state.status === 'unavailable' ? quote.purchaseOrder : null
  const order = paid ?? purchaseOrder
  const chosenTotal = pickerTotal(quote.lines, selection, quote.charges)
  return {
    order,
    canChoose: order === null && (ways.card || ways.purchaseOrder),
    /*
      Not while a part is being reworked — there is no finished quote to draw — not once the offer
      has expired, and not once ordered: the PDF is priced from today's estimates, and the page
      shows what was ordered.
    */
    showDownloadPdf: state.status !== 'not_ready' && state.status !== 'expired' && order === null,
    total: totalOf(paid, purchaseOrder, chosenTotal, quote.currency),
    footer: footerOf(quote, purchaseOrder, selection, chosenTotal),
  }
}

/** What was paid or ordered, as it was kept; otherwise the choice as it adds up now. */
const totalOf = (
  paid: PaymentReceipt | null,
  purchaseOrder: PurchaseOrderSummary | null,
  chosenTotal: number | null,
  currency: string,
): PayPageView['total'] => {
  if (paid) {
    return { amount: paid.amount, currency: paid.currency }
  }
  if (purchaseOrder) {
    return { amount: purchaseOrder.total, currency: purchaseOrder.currency }
  }
  return chosenTotal === null ? null : { amount: chosenTotal, currency }
}

const footerOf = (
  quote: PayPageQuote,
  purchaseOrder: PurchaseOrderSummary | null,
  selection: PickerSelection,
  chosenTotal: number | null,
): PayFooter => {
  const { state, ways } = quote
  if (state.status === 'refunded') {
    return { kind: 'refunded' }
  }
  if (state.status === 'paid') {
    return { kind: 'paid', paidAt: state.receipt.paidAt }
  }
  if (purchaseOrder) {
    // Confirmed is the shop's yes, which the customer is waiting to hear.
    return purchaseOrder.confirmedAt
      ? { kind: 'order-confirmed', confirmedAt: purchaseOrder.confirmedAt }
      : { kind: 'order-received', uploadedAt: purchaseOrder.uploadedAt }
  }
  if (!ways.card && !ways.purchaseOrder) {
    return { kind: 'none' }
  }
  return {
    kind: 'order',
    card: ways.card,
    purchaseOrder: ways.purchaseOrder,
    total: chosenTotal,
    selection: orderSelection(quote.lines, selection),
    hint: unchosenHint(unchosenCount(quote.lines, selection)),
  }
}
