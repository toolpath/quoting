import { IsNull, Not } from 'typeorm'
import { contactName, displayName } from '../../src/common/customer-name'
import { getDb } from '../data/db'
import { Customer } from '../data/entities/customer'
import type { Workspace } from '../data/entities/workspace'
import { Quote } from '../data/entities/quote'
import { QuotePayment, type PaidLine } from '../data/entities/quote-payment'
import { QuotePurchaseOrder } from '../data/entities/quote-purchase-order'
import { QuoteRevision } from '../data/entities/quote-revision'
import { workspaceWithLogo } from './workspace-logo'
import { customerPaidLines } from './pay-lines'
import { revisionStatus } from './revision-status'

/**
 * Why a packing slip cannot be drawn: no such quote or revision here (`not_found`), a revision
 * whose status (`quoteStatus`) is not won (`not_won`), or one marked won by hand before the
 * options chosen were kept, so nothing records them (`no_choice`).
 */
export type PackingSlipFailure = 'not_found' | 'not_won' | 'no_choice'

/** A packing slip's facts: who ships to whom, and the options the customer chose. No prices. */
export interface PackingSlip {
  reference: string | null
  revisionNumber: number
  /** When the customer paid, or the shop confirmed their purchase order; null when marked won by hand. */
  orderedAt: string | null
  from: { name: string | null; address: string | null }
  shipTo: { name: string; contact: string | null; address: string | null }
  lines: Array<PaidLine>
}

export interface BuiltPackingSlip {
  slip: PackingSlip
  /** With its logo image, for the letterhead. */
  workspace: Workspace
}

/** What the customer chose, and when the order was taken if a payment or purchase order says. */
interface Order {
  lines: Array<PaidLine>
  orderedAt: Date | null
}

/** The order a payment the shop still holds recorded. */
const paidOrder = async (revisionId: string): Promise<Order | null> => {
  const payment = await QuotePayment.findOne({
    where: { revisionId, paidAt: Not(IsNull()), refundedAt: IsNull() },
  })
  return payment ? { lines: customerPaidLines(payment.lines), orderedAt: payment.paidAt } : null
}

/** The order a purchase order recorded, once the shop confirmed it. */
const confirmedOrder = async (revisionId: string): Promise<Order | null> => {
  const purchaseOrder = await QuotePurchaseOrder.findOne({
    where: { revisionId, confirmedAt: Not(IsNull()) },
  })
  return purchaseOrder
    ? { lines: customerPaidLines(purchaseOrder.lines), orderedAt: purchaseOrder.confirmedAt }
    : null
}

/** The order the shop recorded when it marked the quote won by hand (`markQuoteWon`). */
const recordedOrder = (revision: QuoteRevision): Order | null =>
  revision.wonLines ? { lines: revision.wonLines, orderedAt: null } : null

/**
 * The packing slip of a won revision: the options its customer chose, without prices.
 *
 * Read from the order where there is one, a payment or a confirmed purchase order, because it is
 * the only record of the choice and the revision can be re-priced after. A revision marked won by
 * hand keeps the options the shop recorded then; one won before they were kept has none.
 */
export const buildPackingSlip = async (
  workspaceId: string,
  quoteId: string,
  revisionId: string,
): Promise<BuiltPackingSlip | PackingSlipFailure> => {
  await getDb()
  const quote = await Quote.findOne({ where: { id: quoteId, workspaceId } })
  const revision = quote
    ? await QuoteRevision.findOne({ where: { id: revisionId, quoteId: quote.id } })
    : null
  if (!quote || !revision) {
    return 'not_found'
  }
  // Won as the quote page reads it (`quoteStatus`), so the slip is offered exactly where it is drawn.
  if ((await revisionStatus(revision)) !== 'won') {
    return 'not_won'
  }
  const [workspace, customer] = await Promise.all([
    workspaceWithLogo(workspaceId),
    Customer.findOne({ where: { id: quote.customerId, workspaceId } }),
  ])
  if (!workspace || !customer) {
    return 'not_found'
  }
  const order =
    (await paidOrder(revision.id)) ?? (await confirmedOrder(revision.id)) ?? recordedOrder(revision)
  if (!order) {
    return 'no_choice'
  }
  return {
    slip: {
      reference: quote.reference,
      revisionNumber: revision.number,
      orderedAt: order.orderedAt?.toISOString() ?? null,
      from: { name: workspace.fromName, address: workspace.fromAddress },
      shipTo: {
        name: displayName(customer),
        contact: contactName(customer),
        address: customer.address,
      },
      lines: order.lines,
    },
    workspace,
  }
}
