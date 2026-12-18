import { Hono } from 'hono'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { singleWorkspace } from '../auth/single-workspace'
import { stripePayments } from '../lib/payment-setup'
import { installPayments } from '../lib/stripe'
import { registerPay } from './pay'
import type * as StripeModule from '../lib/stripe'

/*
  Stripe's webhook for the platform's own events (a session completed). It verifies a delivery
  against its signing secret before anything is done with it.
*/

const mocks = vi.hoisted(() => ({
  recordPaidSession: vi.fn(),
  constructWebhookEvent: vi.fn(),
}))

vi.mock('../lib/payments', () => ({
  looksLikePayToken: () => true,
  recordPaidSession: mocks.recordPaidSession,
}))
vi.mock('../lib/stripe', async (importOriginal) => ({
  ...(await importOriginal<typeof StripeModule>()),
  constructWebhookEvent: mocks.constructWebhookEvent,
}))

const deliver = (path: string, headers: Record<string, string> = { 'stripe-signature': 'sig' }) => {
  const app = new Hono()
  registerPay(app)
  return app.request(path, { method: 'POST', body: '{"id":"evt_1"}', headers })
}

const KEYS = {
  secretKey: 'sk_test_platform',
  publishableKey: 'pk_test_platform',
  webhookSecret: 'whsec_platform',
}

beforeEach(() => {
  vi.resetAllMocks()
  installPayments(stripePayments(KEYS), singleWorkspace('tp_key'))
})

describe('POST /api/stripe/webhook', () => {
  it('records the payment of a completed session, verified with the platform’s secret', async () => {
    mocks.constructWebhookEvent.mockReturnValue({
      type: 'checkout.session.completed',
      data: { object: { id: 'cs_1' } },
    })

    const response = await deliver('/api/stripe/webhook')

    expect(response.status).toBe(200)
    expect(mocks.constructWebhookEvent).toHaveBeenCalledWith(
      '{"id":"evt_1"}',
      'sig',
      'whsec_platform',
    )
    expect(mocks.recordPaidSession).toHaveBeenCalledWith('cs_1')
  })

  it('answers 200 to an event it has nothing to do with, so Stripe stops sending it', async () => {
    mocks.constructWebhookEvent.mockReturnValue({ type: 'charge.updated', data: { object: {} } })

    expect((await deliver('/api/stripe/webhook')).status).toBe(200)
    expect(mocks.recordPaidSession).not.toHaveBeenCalled()
  })

  it('refuses a delivery with no signature, without reading it', async () => {
    const response = await deliver('/api/stripe/webhook', {})

    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ error: 'missing_signature' })
    expect(mocks.constructWebhookEvent).not.toHaveBeenCalled()
  })

  it('refuses a delivery whose signature does not check out', async () => {
    mocks.constructWebhookEvent.mockImplementation(() => {
      throw new Error('No signatures found matching the expected signature')
    })

    const response = await deliver('/api/stripe/webhook')

    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ error: 'invalid_signature' })
    expect(mocks.recordPaidSession).not.toHaveBeenCalled()
  })
})
