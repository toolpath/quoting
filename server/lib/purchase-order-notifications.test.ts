import { beforeEach, describe, expect, it, vi } from 'vitest'
import { QuotePurchaseOrder } from '../data/entities/quote-purchase-order'
import { notifyBusinessOfPurchaseOrder, purchaseOrderNotice } from './purchase-order-notifications'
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

const order = (overrides: { workspace?: Partial<typeof workspace> } = {}) =>
  ({
    id: 'po-1',
    filename: 'PO-1042.pdf',
    createdAt: new Date('2026-10-01T12:00:00Z'),
    currency: 'USD',
    lines: [{ partId: 'part-1', name: 'Bracket', quantity: 10, priceEach: 5, total: 50 }],
    charges: [{ name: 'Freight', quantity: 1, unitPrice: 12.5, total: 12.5 }],
    revision: {
      number: 2,
      payToken: 'a-secret-that-must-not-leave',
      quote: {
        id: 'quote-1',
        workspaceId: 'workspace-1',
        reference: 'Q-42',
        customer: { companyName: 'Acme', firstName: null, lastName: null },
        workspace: { ...workspace, ...overrides.workspace },
      },
    },
  }) as unknown as QuotePurchaseOrder

/** The purchase order query, answering with the one it is asked for — or none. */
const findsOrder = (found: QuotePurchaseOrder | null) => {
  const query = {
    innerJoinAndSelect: () => query,
    where: () => query,
    getOne: () => Promise.resolve(found),
  }
  vi.spyOn(QuotePurchaseOrder, 'createQueryBuilder').mockReturnValue(query as never)
}

beforeEach(() => {
  vi.restoreAllMocks()
  vi.resetAllMocks()
  vi.spyOn(log, 'warn').mockImplementation(() => {})
  vi.spyOn(log, 'error').mockImplementation(() => {})
  mocks.server.appUrl = 'https://quotes.example.com'
  mocks.send.mockResolvedValue(undefined)
  findsOrder(order())
})

describe('purchaseOrderNotice', () => {
  it('names the file and the choices, and links to the quote at the revision it was for', () => {
    expect(purchaseOrderNotice(order(), 'https://quotes.example.com')).toEqual({
      reference: 'Q-42',
      customer: 'Acme',
      filename: 'PO-1042.pdf',
      uploadedAt: '2026-10-01T12:00:00.000Z',
      currency: 'USD',
      // Kept before assemblies, read as the assembly of one its part became.
      lines: [
        {
          assemblyId: 'part-1',
          name: 'Bracket',
          quantity: 10,
          priceEach: 5,
          total: 50,
          parts: [
            { partId: 'part-1', name: 'Bracket', count: 1, pieces: 10, priceEach: 5, total: 50 },
          ],
        },
      ],
      charges: [{ name: 'Freight', quantity: 1, unitPrice: 12.5, total: 12.5 }],
      total: 62.5,
      quoteUrl: 'https://quotes.example.com/quotes/quote-1/quote?revision=2',
    })
  })

  it('has no link without an app address', () => {
    expect(purchaseOrderNotice(order(), null).quoteUrl).toBeNull()
  })
})

describe('notifyBusinessOfPurchaseOrder', () => {
  it('emails the business that one arrived, tagged as a purchase order', async () => {
    await notifyBusinessOfPurchaseOrder('po-1')

    expect(mocks.send).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        to: 'shop@example.com',
        subject: 'Acme sent a purchase order for quote Q-42',
        tag: 'purchase-order',
      }),
    )
  })

  it('carries neither the file nor the customer’s link', async () => {
    await notifyBusinessOfPurchaseOrder('po-1')

    const message = mocks.send.mock.calls[0]![0] as Record<string, unknown>
    expect(message.attachments).toBeUndefined()
    expect(JSON.stringify(message)).not.toContain('a-secret-that-must-not-leave')
  })

  it('sends nothing when the business has no address', async () => {
    findsOrder(order({ workspace: { businessEmail: null, senderEmail: null } }))

    await notifyBusinessOfPurchaseOrder('po-1')

    expect(mocks.send).not.toHaveBeenCalled()
  })

  it('sends nothing for a purchase order that is gone', async () => {
    findsOrder(null)

    await notifyBusinessOfPurchaseOrder('po-1')

    expect(mocks.send).not.toHaveBeenCalled()
  })

  it('never throws when the mailer fails, so the upload still stands', async () => {
    mocks.send.mockRejectedValue(new Error('Postmark is down'))

    await expect(notifyBusinessOfPurchaseOrder('po-1')).resolves.toBeUndefined()
    expect(log.error).toHaveBeenCalled()
  })

  it('never throws when the database fails', async () => {
    mocks.getDb.mockRejectedValue(new Error('connection refused'))

    await expect(notifyBusinessOfPurchaseOrder('po-1')).resolves.toBeUndefined()
  })
})
