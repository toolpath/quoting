import { BLOCK_FIELDS } from './model'
import type { QuoteOption, QuoteOptionLine, QuotePresentationLine } from './presentation'
import { fieldLabel, money } from './rendering'

/**
 * The text of each quote table, worked out once so email and PDF only decide how it is drawn.
 */

export interface TableColumn {
  id: string
  label: string
  numeric: boolean
}

export interface TextTable {
  columns: Array<TableColumn>
  rows: Array<{ id: string; cells: Array<string> }>
}

const NUMERIC_FIELDS = ['quantity', 'total']

/** A charge is listed by its name, how many and what they come to; never a price each (D-19). */
const CHARGE_FIELDS = BLOCK_FIELDS.charges.filter((field) => field !== 'priceEach')

const chargeCell = (line: QuotePresentationLine, field: string, currency: string): string => {
  if (field === 'quantity') {
    return String(line.quantity)
  }
  return field === 'total' ? money(line.total, currency) : line.name
}

/** Order charges, listed once after the quote's lines. */
export const chargeTable = (lines: Array<QuotePresentationLine>, currency: string): TextTable => ({
  columns: CHARGE_FIELDS.map((field) => ({
    id: field,
    label: fieldLabel('charges', field),
    numeric: NUMERIC_FIELDS.includes(field),
  })),
  rows: lines.map((line) => ({
    id: line.id,
    cells: CHARGE_FIELDS.map((field) => chargeCell(line, field, currency)),
  })),
})

/** One part of an assembly option, in the Parts column: "Bolt ×200" and what those come to. */
export interface OptionPartRow {
  id: string
  label: string
  amount: string
}

/**
 * A row of the options table, as the design lists it. A `heading` names a line over its options
 * ("Bracket · choose one"), or an assembly over the parts priced under it; an `option` is one
 * thing the customer may choose, named only where its line has no heading; a `charge` is an order
 * charge, listed once after the lines.
 */
export interface OptionsTableRow {
  id: string
  kind: 'heading' | 'option' | 'charge'
  /** The key a part's thumbnail is looked up by; null on an assembly's rows and on a charge. */
  partId: string | null
  /** A part priced on its own under its assembly's line. */
  indented: boolean
  /** The line's name, or the charge's; empty on an option under a heading. */
  name: string
  /** An assembly's line, tagged "Assembly" beside its name. */
  assembly: boolean
  /** A heading over more than one option: "· choose one" follows the name (E-6). */
  chooseOne: boolean
  quantity: string
  delivery: string
  total: string
  /** The notes to the customer on the option, under its delivery, as text. */
  notes: Array<string>
  /** An assembly option's parts. */
  parts: Array<OptionPartRow>
}

export interface OptionsTable {
  headings: { part: string; quantity: string; delivery: string; parts: string; total: string }
  /** Whether any option lists its parts: the Parts column is drawn only then. */
  withParts: boolean
  rows: Array<OptionsTableRow>
}

export const OPTIONS_HEADINGS: OptionsTable['headings'] = {
  part: 'Part',
  quantity: 'Quantity',
  delivery: 'Delivery',
  parts: 'Parts',
  total: 'Total',
}

/** Whether any line, or any part priced under one, comes in more than one option. */
export const hasChoice = (lines: ReadonlyArray<QuoteOptionLine>): boolean =>
  lines.some((line) => line.options.length > 1 || hasChoice(line.rows))

interface RowPlace {
  line: QuoteOptionLine
  indented: boolean
  currency: string
}

const EMPTY_ROW = {
  assembly: false,
  chooseOne: false,
  quantity: '',
  delivery: '',
  total: '',
  notes: [],
  parts: [],
}

/** What a line's first row carries: its name, its picture's key and whether it is an assembly. */
const lineFields = ({ line, indented }: RowPlace) => ({
  partId: line.kind === 'part' ? line.id : null,
  indented,
  name: line.name,
  assembly: line.kind === 'assembly',
})

const headingRow = (place: RowPlace): OptionsTableRow => ({
  ...EMPTY_ROW,
  ...lineFields(place),
  id: `${place.line.id}:heading`,
  kind: 'heading',
  chooseOne: place.line.options.length > 1,
})

const optionRow = (place: RowPlace, option: QuoteOption, named: boolean): OptionsTableRow => ({
  ...EMPTY_ROW,
  // Under a heading the name, the picture and the tag are the heading's.
  ...(named ? lineFields(place) : { partId: null, indented: place.indented, name: '' }),
  id: `${place.line.id}:${option.id}`,
  kind: 'option',
  quantity: String(option.quantity),
  delivery: option.delivery,
  total: money(option.total, place.currency),
  notes: option.notes,
  parts: option.parts.map((part) => ({
    id: part.id,
    label: `${part.name} ×${part.pieces}`,
    amount: money(part.amount, place.currency),
  })),
})

/**
 * A line's own rows: one option is the line itself; several sit under "{name} · choose one"
 * (E-6); none is an assembly that only names the parts under it.
 */
const ownRows = (place: RowPlace): Array<OptionsTableRow> => {
  const { options } = place.line
  if (options.length === 1) {
    return [optionRow(place, options[0]!, true)]
  }
  return [headingRow(place), ...options.map((option) => optionRow(place, option, false))]
}

const lineRows = (place: RowPlace): Array<OptionsTableRow> => [
  ...ownRows(place),
  ...place.line.rows.flatMap((row) => lineRows({ ...place, line: row, indented: true })),
]

/** An order charge as a row of the same table: its name, how many, what they come to (E-4). */
const chargeRow = (charge: QuotePresentationLine, currency: string): OptionsTableRow => ({
  ...EMPTY_ROW,
  id: `charge:${charge.id}`,
  kind: 'charge',
  partId: null,
  indented: false,
  name: charge.name,
  quantity: String(charge.quantity),
  total: money(charge.total, currency),
})

/**
 * Every option the quote offers, a row each, the way the customer link lists them, then the
 * order charges given. No row carries a price per piece (D-19).
 */
export const optionsTable = (
  lines: ReadonlyArray<QuoteOptionLine>,
  charges: ReadonlyArray<QuotePresentationLine>,
  currency: string,
): OptionsTable => {
  const rows = [
    ...lines.flatMap((line) => lineRows({ line, indented: false, currency })),
    ...charges.map((charge) => chargeRow(charge, currency)),
  ]
  return {
    headings: OPTIONS_HEADINGS,
    withParts: rows.some((row) => row.parts.length > 0),
    rows,
  }
}
