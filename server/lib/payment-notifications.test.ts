import { beforeEach, describe, expect, it, vi } from 'vitest'
import { QuotePayment } from '../data/entities/quote-payment'
import {
  notificationAddress,
  notifyBusinessOfPayment,
  paymentNotice,
} from './payment-notifications'
import { log } from '../log'
import type * as Config from '../config'

const mocks = vi.hoisted(() => ({
  getDb: vi.fn(),
  send: vi.fn(),
  server: { appUrl: 'https://quotes.example.com' },
}))

vi.mock('../data/db', () => ({ getDb: mocks.getDb }))
vi.mock('./email', () => ({ getMailer: () => ({ send: mocks.send }) }))
vi.mock('../config', async (importOriginal) => {
  const { config } = await importOriginal<typeof Config>()
  return { config: { ...config, server: mocks.server } }
})

const workspace: { businessEmail: string | null; senderEmail: string | null } = {
  businessEmail: 'shop@example.com',
  senderEmail: 'quotes@example.com',
}

const payment = (overrides: { workspace?: Partial<typeof workspace> } = {}) =>
  ({
    id: 'payment-1',
    amount: 45752,
    currency: 'USD',
    paidAt: new Date('2026-09-01T12:00:00Z'),
    createdAt: new Date('2026-09-01T11:59:00Z'),
    lines: [{ partId: 'p1', name: 'Bracket', quantity: 50, priceEach: 6.72, total: 336 }],
    charges: [],
    revision: {
      number: 2,
      quote: {
        id: 'quote-1',
        workspaceId: 'workspace-1',
        reference: 'Q-42',
        customer: { companyName: 'Acme', firstName: null, lastName: null },
        workspace: { ...workspace, ...overrides.workspace },
      },
    },
  }) as unknown as QuotePayment

/** The payment query, answering with the payment it is asked for — or none. */
const findsPayment = (found: QuotePayment | null) => {
  const query = {
    innerJoinAndSelect: () => query,
    where: () => query,
    andWhere: () => query,
    getOne: () => Promise.resolve(found),
  }
  vi.spyOn(QuotePayment, 'createQueryBuilder').mockReturnValue(query as never)
}

beforeEach(() => {
  vi.restoreAllMocks()
  vi.resetAllMocks()
  vi.spyOn(log, 'warn').mockImplementation(() => {})
  vi.spyOn(log, 'error').mockImplementation(() => {})
  mocks.server.appUrl = 'https://quotes.example.com'
  mocks.send.mockResolvedValue(undefined)
  findsPayment(payment())
})

describe('notificationAddress', () => {
  it('prefers the business’s own email', () => {
    expect(notificationAddress(workspace)).toBe('shop@example.com')
  })

  it('falls back to the address on its quotes', () => {
    expect(notificationAddress({ businessEmail: null, senderEmail: 'quotes@example.com' })).toBe(
      'quotes@example.com',
    )
  })

  it('is null when there is neither', () => {
    expect(notificationAddress({ businessEmail: '', senderEmail: null })).toBeNull()
  })
})

describe('paymentNotice', () => {
  it('reports the money in currency units and links to the paid revision’s invoice', () => {
    expect(paymentNotice(payment(), 'https://quotes.example.com')).toMatchObject({
      reference: 'Q-42',
      customer: 'Acme',
      amount: 457.52,
      invoiceUrl: 'https://quotes.example.com/quotes/quote-1/invoice?revision=2',
    })
  })

  it('reads a payment kept before assemblies as the assembly of one its part became', () => {
    expect(paymentNotice(payment(), null).lines).toEqual([
      {
        assemblyId: 'p1',
        name: 'Bracket',
        quantity: 50,
        priceEach: 6.72,
        total: 336,
        parts: [
          { partId: 'p1', name: 'Bracket', count: 1, pieces: 50, priceEach: 6.72, total: 336 },
        ],
      },
    ])
  })

  it('has no link without an app address', () => {
    expect(paymentNotice(payment(), null).invoiceUrl).toBeNull()
  })
})

describe('notifyBusinessOfPayment', () => {
  it('emails the business what was paid, tagged as a payment', async () => {
    await notifyBusinessOfPayment('payment-1')

    expect(mocks.send).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        to: 'shop@example.com',
        subject: 'Acme paid $457.52 for quote Q-42',
        tag: 'payment',
      }),
    )
  })

  it('sends nothing when the business has no address', async () => {
    findsPayment(payment({ workspace: { businessEmail: null, senderEmail: null } }))

    await notifyBusinessOfPayment('payment-1')

    expect(mocks.send).not.toHaveBeenCalled()
  })

  it('sends nothing for a payment that is not recorded as paid', async () => {
    findsPayment(null)

    await notifyBusinessOfPayment('payment-1')

    expect(mocks.send).not.toHaveBeenCalled()
  })

  it('never throws when the mailer fails, so the payment still stands', async () => {
    mocks.send.mockRejectedValue(new Error('Postmark is down'))

    await expect(notifyBusinessOfPayment('payment-1')).resolves.toBeUndefined()
    expect(log.error).toHaveBeenCalled()
  })

  it('never throws when the database fails', async () => {
    mocks.getDb.mockRejectedValue(new Error('connection refused'))

    await expect(notifyBusinessOfPayment('payment-1')).resolves.toBeUndefined()
  })
})
