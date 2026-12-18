import { payTotal } from '../../src/pay/pay-total'
import { config } from '../config'
import { getDb } from '../data/db'
import { paidLinesOf } from '../data/entities/quote-payment'
import { QuotePurchaseOrder } from '../data/entities/quote-purchase-order'
import {
  renderPurchaseOrderNotification,
  type PurchaseOrderNotice,
} from '../templates/purchase-order-notification'
import { displayName } from '../../src/common/customer-name'
import { getMailer } from './email'
import { notificationAddress } from './payment-notifications'
import { failure, log } from '../log'

/** A stored purchase order, with its revision, quote and customer loaded, as the email tells it. */
export const purchaseOrderNotice = (
  order: QuotePurchaseOrder,
  appUrl: string | null,
): PurchaseOrderNotice => {
  const { revision } = order
  const { quote } = revision
  return {
    reference: quote.reference,
    customer: displayName(quote.customer),
    filename: order.filename,
    uploadedAt: order.createdAt.toISOString(),
    currency: order.currency,
    lines: paidLinesOf(order.lines),
    charges: order.charges,
    expedite: order.expedite,
    total: payTotal(order.lines, order.charges, order.expedite),
    quoteUrl: appUrl ? `${appUrl}/quotes/${quote.id}/quote?revision=${revision.number}` : null,
  }
}

const findPurchaseOrder = async (purchaseOrderId: string): Promise<QuotePurchaseOrder | null> => {
  await getDb()
  return QuotePurchaseOrder.createQueryBuilder('order')
    .innerJoinAndSelect('order.revision', 'revision')
    .innerJoinAndSelect('revision.quote', 'quote')
    .innerJoinAndSelect('quote.customer', 'customer')
    .innerJoinAndSelect('quote.workspace', 'workspace')
    .where('order.id = :purchaseOrderId', { purchaseOrderId })
    .getOne()
}

/**
 * Email the business that a customer has uploaded a purchase order.
 *
 * Never throws. It runs after the purchase order is stored, and the upload stands whether or not
 * the email goes: the customer has done their part, so every failure is logged and nothing else.
 */
export const notifyBusinessOfPurchaseOrder = async (purchaseOrderId: string): Promise<void> => {
  try {
    const order = await findPurchaseOrder(purchaseOrderId)
    if (!order) {
      return
    }
    const to = notificationAddress(order.revision.quote.workspace)
    if (!to) {
      log.warn('No business email to tell of a purchase order', {
        workspaceId: order.revision.quote.workspaceId,
        purchaseOrderId,
      })
      return
    }
    const email = await renderPurchaseOrderNotification(
      purchaseOrderNotice(order, config.server.appUrl),
    )
    await getMailer().send({ to, ...email, tag: 'purchase-order' })
  } catch (err) {
    log.error('The business could not be emailed about a purchase order', {
      purchaseOrderId,
      ...failure(err),
    })
  }
}
