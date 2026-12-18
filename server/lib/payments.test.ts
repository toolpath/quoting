import { afterEach, describe, expect, it, vi } from 'vitest'
import { IsNull } from 'typeorm'
import type { QuotePayment } from '../data/entities/quote-payment'
import { BRACKET, BRACKET_OFFER, PLATE, linesOf } from '../../src/pay/pay-fixtures'
import { removeOption, type CustomerAssembly } from '../../src/quotes/offer'
import type { PricedRevision } from './payments'

// Only payments' own functions run here; what the rest of the module calls out to is not loaded.
vi.mock('./workspace-logo', () => ({}))
vi.mock('./payment-notifications', () => ({}))
vi.mock('./part-estimates', () => ({}))
vi.mock('./part-pipeline', () => ({}))
vi.mock('./profiles', () => ({}))
vi.mock('./purchase-order-notifications', () => ({}))
vi.mock('./purchase-orders', () => ({}))
vi.mock('./quote-writes', () => ({}))
vi.mock('./templates', () => ({}))
vi.mock('../data/db', () => ({}))

// These cases reload the real configuration.
vi.setConfig({ testTimeout: 15_000 })

// config.ts reads process.env once at import, so each case stubs APP_URL and re-imports fresh.
const loadPaymentUrl = async (appUrl: string | undefined) => {
  vi.resetModules()
  vi.stubEnv('APP_URL', appUrl)
  return (await import('./payments')).paymentUrl
}

describe('paymentUrl', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('builds the link on the configured address', async () => {
    const paymentUrl = await loadPaymentUrl('https://quotes.example.com/')
    expect(paymentUrl('abc')).toBe('https://quotes.example.com/pay/abc')
  })

  it('keeps a base path', async () => {
    const paymentUrl = await loadPaymentUrl('https://example.com/quotes')
    expect(paymentUrl('abc')).toBe('https://example.com/quotes/pay/abc')
  })

  it('is null without APP_URL, rather than guessing an address', async () => {
    const paymentUrl = await loadPaymentUrl(undefined)
    expect(paymentUrl('abc')).toBeNull()
  })
})

/** A line as a payment kept it before assemblies: a part, in pieces. */
const LEGACY_LINE = { partId: 'p1', name: 'Bracket', quantity: 50, priceEach: 6.72, total: 336 }

/** That line as it is read now: the assembly of one the part became, under the part's id. */
const READ_LINE = {
  assemblyId: 'p1',
  name: 'Bracket',
  quantity: 50,
  priceEach: 6.72,
  total: 336,
  parts: [{ partId: 'p1', name: 'Bracket', count: 1, pieces: 50, priceEach: 6.72, total: 336 }],
}

const payment = {
  paidAt: new Date('2026-09-01T12:00:00Z'),
  createdAt: new Date('2026-09-01T11:59:00Z'),
  amount: 45752,
  currency: 'USD',
  lines: [LEGACY_LINE],
  charges: [{ name: 'Freight', quantity: 1, unitPrice: 121.52, total: 121.52 }],
  refundedAt: null,
} as unknown as QuotePayment

const refundedPayment = {
  ...payment,
  refundedAt: new Date('2026-09-02T09:00:00Z'),
} as QuotePayment

describe('toPaymentSummary', () => {
  it('reports the money in currency units, with the quantities the customer chose', async () => {
    const { toPaymentSummary } = await import('./payments')
    expect(toPaymentSummary(payment)).toEqual({
      paidAt: '2026-09-01T12:00:00.000Z',
      amount: 457.52,
      currency: 'USD',
      // Kept before assemblies, read as the assembly of one its part became, figures as charged.
      lines: [READ_LINE],
      charges: payment.charges,
      refundedAt: null,
    })
  })

  it('reads a line kept per assembly as it was kept', async () => {
    const { toPaymentSummary } = await import('./payments')
    const split = {
      assemblyId: 'fixture',
      name: 'Fixture',
      quantity: 3,
      priceEach: 50.01,
      total: 150.02,
      parts: [
        { partId: 'base', name: 'Base', count: 1, pieces: 3, priceEach: 30, total: 90 },
        { partId: 'pin', name: 'Pin', count: 4, pieces: 12, priceEach: 5.0017, total: 60.02 },
      ],
    }
    const lines = [READ_LINE, split]
    expect(toPaymentSummary({ ...payment, lines } as QuotePayment).lines).toEqual(lines)
  })

  it('says when the money went back', async () => {
    const { toPaymentSummary } = await import('./payments')
    expect(toPaymentSummary(refundedPayment).refundedAt).toBe('2026-09-02T09:00:00.000Z')
  })
})

describe('paidState', () => {
  it('is paid, with the receipt, while the money is kept', async () => {
    const { paidState } = await import('./payments')
    expect(paidState(payment)).toMatchObject({ status: 'paid', receipt: { amount: 457.52 } })
  })

  it('is refunded once the shop gives the money back, and still shows what was bought', async () => {
    const { paidState } = await import('./payments')
    expect(paidState(refundedPayment)).toMatchObject({
      status: 'refunded',
      receipt: { lines: [READ_LINE], charges: payment.charges },
    })
  })
})

