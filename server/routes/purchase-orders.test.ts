import { Hono } from 'hono'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { registerPurchaseOrders } from './purchase-orders'

const mocks = vi.hoisted(() => ({
  workspaceForRequest: vi.fn(),
  readPurchaseOrder: vi.fn(),
  removePurchaseOrder: vi.fn(),
  confirmPurchaseOrder: vi.fn(),
}))

vi.mock('../lib/authorize', () => ({ workspaceForRequest: mocks.workspaceForRequest }))
vi.mock('../lib/purchase-orders', () => ({
  PURCHASE_ORDER_CONTENT_TYPE: 'application/pdf',
  readPurchaseOrder: mocks.readPurchaseOrder,
  removePurchaseOrder: mocks.removePurchaseOrder,
}))
vi.mock('../lib/payments', () => ({ confirmPurchaseOrder: mocks.confirmPurchaseOrder }))

const WORKSPACE_ID = '00000000-0000-4000-8000-000000000001'
const QUOTE_ID = '00000000-0000-4000-8000-000000000002'
const REVISION_ID = '00000000-0000-4000-8000-000000000003'
const PDF = new TextEncoder().encode('%PDF-1.7 an order')

const SUMMARY = {
  filename: 'PO-1042.pdf',
  sizeBytes: 17,
  uploadedAt: '2026-10-01T12:00:00.000Z',
  currency: 'USD',
  lines: [
    {
      assemblyId: 'part-1',
      name: 'Bracket',
      quantity: 10,
      priceEach: 5,
      total: 50,
      parts: [{ partId: 'part-1', name: 'Bracket', count: 1, pieces: 10, priceEach: 5, total: 50 }],
    },
  ],
  charges: [],
  total: 50,
  confirmedAt: '2026-10-02T12:00:00.000Z',
}

const call = (
  method: 'GET' | 'DELETE' | 'POST',
  revisionId: string | null = REVISION_ID,
  path = '',
) => {
  const api = new Hono()
  registerPurchaseOrders(api)
  const query = revisionId === null ? '' : `?revisionId=${revisionId}`
  return api.request(`/api/quotes/${QUOTE_ID}/purchase-order${path}${query}`, { method })
}

const confirm = (revisionId: string | null = REVISION_ID) => call('POST', revisionId, '/confirm')

beforeEach(() => {
  vi.resetAllMocks()
  mocks.workspaceForRequest.mockResolvedValue({ workspace: { id: WORKSPACE_ID }, apiKey: 'key' })
  mocks.readPurchaseOrder.mockResolvedValue(PDF)
  mocks.removePurchaseOrder.mockResolvedValue('removed')
  mocks.confirmPurchaseOrder.mockResolvedValue(SUMMARY)
})

describe('GET /api/quotes/:id/purchase-order', () => {
  it('serves the named revision’s PDF as a download, with nothing taken from the file', async () => {
    const response = await call('GET')

    expect(response.status).toBe(200)
    expect(mocks.readPurchaseOrder).toHaveBeenCalledWith(WORKSPACE_ID, QUOTE_ID, REVISION_ID)
    expect(response.headers.get('content-type')).toBe('application/pdf')
    expect(response.headers.get('content-disposition')).toBe(
      'attachment; filename="purchase-order.pdf"',
    )
    expect(response.headers.get('x-content-type-options')).toBe('nosniff')
    expect(response.headers.get('cache-control')).toBe('private, no-store')
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(PDF)
  })

  it('answers 401 without a key', async () => {
    mocks.workspaceForRequest.mockResolvedValue(null)

    expect((await call('GET')).status).toBe(401)
    expect(mocks.readPurchaseOrder).not.toHaveBeenCalled()
  })

  it.each([['no revision', null] as const, ['a revision that is not an id', 'not-an-id'] as const])(
    'answers 400 with %s',
    async (_, revisionId) => {
      expect((await call('GET', revisionId)).status).toBe(400)
      expect(mocks.readPurchaseOrder).not.toHaveBeenCalled()
    },
  )

  it('answers 404 where there is none — or it is another workspace’s', async () => {
    mocks.readPurchaseOrder.mockResolvedValue(null)

    const response = await call('GET')

    expect(response.status).toBe(404)
    expect(await response.json()).toMatchObject({ error: 'not_found' })
  })
})

describe('DELETE /api/quotes/:id/purchase-order', () => {
  it('removes the named revision’s purchase order', async () => {
    const response = await call('DELETE')

    expect(response.status).toBe(204)
    expect(mocks.removePurchaseOrder).toHaveBeenCalledWith(WORKSPACE_ID, QUOTE_ID, REVISION_ID)
  })

  it('answers 401 without a key', async () => {
    mocks.workspaceForRequest.mockResolvedValue(null)

    expect((await call('DELETE')).status).toBe(401)
    expect(mocks.removePurchaseOrder).not.toHaveBeenCalled()
  })

  it('answers 400 without a revision', async () => {
    expect((await call('DELETE', null)).status).toBe(400)
    expect(mocks.removePurchaseOrder).not.toHaveBeenCalled()
  })

  it('answers 404 where there is none', async () => {
    mocks.removePurchaseOrder.mockResolvedValue('not_found')

    expect((await call('DELETE')).status).toBe(404)
  })

  it('answers 409 to a confirmed purchase order, which stays', async () => {
    mocks.removePurchaseOrder.mockResolvedValue('confirmed')

    const response = await call('DELETE')

    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({ error: 'purchase_order_confirmed' })
  })
})

describe('POST /api/quotes/:id/purchase-order/confirm', () => {
  it('confirms the named revision’s purchase order', async () => {
    const response = await confirm()

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ purchaseOrder: SUMMARY })
    expect(mocks.confirmPurchaseOrder).toHaveBeenCalledWith(WORKSPACE_ID, QUOTE_ID, REVISION_ID)
  })

  it('answers 401 without a key', async () => {
    mocks.workspaceForRequest.mockResolvedValue(null)

    expect((await confirm()).status).toBe(401)
    expect(mocks.confirmPurchaseOrder).not.toHaveBeenCalled()
  })

  it('answers 400 without a revision', async () => {
    expect((await confirm(null)).status).toBe(400)
    expect(mocks.confirmPurchaseOrder).not.toHaveBeenCalled()
  })

  it('answers 404 where there is none', async () => {
    mocks.confirmPurchaseOrder.mockResolvedValue('not_found')

    expect((await confirm()).status).toBe(404)
  })

  it.each([
    ['superseded', 'superseded_revision'],
    ['ordered', 'revision_ordered'],
    ['closed', 'quote_closed'],
    ['not_priced', 'not_priced'],
    ['changed', 'purchase_order_changed'],
  ])('answers 409 when the revision is %s', async (failure, error) => {
    mocks.confirmPurchaseOrder.mockResolvedValue(failure)

    const response = await confirm()

    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({ error })
  })
})
