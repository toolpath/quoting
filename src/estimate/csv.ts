import { formatDimensions, type Units } from '@toolpath/quoting/units'
import { priceUnit, toPriceInput } from '../common/units'
import { toolLabel } from './tool-format'
import { asStockSize, MACHINING_KEY } from './adapter'
import { feedPercent } from './feed-override'
import { displayUnit, displayValue, money } from './cell'
import type { ResolvedEstimate, ResolvedLine } from './types'

/**
 * The estimate as a spreadsheet.
 *
 * The columns and the order are the Toolpath frontend's raw table export: name, tool, the
 * quantity-or-duration, the rate-or-unit-price, and the total, with a total underneath. A
 * disabled line is exported and labelled rather than dropped, because a person reading the export
 * needs to see what was excluded as much as what was counted.
 */

/**
 * A cell a spreadsheet cannot be tricked by.
 *
 * Two separate problems. Commas, quotes and newlines break the *format*, and are handled by
 * quoting. A leading `=`, `+`, `@`, `-` or tab is worse: Excel and Sheets read it as a formula, so
 * a part named `=cmd|…` becomes code the moment somebody opens the file. Part and tool names come
 * from CAD files this app did not write, so both guards are load bearing.
 */
export const escapeCsv = (value: string | number | null | undefined): string => {
  if (value === null || value === undefined) {
    return ''
  }
  const raw = String(value)
  const dangerous = ['=', '+', '@', '-', '\t']
  const risky = dangerous.some(
    (char) => raw.startsWith(char) || raw.includes(`\n${char}`) || raw.includes(`\r${char}`),
  )
  // A leading apostrophe is what spreadsheets read as "this is text", on every line of a
  // multi-line cell rather than only the first.
  const safe = risky
    ? raw
        .split(/(\r\n|\n|\r)/)
        .map((part) => (dangerous.some((char) => part.startsWith(char)) ? `'${part}` : part))
        .join('')
    : raw
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
}

/** Numbers without thousand separators, which would split a cell at every comma. */
const plainMoney = (value: number): string => value.toFixed(2)

const rateCell = (line: ResolvedLine, units: Units): string => {
  if (line.valueMode === 'duration') {
    return line.ratePerHour === null
      ? ''
      : `${plainMoney(line.ratePerHour)}${displayUnit(line, 'rate', units) ?? ''}`
  }
  if (line.valueMode === 'weight') {
    return `${plainMoney(toPriceInput(line.unitPrice ?? 0, units))}${priceUnit(units)}`
  }
  return plainMoney(line.unitPrice ?? 0)
}

const toolOf = (line: ResolvedLine, units: Units): string => toolLabel(line.metadata, units) ?? ''

/**
 * The line's name, with anything the screen says beside it in a quieter voice.
 *
 * A spreadsheet has one ink. The stock dimensions are a muted note in the table and would simply
 * be missing here, and "what block was this priced from" is exactly what somebody checking a
 * material charge in the export is asking.
 */
const nameOf = (line: ResolvedLine, units: Units): string => {
  const stockSize = asStockSize(line.metadata?.stockSize)
  const name = line.enabled ? line.name : `${line.name} (disabled)`
  return stockSize
    ? `${name} ${formatDimensions(stockSize, units, line.metadata?.stockShape === 'cylinder' ? 'cylinder' : 'box')}`
    : name
}

export const toCsv = (estimate: ResolvedEstimate, units: Units): string => {
  const { currency, feedOverride } = estimate.settings
  const rows: Array<Array<string>> = [
    ['Name', 'Tool', 'Quantity / Duration', 'Rate / Unit price', 'Total'],
  ]
  for (const line of estimate.lines) {
    rows.push([
      line.sourceKey === MACHINING_KEY && feedOverride !== 1
        ? `${nameOf(line, units)} (Feed override ${feedPercent(feedOverride)})`
        : nameOf(line, units),
      toolOf(line, units),
      // What the table shows: a converted line's quantity is unrounded hours.
      displayValue(line, 'value', currency, units),
      rateCell(line, units),
      plainMoney(line.total),
    ])
  }
  rows.push(['Total', '', '', '', plainMoney(estimate.totals.extended)])
  return rows.map((row) => row.map(escapeCsv).join(',')).join('\n')
}

/** `top_clamp-estimate.csv` — the part, so a folder of exports is readable. */
export const csvFilename = (partName: string): string =>
  `${partName.replace(/[^a-zA-Z0-9._-]+/g, '_') || 'part'}-estimate.csv`

/** Hand the file to the browser. A blob and an anchor, which is the whole of a client-side save. */
export const downloadCsv = (filename: string, contents: string): void => {
  const url = URL.createObjectURL(new Blob([contents], { type: 'text/csv;charset=utf-8' }))
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  anchor.click()
  // The object URL pins the blob in memory until it is revoked, and nothing else will.
  URL.revokeObjectURL(url)
}

export { money }
