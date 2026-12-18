import { config } from '../config'
import { getDb } from '../data/db'
import type { Workspace } from '../data/entities/workspace'
import { paidLinesOf, QuotePayment } from '../data/entities/quote-payment'
import { renderPaymentNotification, type PaymentNotice } from '../templates/payment-notification'
import { displayName } from '../../src/common/customer-name'
import { getMailer } from './email'
import { fromMinorUnits } from './stripe'
import { failure, log } from '../log'

/**
 * Where a business is told of a payment: its own email, or the contact address its quotes show
 * when it has not given one. Null when it has neither, and there is nobody to tell.
 */
export const notificationAddress = (
  workspace: Pick<Workspace, 'businessEmail' | 'senderEmail'>,
): string | null => filled(workspace.businessEmail) ?? filled(workspace.senderEmail)

/** The address, or null for none or an empty one. */
const filled = (address: string | null): string | null => (address === '' ? null : address)

/** A recorded payment, with its revision, quote and customer loaded, as the email tells it. */
export const paymentNotice = (payment: QuotePayment, appUrl: string | null): PaymentNotice => {
  const { revision } = payment
  const { quote } = revision
  return {
    reference: quote.reference,
    customer: displayName(quote.customer),
    amount: fromMinorUnits(payment.amount, payment.currency),
    currency: payment.currency,
    paidAt: (payment.paidAt ?? payment.createdAt).toISOString(),
    lines: paidLinesOf(payment.lines),
    charges: payment.charges,
    expedite: payment.expedite,
    invoiceUrl: appUrl ? `${appUrl}/quotes/${quote.id}/invoice?revision=${revision.number}` : null,
  }
}

const findPaidPayment = async (paymentId: string): Promise<QuotePayment | null> => {
  await getDb()
  return QuotePayment.createQueryBuilder('payment')
    .innerJoinAndSelect('payment.revision', 'revision')
    .innerJoinAndSelect('revision.quote', 'quote')
    .innerJoinAndSelect('quote.customer', 'customer')
    .innerJoinAndSelect('quote.workspace', 'workspace')
    .where('payment.id = :paymentId', { paymentId })
    .andWhere('payment.paidAt IS NOT NULL')
    .getOne()
}

/**
 * Email the business that a customer has paid.
 *
 * Never throws. It runs after the payment is recorded, and the payment stands whether or not the
 * email goes: a failure here must not fail the webhook, or Stripe would send it again — so every
 * failure is logged and nothing else.
 */
export const notifyBusinessOfPayment = async (paymentId: string): Promise<void> => {
  try {
    const payment = await findPaidPayment(paymentId)
    if (!payment) {
      return
    }
    const to = notificationAddress(payment.revision.quote.workspace)
    if (!to) {
      log.warn('No business email to tell of a payment', {
        workspaceId: payment.revision.quote.workspaceId,
        paymentId,
      })
      return
    }
    const email = await renderPaymentNotification(paymentNotice(payment, config.server.appUrl))
    await getMailer().send({ to, ...email, tag: 'payment' })
  } catch (err) {
    log.error('The business could not be emailed about a payment', { paymentId, ...failure(err) })
  }
}
