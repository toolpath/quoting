import { describe, expect, it } from 'vitest'
import type { QuoteDetail } from '../api'
import {
  DEFAULT_PROFILE_DELIVERIES,
  addDelivery,
  changeOption,
  customerLines,
  edited,
  offerOf,
  optionKey,
  setQuantities,
  withNote,
  type CustomerAssembly,
  type CustomerPart,
  type PartOffer,
} from './offer'
import {
  optionLinesOf,
  presentationFromQuote,
  pricePresentationLine,
  quoteCostTotals,
  quoteGrandTotal,
} from './quote-presentation'
import { DEFAULT_SETTINGS, EMPTY_ESTIMATE_STATE } from '../estimate/types'

const SWITCHED_ON = { ...DEFAULT_PROFILE_DELIVERIES, useDefaults: true }

const quote = {
  id: 'quote',
  reference: 'Q-42',
  createdAt: '2026-09-22T00:00:00.000Z',
  dueAt: null,
  expiresAt: null,
  fromName: 'Tool Shop',
  fromAddress: '1 Main St',
  customerNote: 'Thank you',
  customer: {
    id: 'customer',
    name: 'Acme',
    contact: null,
    email: null,
    phone: null,
    address: null,
  },
  revision: { id: 'revision', number: 2, locked: false, createdAt: '2026-09-22T00:00:00.000Z' },
} as QuoteDetail

describe('pricePresentationLine', () => {
  it('uses billed estimate groups once and reconciles details to the part price', () => {
    const line = pricePresentationLine(
      { id: 'part', name: 'Widget', material: null, size: null },
      {
        response: {
          partId: 'part',
          planId: 'plan',
          setups: [
            {
              idx: 0,
              actions: [
                {
                  actionId: 'a',
                  idx: 0,
                  planCase: 'Roughing',
                  toolName: 'mill',
                  machiningTime: 3600,
                },
              ],
            },
          ],
        },
        settings: { ...DEFAULT_SETTINGS, setupChargePerSetup: 25, nre: 5 },
        state: { ...EMPTY_ESTIMATE_STATE, quantity: 2 },
        sizeMm: null,
      },
      2,
    )
    expect(line.details.map((detail) => detail.name)).toEqual([
      'Machining Time',
      'Setup Charges',
      'Other Items',
    ])
    expect(line.details.find((detail) => detail.category === 'machining')).toMatchObject({
      durationSeconds: 3600,
      amount: 300,
    })
    expect(line.details.find((detail) => detail.category === 'setup')?.amount).toBe(25)
    expect(line.details.reduce((total, detail) => total + detail.amount, 0)).toBe(line.total)
    expect(quoteCostTotals(line.details)).toEqual({
      material: 0,
      machining: 300,
      setup: 25,
      // NRE is charged once for the run, not per piece.
      other: 5,
    })
  })
})

describe('quoteCostTotals', () => {
  it('groups the complete part cost into the four table columns', () => {
    const totals = quoteCostTotals([
      {
        id: 'stock',
        name: 'Stock',
        category: 'material',
        durationSeconds: null,
        scope: 'quote',
        amount: 12.35,
      },
      {
        id: 'labor',
        name: 'Cutting',
        category: 'machining',
        durationSeconds: 60,
        scope: 'perPart',
        amount: 30.4,
      },
      {
        id: 'setup',
        name: 'Setup',
        category: 'setup',
        durationSeconds: null,
        scope: 'quote',
        amount: 8.15,
      },
      {
        id: 'fee',
        name: 'Finishing',
        category: 'other',
        durationSeconds: null,
        scope: 'perPart',
        amount: 2.25,
      },
      {
        id: 'packing',
        name: 'Packing',
        category: 'other',
        durationSeconds: null,
        scope: 'quote',
        amount: 1.1,
      },
    ])
    expect(totals).toEqual({ material: 12.35, machining: 30.4, setup: 8.15, other: 3.35 })
    expect(Object.values(totals).reduce((sum, amount) => sum + amount, 0)).toBe(54.25)
  })
})

/** A part's starting offer: its pieces at Standard, 15 business days. */
const startingOffer = (assemblyQuantity: number, count: number, inAssembly: boolean): PartOffer =>
  offerOf(null, { assemblyQuantity, count, inAssembly, profile: SWITCHED_ON })

const RUSH = { source: 'p2', name: 'Rush', businessDays: 10, markupPercent: 25 }

/** A part priced at $10 a piece, plus the option's markup: enough to tell the options apart. */
const customerPart = (
  partId: string,
  name: string,
  count: number,
  offer: PartOffer,
): CustomerPart => ({
  partId,
  name,
  count,
  offer,
  totalOf: (option, quantity) => quantity.quantity * 10 * (1 + option.markupPercent / 100),
})

const alone = (part: CustomerPart): CustomerAssembly => ({
  id: part.partId,
  name: part.name,
  single: true,
  deliveryMode: null,
  parts: [part],
})

const charge = (total: number) => ({
  id: 'freight',
  name: 'Freight',
  material: null,
  size: null,
  priceEach: total,
  quantity: 1,
  total,
})

