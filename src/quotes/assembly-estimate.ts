import {
  countOverridden,
  countRefusal,
  partMade,
  piecesOf,
  shapeDefaultCount,
} from '@toolpath/quoting'
import type { PartSummary } from '../api'
import type { PricedAssembly } from './quote-presentation'
import { assemblyPrice } from './quote-pricing'

/*
  A split assembly's own Estimate page, as figures: its quantity, each part's count and pieces and
  what it comes to, and the assembly's price. Each part made is priced at its pieces as the quote
  document prices it (`pricedPartOf`), and the assembly by the documents' one roll-up
  (`assemblyPrice`), so this page, the documents and checkout agree to the cent.
*/

/** A part made, priced at its pieces, as the documents price it. */
export type PricedPart = PricedAssembly['parts'][number]

/** One part's row on its assembly's Estimate page. */
export interface AssemblyEstimateRow {
  part: PartSummary
  /** Counted above 0. A part not made reads "not made", with no figures. */
  made: boolean
  pieces: number
  /**
   * The count its file gives it (`shapeDefaultCount`: its shape's bodies, less those used as
   * stock), shown while the shop's count stands in its place; null while it follows the file.
   */
  fileSays: number | null
  /** What it comes to at its pieces; null not made, or not priced yet. */
  line: PricedPart | null
}

export interface AssemblyEstimate {
  rows: Array<AssemblyEstimateRow>
  /** The assembly's total and price each, once every part made is priced; null until then. */
  price: { priceEach: number; total: number } | null
  /** How many parts made are priced, of how many. */
  priced: number
  made: number
}

/**
 * The figures of an assembly's Estimate page. `priced` holds each part made as the documents price
 * it, or null for one without its times; a part not in it is still being read.
 */
export const assemblyEstimate = (
  parts: ReadonlyArray<PartSummary>,
  priced: ReadonlyMap<string, PricedPart | null>,
): AssemblyEstimate => {
  const rows = parts.map((part) => {
    const made = partMade(part)
    return {
      part,
      made,
      pieces: piecesOf(part.assemblyQuantity, part),
      fileSays: countOverridden(part) ? shapeDefaultCount(part) : null,
      line: made ? (priced.get(part.id) ?? null) : null,
    }
  })
  const made = rows.filter((row) => row.made)
  const lines = made.flatMap((row) => (row.line ? [row.line] : []))
  const quantity = parts[0]?.assemblyQuantity ?? 1
  return {
    rows,
    price: made.length > 0 && lines.length === made.length ? assemblyPrice(quantity, lines) : null,
    priced: lines.length,
    made: made.length,
  }
}

/**
 * Why a part's count can't be set to `count`, or null: the server's own rule (`countRefusal`),
 * asked before sending so the refusal is said at once.
 */
export const countEditRefusal = (
  parts: ReadonlyArray<Pick<PartSummary, 'id' | 'count' | 'unmarked'>>,
  partId: string,
  count: number,
): string | null =>
  countRefusal(
    parts.map((part) => ({ partId: part.id, count: part.count, unmarked: part.unmarked })),
    partId,
    count,
  )
