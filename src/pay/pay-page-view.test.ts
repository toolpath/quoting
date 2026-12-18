import { describe, expect, it } from 'vitest'
import type { PayableQuote, PaymentReceipt, PayState, PurchaseOrderSummary } from '../api'
import { changeOption, optionKey, withNote } from '../quotes/offer'
import { defaultPickerSelection, lineKeyOf, noteLinesOf } from './options-picker-model'
import { BRACKET, BRACKET_OFFER, FIXTURE, PLATE, linesOf } from './pay-fixtures'
import { keptSelection, orderSelection, payPageView, unchosenHint } from './pay-page-view'

/** A bracket with four options to choose from, and a plate with one. */
const LINES = linesOf(BRACKET, PLATE)
const bracketLine = LINES[0]!
/** The bracket at 10 · Standard: $100. */
const TEN_STANDARD = bracketLine.options[0]!
const freight = { name: 'Freight', quantity: 1, unitPrice: 20, total: 20 }
const ORDERED_LINE = {
  assemblyId: 'bracket',
  name: 'Bracket',
  quantity: 10,
  priceEach: 80,
  total: 800,
  parts: [{ partId: 'bracket', name: 'Bracket', count: 1, pieces: 10, priceEach: 80, total: 800 }],
}

const receipt: PaymentReceipt = {
  paidAt: '2026-10-01T12:00:00.000Z',
  amount: 820,
  currency: 'USD',
  lines: [ORDERED_LINE],
  charges: [freight],
  expedite: null,
}

const purchaseOrder = (confirmedAt: string | null = null): PurchaseOrderSummary => ({
  filename: 'PO-1042.pdf',
  sizeBytes: 17,
  uploadedAt: '2026-10-01T09:00:00.000Z',
  currency: 'EUR',
  lines: [ORDERED_LINE],
  charges: [freight],
  expedite: null,
  total: 820,
  confirmedAt,
})

const CARD = { card: true, purchaseOrder: false }
const PURCHASE_ORDER = { card: false, purchaseOrder: true }
const BOTH = { card: true, purchaseOrder: true }
const NEITHER = { card: false, purchaseOrder: false }

const quote = (
  state: PayState,
  overrides: Partial<PayableQuote> = {},
): Parameters<typeof payPageView>[0] => ({
  state,
  currency: 'USD',
  lines: LINES,
  charges: [freight],
  purchaseOrder: null,
  ways: state.status === 'payable' ? CARD : NEITHER,
  ...overrides,
})

const UNCHOSEN = {}
const CHOSEN = { [lineKeyOf(bracketLine)]: TEN_STANDARD.key }
/** What the server is sent for it: the bracket's pick, and the plate's only option. */
const SENT = {
  bracket: { quantityId: 'q1', deliveryId: 'd2' },
  plate: LINES[1]!.options[0]!.picks.plate,
}

describe('payPageView', () => {
  describe('a quote past its expiry date', () => {
    it('offers no way to pay or order, and no copy of the expired offer', () => {
      const view = payPageView(
        quote({ status: 'expired', expiresAt: '2026-10-10T00:00:00.000Z' }),
        CHOSEN,
      )
      expect(view.footer).toEqual({ kind: 'none' })
      expect(view.canChoose).toBe(false)
      expect(view.showDownloadPdf).toBe(false)
    })
  })

  describe('a quote open to pay', () => {
    it('asks for a choice on every line before Pay, preselects a one-option line, and totals "—" until then', () => {
      // The plate's one option is chosen already: only the bracket is asked for.
      expect(payPageView(quote({ status: 'payable' }), UNCHOSEN)).toEqual({
        order: null,
        canChoose: true,
        showDownloadPdf: true,
        total: null,
        footer: {
          kind: 'order',
          card: true,
          purchaseOrder: false,
          total: null,
          selection: null,
          hint: 'Choose an option for 1 more item',
        },
      })
    })

    it('totals the options chosen plus the charges, and sends every part’s pick', () => {
      const view = payPageView(quote({ status: 'payable' }), CHOSEN)

      // $100 of brackets, $50 of plates, $20 of freight.
      expect(view.total).toEqual({ amount: 170, currency: 'USD' })
      expect(view.footer).toEqual({
        kind: 'order',
        card: true,
        purchaseOrder: false,
        total: 170,
        selection: SENT,
        hint: null,
      })
    })

    it('counts every line still to choose, an assembly as one', () => {
      const view = payPageView(
        quote({ status: 'payable' }, { lines: linesOf(BRACKET, PLATE, FIXTURE) }),
        UNCHOSEN,
      )

      expect(view.footer).toMatchObject({ hint: 'Choose an option for 2 more items', total: null })
    })

    it('offers a purchase order beside the card where the shop takes both', () => {
      const view = payPageView(quote({ status: 'payable' }, { ways: BOTH }), CHOSEN)

      expect(view.footer).toMatchObject({ kind: 'order', card: true, purchaseOrder: true })
    })
  })

  describe('a paid quote', () => {
    it('shows what was paid for, at the figures charged, and no PDF of today’s prices', () => {
      expect(payPageView(quote({ status: 'paid', receipt }), UNCHOSEN)).toEqual({
        order: receipt,
        canChoose: false,
        showDownloadPdf: false,
        total: { amount: 820, currency: 'USD' },
        footer: { kind: 'paid', paidAt: receipt.paidAt },
      })
    })

    it('says refunded once the shop gave the money back', () => {
      const view = payPageView(quote({ status: 'refunded', receipt }), UNCHOSEN)

      expect(view.footer).toEqual({ kind: 'refunded' })
      expect(view.order).toBe(receipt)
      expect(view.showDownloadPdf).toBe(false)
    })
  })

  describe('a quote taking a purchase order', () => {
    const taking = (overrides: Partial<PayableQuote> = {}) =>
      quote({ status: 'unavailable' }, { ways: PURCHASE_ORDER, ...overrides })

    it('offers the options, and has nothing to send until every line has one', () => {
      const view = payPageView(taking(), UNCHOSEN)

      expect(view).toMatchObject({ canChoose: true, showDownloadPdf: true, total: null })
      expect(view.footer).toMatchObject({ kind: 'order', card: false, selection: null })
    })

    it('sends the choice once it is complete', () => {
      expect(payPageView(taking(), CHOSEN).footer).toEqual({
        kind: 'order',
        card: false,
        purchaseOrder: true,
        total: 170,
        selection: SENT,
        hint: null,
      })
    })

    it('offers nothing where the shop takes neither a card nor a purchase order', () => {
      const view = payPageView(quote({ status: 'unavailable' }), CHOSEN)

      expect(view.footer).toEqual({ kind: 'none' })
      expect(view.canChoose).toBe(false)
    })

    it.each([
      ['received', null, { kind: 'order-received', uploadedAt: '2026-10-01T09:00:00.000Z' }],
      [
        'confirmed',
        '2026-10-02T09:00:00.000Z',
        { kind: 'order-confirmed', confirmedAt: '2026-10-02T09:00:00.000Z' },
      ],
    ] as const)(
      'once %s, shows the order at its kept figures and no PDF of today’s prices',
      (_, confirmedAt, footer) => {
        const order = purchaseOrder(confirmedAt)
        const view = payPageView(
          quote({ status: 'unavailable' }, { purchaseOrder: order }),
          UNCHOSEN,
        )

        expect(view).toEqual({
          order,
          canChoose: false,
          showDownloadPdf: false,
          // In the order's own currency, not the quote's.
          total: { amount: 820, currency: 'EUR' },
          footer,
        })
      },
    )
  })

  describe('a quote that cannot be ordered', () => {
    it.each([['superseded'], ['closed']] as const)(
      'when %s, offers nothing to do and ignores any purchase order',
      (status) => {
        const view = payPageView(quote({ status }, { purchaseOrder: purchaseOrder() }), CHOSEN)

        expect(view).toMatchObject({ order: null, canChoose: false, showDownloadPdf: true })
        expect(view.footer).toEqual({ kind: 'none' })
      },
    )

    it('draws no PDF while a part is being reworked', () => {
      const view = payPageView(quote({ status: 'not_ready' }), CHOSEN)

      expect(view.showDownloadPdf).toBe(false)
      expect(view.footer).toEqual({ kind: 'none' })
    })
  })
})

