import { Hono } from 'hono'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { registerQuotes } from './quotes'
import type * as QuoteWritesModule from '../lib/quote-writes'

const mocks = vi.hoisted(() => ({
  workspaceForRequest: vi.fn(),
  createQuote: vi.fn(),
}))

vi.mock('../lib/authorize', () => ({ workspaceForRequest: mocks.workspaceForRequest }))
vi.mock('../lib/quote-writes', async (original) => ({
  ...(await original<typeof QuoteWritesModule>()),
  createQuote: mocks.createQuote,
}))

const send = (body: object) => {
  const api = new Hono()
  registerQuotes(api)
  return api.request('/api/quotes', {
    method: 'POST',
    body: JSON.stringify(body),
    headers: { 'content-type': 'application/json' },
  })
}

beforeEach(() => {
  vi.resetAllMocks()
  mocks.workspaceForRequest.mockResolvedValue({ workspace: { id: 'workspace-1' }, apiKey: 'key' })
})

describe('POST /api/quotes', () => {
  it('answers 409 naming the ID when the workspace already uses it', async () => {
    mocks.createQuote.mockResolvedValue('duplicate_reference')

    const response = await send({
      customerId: '00000000-0000-4000-8000-0000000000c1',
      reference: 'Q-1',
    })

    expect(response.status).toBe(409)
    expect(await response.json()).toEqual({
      error: 'duplicate_reference',
      message: 'Another quote already uses the ID “Q-1”. Choose a different one.',
    })
  })
})