describe('presentationFromQuote', () => {
  const plate = customerPart('plate', 'Plate', 1, startingOffer(5, 1, false))
  const fixture: CustomerAssembly = {
    id: 'fixture',
    name: 'Fixture',
    single: false,
    deliveryMode: null,
    parts: [
      customerPart('base', 'Base', 1, startingOffer(2, 1, true)),
      customerPart('pin', 'Pin', 4, startingOffer(2, 4, true)),
    ],
  }

  it('carries who the quote is from and for, and what the customer is offered', () => {
    const model = presentationFromQuote(
      quote,
      'quotes@example.com',
      'EUR',
      customerLines([alone(plate)]),
      [],
    )
    expect(model).toMatchObject({
      reference: 'Q-42',
      revisionNumber: 2,
      sender: { name: 'Tool Shop', address: '1 Main St', email: 'quotes@example.com' },
      recipient: { name: 'Acme' },
      currency: 'EUR',
      customerNote: 'Thank you',
    })
    expect(model.incompletePartNames).toBeUndefined()
    expect(model.options).toEqual([
      {
        id: 'plate',
        name: 'Plate',
        kind: 'part',
        rows: [],
        options: [
          {
            id: optionKey(plate.offer.options[0]!),
            quantity: 5,
            // Standard is its only delivery: its days, without the name (D-20).
            delivery: '15 business days',
            total: 50,
            notes: [],
            parts: [],
          },
        ],
      },
    ])
  })

  it('totals the options and the charges where every line has one option', () => {
    const model = presentationFromQuote(
      quote,
      null,
      'USD',
      customerLines([alone(plate), fixture]),
      [charge(12.5)],
    )
    const [, assembly] = model.options
    expect(assembly).toMatchObject({
      kind: 'assembly',
      options: [
        {
          quantity: 2,
          total: 100,
          parts: [
            { id: 'base', name: 'Base', pieces: 2, amount: 20 },
            { id: 'pin', name: 'Pin', pieces: 8, amount: 80 },
          ],
        },
      ],
    })
    expect(model.grandTotal).toBe(162.5)
  })

  it('has no grand total while any line has more than one option (E-5)', () => {
    const offer = edited(plate.offer, (current) =>
      addDelivery(setQuantities(current, [5, 20], SWITCHED_ON), RUSH),
    )
    const model = presentationFromQuote(
      quote,
      null,
      'USD',
      customerLines([alone({ ...plate, offer }), fixture]),
      [charge(12.5)],
    )
    expect(model.grandTotal).toBeNull()
    expect(
      model.options[0]!.options.map(({ quantity, delivery, total }) => [quantity, delivery, total]),
    ).toEqual([
      [5, 'Standard · 15 business days', 50],
      [5, 'Rush · 10 business days', 62.5],
      [20, 'Standard · 15 business days', 200],
      [20, 'Rush · 10 business days', 250],
    ])
  })

  it('keeps an option’s note, and names the parts a draft leaves out', () => {
    const [first] = plate.offer.options
    const offer = edited(plate.offer, (current) =>
      changeOption(current, optionKey(first!), (option) =>
        withNote(option, 'Deburred <b>by hand</b>'),
      ),
    )
    const model = presentationFromQuote(
      quote,
      null,
      'USD',
      customerLines([alone({ ...plate, offer })]),
      [],
      ['Fixture'],
    )
    expect(model.options[0]!.options[0]!.notes).toEqual(['Deburred <b>by hand</b>'])
    expect(model.incompletePartNames).toEqual(['Fixture'])
  })
})

describe('quoteGrandTotal', () => {
  const lines = (assemblies: Array<CustomerAssembly>) => optionLinesOf(customerLines(assemblies))
  const base = customerPart('base', 'Base', 1, startingOffer(2, 1, true))
  const pin = customerPart('pin', 'Pin', 4, startingOffer(2, 4, true))

  it('adds the parts priced on their own under an assembly', () => {
    const perPart: CustomerAssembly = {
      id: 'fixture',
      name: 'Fixture',
      single: false,
      deliveryMode: 'parts',
      parts: [base, pin],
    }
    const [line] = lines([perPart])
    expect(line!.options).toEqual([])
    expect(line!.rows.map((row) => row.name)).toEqual(['Base', 'Pin'])
    expect(quoteGrandTotal([line!], [{ total: 5 }])).toBe(105)
  })

  it('is null where a part priced under an assembly has a choice', () => {
    const choice = edited(pin.offer, (current) => addDelivery(current, RUSH))
    const perPart: CustomerAssembly = {
      id: 'fixture',
      name: 'Fixture',
      single: false,
      deliveryMode: 'parts',
      parts: [base, { ...pin, offer: choice }],
    }
    expect(quoteGrandTotal(lines([perPart]), [])).toBeNull()
  })

  it('is the charges alone for a quote with no line', () => {
    expect(quoteGrandTotal([], [{ total: 5 }, { total: 0.1 }, { total: 0.2 }])).toBe(5.3)
  })
})
