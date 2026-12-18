import { money } from '../common/currencies'
import type { Units } from '@toolpath/quoting/units'
import {
  fromPriceInput,
  fromWeight,
  priceUnit,
  toPriceInput,
  toWeight,
  weightUnit,
} from '../common/units'
import { formatDuration, parseDuration } from './duration'
import type { LinePatch, ResolvedLine } from './types'

/** A number as a plain string, trailing zeros dropped — for a converted weight, price or quantity. */
const plain = (value: number): string => String(Number(value.toFixed(4)))

/**
 * What each editable column means, and how text becomes a value.
 *
 * Its own module, free of any React or component import, so the rules can be tested as rules —
 * and so the table beside it is only rendering.
 */

/** The number columns, in the order Tab walks them. */
export const FIELDS = ['value', 'rate', 'total'] as const

export type Field = (typeof FIELDS)[number]

/**
 * Every cell the grid can put a cursor in.
 *
 * The name joins the numbers because a hand-added line's name is typed rather than analysed —
 * "New item" is a placeholder, and a placeholder nobody can type over is a bug. It comes first so
 * Tab walks a row the way it reads, left to right.
 */
export const EDIT_FIELDS = ['name', ...FIELDS] as const

export type EditField = (typeof EDIT_FIELDS)[number]

export const isEditField = (field: string): field is EditField =>
  EDIT_FIELDS.some((editField) => editField === field)

/* Re-exported: the CSV writer reads its money through the same module it reads its cells from. */
export { money }

/**
 * Which cells a person can type in.
 *
 * A rule rather than a condition inside the table, because it has to answer the same way to three
 * different askers: the grid deciding where Tab lands, each cell deciding whether clicking it
 * opens an input, and the commit deciding whether to write what came back. `useEditableGrid`'s
 * own `handleStartEdit` does not consult it, so a cell that may not be edited has to be handed no
 * handler at all — and a rule three callers share cannot be the one place somebody forgets.
 *
 * `readOnly` is a superseded revision or a part signed off under one. Nothing on it is editable:
 * it is the record of what was quoted, and a record that can be typed over is not one.
 */
export const isCellEditable = (line: ResolvedLine, field: EditField, readOnly: boolean): boolean =>
  !readOnly &&
  // The analysis names its own lines. Only a hand-added row's name is somebody's to write.
  (field !== 'name' || line.isUserCreated) &&
  // A duration group at a mixed rate has no single rate to type over.
  !(field === 'rate' && line.valueMode === 'duration' && line.ratePerHour === null)

/**
 * Which patch a column writes, which depends on how the line is priced.
 *
 * One column, two meanings: on a duration line the first cell is machining time and the second is
 * the shop rate, while on a priced line they are quantity and unit price. That is why the column
 * is called `value` rather than either of them.
 */
export const patchFieldFor = (line: ResolvedLine, field: Field): keyof LinePatch => {
  if (field === 'total') {
    return 'total'
  }
  if (line.valueMode === 'duration') {
    return field === 'value' ? 'durationSeconds' : 'ratePerHour'
  }
  return field === 'value' ? 'quantity' : 'unitPrice'
}

/**
 * The unit that belongs after a cell's number, or null when the number speaks for itself.
 *
 * Rendered apart from the value so it can be greyed: `$150.00` is the figure a person reads and
 * `/hr` is what it is measured in, and running them together at one weight makes the rate harder
 * to scan down a column. A group at a mixed rate has no single rate and so no unit to claim.
 */
export const displayUnit = (line: ResolvedLine, field: Field, units: Units): string | null => {
  // A weight line's first cell is the stock's weight, priced per weight — both reunit with the
  // display toggle (pounds and $/lb, or kilograms and $/kg), though what is stored is metric — kilograms and $/kg.
  if (field === 'value') {
    return line.valueMode === 'weight' ? weightUnit(units) : null
  }
  if (field === 'rate') {
    if (line.valueMode === 'weight') {
      return priceUnit(units)
    }
    return line.valueMode === 'duration' && line.ratePerHour !== null ? '/hr' : null
  }
  return null
}

/** What a cell shows when it is not being edited, without its unit. */
export const displayValue = (
  line: ResolvedLine,
  field: Field,
  currency: string,
  units: Units,
): string => {
  const duration = line.valueMode === 'duration'
  const weight = line.valueMode === 'weight'
  if (field === 'value') {
    if (duration) {
      return formatDuration(line.durationSeconds)
    }
    // A weight line's quantity is kilograms of stock, shown in the chosen unit; every other line's is
    // a count, unit-neutral — rounded, because a line switched from a time holds unrounded hours.
    return plain(weight ? toWeight(line.quantity, units) : line.quantity)
  }
  if (field === 'rate') {
    if (duration) {
      return line.ratePerHour === null ? '—' : money(line.ratePerHour, currency)
    }
    // A weight line is priced per kilogram; in inches the reader sees the same price per pound.
    return money(
      weight ? toPriceInput(line.unitPrice ?? 0, units) : (line.unitPrice ?? 0),
      currency,
    )
  }
  return money(line.total, currency)
}

/** What the input starts with — the bare number, not the formatting around it. */
export const editValue = (line: ResolvedLine, field: Field, units: Units): string => {
  const duration = line.valueMode === 'duration'
  const weight = line.valueMode === 'weight'
  if (field === 'value') {
    if (duration) {
      return formatDuration(line.durationSeconds)
    }
    // Editing a weight is editing what is shown — the kilograms or pounds, not the stored kilograms.
    return weight ? plain(toWeight(line.quantity, units)) : String(line.quantity)
  }
  if (field === 'rate') {
    if (duration) {
      return String(line.ratePerHour ?? '')
    }
    return typeof line.unitPrice !== 'number'
      ? ''
      : plain(weight ? toPriceInput(line.unitPrice, units) : line.unitPrice)
  }
  return String(line.total)
}

/**
 * Read what was typed into a cell.
 *
 * Three answers, and the distinction between them is the whole editing story:
 *
 *  - a number, which becomes an override;
 *  - `null` for a blank, which means *put it back* — clearing a cell removes the override so the
 *    analysis's own number returns. A zero would be an edit saying the work is free, which is a
 *    very different claim and not what emptying a box means;
 *  - `undefined` for text that is not a number at all, which writes nothing and leaves the cell
 *    open, because silently discarding a typo in a machining time is a wrong quote nobody saw.
 */
export const parseCell = (
  line: ResolvedLine,
  field: Field,
  raw: string,
  units: Units,
): number | null | undefined => {
  if (raw.trim() === '') {
    return null
  }
  if (field === 'value' && line.valueMode === 'duration') {
    return parseDuration(raw) ?? undefined
  }
  // Currency and units are stripped so `$175.00/hr` reads back as what it shows. What is left has
  // to *be* a number: stripping alone would turn `abc` into an empty string and `Number('')` into
  // a confident zero, which is the silent wrong price this function exists to refuse.
  const stripped = raw.replace(/[^0-9.-]/g, '')
  if (!/^-?(?:\d+(?:\.\d+)?|\.\d+)$/.test(stripped)) {
    return undefined
  }
  const amount = Number(stripped)
  if (!Number.isFinite(amount) || amount < 0) {
    return undefined
  }
  // A weight line is edited in the shown unit; the override is stored canonical — kilograms, and price
  // per kilogram — so the toggle never changes what a quote is worth.
  if (line.valueMode === 'weight') {
    if (field === 'value') {
      return fromWeight(amount, units)
    }
    if (field === 'rate') {
      return fromPriceInput(amount, units)
    }
  }
  return amount
}
