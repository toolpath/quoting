import { partMarked, type PartStage } from '@toolpath/quoting'
import type { PartSummary } from '../api'
import type { FiguresState } from './use-part-figures'

/*
  Which rows the parts list shows, and in what order — the filter chips and the column headers.
  Pure, so the list and its tests agree on what "sorted by cost" means.
*/

/**
 * Where a part stands, for the filter chips: its stage — Plan Part, Review Plan, Estimate or Quote — unless it is
 * flagged or left off the quote. A flag outranks the stage: it is what to look at.
 */
export type PartStanding = 'flagged' | PartStage | 'noQuote'

export const standingOf = (
  part: Pick<PartSummary, 'noQuote' | 'stage'>,
  flagged: boolean,
): PartStanding => (part.noQuote ? 'noQuote' : flagged ? 'flagged' : part.stage)

export type PartFilter = 'all' | PartStanding

export const PART_FILTERS: ReadonlyArray<{ key: PartFilter; label: string }> = [
  { key: 'all', label: 'All' },
  { key: 'setup', label: 'Plan Part' },
  { key: 'review', label: 'Review Plan' },
  { key: 'estimate', label: 'Estimate' },
  { key: 'quote', label: 'Quote' },
  { key: 'flagged', label: 'Flagged' },
  { key: 'noQuote', label: 'No quote' },
]

export const SORT_KEYS = [
  'name',
  'material',
  'quantity',
  'machiningTime',
  'machiningCost',
  'materialCost',
  'setupCost',
  'total',
  'status',
] as const
export type SortKey = (typeof SORT_KEYS)[number]
export interface PartSort {
  key: SortKey
  direction: 'asc' | 'desc'
}

/** Status in the order the work runs: what needs looking at first, what is done, what is off. */
const STANDING_ORDER: Record<PartStanding, number> = {
  flagged: 0,
  setup: 1,
  review: 2,
  estimate: 3,
  quote: 4,
  noQuote: 5,
}

/** A row's value for a column, or null when it has none yet (not priced, still loading). */
const valueOf = (
  part: PartSummary,
  key: SortKey,
  state: FiguresState | undefined,
  flagged: boolean,
): string | number | null => {
  if (key === 'name') {
    return part.name.toLowerCase()
  }
  if (key === 'material') {
    return part.material?.toLowerCase() ?? null
  }
  if (key === 'status') {
    return STANDING_ORDER[standingOf(part, flagged)]
  }
  const figures = state?.state === 'ready' ? state.figures : null
  if (!figures) {
    return null
  }
  if (key === 'quantity') {
    return figures.assemblyQuantity
  }
  if (!figures.priced) {
    return null
  }
  const { breakdown, quantity } = figures
  switch (key) {
    case 'machiningTime':
      return breakdown.machining.secondsEach * quantity
    case 'machiningCost':
      return breakdown.machining.costEach * quantity
    case 'materialCost':
      return breakdown.material.cost
    case 'setupCost':
      return breakdown.setup.cost
    case 'total':
      return figures.costTotal
  }
}

/**
 * Whether the search box's words are in the part's name, its assembly's, its material or finish,
 * or the file it was uploaded as — any case. An empty search matches every part; the page trims it.
 */
export const matchesSearch = (
  part: Pick<PartSummary, 'name' | 'assemblyName' | 'material' | 'finish' | 'sourceFilename'>,
  search: string,
): boolean => {
  const words = search.toLowerCase()
  return (
    words === '' ||
    [part.name, part.assemblyName, part.material, part.finish, part.sourceFilename].some((field) =>
      field?.toLowerCase().includes(words),
    )
  )
}

/**
 * The parts to show: those the search and the filter keep, in the sort's order. A part with no
 * value for the column goes last whichever way it runs — a missing figure is not the smallest one.
 * Ties keep the list's own order, so sorting by status leaves each group as it was uploaded.
 */
export const visibleParts = (
  parts: ReadonlyArray<PartSummary>,
  {
    search = '',
    filter,
    sort,
    figures,
    flagged,
  }: {
    search?: string
    filter: PartFilter
    sort: PartSort | null
    figures: ReadonlyMap<string, FiguresState>
    flagged: (partId: string) => boolean
  },
): Array<PartSummary> => {
  const kept = parts.filter(
    (part) =>
      matchesSearch(part, search) &&
      (filter === 'all' || standingOf(part, flagged(part.id)) === filter),
  )
  if (!sort) {
    return kept
  }
  const sign = sort.direction === 'asc' ? 1 : -1
  return kept
    .map((part, index) => ({
      part,
      index,
      value: valueOf(part, sort.key, figures.get(part.id), flagged(part.id)),
    }))
    .sort((a, b) => {
      if (a.value === null || b.value === null) {
        return a.value === b.value ? a.index - b.index : a.value === null ? 1 : -1
      }
      const order =
        typeof a.value === 'string' && typeof b.value === 'string'
          ? a.value.localeCompare(b.value)
          : Number(a.value) - Number(b.value)
      return order === 0 ? a.index - b.index : order * sign
    })
    .map(({ part }) => part)
}

/**
 * How many parts each chip would show, for the counts beside them: the parts marked, a body not
 * quoted being none.
 */
export const standingCounts = (
  parts: ReadonlyArray<PartSummary>,
  flagged: (partId: string) => boolean,
): Record<PartFilter, number> => {
  const marked = parts.filter(partMarked)
  const counts: Record<PartFilter, number> = {
    all: marked.length,
    flagged: 0,
    setup: 0,
    review: 0,
    estimate: 0,
    quote: 0,
    noQuote: 0,
  }
  for (const part of marked) {
    counts[standingOf(part, flagged(part.id))] += 1
  }
  return counts
}
