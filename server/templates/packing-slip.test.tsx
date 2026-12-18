import { inflateSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import type { PaidLine } from '../data/entities/quote-payment'
import type { PackingSlip } from '../lib/packing-slip'
import {
  packingSlipFilename,
  packingSlipPages,
  packingSlipRows,
  packingSlipShipments,
  renderPackingSlipPdf,
} from './packing-slip'

const RUSH = { name: 'Rush', businessDays: 7 }

/** A part alone, ordered at 50 · Rush. */
const BRACKET: PaidLine = {
  assemblyId: 'bracket',
  name: 'Bracket',
  quantity: 50,
  total: 650,
  parts: [
    {
      partId: 'bracket',
      name: 'Bracket',
      count: 1,
      pieces: 50,
      total: 650,
      quantityId: 'q4',
      deliveryId: 'd3',
      delivery: RUSH,
      note: 'Deburred',
    },
  ],
}

/** Five fixtures of a base and four pins, ordered as one line. */
const FIXTURE: PaidLine = {
  assemblyId: 'fixture',
  name: 'Fixture',
  quantity: 5,
  total: 250,
  parts: [
    {
      partId: 'base',
      name: 'Base',
      count: 1,
      pieces: 5,
      total: 50,
      quantityId: 'q1',
      deliveryId: 'd3',
      delivery: RUSH,
    },
    {
      partId: 'pin',
      name: 'Pin',
      count: 4,
      pieces: 20,
      total: 200,
      quantityId: 'q1',
      deliveryId: 'd3',
      delivery: RUSH,
    },
  ],
}

/** An assembly ordered before quote options: no option named, a price per piece kept. */
const LEGACY: PaidLine = {
  assemblyId: 'jig',
  name: 'Jig',
  quantity: 3,
  priceEach: 100,
  total: 300,
  parts: [{ partId: 'pin', name: 'Pin', count: 4, pieces: 12, priceEach: 25, total: 300 }],
}

const SLIP: PackingSlip = {
  reference: 'Q-42',
  revisionNumber: 2,
  orderedAt: '2026-11-20T15:00:00.000Z',
  from: { name: 'Tool Shop', address: '1 Mill Road' },
  shipTo: { name: 'Acme', contact: 'Ada Byron', address: '9 Dock Street' },
  lines: [BRACKET, FIXTURE],
}

describe('packingSlipRows', () => {
  it('reads a part’s line as its name, the delivery chosen, its pieces and its note', () => {
    expect(packingSlipRows([BRACKET])).toEqual([
      {
        key: 'bracket:bracket',
        name: 'Bracket',
        delivery: 'Rush · 7 business days',
        quantity: '50',
        parts: [],
        notes: ['Deburred'],
      },
    ])
  })

  it('lists an assembly’s parts beneath it, each at its pieces', () => {
    const [row] = packingSlipRows([FIXTURE])

    expect(row).toMatchObject({ name: 'Fixture', quantity: '5' })
    expect(row!.parts).toEqual([
      { key: 'base', name: 'Base', pieces: '5' },
      { key: 'pin', name: 'Pin', pieces: '20' },
    ])
  })

  it('reads an order kept before quote options with no delivery, its parts as they were counted', () => {
    const [row] = packingSlipRows([LEGACY])

    expect(row).toMatchObject({ name: 'Jig', delivery: '', quantity: '3' })
    expect(row!.parts).toEqual([{ key: 'pin', name: 'Pin', pieces: '3 assy × 4 = 12' }])
  })

  it('carries no price', () => {
    expect(JSON.stringify(packingSlipRows([BRACKET, FIXTURE, LEGACY]))).not.toMatch(/650|250|300/)
  })
})

describe('packingSlipShipments', () => {
  const STANDARD = { name: 'Standard', businessDays: 12 }
  const at = (line: PaidLine, name: string, delivery: typeof RUSH): PaidLine => ({
    ...line,
    assemblyId: name,
    name,
    parts: line.parts.map((part) => ({ ...part, partId: name, delivery })),
  })

  it('makes one shipment of an order at one lead time', () => {
    const shipments = packingSlipShipments([BRACKET, FIXTURE])

    expect(shipments).toHaveLength(1)
    expect(shipments[0]).toMatchObject({ leadTime: '7 business days' })
    expect(shipments[0]!.rows.map((row) => row.name)).toEqual(['Bracket', 'Fixture'])
  })

  it('makes a shipment for each number of days, soonest first, the lines in their order', () => {
    const shipments = packingSlipShipments([
      at(BRACKET, 'Plate', STANDARD),
      BRACKET,
      at(BRACKET, 'Cover', STANDARD),
    ])

    expect(shipments.map(({ leadTime, rows }) => [leadTime, rows.map((row) => row.name)])).toEqual([
      ['7 business days', ['Bracket']],
      ['12 business days', ['Plate', 'Cover']],
    ])
  })

  it('ships together lines at the same days, whatever their deliveries are called', () => {
    const shipments = packingSlipShipments([
      BRACKET,
      at(BRACKET, 'Plate', { name: 'Expedite', businessDays: 7 }),
    ])

    expect(shipments).toHaveLength(1)
  })

  it('puts lines at no lead time in a last shipment of their own', () => {
    const shipments = packingSlipShipments([
      at(BRACKET, 'Plate', { name: null, businessDays: null } as unknown as typeof RUSH),
      BRACKET,
    ])

    expect(shipments.map((shipment) => shipment.leadTime)).toEqual([
      '7 business days',
      'Unspecified',
    ])
  })

  it('makes one shipment, at no lead time, of an order kept before quote options', () => {
    const [shipment, ...others] = packingSlipShipments([LEGACY])

    expect(others).toEqual([])
    expect(shipment!.leadTime).toBe('Unspecified')
    expect(shipment!.rows[0]!.parts).toEqual([
      { key: 'pin', name: 'Pin', pieces: '3 assy × 4 = 12' },
    ])
  })
})

describe('packingSlipPages', () => {
  const standard: PaidLine = {
    ...BRACKET,
    assemblyId: 'plate',
    name: 'Plate',
    parts: BRACKET.parts.map((part) => ({
      ...part,
      partId: 'plate',
      delivery: { name: 'Standard', businessDays: 12 },
    })),
  }

  it('makes a page for each shipment', () => {
    expect(packingSlipPages([BRACKET, standard], 'shipments')).toEqual(
      packingSlipShipments([BRACKET, standard]),
    )
  })

  it('puts every line on one page, naming no one lead time, where the shop asks', () => {
    const [page, ...others] = packingSlipPages([standard, BRACKET], 'together')

    expect(others).toEqual([])
    expect(page!.leadTime).toBeNull()
    expect(page!.rows).toEqual(packingSlipRows([standard, BRACKET]))
  })
})

/** How many times a PDF draws a word, its compressed page streams opened. */
const drawnCount = (pdf: Buffer, word: string): number => {
  const hex = Buffer.from(word, 'latin1').toString('hex')
  return (
    [...pdf.toString('latin1').matchAll(/stream\n([\s\S]*?)\nendstream/g)]
      .map((stream) => {
        try {
          return inflateSync(Buffer.from(stream[1]!, 'latin1')).toString('latin1')
        } catch (_error) {
          return ''
        }
      })
      .join('\n')
      .replace(/[<>\s]|-?\d+(\.\d+)?(?=[<\]\s])/g, '')
      .toLowerCase()
      .split(hex).length - 1
  )
}

