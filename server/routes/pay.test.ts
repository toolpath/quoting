import { Hono } from 'hono'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { MAX_PURCHASE_ORDER_BYTES } from '../../src/pay/purchase-order'
import { registerPay } from './pay'

const mocks = vi.hoisted(() => ({
  purchaseOrderRefusal: vi.fn(),
  uploadPurchaseOrder: vi.fn(),
  payQuotePdf: vi.fn(),
  startCheckout: vi.fn(),
}))

vi.mock('../lib/payments', () => ({
  looksLikePayToken: (value: string) => /^[A-Za-z0-9_-]{32}$/.test(value),
  purchaseOrderRefusal: mocks.purchaseOrderRefusal,
  uploadPurchaseOrder: mocks.uploadPurchaseOrder,
  payableQuote: vi.fn(),
  payLogo: vi.fn(),
  startCheckout: mocks.startCheckout,
  completeCheckout: vi.fn(),
  recordPaidSession: vi.fn(),
}))
vi.mock('../lib/pay-pdf', () => ({ payQuotePdf: mocks.payQuotePdf }))
vi.mock('../lib/stripe', () => ({ constructWebhookEvent: vi.fn(), installedPayments: () => null }))

const TOKEN = 'a'.repeat(32)
const SUMMARY = {
  filename: 'PO-1042.pdf',
  sizeBytes: 17,
  uploadedAt: '2026-10-01T12:00:00.000Z',
}

const pdfFile = (content: BlobPart = '%PDF-1.7 an order', name = 'PO-1042.pdf') =>
  new File([content], name, { type: 'application/pdf' })

const post = (token: string, init: RequestInit & { duplex?: 'half' }) => {
  const api = new Hono()
  registerPay(api)
  return api.request(`/api/pay/${token}/purchase-order`, { method: 'POST', ...init })
}

/** The option chosen of each part made, as the page sends it. */
const PICKS = { 'part-1': { quantityId: 'q1', deliveryId: 'd2' } }
/** The same, as the upload's form field carries it. */
const SELECTION = JSON.stringify(PICKS)
/** What a page open at the deploy still sends: a quantity for each assembly (C-7). */
const QUANTITY_KEYED = { 'part-1': 10 }

const upload = (
  file: File | string | null,
  token = TOKEN,
  headers?: Record<string, string>,
  selection: string = SELECTION,
) => {
  const form = new FormData()
  if (file !== null) {
    form.set('file', file)
  }
  form.set('selection', selection)
  return post(token, { body: form, ...(headers === undefined ? {} : { headers }) })
}

/** A body that would be read, counting how much of it was. */
const countedBody = (chunk: Uint8Array, chunks: number) => {
  const sent = { chunks: 0 }
  const body = new ReadableStream<Uint8Array>(
    {
      pull: (controller) => {
        if (sent.chunks === chunks) {
          controller.close()
          return
        }
        sent.chunks += 1
        controller.enqueue(chunk)
      },
    },
    // Nothing queued ahead: a chunk is produced only when somebody reads one.
    { highWaterMark: 0 },
  )
  return { body, sent }
}

beforeEach(() => {
  vi.resetAllMocks()
  mocks.purchaseOrderRefusal.mockResolvedValue(null)
  mocks.uploadPurchaseOrder.mockResolvedValue(SUMMARY)
})

describe('GET /api/pay/:token/pdf', () => {
  const get = (token: string) => {
    const api = new Hono()
    registerPay(api)
    return api.request(`/api/pay/${token}/pdf`)
  }

  it('sends the quote as a download with fixed headers', async () => {
    mocks.payQuotePdf.mockResolvedValue({
      filename: 'Q-1042.pdf',
      bytes: new TextEncoder().encode('%PDF-1.7 a quote'),
    })

    const response = await get(TOKEN)

    expect(response.status).toBe(200)
    expect(mocks.payQuotePdf).toHaveBeenCalledWith(TOKEN)
    expect(response.headers.get('content-type')).toBe('application/pdf')
    expect(response.headers.get('content-disposition')).toBe('attachment; filename="Q-1042.pdf"')
    expect(response.headers.get('x-content-type-options')).toBe('nosniff')
    expect(response.headers.get('cache-control')).toBe('private, no-store')
    expect(await response.text()).toBe('%PDF-1.7 a quote')
  })

  it('answers 404 to a link that is not shaped like one, without drawing anything', async () => {
    expect((await get('nope')).status).toBe(404)
    expect(mocks.payQuotePdf).not.toHaveBeenCalled()
  })

  it('answers 404 to a link that names no quote', async () => {
    mocks.payQuotePdf.mockResolvedValue('not_found')

    expect((await get(TOKEN)).status).toBe(404)
  })

  it('answers 409 while a part is not signed off', async () => {
    mocks.payQuotePdf.mockResolvedValue('not_ready')

    const response = await get(TOKEN)

    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({ error: 'quote_not_ready' })
  })
})