describe('claimPaid', () => {
  const managerAffecting = (affected: number) => ({
    update: vi.fn().mockResolvedValue({ affected, raw: [], generatedMaps: [] }),
  })

  it('marks a session paid only while it is unpaid', async () => {
    const { claimPaid } = await import('./payments')
    const manager = managerAffecting(1)
    const now = new Date('2026-09-01T12:00:00Z')

    expect(await claimPaid(manager, 'payment-1', now)).toBe(true)
    expect(manager.update).toHaveBeenCalledWith(
      expect.anything(),
      { id: 'payment-1', paidAt: IsNull() },
      { paidAt: now },
    )
  })

  it('loses to the other report of the same session, which recorded it first', async () => {
    const { claimPaid } = await import('./payments')
    expect(await claimPaid(managerAffecting(0), 'payment-1', new Date())).toBe(false)
  })
})

const FREIGHT = { name: 'Freight', quantity: 1, unitPrice: 20, total: 20 }

/** A revision priced: the assemblies' lines, their parts' facts, and freight. */
const pricedOf = (...assemblies: Array<CustomerAssembly>): PricedRevision => ({
  currency: 'USD',
  lines: linesOf(...assemblies),
  charges: [FREIGHT],
  parts: new Map(
    assemblies.flatMap((assembly) =>
      assembly.parts.map((part) => [
        part.partId,
        { assemblyId: assembly.id, name: part.name, count: part.count, offer: part.offer },
      ]),
    ),
  ),
})

const PRICED = pricedOf(BRACKET, PLATE)
const PLATE_PICK = PRICED.lines[1]!.options[0]!.picks.plate!
/** The bracket at 50 · Rush ($650) and the plate's only option ($50). */
const SELECTION = { bracket: { quantityId: 'q4', deliveryId: 'd3' }, plate: PLATE_PICK }

describe('pricedOrder', () => {
  it('charges the chosen options, repriced on the server', async () => {
    const { pricedOrder } = await import('./payments')
    // A selection names options only: the total is what the server's prices add to, with freight.
    expect(pricedOrder(PRICED, SELECTION)).toMatchObject({
      total: 720,
      lines: [
        { name: 'bracket', quantity: 50, total: 650 },
        { name: 'plate', quantity: 5, total: 50 },
      ],
    })
  })

  it('prices nothing for a removed option, an unchosen part, or no selection', async () => {
    const { pricedOrder } = await import('./payments')
    const removed = pricedOf(
      {
        ...BRACKET,
        parts: [{ ...BRACKET.parts[0]!, offer: removeOption(BRACKET_OFFER, 'q4.d3') }],
      },
      PLATE,
    )

    expect(pricedOrder(removed, SELECTION)).toBeNull()
    expect(pricedOrder(PRICED, { plate: PLATE_PICK })).toBeNull()
    expect(pricedOrder(PRICED, null)).toBeNull()
  })

  it('prices nothing for an order that leaves out a part the quote makes', async () => {
    const { pricedOrder } = await import('./payments')
    // The plate is made, but no line offers it: choosing every line offered still orders no plate.
    const plateUnoffered = { ...PRICED, lines: linesOf(BRACKET) }
    const bracketOnly = { bracket: SELECTION.bracket }

    expect(pricedOrder(pricedOf(BRACKET), bracketOnly)).not.toBeNull()
    expect(pricedOrder(plateUnoffered, bracketOnly)).toBeNull()
  })
})

describe('stillPricedAsOrdered', () => {
  const ordered = async () => {
    const { pricedOrder } = await import('./payments')
    return { currency: 'USD', lines: pricedOrder(PRICED, SELECTION)!.lines }
  }

  it('holds while the same options still come to the amount ordered', async () => {
    const { stillPricedAsOrdered } = await import('./payments')

    expect(stillPricedAsOrdered(PRICED, await ordered(), 72000)).toBe(true)
    expect(stillPricedAsOrdered(PRICED, await ordered(), 71999)).toBe(false)
    expect(stillPricedAsOrdered({ ...PRICED, currency: 'EUR' }, await ordered(), 72000)).toBe(false)
  })

  it('`stillPricedAsOrdered` compares option keys as well as the amount', async () => {
    const { stillPricedAsOrdered } = await import('./payments')
    const order = await ordered()
    // The same money, but for 50 · Standard marked up to Rush's price: not the option ordered.
    const [bracket, plate] = order.lines
    const renamed = {
      ...bracket!,
      parts: [{ ...bracket!.parts[0]!, deliveryId: 'd2' }],
    }

    expect(stillPricedAsOrdered(PRICED, { ...order, lines: [renamed, plate!] }, 72000)).toBe(false)
  })

  it('never holds for an order kept before quote options, which names no option', async () => {
    const { stillPricedAsOrdered } = await import('./payments')
    const { lines } = await ordered()
    const unnamed = lines.map((line) => ({
      ...line,
      parts: line.parts.map(({ quantityId: _q, deliveryId: _d, delivery: _n, ...part }) => part),
    }))

    expect(stillPricedAsOrdered(PRICED, { currency: 'USD', lines: unnamed }, 72000)).toBe(false)
  })

  it('does not hold once a part is made at another count', async () => {
    const { stillPricedAsOrdered } = await import('./payments')
    const recounted = {
      ...PRICED,
      parts: new Map([...PRICED.parts].map(([id, facts]) => [id, { ...facts, count: 2 }])),
    }

    expect(stillPricedAsOrdered(recounted, await ordered(), 72000)).toBe(false)
  })
})
