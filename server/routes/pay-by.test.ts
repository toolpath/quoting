import { Hono } from 'hono'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { registerQuotes } from './quotes'
import type * as QuotesModule from '../lib/quotes'
import type * as QuoteWritesModule from '../lib/quote-writes'

const mocks = vi.hoisted(() => ({
  workspaceForRequest: vi.fn(),
  workspaceTakesPayment: vi.fn(),
  updateQuotePayBy: vi.fn(),
}))

vi.mock('../lib/authorize', () => ({ workspaceForRequest: mocks.workspaceForRequest }))
vi.mock('../lib/payments', () => ({ expireQuoteSessions: vi.fn() }))
vi.mock('../lib/quotes', async (importOriginal) => ({
  ...(await importOriginal<typeof QuotesModule>()),
  workspaceTakesPayment: mocks.workspaceTakesPayment,
}))
vi.mock('../lib/quote-writes', async (importOriginal) => ({
  ...(await importOriginal<typeof QuoteWritesModule>()),
  updateQuotePayBy: mocks.updateQuotePayBy,
}))

const WORKSPACE_ID = '00000000-0000-4000-8000-000000000001'
const QUOTE_ID = '00000000-0000-4000-8000-000000000002'
const REVISION_ID = '00000000-0000-4000-8000-000000000003'

const BOTH = { card: true, purchaseOrder: true }
const CARD_ONLY = { card: true, purchaseOrder: false }
const PURCHASE_ORDER_ONLY = { card: false, purchaseOrder: true }

const putPayBy = (body: unknown) => {
  const api = new Hono()
  registerQuotes(api)
  return api.request(`/api/quotes/${QUOTE_ID}/pay-by`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

beforeEach(() => {
  vi.resetAllMocks()
  mocks.workspaceForRequest.mockResolvedValue({ workspace: { id: WORKSPACE_ID }, apiKey: 'key' })
  mocks.workspaceTakesPayment.mockResolvedValue(true)
  mocks.updateQuotePayBy.mockResolvedValue('saved')
})

describe('PUT /api/quotes/:id/pay-by', () => {
  it.each([
    ['both', BOTH],
    ['a card alone', CARD_ONLY],
    ['a purchase order alone', PURCHASE_ORDER_ONLY],
  ])('saves %s on the workspace’s quote, and answers with what it saved', async (_, payBy) => {
    const response = await putPayBy({ payBy, revisionId: REVISION_ID })

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ payBy })
    expect(mocks.updateQuotePayBy).toHaveBeenCalledWith(WORKSPACE_ID, QUOTE_ID, payBy, REVISION_ID)
  })

  it('keeps only the two answers, whatever else is sent with them', async () => {
    await putPayBy({ payBy: { ...BOTH, wire: true } })

    expect(mocks.updateQuotePayBy).toHaveBeenCalledWith(WORKSPACE_ID, QUOTE_ID, BOTH, null)
  })

  it.each([
    ['neither way', { card: false, purchaseOrder: false }],
    ['an answer that is not yes or no', { card: 'yes', purchaseOrder: true }],
    ['one answer missing', { card: true }],
    ['nothing', undefined],
  ])('refuses %s as invalid_pay_by, and writes nothing', async (_, payBy) => {
    const response = await putPayBy({ payBy })

    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ error: 'invalid_pay_by' })
    expect(mocks.updateQuotePayBy).not.toHaveBeenCalled()
  })

  it('refuses a card alone where the business cannot take payment: the link would offer nothing', async () => {
    mocks.workspaceTakesPayment.mockResolvedValue(false)

    const response = await putPayBy({ payBy: CARD_ONLY })

    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ error: 'invalid_pay_by' })
    expect(mocks.workspaceTakesPayment).toHaveBeenCalledWith(WORKSPACE_ID)
    expect(mocks.updateQuotePayBy).not.toHaveBeenCalled()
  })

  it('takes a purchase order alone where the business cannot take payment', async () => {
    mocks.workspaceTakesPayment.mockResolvedValue(false)

    expect((await putPayBy({ payBy: PURCHASE_ORDER_ONLY })).status).toBe(200)
  })

  it('answers 401 without a key, and 404 for a quote that is not the workspace’s', async () => {
    mocks.updateQuotePayBy.mockResolvedValue('not_found')
    expect((await putPayBy({ payBy: BOTH })).status).toBe(404)

    mocks.workspaceForRequest.mockResolvedValue(null)
    expect((await putPayBy({ payBy: BOTH })).status).toBe(401)
  })

  it('answers 409 for a revision that has a newer one', async () => {
    mocks.updateQuotePayBy.mockResolvedValue('superseded')

    const response = await putPayBy({ payBy: BOTH })

    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({ error: 'superseded_revision' })
  })
})