describe('POST /api/pay/:token/checkout', () => {
  const checkout = (choice: unknown) => {
    const api = new Hono()
    registerPay(api)
    return api.request(`/api/pay/${TOKEN}/checkout`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(choice),
    })
  }

  it('pays with `{ quantityId, deliveryId }` per part, and refuses a removed option or a quantity-keyed body', async () => {
    mocks.startCheckout.mockResolvedValue({ clientSecret: 'cs', amount: 60, currency: 'USD' })

    // A total sent along is never passed on: the offer prices the options.
    const paid = await checkout({ selection: PICKS, total: 1 })

    expect(paid.status).toBe(200)
    expect(mocks.startCheckout).toHaveBeenLastCalledWith(TOKEN, PICKS, expect.any(String))

    // An option the shop removed is still an option by its shape: the offer refuses it.
    mocks.startCheckout.mockResolvedValue({ failure: 'incomplete' })
    const removed = await checkout({
      selection: { 'part-1': { quantityId: 'q9', deliveryId: 'd2' } },
    })

    expect(removed.status).toBe(400)
    expect(await removed.json()).toMatchObject({ error: 'incomplete_selection' })

    // A quantity-keyed body names no option at all: it reaches the offer as no selection.
    const stale = await checkout({ selection: QUANTITY_KEYED, expedite: 3 })

    expect(stale.status).toBe(400)
    expect(await stale.json()).toMatchObject({ error: 'incomplete_selection' })
    expect(mocks.startCheckout).toHaveBeenLastCalledWith(TOKEN, null, expect.any(String))
  })

  it.each([
    ['no selection', {}],
    ['an option without its delivery', { selection: { 'part-1': { quantityId: 'q1' } } }],
    ['a selection that is not an object', { selection: 'q1.d2' }],
  ])('passes %s on as none, for the offer to refuse', async (_, body) => {
    mocks.startCheckout.mockResolvedValue({ failure: 'incomplete' })

    expect((await checkout(body)).status).toBe(400)
    expect(mocks.startCheckout).toHaveBeenCalledWith(TOKEN, null, expect.any(String))
  })
})

