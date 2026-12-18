import { describe, expect, it } from 'vitest'
import type { QuoteDetail } from '../api'
import type { QuoteOptionLine } from '../quote-templates/model'
import { quoteCsvFilename, toQuoteCsv } from './quote-csv'

const QUOTE = {
  id: '0f2c1f0e-1111-2222-3333-444455556666',
  reference: 'XYZ-1234',
  customer: {
    id: 'c1',
    firstName: 'Jerri',
    lastName: 'Blank',
    companyName: 'Whatever Labs',
    name: 'Whatever Labs',
    contact: 'Jerri Blank',
    email: 'jerri@example.com',
    phone: null,
    address: '100 Example St,\nSpringfield, IL 62701',
  },
  status: 'estimated',
  partCount: 2,
  parts: [],
  createdAt: '2026-09-01T12:00:00.000Z',
  dueAt: '2026-09-04T00:00:00.000Z',
  fromName: 'Example Machining',
  fromAddress: '1 Example Way',
  customerNote: null,
  revisions: [],
  revision: { id: 'r1', number: 2, locked: false },
  sentAt: null,
} as unknown as QuoteDetail

const option = (
  id: string,
  quantity: number,
  delivery: string,
  total: number,
  notes: Array<string> = [],
): QuoteOptionLine['options'][number] => ({ id, quantity, delivery, total, notes, parts: [] })

const part = (
  name: string,
  options: QuoteOptionLine['options'],
  rows: Array<QuoteOptionLine> = [],
): QuoteOptionLine => ({ id: name, name, kind: 'part', options, rows })

/** Two parts, each in one option: Standard is Lego's only delivery; AMBI TEMP names none. */
const LINES = [
  part('Lego', [option('q1:d1', 1, '15 business days', 78.58)]),
  part('AMBI TEMP', [option('q1:d0', 3, '', 300)]),
]

/** A part the customer chooses on: two deliveries, the faster with a note. */
const CHOICE = part('Bracket', [
  option('q1:d1', 10, 'Standard · 15 business days', 400),
  option('q1:d2', 10, 'Rush · 10 business days', 500, ['Ships in two lots, by air']),
])

/** An assembly in one combined option, and a part of it priced on its own. */
const FIXTURE: QuoteOptionLine = {
  id: 'fixture',
  name: 'Fixture',
  kind: 'assembly',
  options: [
    {
      ...option('2-standard', 2, '15 business days', 300),
      parts: [
        { id: 'base', name: 'Base', pieces: 2, amount: 200 },
        { id: 'pin', name: 'Pin', pieces: 8, amount: 100 },
      ],
    },
  ],
  rows: [part('Handle', [option('q1:d1', 2, '15 business days', 44)])],
}

const FREIGHT = { name: 'Freight', quantity: 1, total: 85 }

const rows = (csv: string): Array<string> => csv.split('\n')

/** The table: its header row and everything under it. */
const table = (csv: string): Array<string> => {
  const all = rows(csv)
  return all.slice(all.findIndex((row) => row.startsWith('Part,Quantity')))
}

