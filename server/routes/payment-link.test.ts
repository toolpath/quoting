import { Hono } from 'hono'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { registerQuotes } from './quotes'

const mocks = vi.hoisted(() => ({
  workspaceForRequest: vi.fn(),
  createPaymentLink: vi.fn(),
  paymentUrl: vi.fn(),
}))

vi.mock('../lib/authorize', () => ({ workspaceForRequest: mocks.workspaceForRequest }))
vi.mock('../lib/payments', () => ({
  createPaymentLink: mocks.createPaymentLink,
  paymentUrl: mocks.paymentUrl,
  expireQuoteSessions: vi.fn(),
}))

const WORKSPACE_ID = '00000000-0000-4000-8000-000000000001'
const QUOTE_ID = '00000000-0000-4000-8000-000000000002'

const paymentLink = () => {
  const api = new Hono()
  registerQuotes(api)
  return api.request(`/api/quotes/${QUOTE_ID}/payment-link`, { method: 'POST' })
}

beforeEach(() => {
  vi.resetAllMocks()
  mocks.workspaceForRequest.mockResolvedValue({ workspace: { id: WORKSPACE_ID }, apiKey: 'key' })
  mocks.createPaymentLink.mockResolvedValue({ token: 'tok' })
  mocks.paymentUrl.mockImplementation((token: string) => `https://quotes.example.com/pay/${token}`)
})

describe('POST /api/quotes/:id/payment-link', () => {
  /*
    No Stripe keys are set under test, so this is a deployment that takes no payments — and it
    still makes the link, because the page it opens takes a purchase order instead.
  */
  it('makes the link whether or not the app takes payments', async () => {
    const response = await paymentLink()

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      token: 'tok',
      url: 'https://quotes.example.com/pay/tok',
    })
    expect(mocks.createPaymentLink).toHaveBeenCalledWith(WORKSPACE_ID, QUOTE_ID, 'key')
  })

  it('has no address to give while APP_URL is unset', async () => {
    mocks.paymentUrl.mockReturnValue(null)

    const response = await paymentLink()

    expect(await response.json()).toEqual({ token: 'tok', url: null })
  })

  it('answers 401 without a key', async () => {
    mocks.workspaceForRequest.mockResolvedValue(null)

    expect((await paymentLink()).status).toBe(401)
    expect(mocks.createPaymentLink).not.toHaveBeenCalled()
  })

  it('answers 404 for a quote that is not the workspace’s', async () => {
    mocks.createPaymentLink.mockResolvedValue('not_found')

    expect((await paymentLink()).status).toBe(404)
  })

  it.each([
    ['not_ready', 'quote_not_ready'],
    ['not_priced', 'quote_not_priced'],
  ])('answers 409 to %s, with the reason', async (failure, error) => {
    mocks.createPaymentLink.mockResolvedValue(failure)

    const response = await paymentLink()

    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({ error, message: expect.any(String) })
  })
})
