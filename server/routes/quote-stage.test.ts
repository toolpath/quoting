import { Hono } from 'hono'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { registerQuotes } from './quotes'
import type * as QuoteWritesModule from '../lib/quote-writes'
import type * as PaymentsModule from '../lib/payments'

const mocks = vi.hoisted(() => ({
  workspaceForRequest: vi.fn(),
  setQuoteStage: vi.fn(),
  markQuoteWon: vi.fn(),
  expireQuoteSessions: vi.fn(),
}))

vi.mock('../lib/authorize', () => ({ workspaceForRequest: mocks.workspaceForRequest }))
vi.mock('../lib/quote-writes', async (original) => ({
  ...(await original<typeof QuoteWritesModule>()),
  setQuoteStage: mocks.setQuoteStage,
}))
vi.mock('../lib/quote-won', () => ({ markQuoteWon: mocks.markQuoteWon }))
vi.mock('../lib/payments', async (original) => ({
  ...(await original<typeof PaymentsModule>()),
  expireQuoteSessions: mocks.expireQuoteSessions,
}))

const QUOTE_ID = '00000000-0000-4000-8000-000000000002'
const REVISION_ID = '00000000-0000-4000-8000-000000000003'
const SELECTION = { bracket: { quantityId: 'q4', deliveryId: 'd3' } }

const send = (body: object) => {
  const api = new Hono()
  registerQuotes(api)
  return api.request(`/api/quotes/${QUOTE_ID}/stage`, {
    method: 'PUT',
    body: JSON.stringify(body),
    headers: { 'content-type': 'application/json' },
  })
}

beforeEach(() => {
  vi.resetAllMocks()
  mocks.workspaceForRequest.mockResolvedValue({ workspace: { id: 'workspace-1' }, apiKey: 'key' })
  mocks.setQuoteStage.mockResolvedValue('saved')
  mocks.markQuoteWon.mockResolvedValue('saved')
})

describe('PUT /api/quotes/:id/stage', () => {
  it('marks a quote won with the options the shop names of it', async () => {
    const response = await send({ stage: 'won', selection: SELECTION })

    expect(response.status).toBe(200)
    expect(mocks.markQuoteWon).toHaveBeenCalledWith('workspace-1', QUOTE_ID, SELECTION, undefined)
    expect(mocks.setQuoteStage).not.toHaveBeenCalled()
  })

  it('marks a quote won with no selection, or one that is none, as none', async () => {
    await send({ stage: 'won' })
    await send({ stage: 'won', selection: { bracket: 'rush' } })

    expect(mocks.markQuoteWon.mock.calls).toEqual([
      ['workspace-1', QUOTE_ID, null, undefined],
      ['workspace-1', QUOTE_ID, null, undefined],
    ])
  })

  it('answers 409 with what is offered where the choice is still to make', async () => {
    const needed = { error: 'choice_needed', message: 'Choose.', currency: 'USD', lines: [] }
    mocks.markQuoteWon.mockResolvedValue(needed)

    const response = await send({ stage: 'won' })

    expect(response.status).toBe(409)
    expect(await response.json()).toEqual(needed)
  })

  it('moves every other stage as before, taking no selection', async () => {
    const response = await send({ stage: 'sent', selection: SELECTION })

    expect(response.status).toBe(200)
    expect(mocks.setQuoteStage).toHaveBeenCalledWith('workspace-1', QUOTE_ID, 'sent', undefined)
    expect(mocks.markQuoteWon).not.toHaveBeenCalled()
  })
  it('moves the revision the page names, so a stale page cannot move the next one', async () => {
    const response = await send({ stage: 'sent', revisionId: REVISION_ID })

    expect(response.status).toBe(200)
    expect(mocks.setQuoteStage).toHaveBeenCalledWith('workspace-1', QUOTE_ID, 'sent', REVISION_ID)
  })

  it('names the revision to Won by hand too', async () => {
    await send({ stage: 'won', revisionId: REVISION_ID })

    expect(mocks.markQuoteWon).toHaveBeenCalledWith('workspace-1', QUOTE_ID, null, REVISION_ID)
  })

  it('answers 409 superseded_revision when the revision named is no longer open', async () => {
    mocks.setQuoteStage.mockResolvedValue('superseded')

    const response = await send({ stage: 'estimated', revisionId: REVISION_ID })

    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({ error: 'superseded_revision' })
    expect(mocks.expireQuoteSessions).not.toHaveBeenCalled()
  })

  it.each(['lost', 'won'] as const)(
    'closes the payment forms open on a quote marked %s',
    async (stage) => {
      await send({ stage })

      expect(mocks.expireQuoteSessions).toHaveBeenCalledWith(QUOTE_ID)
    },
  )

  it('leaves the payment forms open on a quote moved to sent', async () => {
    await send({ stage: 'sent' })

    expect(mocks.expireQuoteSessions).not.toHaveBeenCalled()
  })
})