describe('unchosenHint', () => {
  it('says how many items still need an option, and nothing once none does', () => {
    expect(unchosenHint(3)).toBe('Choose an option for 3 more items')
    expect(unchosenHint(1)).toBe('Choose an option for 1 more item')
    expect(unchosenHint(0)).toBeNull()
  })
})

describe('keptSelection', () => {
  it('drops a pick of an option the shop has since removed, so the line is asked again', () => {
    const stale = { [lineKeyOf(bracketLine)]: 'q9.d2', [lineKeyOf(LINES[1]!)]: 'q1.d1' }

    expect(keptSelection(LINES, { ...CHOSEN })).toEqual(CHOSEN)
    expect(keptSelection(LINES, stale)).toEqual({})
  })
})

describe('defaultPickerSelection', () => {
  it('selects the top-left offered grid cell and the first list option', () => {
    const all = linesOf(BRACKET, PLATE, FIXTURE)
    const bracket = all[0]!
    const plate = all[1]!
    const fixture = all[2]!
    const grid = { ...bracket, options: bracket.options.slice(1).reverse() }
    const lines = [grid, plate, fixture]
    const defaults = defaultPickerSelection(lines)

    expect(defaults).toEqual({
      [lineKeyOf(grid)]: bracket.options[1]!.key,
      [lineKeyOf(fixture)]: fixture.options[0]!.key,
    })
    expect(orderSelection(lines, defaults)).toEqual({
      ...bracket.options[1]!.picks,
      ...plate.options[0]!.picks,
      ...fixture.options[0]!.picks,
    })
  })

  it('uses the same delivery column order for parts within an assembly', () => {
    const all = linesOf(BRACKET, PLATE, FIXTURE)
    const bracket = all[0]!
    const fixture = all[2]!
    const standard = bracket.options[0]!
    const rush = bracket.options[1]!
    const larger = bracket.options.slice(2)
    const first = { ...bracket, options: [rush, standard, ...larger] }
    const second = { ...bracket, id: 'second' }
    const assembly = { ...fixture, options: [], rows: [first, second] }

    expect(defaultPickerSelection([assembly])).toEqual({
      [lineKeyOf(first)]: rush.key,
      [lineKeyOf(second)]: rush.key,
    })
  })
})

describe('what the customer is shown', () => {
  it('shows the customer no savings, cost lines, price per piece or Not machined', () => {
    const shown = JSON.stringify(linesOf(BRACKET, PLATE, FIXTURE))

    expect(shown).not.toMatch(/priceEach|discount|markup|saving|costs|nre|machin/i)
  })

  it('shows a note under its option', () => {
    const noted = changeOption(BRACKET_OFFER, optionKey(SENT.bracket), (option) =>
      withNote(option, 'Includes first-article inspection'),
    )
    const line = linesOf({
      ...BRACKET,
      parts: [{ ...BRACKET.parts[0]!, offer: noted }],
    })[0]!

    expect(noteLinesOf(line)).toEqual([
      {
        key: 'q1.d2:0',
        text: '10 · Standard · 12 business days: Includes first-article inspection',
      },
    ])
  })
})