describe('POST /api/pay/:token/purchase-order', () => {
  it('takes a PDF for the revision the token names', async () => {
    const response = await upload(pdfFile())

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ purchaseOrder: SUMMARY })
    const [token, file, selection] = mocks.uploadPurchaseOrder.mock.calls[0] as [
      string,
      { filename: string; bytes: Uint8Array },
      unknown,
    ]
    expect(token).toBe(TOKEN)
    expect(file.filename).toBe('PO-1042.pdf')
    expect(new TextDecoder().decode(file.bytes)).toBe('%PDF-1.7 an order')
    expect(selection).toEqual(PICKS)
  })

  it.each([
    [
      'a quantity for each assembly, as a page open at the deploy sends',
      JSON.stringify(QUANTITY_KEYED),
    ],
    ['choices that are not JSON', '{not json'],
    ['an option without its delivery', JSON.stringify({ 'part-1': { quantityId: 'q1' } })],
  ])('sends %s on as none, for the offer to refuse', async (_, selection) => {
    await upload(pdfFile(), TOKEN, undefined, selection)

    expect(mocks.uploadPurchaseOrder.mock.calls[0]![2]).toBeNull()
  })

  it('reads only the option of each part, whatever else is sent with it', async () => {
    const padded = { 'part-1': { ...PICKS['part-1'], total: 1, markupPercent: -100 } }

    await upload(pdfFile(), TOKEN, undefined, JSON.stringify(padded))

    expect(mocks.uploadPurchaseOrder.mock.calls[0]![2]).toEqual(PICKS)
  })

  it('answers 400 when a part has no option chosen, or one no longer offered', async () => {
    mocks.uploadPurchaseOrder.mockResolvedValue({ failure: 'incomplete' })

    const response = await upload(pdfFile())

    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ error: 'incomplete_selection' })
  })

  it('answers 404 to a link that is not shaped like one, without asking the database', async () => {
    const response = await upload(pdfFile(), 'nope')

    expect(response.status).toBe(404)
    expect(mocks.purchaseOrderRefusal).not.toHaveBeenCalled()
    expect(mocks.uploadPurchaseOrder).not.toHaveBeenCalled()
  })

  it('answers 404 to a link that names no quote', async () => {
    mocks.purchaseOrderRefusal.mockResolvedValue({ failure: 'not_found' })

    expect((await upload(pdfFile())).status).toBe(404)
    expect(mocks.uploadPurchaseOrder).not.toHaveBeenCalled()
  })

  it('turns a link that takes no purchase order away before reading any of the body', async () => {
    mocks.purchaseOrderRefusal.mockResolvedValue({ failure: 'not_found' })
    const { body, sent } = countedBody(new Uint8Array(1024 * 1024), 20)

    const response = await post(TOKEN, {
      body,
      duplex: 'half',
      headers: { 'content-type': 'multipart/form-data; boundary=x' },
    })

    expect(response.status).toBe(404)
    expect(sent.chunks).toBe(0)
  })

  it('stops reading a body with no declared length once it passes the limit', async () => {
    const { body, sent } = countedBody(new Uint8Array(1024 * 1024), 50)

    const response = await post(TOKEN, {
      body,
      duplex: 'half',
      headers: { 'content-type': 'multipart/form-data; boundary=x' },
    })

    expect(response.status).toBe(413)
    expect(await response.json()).toMatchObject({ error: 'file_too_large' })
    expect(sent.chunks).toBeLessThan(15)
    expect(mocks.uploadPurchaseOrder).not.toHaveBeenCalled()
  })

  it('answers 400 to a body that is not a form at all', async () => {
    const response = await post(TOKEN, {
      body: 'not multipart',
      headers: { 'content-type': 'multipart/form-data; boundary=x' },
    })

    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ error: 'invalid_purchase_order' })
  })

  it.each([
    ['no file', null],
    ['a field that is not a file', 'just text'],
    ['an empty file', pdfFile('')],
  ])('answers 400 to %s', async (_, file) => {
    const response = await upload(file)

    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ error: 'invalid_purchase_order' })
    expect(mocks.uploadPurchaseOrder).not.toHaveBeenCalled()
  })

  it('judges the file by its own bytes, not by the type its sender claims', async () => {
    const response = await upload(pdfFile('<!doctype html><script>alert(1)</script>'))

    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ error: 'invalid_purchase_order' })
    expect(mocks.uploadPurchaseOrder).not.toHaveBeenCalled()
  })

  it('answers 413 to a file over the limit', async () => {
    const tooLarge = new Uint8Array(MAX_PURCHASE_ORDER_BYTES + 1)
    tooLarge.set(new TextEncoder().encode('%PDF-'))

    const response = await upload(pdfFile(tooLarge))

    expect(response.status).toBe(413)
    expect(await response.json()).toMatchObject({ error: 'file_too_large' })
    expect(mocks.uploadPurchaseOrder).not.toHaveBeenCalled()
  })

  it('refuses a body that declares itself too large before reading it, as JSON', async () => {
    const response = await upload(pdfFile(), TOKEN, {
      'content-length': String(MAX_PURCHASE_ORDER_BYTES * 10),
    })

    expect(response.status).toBe(413)
    expect(await response.json()).toMatchObject({
      error: 'file_too_large',
      message: expect.any(String),
    })
    expect(mocks.uploadPurchaseOrder).not.toHaveBeenCalled()
  })

  it('answers 409, with where the quote stands, when it takes no purchase order', async () => {
    mocks.purchaseOrderRefusal.mockResolvedValue({
      failure: 'not_accepted',
      state: { status: 'payable' },
    })

    const response = await upload(pdfFile())

    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({
      error: 'purchase_order_not_accepted',
      state: { status: 'payable' },
    })
  })

  it('answers 409 when the revision already has one', async () => {
    mocks.purchaseOrderRefusal.mockResolvedValue({ failure: 'already_uploaded' })

    const response = await upload(pdfFile())

    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({ error: 'purchase_order_exists' })
    expect(mocks.uploadPurchaseOrder).not.toHaveBeenCalled()
  })

  it('answers 409 to the upload that lost a race for the revision', async () => {
    mocks.uploadPurchaseOrder.mockResolvedValue({ failure: 'already_uploaded' })

    const response = await upload(pdfFile())

    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({ error: 'purchase_order_exists' })
  })
})
