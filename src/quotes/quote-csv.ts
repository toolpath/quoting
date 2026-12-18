import type { QuoteDetail } from '../api'
import { escapeCsv } from '../estimate/csv'
import { formatDate, formatDueDate } from '../common/dates'
import { DEFAULT_CURRENCY } from '../common/currencies'
import type { QuoteOptionLine } from '../quote-templates/model'

/**
 * The whole quote as a spreadsheet.
 *
 * Not the same export as a part's. That one is the estimate — every setup, action and rate behind
 * one part's price, for somebody checking the working. This is the document the customer is sent:
 * who it is for, who it is from, and one row per option offered, an assembly's parts beneath it.
 * No price per piece, and no total while a line comes in more than one option.
 *
 * The header block comes first so the file stands on its own. A line-items table with no customer
 * and no quote number on it is a column of numbers that could belong to anybody.
 */

/** An order charge: shipping, a fee, tooling. Listed by what it comes to, never a price each. */
export interface QuoteCsvCharge {
  name: string
  quantity: number
  total: number
}

/** Numbers without thousand separators, which would split a cell at every comma. */
const plainMoney = (value: number): string => value.toFixed(2)

const COLUMNS = ['Part', 'Quantity', 'Delivery', 'Note', 'Total']
/** Beside them where the quote has an assembly: what each of its parts comes to. */
const PART_TOTAL = 'Part total'

/** An assembly's line says so, as it does in the PDF and the email. */
const lineName = (line: QuoteOptionLine): string =>
  line.kind === 'assembly' ? `${line.name} (assembly)` : line.name

/**
 * A line's rows: one per option, the line's name on each. An assembly option's parts follow it,
 * each with its pieces and its amount under Part total; their Total stays empty, so that column
 * still adds up to what the options come to. A part priced on its own under an assembly is named
 * with it.
 */
const lineRows = (line: QuoteOptionLine, name: string): Array<Array<string>> => [
  ...line.options.flatMap((option) => [
    [
      name,
      String(option.quantity),
      option.delivery,
      option.notes.join('; '),
      plainMoney(option.total),
    ],
    ...option.parts.map((part) => [
      part.name,
      String(part.pieces),
      '',
      '',
      '',
      plainMoney(part.amount),
    ]),
  ]),
  ...line.rows.flatMap((row) => lineRows(row, `${name} — ${row.name}`)),
]

const chargeRow = (charge: QuoteCsvCharge): Array<string> => [
  charge.name,
  String(charge.quantity),
  '',
  '',
  plainMoney(charge.total),
]

export const toQuoteCsv = (
  quote: QuoteDetail,
  /** What the customer is offered: every option of every line, as the PDF lists them. */
  lines: ReadonlyArray<QuoteOptionLine>,
  /** What the quote charges for beyond its parts, as rows of the same table after the lines. */
  charges: ReadonlyArray<QuoteCsvCharge> = [],
  /** Null while any line comes in more than one option: the file then carries no total row. */
  grandTotal: number | null = null,
  currency: string = DEFAULT_CURRENCY,
  leftOutPartNames: Array<string> = [],
): string => {
  const { customer } = quote
  const hasAssembly = lines.some((line) => line.kind === 'assembly')
  const rows: Array<Array<string>> = [
    ['Quote', quote.reference ?? ''],
    ['Revision', String(quote.revision.number)],
    ['Customer', customer.name],
    // Only when it says something the line above did not — with no company, the customer is
    // the contact and repeating them reads as two different people.
    ...(customer.contact && customer.contact !== customer.name
      ? [['Contact', customer.contact]]
      : []),
    ['Email', customer.email ?? ''],
    ['Address', customer.address ?? ''],
    ['From', quote.fromName ?? ''],
    ['From address', quote.fromAddress ?? ''],
    ['Created', formatDate(quote.createdAt)],
    ['Due', quote.dueAt ? formatDueDate(quote.dueAt) : ''],
    ['Currency', currency],
    ...(leftOutPartNames.length > 0
      ? [['Draft: parts not yet in Quote', leftOutPartNames.join(', ')]]
      : []),
    [],
    hasAssembly ? [...COLUMNS, PART_TOTAL] : COLUMNS,
    ...lines.flatMap((line) => lineRows(line, lineName(line))),
    ...charges.map(chargeRow),
    ...(grandTotal === null ? [] : [['Total', '', '', '', plainMoney(grandTotal)]]),
  ]
  if (quote.customerNote) {
    rows.push([], ['Note', quote.customerNote])
  }
  return rows.map((row) => row.map(escapeCsv).join(',')).join('\n')
}

/** `XYZ-1234-quote.csv`, or the id when the shop has not numbered it. */
export const quoteCsvFilename = (quote: QuoteDetail): string => {
  const stem = quote.reference ?? quote.id
  return `${stem.replace(/[^a-zA-Z0-9._-]+/g, '_') || 'quote'}-quote.csv`
}
