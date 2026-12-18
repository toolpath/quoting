import { describe, expect, it } from 'vitest'
import {
  renderPurchaseOrderNotification,
  type PurchaseOrderNotice,
} from './purchase-order-notification'

const notice: PurchaseOrderNotice = {
  reference: 'Q-42',
  customer: '<Acme & Sons>',
  filename: 'PO-1042.pdf',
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
  charges: [{ name: 'Freight', quantity: 1, unitPrice: 12.5, total: 12.5 }],
  expedite: null,
  total: 62.5,
  quoteUrl: 'https://quotes.example.com/quotes/q1/quote?revision=2',
}

/** The option an order of options names of each part, with the note under it. */
const RUSH = {
  quantityId: 'q1',
  deliveryId: 'd3',
  delivery: { name: 'Rush', businessDays: 10 },
  note: 'Deburred <b>by hand</b>',
}

describe('renderPurchaseOrderNotification', () => {
  it('says who sent a purchase order, for which quote', async () => {
    const email = await renderPurchaseOrderNotification(notice)
    expect(email.subject).toBe('<Acme & Sons> sent a purchase order for quote Q-42')
  })

  it('names the file and says what to do with it', async () => {
    const { text } = await renderPurchaseOrderNotification(notice)
    expect(text).toContain('PO-1042.pdf')
    expect(text).toContain('confirm the order')
    // A purchase order is not a payment: the business is never told it was paid.
    expect(text).not.toMatch(/\bpaid\b/i)
  })

  it('lists the quantity the customer chose of each part, the charges, and the total', async () => {
    const { text } = await renderPurchaseOrderNotification(notice)
    expect(text).toContain('10 × Bracket — $50.00')
    expect(text).toContain('Freight — $12.50')
    expect(text).toContain('Total $62.50')
  })

  it('lists the faster lead time the customer took, and what it added', async () => {
    const { text } = await renderPurchaseOrderNotification({
      ...notice,
      expedite: { daysFaster: 3, markupPercent: 20, businessDays: 12, amount: 10 },
      total: 72.5,
    })
    expect(text).toContain('Expedited to 12 business days (+20%) — $10.00')
    expect(text).toContain('Total $72.50')
  })

  it('escapes what the shop typed', async () => {
    const { html } = await renderPurchaseOrderNotification(notice)
    expect(html).toContain('&lt;Acme &amp; Sons&gt;')
    expect(html).not.toContain('<Acme')
  })

  it('links to the quote when the app knows its address', async () => {
    const { html } = await renderPurchaseOrderNotification(notice)
    expect(html).toContain('href="https://quotes.example.com/quotes/q1/quote?revision=2"')
  })

  it('leaves the link out when it does not', async () => {
    const { html } = await renderPurchaseOrderNotification({ ...notice, quoteUrl: null })
    expect(html).not.toContain('Open the quote')
  })

  it('names the customer alone when the quote has no reference', async () => {
    const { subject } = await renderPurchaseOrderNotification({ ...notice, reference: null })
    expect(subject).toBe('<Acme & Sons> sent a purchase order')
  })

  it('lists an order of options as item, delivery, quantity and total, with no price per piece', async () => {
    const { text } = await renderPurchaseOrderNotification({
      ...notice,
      lines: [
        {
          assemblyId: 'jig',
          name: 'Jig',
          quantity: 5,
          priceEach: 60,
          total: 300,
          parts: [
            {
              partId: 'body',
              name: 'Body',
              count: 1,
              pieces: 5,
              priceEach: 40,
              total: 200,
              ...RUSH,
            },
            {
              partId: 'stud',
              name: 'Stud',
              count: 4,
              pieces: 20,
              priceEach: 5,
              total: 100,
              ...RUSH,
            },
          ],
        },
      ],
    })
    expect(text).toContain('Jig — Rush · 10 business days — 5 — $300.00')
    // An assembly's parts beneath it, at their pieces and amount.
    expect(text).toContain('Stud — 20 — $100.00')
    expect(text).toContain('Deburred <b>by hand</b>')
    expect(text).not.toContain('$60.00')
    expect(text).not.toContain('$5.00')
  })
})
