import type { Context } from 'hono'
import type { PaymentLinkFailure } from '../lib/payments'

type Refusal = Exclude<PaymentLinkFailure, 'not_found'>

const REFUSALS: Record<Refusal, { error: string; message: string }> = {
  not_ready: {
    error: 'quote_not_ready',
    message: 'Sign every part off before sending the customer a link.',
  },
  not_priced: {
    error: 'quote_not_priced',
    message: 'Could not read the machining times for every part. Open each part first.',
  },
}

/**
 * Why a quote cannot have a payment link yet, as the 409 every route that makes one answers — the
 * Customer link button and sending an email that carries the link.
 */
export const paymentLinkRefusal = (c: Context, failure: Refusal): Response =>
  c.json(REFUSALS[failure], 409)
