import {
  catalogThread,
  holeFitOf,
  threadRefusalOf,
  type HoleGroup,
  type PlacedHole,
  type RefusalClause,
  type StatedThread,
} from '@toolpath/plan'
import type { Units } from '@toolpath/quoting/units'
import { countedName, holeName } from '../common/hole-names'

/** A line of Toolpath's refusal: a clause as it came, or the stated threads of one hole group. */
export type RefusalLine = RefusalClause | { kind: 'thread'; text: string }

interface ThreadRefused {
  hole: PlacedHole
  thread: StatedThread
  reason: string
  count: number
}

/** What to do about a thread the hole can't take: the picker greys those out. */
const PICK = 'Pick a thread that fits, or none.'

const threadWords = ({ hole, thread, reason, count }: ThreadRefused, units: Units): string => {
  const { kind, diameter, depth } = hole.hole
  // The hole as drawn, not by the thread it was given: that thread is what's refused.
  const name = countedName(holeName({ kind, diameter, depth, thread: null }, units), count, true)
  const label = catalogThread(thread.name)?.label ?? thread.name
  switch (holeFitOf(diameter, thread.dimensions)) {
    case 'tooNarrow':
      return `${name}: too small for ${label}. ${PICK}`
    case 'tooWide':
      return `${name}: too wide for ${label}. ${PICK}`
    case null:
      return `${name}: Toolpath can’t cut ${label} here: ${reason}`
  }
}

/**
 * Toolpath's refusal with its stated-thread clauses (`threadRefusalOf`) said once per hole group and
 * thread, where the first of them stood, in the hole's words: the Engine lists one per hole. A clause
 * over a region no hole group holds, or with no thread stated there, stays as it came.
 */
export const mergeThreadRefusals = (
  clauses: ReadonlyArray<RefusalClause>,
  groups: ReadonlyArray<HoleGroup>,
  /** The thread the plan as sent stated over a hole's regions; null or undefined for none. */
  threadOver: (regions: ReadonlyArray<number>) => StatedThread | null | undefined,
  units: Units,
): Array<RefusalLine> => {
  const holeAt = new Map<number, { group: HoleGroup; hole: PlacedHole }>()
  for (const group of groups) {
    for (const hole of group.holes) {
      for (const region of hole.regions) {
        if (!holeAt.has(region)) {
          holeAt.set(region, { group, hole })
        }
      }
    }
  }
  const merged = new Map<string, ThreadRefused>()
  const lines: Array<RefusalClause | ThreadRefused> = []
  for (const clause of clauses) {
    const refused = clause.kind === 'clause' ? threadRefusalOf(clause.text) : null
    const at = refused ? holeAt.get(refused.region) : undefined
    const thread = at ? threadOver(at.hole.regions) : null
    if (!refused || !at || !thread) {
      lines.push(clause)
      continue
    }
    const key = `${at.group.key}\n${thread.name}`
    const seen = merged.get(key)
    if (seen) {
      seen.count += 1
    } else {
      const first = { hole: at.hole, thread, reason: refused.reason, count: 1 }
      merged.set(key, first)
      lines.push(first)
    }
  }
  return lines.map((line) =>
    'kind' in line ? line : { kind: 'thread', text: threadWords(line, units) },
  )
}
