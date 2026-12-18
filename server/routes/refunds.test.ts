import { Hono } from 'hono'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { registerRefunds } from './refunds'

const mocks = vi.hoisted(() => ({
  workspaceForRequest: vi.fn(),
  refundPaidRevision: vi.fn(),
  paymentsEnabled: vi.fn(),
}))

vi.mock('../lib/authorize', () => ({ workspaceForRequest: mocks.workspaceForRequest }))
vi.mock('../lib/payments', () => ({ refundPaidRevision: mocks.refundPaidRevision }))
vi.mock('../lib/stripe', () => ({ paymentsEnabled: mocks.paymentsEnabled }))

const WORKSPACE_ID = '00000000-0000-4000-8000-000000000001'
const QUOTE_ID = '00000000-0000-4000-8000-000000000002'
const REVISION_ID = '00000000-0000-4000-8000-000000000003'

const refund = (revisionId: unknown = REVISION_ID) => {
  const api = new Hono()
  registerRefunds(api)
  return api.request(`/api/quotes/${QUOTE_ID}/refund`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ revisionId }),
  })
}

beforeEach(() => {
  vi.resetAllMocks()
  mocks.workspaceForRequest.mockResolvedValue({ workspace: { id: WORKSPACE_ID }, apiKey: 'key' })
  mocks.paymentsEnabled.mockReturnValue(true)
  mocks.refundPaidRevision.mockResolvedValue('refunded')
})

describe('POST /api/quotes/:id/refund', () => {
  it('refunds the named revision of the workspace’s quote', async () => {
    const response = await refund()

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ refunded: true })
    expect(mocks.refundPaidRevision).toHaveBeenCalledWith(WORKSPACE_ID, QUOTE_ID, REVISION_ID)
  })

  it('answers 401 without a key', async () => {
    mocks.workspaceForRequest.mockResolvedValue(null)

    expect((await refund()).status).toBe(401)
    expect(mocks.refundPaidRevision).not.toHaveBeenCalled()
  })

  it('answers 503 when the app takes no payments', async () => {
    mocks.paymentsEnabled.mockReturnValue(false)

    expect((await refund()).status).toBe(503)
    expect(mocks.refundPaidRevision).not.toHaveBeenCalled()
  })

  it('answers 400 without a revision', async () => {
    expect((await refund('not-an-id')).status).toBe(400)
    expect(mocks.refundPaidRevision).not.toHaveBeenCalled()
  })

  it.each([
    ['not_found', 404],
    ['not_paid', 409],
    ['already_refunded', 409],
    ['stripe_refused', 502],
  ])('answers %s with %i', async (failure, status) => {
    mocks.refundPaidRevision.mockResolvedValue(failure)

    const response = await refund()

    expect(response.status).toBe(status)
    expect(await response.json()).toMatchObject({ message: expect.any(String) })
  })
})
