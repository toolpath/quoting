import type { Hono } from 'hono'
import { refundPaidRevision, type ShopRefundFailure } from '../lib/payments'
import { paymentsEnabled } from '../lib/stripe'
import { body, workspaceGuard, pathId, text, UUID } from './http'

const REFUSALS: Record<
  ShopRefundFailure,
  { status: 404 | 409 | 502; error: string; message: string }
> = {
  not_found: { status: 404, error: 'not_found', message: 'No such quote.' },
  not_paid: { status: 409, error: 'not_paid', message: 'This revision has not been paid.' },
  already_refunded: {
    status: 409,
    error: 'already_refunded',
    message: 'This payment has already been refunded.',
  },
  stripe_refused: {
    status: 502,
    error: 'refund_failed',
    message: 'Stripe could not refund this payment. Try again.',
  },
}

export const registerRefunds = (app: Hono): void => {
  /**
   * Give a customer's payment back in full, and mark the quote lost.
   *
   * Names the revision, because more than one revision of a quote can have been paid. A refund
   * Stripe refuses is a 502 with nothing written, so the shop can press the button again.
   */
  app.post(
    '/api/quotes/:id/refund',
    workspaceGuard(async ({ workspace }, c) => {
      if (!paymentsEnabled()) {
        return c.json(
          {
            error: 'payments_unavailable',
            message: 'Set STRIPE_SECRET_KEY and STRIPE_PUBLISHABLE_KEY to refund payments.',
          },
          503,
        )
      }
      const revisionId = text((await body(c)).revisionId)
      if (!revisionId || !UUID.test(revisionId)) {
        return c.json({ error: 'invalid_refund', message: 'Choose a revision to refund.' }, 400)
      }
      const result = await refundPaidRevision(workspace.id, pathId(c), revisionId)
      if (result === 'refunded') {
        return c.json({ refunded: true })
      }
      const { status, error, message } = REFUSALS[result]
      return c.json({ error, message }, status)
    }),
  )
}
