import type { PartReview } from '@toolpath/quoting'
import { describe, expect, it } from 'vitest'
import type { PartSummary } from '../api'
import type { PartFigures } from './part-figures'
import {
  matchesSearch,
  PART_FILTERS,
  standingCounts,
  standingOf,
  visibleParts,
  type PartFilter,
} from './part-sort'
import type { FiguresState } from './use-part-figures'

const part = (id: string, overrides: Partial<PartSummary> = {}): PartSummary =>
  ({
    id,
    name: id,
    material: null,
    noQuote: false,
    ...at('new'),
    ...overrides,
  }) as PartSummary

/** A priced part in the stage its review puts it in. */
const at = (review: PartReview): Pick<PartSummary, 'stage' | 'state'> => ({
  stage: review === 'approved' ? 'quote' : review === 'confirmed' ? 'estimate' : 'setup',
  state: { kind: 'priced', review, edited: false },
})

const priced = (total: number): FiguresState => ({
  state: 'ready',
  stale: false,
  figures: {
    priced: true,
    quantity: 1,
    assemblyQuantity: 1,
    costTotal: total,
    breakdown: {
      machining: { secondsEach: total, costEach: total, timeEdited: false, costEdited: false },
      material: { cost: 0, edited: false },
      setup: { cost: 0, edited: false },
    },
  } as unknown as PartFigures,
})

const none = () => false

describe('a part’s standing', () => {
  it('puts No quote first, then a flag, then the stage', () => {
    expect(standingOf(part('a', { noQuote: true }), true)).toBe('noQuote')
    expect(standingOf(part('a', at('approved')), true)).toBe('flagged')
    expect(standingOf(part('a', at('approved')), false)).toBe('quote')
    expect(standingOf(part('a', at('confirmed')), false)).toBe('estimate')
    expect(standingOf(part('a'), false)).toBe('setup')
  })
})

describe('the parts shown', () => {
  const parts = [
    part('cheap'),
    part('dear', at('approved')),
    part('unpriced'),
    part('off', { noQuote: true }),
  ]
  const figures = new Map([
    ['cheap', priced(10)],
    ['dear', priced(90)],
    ['off', priced(50)],
  ])

  it('keeps only the chip’s parts', () => {
    const flagged = (id: string) => id === 'cheap'
    expect(
      visibleParts(parts, { filter: 'flagged', sort: null, figures, flagged }).map((p) => p.id),
    ).toEqual(['cheap'])
    expect(standingCounts(parts, flagged)).toEqual({
      all: 4,
      flagged: 1,
      setup: 1,
      review: 0,
      estimate: 0,
      quote: 1,
      noQuote: 1,
    })
  })

  it('counts on the chips the parts marked only: a body not quoted is none of them', () => {
    const body = part('body', { unmarked: true })
    expect(standingCounts([...parts, body], none)).toMatchObject({ all: 4, setup: 2 })
  })

  it('orders by status, New before Estimate approved', () => {
    const staged = [part('approved', at('approved')), part('new')]
    expect(
      visibleParts(staged, {
        filter: 'all',
        sort: { key: 'status', direction: 'asc' },
        figures,
        flagged: none,
      }).map((p) => p.id),
    ).toEqual(['new', 'approved'])
  })

  it('names its chips by the part’s stage', () => {
    expect(PART_FILTERS.map((f) => f.label)).toEqual([
      'All',
      'Plan Part',
      'Review Plan',
      'Estimate',
      'Quote',
      'Flagged',
      'No quote',
    ])
  })

  it('sorts either way, with a part that has no figure last both times', () => {
    const sort = (direction: 'asc' | 'desc') =>
      visibleParts(parts, {
        filter: 'all',
        sort: { key: 'total', direction },
        figures,
        flagged: none,
      }).map((p) => p.id)
    expect(sort('asc')).toEqual(['cheap', 'off', 'dear', 'unpriced'])
    expect(sort('desc')).toEqual(['dear', 'off', 'cheap', 'unpriced'])
  })

  it('sorts by status in the order the work runs', () => {
    expect(
      visibleParts(parts, {
        filter: 'all',
        sort: { key: 'status', direction: 'asc' },
        figures,
        flagged: (id) => id === 'unpriced',
      }).map((p) => p.id),
    ).toEqual(['unpriced', 'cheap', 'dear', 'off'])
  })
})

describe('the search', () => {
  const bolt = part('bolt', {
    name: 'Bolt',
    assemblyName: 'Fixture',
    material: '6061-T6',
    finish: 'Anodized',
    sourceFilename: 'fixture.step',
  })

  it('matches a part’s name, assembly, material, finish or file, in any case', () => {
    for (const search of ['bolt', 'FIXTURE', '6061', 'anod', 'fixture.step', 'Bolt', '']) {
      expect(matchesSearch(bolt, search)).toBe(true)
    }
    expect(matchesSearch(bolt, 'washer')).toBe(false)
  })

  it('keeps only the parts it matches, with the chip’s filter', () => {
    const parts = [bolt, part('washer', { name: 'Washer' }), part('nut', { name: 'Nut' })]
    const shown = (search: string, filter: PartFilter = 'all') =>
      visibleParts(parts, { search, filter, sort: null, figures: new Map(), flagged: none }).map(
        (p) => p.id,
      )
    expect(shown('')).toEqual(['bolt', 'washer', 'nut'])
    expect(shown('wash')).toEqual(['washer'])
    expect(shown('wash', 'quote')).toEqual([])
  })
})
