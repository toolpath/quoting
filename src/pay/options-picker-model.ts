import {
  choiceLayoutOf,
  choosableLines,
  deliveryWording,
  namesNoDelivery,
  STANDARD_NAME,
  type CustomerLine,
  type CustomerOption,
  type OptionPartShare,
} from '../quotes/offer'
import { sumMoney } from '../quotes/quote-pricing'

/**
 * What the options picker shows, worked out apart from how it is drawn: which option of a line is
 * chosen, what the choices come to, and a choice grid's rows, columns and cells.
 */

/** Each line's chosen option key, by `lineKeyOf`. A line with one option needs no entry. */
export type PickerSelection = Record<string, string>

/** The line's chosen option: its only one, or the one the selection names, or null. */
/**
 * What a line's choice is kept under. Not the id alone: an assembly made from one part before
 * assemblies has that part's id, and both can be lines of one quote.
 */
export const lineKeyOf = (line: Pick<CustomerLine, 'id' | 'kind'>): string =>
  `${line.kind}:${line.id}`

export const chosenOptionOf = (
  line: CustomerLine,
  selection: PickerSelection,
): CustomerOption | null => {
  if (line.options.length === 1) {
    return line.options[0]!
  }
  return line.options.find((option) => option.key === selection[lineKeyOf(line)]) ?? null
}

/** How many lines still need a choice (C-4). */
export const unchosenCount = (
  lines: ReadonlyArray<CustomerLine>,
  selection: PickerSelection,
): number => choosableLines(lines).filter((line) => !chosenOptionOf(line, selection)).length

/** Whether any line offers more than one option, so the customer is asked to choose. */
export const asksForChoice = (lines: ReadonlyArray<CustomerLine>): boolean =>
  choosableLines(lines).some((line) => line.options.length > 1)

/**
 * The chosen options plus the charges, summed in cents, or null while a line with a choice is
 * unchosen. Charges always count.
 */
export const pickerTotal = (
  lines: ReadonlyArray<CustomerLine>,
  selection: PickerSelection,
  charges: ReadonlyArray<{ total: number }>,
): number | null => {
  const chosen = choosableLines(lines).map((line) => chosenOptionOf(line, selection))
  const options = chosen.filter((option): option is CustomerOption => option !== null)
  if (options.length !== chosen.length) {
    return null
  }
  return sumMoney([
    ...options.map((option) => option.total),
    ...charges.map((charge) => charge.total),
  ])
}

/** Whether any option lists its parts, so the table gains a Parts column (D-28). */
export const listsParts = (lines: ReadonlyArray<CustomerLine>): boolean =>
  choosableLines(lines).some((line) => line.options.some((option) => option.parts.length > 0))

/** "50 · Standard · 15 business days: Includes first-article inspection", one per note. */
export const noteLinesOf = (line: CustomerLine): Array<{ key: string; text: string }> =>
  line.options.flatMap((option) => {
    const wording = deliveryWording(line, option)
    const label = wording ? `${option.quantity} · ${wording}` : `${option.quantity}`
    return option.notes.map((note, at) => ({
      key: `${option.key}:${at}`,
      text: `${label}: ${note}`,
    }))
  })

/** One column of a choice grid: a delivery, by its name. */
export interface GridColumn {
  key: string
  /** "Rush"; "Lead time" on a Standard-only line; empty for Unspecified lead time. */
  header: string
}

export interface ChoiceGridModel {
  /** The quantities down the side, ascending. */
  quantities: Array<number>
  columns: Array<GridColumn>
  /** The option offered at a quantity and column, or null: that cell reads "—". */
  optionAt: (quantity: number, columnKey: string) => CustomerOption | null
  /** What an assembly quantity holds: its parts' pieces don't depend on the delivery. */
  contentsOf: (quantity: number) => Array<OptionPartShare>
}

const UNSPECIFIED_COLUMN = '·unspecified'

const columnKeyOf = (option: CustomerOption): string => columnKeyOfName(option.deliveryName)

const cellKey = (quantity: number, columnKey: string): string => `${quantity}|${columnKey}`

const headerOf = (line: CustomerLine, option: CustomerOption): string => {
  if (option.deliveryName === null) {
    return ''
  }
  return namesNoDelivery(line) ? 'Lead time' : option.deliveryName
}

const columnKeyOfName = (name: string | null): string =>
  name === null ? UNSPECIFIED_COLUMN : `name:${name}`

/**
 * The delivery columns the grids under one assembly share, in the order the parts first name
 * each, so the same delivery sits in the same column on every part. A column is headed
 * "Lead time" only when Standard is the one delivery any of the parts names (D-20).
 */
export const sharedGridColumns = (rows: ReadonlyArray<CustomerLine>): Array<GridColumn> => {
  const grids = rows.filter((row) => choiceLayoutOf(row) === 'grid')
  const names = [
    ...new Set(grids.flatMap((row) => row.options.map((option) => option.deliveryName))),
  ]
  const named = names.filter((name) => name !== null)
  const standardOnly = named.length === 1 && named[0] === STANDARD_NAME
  return names.map((name) => ({
    key: columnKeyOfName(name),
    header: name === null ? '' : standardOnly ? 'Lead time' : name,
  }))
}

/**
 * A grid line's quantities, columns and cells, columns in the order its options first name each
 * delivery. Read once per line: every lookup after is a map hit.
 */
export const choiceGridOf = (
  line: CustomerLine,
  /** The columns its assembly's grids share; one it does not offer reads "—" all the way down. */
  shared: ReadonlyArray<GridColumn> = [],
): ChoiceGridModel => {
  const columns = new Map<string, GridColumn>(shared.map((column) => [column.key, column]))
  const cells = new Map<string, CustomerOption>()
  const contents = new Map<number, Array<OptionPartShare>>()
  for (const option of line.options) {
    const key = columnKeyOf(option)
    if (!columns.has(key)) {
      columns.set(key, { key, header: headerOf(line, option) })
    }
    cells.set(cellKey(option.quantity, key), option)
    if (option.parts.length > 0 && !contents.has(option.quantity)) {
      contents.set(option.quantity, option.parts)
    }
  }
  return {
    quantities: [...new Set(line.options.map((option) => option.quantity))].sort(
      (left, right) => left - right,
    ),
    columns: [...columns.values()],
    optionAt: (quantity, columnKey) => cells.get(cellKey(quantity, columnKey)) ?? null,
    contentsOf: (quantity) => contents.get(quantity) ?? [],
  }
}

/** The first offered cell from left to right, starting with the top row. */
const firstGridOption = (grid: ChoiceGridModel): CustomerOption | undefined => {
  for (const quantity of grid.quantities) {
    for (const column of grid.columns) {
      const option = grid.optionAt(quantity, column.key)
      if (option) {
        return option
      }
    }
  }
  return undefined
}

/** The opening selection follows the picker order, including the columns shared within assemblies. */
export const defaultPickerSelection = (lines: ReadonlyArray<CustomerLine>): PickerSelection => {
  const columnsByRow = new Map<CustomerLine, Array<GridColumn>>()
  for (const line of lines) {
    const columns = sharedGridColumns(line.rows)
    for (const row of line.rows) {
      columnsByRow.set(row, columns)
    }
  }

  const selection: PickerSelection = {}
  for (const line of choosableLines(lines)) {
    if (line.options.length > 1) {
      const first =
        choiceLayoutOf(line) === 'grid'
          ? firstGridOption(choiceGridOf(line, columnsByRow.get(line)))
          : line.options[0]
      if (first) {
        selection[lineKeyOf(line)] = first.key
      }
    }
  }
  return selection
}
