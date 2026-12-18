import { describe, expect, it } from 'vitest'
import type { PaymentSummary, PurchaseOrderSummary } from '../api'
import { lockReason, stagesFor } from './quote-view'

const payment: PaymentSummary = {
  paidAt: '2026-09-01T12:00:00.000Z',
  amount: 457.52,
  currency: 'USD',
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
  charges: [],
  expedite: null,
  refundedAt: null,
}

const purchaseOrder: PurchaseOrderSummary = {
  filename: 'PO-1042.pdf',
  sizeBytes: 17,
  uploadedAt: '2026-09-01T12:00:00.000Z',
  currency: 'USD',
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
  charges: [],
  expedite: null,
  total: 336,
  confirmedAt: null,
}

describe('stagesFor', () => {
  it('has Quote, after the parts’ own stages, until the revision is paid', () => {
    expect(stagesFor({ payment: null, purchaseOrder: null }).map((stage) => stage.key)).toEqual([
      'quote',
    ])
  })

  it('adds Invoice once it is paid, ticked because paying wins the quote', () => {
    const stages = stagesFor({ payment, purchaseOrder: null })
    expect(stages.map((stage) => stage.key)).toEqual(['quote', 'invoice'])
    expect(stages[1]).toMatchObject({ to: '/invoice', completes: 'won' })
  })

  it('adds Purchase order once one arrives, ticked because confirming it wins the quote', () => {
    const stages = stagesFor({ payment: null, purchaseOrder })
    expect(stages.map((stage) => stage.key)).toEqual(['quote', 'purchase-order'])
    expect(stages[1]).toMatchObject({ to: '/purchase-order', completes: 'won' })
  })

  it('shows the invoice, not the purchase order, for a revision that was paid', () => {
    expect(stagesFor({ payment, purchaseOrder }).map((stage) => stage.key)).toEqual([
      'quote',
      'invoice',
    ])
  })
})

describe('lockReason', () => {
  it('says locked for a revision superseded without a payment', () => {
    expect(lockReason({ payment: null, purchaseOrder: null })).toBe('locked')
    expect(lockReason({ payment: null, purchaseOrder })).toBe('locked')
  })

  it('says paid, or refunded once the money went back', () => {
    expect(lockReason({ payment, purchaseOrder: null })).toBe('paid')
    expect(
      lockReason({
        payment: { ...payment, refundedAt: '2026-09-02T09:00:00.000Z' },
        purchaseOrder: null,
      }),
    ).toBe('refunded')
  })

  it('says confirmed for a revision ordered by a confirmed purchase order', () => {
    expect(
      lockReason({
        payment: null,
        purchaseOrder: { ...purchaseOrder, confirmedAt: '2026-09-02T09:00:00.000Z' },
      }),
    ).toBe('confirmed')
  })
})
