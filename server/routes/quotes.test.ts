import { Hono } from 'hono'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { registerQuotes } from './quotes'
import type * as QuoteFilesModule from '../lib/quote-files'
import type * as QuoteWritesModule from '../lib/quote-writes'

const QUOTE = '978dfb11-9bdb-45c9-b80e-c6325c337d27'

const mocks = vi.hoisted(() => ({
  authorize: vi.fn(),
  findWorkspaceQuote: vi.fn(),
  deleteQuote: vi.fn(),
  expireQuoteSessions: vi.fn(),
}))
vi.mock('../lib/authorize', () => ({ workspaceForRequest: mocks.authorize }))
vi.mock('../lib/quote-writes', async (importOriginal) => ({
  ...(await importOriginal<typeof QuoteWritesModule>()),
  deleteQuote: mocks.deleteQuote,
}))
vi.mock('../lib/quote-files', async (importOriginal) => ({
  ...(await importOriginal<typeof QuoteFilesModule>()),
  findWorkspaceQuote: mocks.findWorkspaceQuote,
}))
vi.mock('../lib/payments', () => ({
  createPaymentLink: vi.fn(),
  expireQuoteSessions: mocks.expireQuoteSessions,
}))

const send = (method: string, path: string, body?: unknown) => {
  const app = new Hono()
  registerQuotes(app)
  return app.request(path, {
    method,
    headers: { 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
}

beforeEach(() => {
  vi.resetAllMocks()
  mocks.authorize.mockResolvedValue({ workspace: { id: 'workspace-1' }, apiKey: 'tp_key' })
  mocks.findWorkspaceQuote.mockResolvedValue({ id: QUOTE })
})

describe('DELETE /api/quotes/:id', () => {
  const remove = () => send('DELETE', `/api/quotes/${QUOTE}`)

  it('closes the payment forms open on the quote, then deletes it', async () => {
    const order: Array<string> = []
    mocks.expireQuoteSessions.mockImplementation(async () => void order.push('expire'))
    mocks.deleteQuote.mockImplementation(async () => {
      order.push('delete')
      return 'deleted'
    })

    const response = await remove()

    expect(response.status).toBe(204)
    expect(order).toEqual(['expire', 'delete'])
  })

  it('refuses a quote the customer ordered, with 409', async () => {
    mocks.deleteQuote.mockResolvedValue('ordered')

    const response = await remove()

    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({ error: 'quote_ordered' })
  })

  it('answers 404 for a quote that is not this workspace’s, closing nobody’s payment forms', async () => {
    mocks.findWorkspaceQuote.mockResolvedValue(null)

    expect((await remove()).status).toBe(404)
    expect(mocks.findWorkspaceQuote).toHaveBeenCalledWith('workspace-1', QUOTE)
    expect(mocks.expireQuoteSessions).not.toHaveBeenCalled()
    expect(mocks.deleteQuote).not.toHaveBeenCalled()
  })
})
