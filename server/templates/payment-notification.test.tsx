import { describe, expect, it } from 'vitest'
import { renderPaymentNotification, type PaymentNotice } from './payment-notification'

const notice: PaymentNotice = {
  reference: 'Q-42',
  customer: '<Acme & Sons>',
  amount: 457.52,
  currency: 'USD',
  paidAt: '2026-09-01T12:00:00.000Z',
  lines: [
    {
      assemblyId: 'p1',
      name: 'Bracket',
      quantity: 50,
      priceEach: 6.72,
      total: 336,
      parts: [{ partId: 'p1', name: 'Bracket', count: 1, pieces: 50, priceEach: 6.72, total: 336 }],
    },
  ],
  charges: [{ name: 'Freight', quantity: 1, unitPrice: 121.52, total: 121.52 }],
  expedite: null,
  invoiceUrl: 'https://quotes.example.com/quotes/q1/invoice?revision=2',
}

/** The option an order of options names of each part, with the note under it. */
const RUSH = {
  quantityId: 'q1',
  deliveryId: 'd3',
  delivery: { name: 'Rush', businessDays: 10 },
  note: 'Deburred <b>by hand</b>',
}

describe('renderPaymentNotification', () => {
  it('says who paid how much, for which quote', async () => {
    const email = await renderPaymentNotification(notice)
    expect(email.subject).toBe('<Acme & Sons> paid $457.52 for quote Q-42')
  })

  it('lists the quantities the customer chose, the charges and the total', async () => {
    const { text } = await renderPaymentNotification(notice)
    expect(text).toContain('50 × Bracket — $336.00')
    expect(text).toContain('Freight — $121.52')
    expect(text).toContain('Total $457.52')
  })

  it('lists an assembly split into parts with each part’s pieces beneath it', async () => {
    const { text } = await renderPaymentNotification({
      ...notice,
      lines: [
        {
          assemblyId: 'fixture',
          name: 'Fixture',
          quantity: 10,
          priceEach: 23.41,
          total: 234.1,
          parts: [
            { partId: 'base', name: 'Base', count: 1, pieces: 10, priceEach: 11.41, total: 114.1 },
            { partId: 'pin', name: 'Pin', count: 4, pieces: 40, priceEach: 3, total: 120 },
          ],
        },
      ],
    })
    expect(text).toContain('10 × Fixture — $234.10')
    expect(text).toContain('Base — 10 assy × 1 = 10 — $114.10')
    expect(text).toContain('Pin — 10 assy × 4 = 40 — $120.00')
  })

  it('lists a part alone as its own line, with nothing beneath it', async () => {
    const { text } = await renderPaymentNotification(notice)
    expect(text).not.toContain('assy')
  })

  it('lists the faster lead time the customer paid for', async () => {
    const { text } = await renderPaymentNotification({
      ...notice,
      expedite: { daysFaster: 5, markupPercent: 35, businessDays: 10, amount: 117.6 },
    })
    expect(text).toContain('Expedited to 10 business days (+35%) — $117.60')
  })

  it('escapes what the shop typed', async () => {
    const { html } = await renderPaymentNotification(notice)
    expect(html).toContain('&lt;Acme &amp; Sons&gt;')
    expect(html).not.toContain('<Acme')
  })

  it('links to the invoice when the app knows its address', async () => {
    const { html } = await renderPaymentNotification(notice)
    expect(html).toContain('href="https://quotes.example.com/quotes/q1/invoice?revision=2"')
  })

  it('leaves the link out when it does not', async () => {
    const { html } = await renderPaymentNotification({ ...notice, invoiceUrl: null })
    expect(html).not.toContain('Open the invoice')
  })

  it('names the customer alone when the quote has no reference', async () => {
    const { subject } = await renderPaymentNotification({ ...notice, reference: null })
    expect(subject).toBe('<Acme & Sons> paid $457.52')
  })

  it('lists an order of options as item, delivery, quantity and total, with no price per piece', async () => {
    const { text } = await renderPaymentNotification({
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