/** How many pages a PDF has. */
const pageCount = (pdf: Buffer): number => pdf.toString('latin1').split('/Type /Page\n').length - 1

describe('the packing slip PDF', () => {
  it('draws a page for each shipment', async () => {
    const standard: PaidLine = {
      ...BRACKET,
      assemblyId: 'plate',
      name: 'Plate',
      parts: BRACKET.parts.map((part) => ({
        ...part,
        partId: 'plate',
        delivery: { name: 'Standard', businessDays: 12 },
      })),
    }

    const twoShipments = { ...SLIP, lines: [BRACKET, standard] }

    expect(pageCount(await renderPackingSlipPdf({ slip: SLIP, layout: 'shipments' }))).toBe(1)
    expect(pageCount(await renderPackingSlipPdf({ slip: twoShipments, layout: 'shipments' }))).toBe(
      2,
    )
    expect(pageCount(await renderPackingSlipPdf({ slip: twoShipments, layout: 'together' }))).toBe(
      1,
    )
  })

  it('heads every sheet of a shipment too long for one', async () => {
    const lines = Array.from({ length: 60 }, (_, at): PaidLine => ({
      ...BRACKET,
      assemblyId: `part-${at}`,
      parts: BRACKET.parts.map((part) => ({ ...part, partId: `part-${at}` })),
    }))

    const pdf = await renderPackingSlipPdf({ slip: { ...SLIP, lines }, layout: 'shipments' })

    expect(pageCount(pdf)).toBeGreaterThan(1)
    expect(drawnCount(pdf, 'PACKING')).toBe(pageCount(pdf))
  })

  it('draws a PDF, with or without the shop’s details', async () => {
    const pdf = await renderPackingSlipPdf({ slip: SLIP, layout: 'shipments' })
    const bare = await renderPackingSlipPdf({
      slip: {
        ...SLIP,
        reference: null,
        orderedAt: null,
        from: { name: null, address: null },
        shipTo: { name: 'Acme', contact: null, address: null },
      },
      layout: 'shipments',
    })

    expect(pdf.subarray(0, 4).toString()).toBe('%PDF')
    expect(bare.subarray(0, 4).toString()).toBe('%PDF')
  })

  it('is saved under its quote’s reference, made safe for a file', () => {
    expect(packingSlipFilename('Q-1042 / A')).toBe('Q-1042-A-packing-slip.pdf')
    expect(packingSlipFilename(null)).toBe('quote-packing-slip.pdf')
  })
})