describe('toQuoteCsv', () => {
  it('heads the file with who the quote is for and from', () => {
    const csv = rows(toQuoteCsv(QUOTE, LINES, [], 378.58))
    expect(csv[0]).toBe('Quote,XYZ-1234')
    expect(csv[1]).toBe('Revision,2')
    expect(csv[2]).toBe('Customer,Whatever Labs')
    expect(csv[3]).toBe('Contact,Jerri Blank')
    expect(csv).toContain('From,Example Machining')
    expect(csv).toContain('Currency,USD')
  })

  it('labels amounts with the quote currency used by PDF and email exports', () => {
    expect(toQuoteCsv(QUOTE, LINES, [], 378.58, 'EUR')).toContain('Currency,EUR')
  })

  it('identifies parts omitted from a draft export', () => {
    expect(toQuoteCsv(QUOTE, LINES, [], 378.58, 'USD', ['Pending part'])).toContain(
      'Draft: parts not yet in Quote,Pending part',
    )
  })

  it('does not repeat the customer as their own contact', () => {
    // With no company the person is the customer, so a Contact row would name them twice.
    const person = {
      ...QUOTE,
      customer: { ...QUOTE.customer, companyName: null, name: 'Jerri Blank' },
    } as QuoteDetail
    expect(rows(toQuoteCsv(person, LINES, [], 378.58))).not.toContain('Contact,Jerri Blank')
  })

  it('has one layout: Part, Quantity, Delivery, Note, Total, a row per option (E-7, D-35)', () => {
    expect(table(toQuoteCsv(QUOTE, LINES, [], 378.58))).toEqual([
      'Part,Quantity,Delivery,Note,Total',
      'Lego,1,15 business days,,78.58',
      'AMBI TEMP,3,,,300.00',
      'Total,,,,378.58',
    ])
  })

  it('lists no delivery name for a Standard-only line, and no lead time for Unspecified', () => {
    const csv = table(toQuoteCsv(QUOTE, LINES, [], 378.58))
    expect(csv[1]!.split(',')[2]).toBe('15 business days')
    expect(csv[2]!.split(',')[2]).toBe('')
  })

  it('names the line on each of its options, with the delivery and the note', () => {
    expect(table(toQuoteCsv(QUOTE, [CHOICE], [], null))).toEqual([
      'Part,Quantity,Delivery,Note,Total',
      'Bracket,10,Standard · 15 business days,,400.00',
      'Bracket,10,Rush · 10 business days,"Ships in two lots, by air",500.00',
    ])
  })

  it('has no total row, and no price per piece, while a line has more than one option', () => {
    const csv = toQuoteCsv(QUOTE, [CHOICE, ...LINES], [FREIGHT], null)
    expect(csv).not.toMatch(/^Total,/m)
    expect(csv).not.toMatch(/ea\.|each/i)
    // 400 over 10, 500 over 10, 300 over 3: what a piece would come to.
    expect(csv).not.toMatch(/(^|,)(40|50|100)\.00(,|$)/m)
  })

  it('leaves Total empty on an assembly’s part rows, their amounts under Part total', () => {
    expect(table(toQuoteCsv(QUOTE, [FIXTURE, LINES[0]!], [], 422.58))).toEqual([
      'Part,Quantity,Delivery,Note,Total,Part total',
      'Fixture (assembly),2,15 business days,,300.00',
      'Base,2,,,,200.00',
      'Pin,8,,,,100.00',
      'Fixture (assembly) — Handle,2,15 business days,,44.00',
      'Lego,1,15 business days,,78.58',
      'Total,,,,422.58',
    ])
  })

  it('adds the Total column up to the quote’s total, part rows left out', () => {
    const csv = table(toQuoteCsv(QUOTE, [FIXTURE, LINES[0]!], [FREIGHT], 507.58))
    const totals = csv.slice(1, -1).map((row) => Number(row.split(',')[4] ?? 0))
    expect(totals.reduce((sum, total) => sum + total, 0)).toBeCloseTo(507.58, 2)
  })

  it('quotes an address that spans lines, so it stays one cell', () => {
    expect(toQuoteCsv(QUOTE, LINES, [], 378.58)).toContain(
      '"100 Example St,\nSpringfield, IL 62701"',
    )
  })

  it('appends the customer note when there is one', () => {
    const noted = { ...QUOTE, customerNote: 'Lead time 3 weeks.' } as QuoteDetail
    expect(rows(toQuoteCsv(noted, LINES, [], 378.58))).toContain('Note,Lead time 3 weeks.')
  })

  it('lists the quote\u2019s own charges after the lines, above the total', () => {
    const csv = rows(toQuoteCsv(QUOTE, LINES, [FREIGHT], 463.58))
    expect(csv[csv.length - 2]).toBe('Freight,1,,,85.00')
    expect(csv[csv.length - 1]).toBe('Total,,,,463.58')
  })

  it('lists the charges once where there is no total', () => {
    const csv = rows(toQuoteCsv(QUOTE, [CHOICE], [FREIGHT], null))
    expect(csv.filter((row) => row.startsWith('Freight'))).toEqual(['Freight,1,,,85.00'])
    expect(csv[csv.length - 1]).toBe('Freight,1,,,85.00')
  })

  it('prices an empty quote at its total rather than refusing', () => {
    const csv = rows(toQuoteCsv(QUOTE, [], [], 0))
    expect(csv[csv.length - 1]).toBe('Total,,,,0.00')
  })

  it('writes a note that looks like a formula or markup as one text cell', () => {
    const noted = part('Plate', [option('q1:d1', 1, '', 10, ['<b>bold</b>, "quoted"'])])
    expect(table(toQuoteCsv(QUOTE, [noted], [], 10))[1]).toBe(
      'Plate,1,,"<b>bold</b>, ""quoted""",10.00',
    )
  })
})

describe('quoteCsvFilename', () => {
  it('names the file after the quote reference', () => {
    expect(quoteCsvFilename(QUOTE)).toBe('XYZ-1234-quote.csv')
  })

  it('falls back to the id when the shop has not numbered it', () => {
    const unnumbered = { ...QUOTE, reference: null } as QuoteDetail
    expect(quoteCsvFilename(unnumbered)).toBe(`${QUOTE.id}-quote.csv`)
  })

  it('strips characters a filesystem would object to', () => {
    const awkward = { ...QUOTE, reference: 'A/B: 2026' } as QuoteDetail
    expect(quoteCsvFilename(awkward)).toBe('A_B_2026-quote.csv')
  })
})
