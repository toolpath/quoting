import Stripe from 'stripe'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { singleWorkspace } from '../auth/single-workspace'
import { stripePayments } from './payment-setup'
import {
  constructWebhookEvent,
  createCheckoutSession,
  installPayments,
  refundCheckoutSession,
  type CheckoutSessionInput,
} from './stripe'

/*
  What this app asks of Stripe, read at the SDK: the one place a change of shape could charge the
  wrong account, keep a fee on a refund, or open an account the business cannot manage here.
*/

const sdk = vi.hoisted(() => ({
  checkout: {
    sessions: {
      create:
        vi.fn<(params: { payment_intent_data?: Record<string, unknown> }) => Promise<unknown>>(),
    },
  },
  paymentIntents: { retrieve: vi.fn() },
  refunds: { create: vi.fn() },
  webhooks: { constructEvent: vi.fn() },
}))

vi.mock('stripe', () => ({
  default: vi.fn(function Stripe() {
    return sdk
  }),
}))
const CHECKOUT: CheckoutSessionInput = {
  closesAt: null,
  amount: 32500,
  currency: 'USD',
  name: 'Quote Q-42',
  description: '50 × Bracket',
  returnUrl: 'https://quotes.example.com/pay/t?session_id={CHECKOUT_SESSION_ID}',
  customerEmail: null,
  metadata: { quoteId: 'quote-1', revisionId: 'revision-1' },
  destination: null,
}

/** What the session's charge was created with. */
const paymentIntentData = (): Record<string, unknown> | undefined =>
  sdk.checkout.sessions.create.mock.calls[0]?.[0].payment_intent_data

beforeEach(() => {
  vi.clearAllMocks()
  installPayments(
    stripePayments({ secretKey: 'sk_test_platform', publishableKey: 'pk_test_platform' }),
    singleWorkspace('tp_key'),
  )
  sdk.checkout.sessions.create.mockResolvedValue({ id: 'cs_1', client_secret: 'cs_secret' })
  sdk.refunds.create.mockResolvedValue({ id: 're_1', status: 'succeeded' })
})

describe('createCheckoutSession', () => {
  it('charges one business straight into the account, with no transfer or fee', async () => {
    expect(await createCheckoutSession(CHECKOUT)).toEqual({ id: 'cs_1', clientSecret: 'cs_secret' })

    expect(sdk.checkout.sessions.create).toHaveBeenCalledWith(
      expect.objectContaining({
        mode: 'payment',
        line_items: [
          {
            quantity: 1,
            price_data: {
              currency: 'usd',
              unit_amount: 32500,
              product_data: { name: 'Quote Q-42', description: '50 × Bracket' },
            },
          },
        ],
        metadata: { quoteId: 'quote-1', revisionId: 'revision-1' },
      }),
    )
    expect(paymentIntentData()).toEqual({
      description: 'Quote Q-42',
      metadata: { quoteId: 'quote-1', revisionId: 'revision-1' },
    })
  })

  it('charges for a connected business on its behalf and moves the money on, less the fee', async () => {
    await createCheckoutSession({
      ...CHECKOUT,
      destination: { accountId: 'acct_shop', applicationFeeAmount: 812 },
    })

    expect(paymentIntentData()).toMatchObject({
      on_behalf_of: 'acct_shop',
      transfer_data: { destination: 'acct_shop' },
      application_fee_amount: 812,
    })
  })

  it('sends no fee at all when the platform keeps none', async () => {
    await createCheckoutSession({
      ...CHECKOUT,
      destination: { accountId: 'acct_shop', applicationFeeAmount: 0 },
    })

    expect(paymentIntentData()).toMatchObject({ transfer_data: { destination: 'acct_shop' } })
    expect(paymentIntentData()).not.toHaveProperty('application_fee_amount')
  })
})

describe('refundCheckoutSession', () => {
  const PAID = { id: 'cs_1', payment_intent: 'pi_1' } as never

  it('refunds a payment into one account plainly, once per payment', async () => {
    sdk.paymentIntents.retrieve.mockResolvedValue({ id: 'pi_1', transfer_data: null })

    await refundCheckoutSession(PAID)

    expect(sdk.refunds.create).toHaveBeenCalledWith(
      { payment_intent: 'pi_1' },
      { idempotencyKey: 'refund-pi_1' },
    )
  })

  it('takes a connected business’s refund back out of its account, fee returned', async () => {
    sdk.paymentIntents.retrieve.mockResolvedValue({
      id: 'pi_1',
      transfer_data: { destination: 'acct_shop' },
    })

    await refundCheckoutSession(PAID, 'attempt-2')

    expect(sdk.refunds.create).toHaveBeenCalledWith(
      { payment_intent: 'pi_1', reverse_transfer: true, refund_application_fee: true },
      { idempotencyKey: 'refund-pi_1-attempt-2' },
    )
  })
})

describe('constructWebhookEvent', () => {
  it('verifies a delivery against the secret of the endpoint it came to', () => {
    sdk.webhooks.constructEvent.mockReturnValue({ type: 'account.updated' })

    constructWebhookEvent('{"id":"evt_1"}', 't=1,v1=sig', 'whsec_connect')

    expect(sdk.webhooks.constructEvent).toHaveBeenCalledWith(
      '{"id":"evt_1"}',
      't=1,v1=sig',
      'whsec_connect',
    )
  })
})

describe('installPayments', () => {
  it('charges with the account installed last, never one an earlier server was built with', async () => {
    await createCheckoutSession(CHECKOUT)
    installPayments(
      stripePayments({ secretKey: 'sk_test_shop', publishableKey: 'pk_test_shop' }),
      singleWorkspace('tp_key'),
    )

    await createCheckoutSession(CHECKOUT)

    expect(vi.mocked(Stripe).mock.calls.map(([secretKey]) => secretKey)).toEqual([
      'sk_test_platform',
      'sk_test_shop',
    ])
  })
})
