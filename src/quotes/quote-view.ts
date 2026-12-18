import type { QuoteDetail, QuoteStatus } from '../api'

/**
 * A stage of the quote's timeline past its parts' own (Plan, Estimate — `usePartLanes`): the page it
 * opens, and the statuses that open and finish it.
 */
export interface Stage {
  key: 'quote' | 'invoice' | 'purchase-order'
  label: string
  /** The page it opens, relative to the quote. */
  to: string
  /** The status that finishes it. */
  completes: QuoteStatus
  /** The status the quote has to have reached before it can be opened. */
  needs?: QuoteStatus
}

/**
 * Which of the quote's pages is open on the right: its parts, one part, the document, the invoice
 * or the customer's purchase order.
 */
export type QuoteView = 'parts' | 'part' | 'quote' | 'invoice' | 'purchase-order'

/*
  Quote follows the parts' own stages — planned, then estimated — and holds the parts whose estimates
  are on it. It is done when the quote has gone out.
*/
const STAGES: ReadonlyArray<Stage> = [
  { key: 'quote', label: 'Quote', to: '/quote', completes: 'sent' },
]

/*
  Only once the revision is paid: before then there is nothing behind it, and a stage waiting on
  money that may never come would read as a step the shop had left undone. Paying wins the quote,
  and a refund loses it, so it is ticked either way.
*/
const INVOICE: Stage = { key: 'invoice', label: 'Invoice', to: '/invoice', completes: 'won' }

/*
  Only once a customer has uploaded one, where the business takes no payment here. It is where the
  shop reads the order and confirms it — which wins the quote, as paying does, and ticks it.
*/
const PURCHASE_ORDER: Stage = {
  key: 'purchase-order',
  label: 'Purchase order',
  to: '/purchase-order',
  completes: 'won',
}

/**
 * The stages this quote has past its parts' own: Quote, joined by Invoice once the revision is
 * paid, or Purchase order once the customer has sent one instead.
 */
export const stagesFor = (
  quote: Pick<QuoteDetail, 'payment' | 'purchaseOrder'>,
): ReadonlyArray<Stage> =>
  quote.payment ? [...STAGES, INVOICE] : quote.purchaseOrder ? [...STAGES, PURCHASE_ORDER] : STAGES

/**
 * Why a revision is closed to editing: its payment or confirmed purchase order, if it has one,
 * else being superseded.
 */
export const lockReason = (quote: Pick<QuoteDetail, 'payment' | 'purchaseOrder'>): string => {
  if (quote.payment) {
    return quote.payment.refundedAt ? 'refunded' : 'paid'
  }
  return quote.purchaseOrder?.confirmedAt ? 'confirmed' : 'locked'
}
