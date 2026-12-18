import type { ResolvedLine } from './types'

/**
 * The rows the model should answer for, given the rows a person picked.
 *
 * Usually the same set: clicking a setup or an action means that setup or that action, and the
 * part lights up accordingly. But an estimate says some things twice. A setup appears under
 * Machining Time as the work, and again under Setup Charges as the fixturing billed for it — two
 * rows about one setup, because a shop charges for each separately. Clicking either is the same
 * sentence about the part, so the model has to hear the same thing from both.
 *
 * A mapping rather than an addition: the charge row *stands for* the setup rather than
 * accompanying it. Adding both would ask the viewer to reconcile a row that has a direction with
 * one that does not, and "these two rows disagree" would answer no direction at all — which is
 * exactly the nothing-happens this exists to fix.
 */
export const modelSelection = (
  lines: Array<ResolvedLine>,
  selected: ReadonlySet<string>,
): ReadonlySet<string> => {
  const bySourceKey = new Map(lines.map((line) => [line.sourceKey, line]))

  /** Follow `standsFor` to the row that actually describes the part. */
  const subject = (sourceKey: string, seen = new Set<string>()): string => {
    // A row standing for itself, or a pair standing for each other, would loop. A highlight is
    // not worth hanging the page for.
    if (seen.has(sourceKey)) {
      return sourceKey
    }
    seen.add(sourceKey)
    const standsFor = bySourceKey.get(sourceKey)?.metadata?.standsFor
    return typeof standsFor === 'string' && bySourceKey.has(standsFor)
      ? subject(standsFor, seen)
      : sourceKey
  }

  return new Set([...selected].map((sourceKey) => subject(sourceKey)))
}

/**
 * Whether a selection reaches a row — the row itself, or a group it sits under.
 *
 * A group in this table is not a heading, it is the thing its children add up to: picking
 * `Materials` is picking the stock under it, the way picking a setup is picking its operations.
 * So a question about one row has to be answered for whoever is standing above it too.
 *
 * Walked upward from the row rather than down from the selection, because the question is always
 * about one known row and the chain above it is short — a line, its group, and the end.
 */
export const selectionCovers = (
  lines: Array<ResolvedLine>,
  selected: ReadonlySet<string>,
  sourceKey: string,
): boolean => {
  const bySourceKey = new Map(lines.map((line) => [line.sourceKey, line]))
  const seen = new Set<string>()
  let key: string | null = sourceKey
  while (key !== null && !seen.has(key)) {
    if (selected.has(key)) {
      return true
    }
    seen.add(key)
    key = bySourceKey.get(key)?.parentSourceKey ?? null
  }
  return false
}

/**
 * The collapsed rows, with every group a row is folded under opened: its parent, that one's
 * parent, and on up. The row's own fold is left as it was, since the row shows either way.
 *
 * For a row selected by something other than a click on it — playback moving on to the next
 * operation — which may be under a setup somebody closed. The same set back when nothing above the
 * row was closed, so a row already on screen changes nothing. Walked upward from the row, as
 * {@link selectionCovers} is.
 */
export const expandedTo = (
  lines: ReadonlyArray<Pick<ResolvedLine, 'sourceKey' | 'parentSourceKey'>>,
  collapsed: ReadonlySet<string>,
  sourceKey: string,
): ReadonlySet<string> => {
  const parentOf = new Map(lines.map((line) => [line.sourceKey, line.parentSourceKey]))
  const seen = new Set([sourceKey])
  let opened: Set<string> | null = null
  let key = parentOf.get(sourceKey) ?? null
  // A row parented to itself, or two parented to each other, would go round for ever.
  while (key !== null && !seen.has(key)) {
    seen.add(key)
    if (collapsed.has(key)) {
      opened ??= new Set(collapsed)
      opened.delete(key)
    }
    key = parentOf.get(key) ?? null
  }
  return opened ?? collapsed
}
