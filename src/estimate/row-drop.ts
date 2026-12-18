import { canMoveUnder } from './line-patch'
import type { ResolvedLine } from './types'

/** How far right each level of rows sits, and how far right a carried row is dragged to go in. */
export const INDENT_PX = 18

/** A row as the table shows it, in order. */
export interface DropRow {
  sourceKey: string
  parentSourceKey: string | null
  depth: number
  /** The first line under it, shown or not: a row dropped inside it goes before that one. */
  firstChild: string | null
}

/** Where a carried row lands: what `withMovedLine` takes, and whether it goes inside the target. */
export interface Landing {
  parentSourceKey: string | null
  beforeSourceKey: string | null
  inside: boolean
}

/**
 * Where a row carried over `target` and let go lands, or null where `canMoveUnder` refuses it,
 * where it already is, or where either row is not among `rows`. The legacy estimate's rules: after the target, as its sibling; dragged right
 * by an indent, inside it as its first line instead, when the target has lines under it or is at
 * the top level. Landing on itself or a row beneath it is under itself, which the rule refuses.
 */
export const landingOf = (
  rows: ReadonlyArray<DropRow>,
  lines: Array<ResolvedLine>,
  carried: string,
  target: string,
  offsetX: number,
): Landing | null => {
  const source = rows.find((row) => row.sourceKey === carried)
  const over = rows.find((row) => row.sourceKey === target)
  if (!source || !over) {
    return null
  }
  /** The row after one among its siblings, passing over the carried row, which is moving. */
  const nextAfter = (row: DropRow): string | null =>
    rows
      .slice(rows.indexOf(row) + 1)
      .find((later) => later.parentSourceKey === row.parentSourceKey && later.sourceKey !== carried)
      ?.sourceKey ?? null

  const inside = offsetX >= INDENT_PX && (over.firstChild !== null || over.depth === 0)
  const parentSourceKey = inside ? over.sourceKey : over.parentSourceKey
  // Before itself is where it is: before the row after it.
  const beforeSourceKey = !inside
    ? nextAfter(over)
    : over.firstChild === carried
      ? nextAfter(source)
      : over.firstChild
  if (
    !canMoveUnder(lines, carried, parentSourceKey) ||
    (parentSourceKey === source.parentSourceKey && beforeSourceKey === nextAfter(source))
  ) {
    return null
  }
  return { parentSourceKey, beforeSourceKey, inside }
}
