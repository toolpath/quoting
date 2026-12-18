import { IsNull } from 'typeorm'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { QuotePayment } from '../data/entities/quote-payment'
import { QuoteRevision } from '../data/entities/quote-revision'
import { refundPaidRevision } from './payments'
import { log } from '../log'
import type * as StripeModule from './stripe'

const mocks = vi.hoisted(() => ({
  getDb: vi.fn(),
  update: vi.fn(),
  retrieveCheckoutSession: vi.fn(),
  refundCheckoutSession: vi.fn(),
  calls: [] as Array<string>,
}))

vi.mock('../data/db', () => ({ getDb: mocks.getDb }))
vi.mock('./stripe', async (importOriginal) => ({
  ...(await importOriginal<typeof StripeModule>()),
  retrieveCheckoutSession: mocks.retrieveCheckoutSession,
  refundCheckoutSession: mocks.refundCheckoutSession,
}))

const WORKSPACE_ID = 'workspace-1'
const QUOTE_ID = 'quote-1'
const REVISION_ID = 'revision-1'
const SESSION = { id: 'cs_1', amount_total: 45752, currency: 'usd' }

/**
 * The revision query, answering the revision it is asked for — or none, for another workspace's.
 */
const findsRevision = (revision: { id: string } | null) => {
  const query = {
    innerJoin: () => query,
    where: () => query,
    andWhere: () => query,
    getOne: () => Promise.resolve(revision),
  }
  vi.spyOn(QuoteRevision, 'createQueryBuilder').mockReturnValue(query as never)
}

const findsPayment = (payment: Partial<QuotePayment> | null) => {
  vi.spyOn(QuotePayment, 'findOne').mockResolvedValue(payment as QuotePayment | null)
}

beforeEach(() => {
  vi.restoreAllMocks()
  vi.resetAllMocks()
  vi.spyOn(log, 'warn').mockImplementation(() => {})
  vi.spyOn(log, 'error').mockImplementation(() => {})
  mocks.calls.length = 0
  mocks.update.mockImplementation(async (entity: unknown) => {
    mocks.calls.push(entity === QuotePayment ? 'write payment' : 'write revision')
  })
  mocks.getDb.mockResolvedValue({
    transaction: async (work: (manager: unknown) => Promise<void>) => {
      mocks.calls.push('begin')
      await work({ update: mocks.update })
      mocks.calls.push('commit')
    },
  })
  mocks.retrieveCheckoutSession.mockResolvedValue(SESSION)
  mocks.refundCheckoutSession.mockImplementation(async () => {
    mocks.calls.push('stripe refund')
  })
  findsRevision({ id: REVISION_ID })
  findsPayment({ id: 'payment-1', stripeSessionId: 'cs_1', refundedAt: null })
})

describe('refundPaidRevision', () => {
  it('refunds in Stripe first, then records the refund and marks the quote lost', async () => {
    expect(await refundPaidRevision(WORKSPACE_ID, QUOTE_ID, REVISION_ID)).toBe('refunded')

    expect(mocks.calls).toEqual([
      'stripe refund',
      'begin',
      'write payment',
      'write revision',
      'commit',
    ])
    // A fresh key per press, so a retry after a failure reaches Stripe.
    expect(mocks.refundCheckoutSession).toHaveBeenCalledWith(SESSION, expect.any(String))
    expect(mocks.update).toHaveBeenCalledWith(
      QuotePayment,
      // Only a payment not yet refunded, so two presses at once record one refund.
      { id: 'payment-1', refundedAt: IsNull() },
      expect.objectContaining({ refundReason: 'shop', refundedAt: expect.any(Date) }),
    )
    expect(mocks.update).toHaveBeenCalledWith(
      QuoteRevision,
      { id: REVISION_ID },
      { outcome: 'lost' },
    )
  })

  it('finds nothing for a revision outside the workspace', async () => {
    findsRevision(null)

    expect(await refundPaidRevision(WORKSPACE_ID, QUOTE_ID, REVISION_ID)).toBe('not_found')
    expect(mocks.refundCheckoutSession).not.toHaveBeenCalled()
  })

  it('refuses a revision nobody paid for', async () => {
    findsPayment(null)

    expect(await refundPaidRevision(WORKSPACE_ID, QUOTE_ID, REVISION_ID)).toBe('not_paid')
    expect(mocks.refundCheckoutSession).not.toHaveBeenCalled()
  })

  it('refuses to refund twice', async () => {
    findsPayment({ id: 'payment-1', stripeSessionId: 'cs_1', refundedAt: new Date() })

    expect(await refundPaidRevision(WORKSPACE_ID, QUOTE_ID, REVISION_ID)).toBe('already_refunded')
    expect(mocks.refundCheckoutSession).not.toHaveBeenCalled()
  })

  it('writes nothing when Stripe refuses, so the shop can try again', async () => {
    mocks.refundCheckoutSession.mockRejectedValue(new Error('Stripe is down'))

    expect(await refundPaidRevision(WORKSPACE_ID, QUOTE_ID, REVISION_ID)).toBe('stripe_refused')
    expect(mocks.update).not.toHaveBeenCalled()
  })

  it('counts a charge already refunded from the Stripe dashboard as refunded', async () => {
    mocks.refundCheckoutSession.mockRejectedValue({ code: 'charge_already_refunded' })

    expect(await refundPaidRevision(WORKSPACE_ID, QUOTE_ID, REVISION_ID)).toBe('refunded')
    expect(mocks.update).toHaveBeenCalledWith(
      QuoteRevision,
      { id: REVISION_ID },
      { outcome: 'lost' },
    )
  })
})
