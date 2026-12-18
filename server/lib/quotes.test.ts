import { afterEach, describe, expect, it, vi } from 'vitest'
import { AssemblyShape } from '../data/entities/assembly-shape'
import { Part } from '../data/entities/part'
import { Quote } from '../data/entities/quote'
import { QuoteRevision } from '../data/entities/quote-revision'
import { containsPattern, pageCountFor, parsePage, parseSearch, PAGE_SIZE } from './paging'
import { listQuotes, type QuoteListFilters } from './quotes'

const mocks = vi.hoisted(() => ({ tagsForQuotes: vi.fn() }))

vi.mock('../data/db', () => ({ getDb: async () => ({}) }))
vi.mock('./part-pipeline', () => ({
  partStandingsFor: async () => new Map(),
  hasPlanned: () => false,
  resultsVersionOf: () => 0,
}))
vi.mock('./part-flags', () => ({ flaggedParts: async () => new Set() }))
vi.mock('./part-dfm', () => ({ dfmSummaries: async () => new Map() }))
vi.mock('./tags', () => ({ tagsForQuotes: mocks.tagsForQuotes }))
vi.mock('./profiles', () => ({ estimateProfiles: { findMany: async () => new Map() } }))
describe('paging', () => {
  it.each([
    ['2', 2],
    [null, 1],
    ['0', 1],
    ['-3', 1],
    ['banana', 1],
    ['1.5', 1],
  ])('reads page %s as %i', (input, expected) => {
    expect(parsePage(input)).toBe(expected)
  })

  it('treats whitespace and absence as an unfiltered listing', () => {
    expect(parseSearch('   ')).toBe('')
    expect(parseSearch(null)).toBe('')
    expect(parseSearch('  lego ')).toBe('lego')
  })

  it('never reports fewer than one page', () => {
    expect(pageCountFor(0)).toBe(1)
    expect(pageCountFor(PAGE_SIZE)).toBe(1)
    expect(pageCountFor(PAGE_SIZE + 1)).toBe(2)
  })

  it('escapes ILIKE wildcards, so a search for % is not a search for everything', () => {
    expect(containsPattern('100%')).toBe('%100\\%%')
    expect(containsPattern('a_b')).toBe('%a\\_b%')
    expect(containsPattern('back\\slash')).toBe('%back\\\\slash%')
  })
})

/** A query builder that records its conditions and answers one page of `quotes` out of `total`. */
const recordQuery = (
  quotes: Array<Partial<Quote>>,
  total: number,
  open: Array<Partial<QuoteRevision>> = [],
) => {
  const conditions: Array<string> = []
  const where = (sql: string) => {
    conditions.push(sql)
    return builder
  }
  const builder = {
    innerJoinAndSelect: () => builder,
    orderBy: () => builder,
    skip: () => builder,
    take: () => builder,
    where,
    andWhere: where,
    getManyAndCount: async () => [quotes, total],
  }
  vi.spyOn(Quote, 'createQueryBuilder').mockReturnValue(builder as never)
  const revisions = { where: () => revisions, andWhere: () => revisions, getMany: async () => open }
  vi.spyOn(QuoteRevision, 'createQueryBuilder').mockReturnValue(revisions as never)
  return conditions
}

const NONE: QuoteListFilters = {
  search: '',
  tagIds: [],
  status: null,
  customerId: null,
  createdFrom: null,
  createdTo: null,
}
const QUOTE = {
  id: 'quote-1',
  reference: 'Q-1',
  customer: { id: 'c', firstName: null, lastName: null, companyName: 'Acme' },
  createdAt: new Date('2026-10-01T12:00:00Z'),
  dueAt: null,
  expiresAt: null,
} as unknown as Quote

afterEach(() => {
  vi.restoreAllMocks()
  mocks.tagsForQuotes.mockReset()
})

describe('listQuotes', () => {
  // Tenant scope: tag ids come from the query string, so another workspace's tag must match
  // nothing.
  it('scopes the tag filter to the workspace', async () => {
    mocks.tagsForQuotes.mockResolvedValue(new Map())
    const conditions = recordQuery([], 0)
    await listQuotes('workspace-1', 1, { ...NONE, tagIds: ['a'] })
    expect(conditions[1]).toContain('t."workspaceId" = :workspaceId')
  })

  it('reads the page’s tags in one query', async () => {
    const tag = { id: 't', name: 'Rush', color: 'red' }
    mocks.tagsForQuotes.mockResolvedValue(new Map([['quote-1', [tag]]]))
    recordQuery([QUOTE, { ...QUOTE, id: 'quote-2' }], 2)
    const page = await listQuotes('workspace-1', 1, NONE)
    expect(mocks.tagsForQuotes).toHaveBeenCalledExactlyOnceWith(['quote-1', 'quote-2'])
    expect(page.quotes.map((quote) => quote.tags)).toEqual([[tag], []])
  })
})

describe('listQuotes part summaries', () => {
  /** A part of `quote-1`'s open revision, with what its summary reads. */
  const part = (id: string, fields: Partial<Part>): Part =>
    ({
      id,
      revisionId: 'rev-1',
      assemblyId: 'assembly-1',
      assembly: { id: 'assembly-1', noQuote: false, name: 'Bracket', quantity: 1 },
      directionsJobId: null,
      directionsAsked: null,
      directionsVersion: 0,
      directionColors: null,
      machineProfileId: null,
      estimateProfileId: null,
      machiningStock: null,
      unmarked: false,
      shapeIndex: 0,
      shapeCount: 1,
      stockBodiesTaken: 0,
      countOverride: null,
      length: null,
      width: null,
      height: null,
      ...fields,
    }) as unknown as Part

  const withParts = (parts: Array<Part>) => {
    mocks.tagsForQuotes.mockResolvedValue(new Map())
    recordQuery([QUOTE], 1, [{ id: 'rev-1', quoteId: 'quote-1', estimateProfileId: null }])
    const query = {
      innerJoinAndSelect: () => query,
      where: () => query,
      orderBy: () => query,
      addOrderBy: () => query,
      getMany: async () => parts,
    }
    vi.spyOn(Part, 'createQueryBuilder').mockReturnValue(query as never)
    vi.spyOn(AssemblyShape, 'find').mockResolvedValue([])
  }

  // A reload reads a pending custom direction as analyzing only from this list (D-79): one
  // dropped here would read failed while Toolpath is still on it.
  it('carries each part’s directions asked, and none as an empty list', async () => {
    const down = { x: 0, y: -1, z: 0 }
    withParts([
      part('asked', { directionsJobId: 'job-1', directionsAsked: [down] }),
      part('never', { directionsAsked: null }),
    ])
    const page = await listQuotes('workspace-1', 1, NONE)
    expect(
      page.quotes[0]?.parts.map(({ id, directionsPending, directionsAsked }) => ({
        id,
        directionsPending,
        directionsAsked,
      })),
    ).toEqual([
      { id: 'asked', directionsPending: true, directionsAsked: [down] },
      { id: 'never', directionsPending: false, directionsAsked: [] },
    ])
  })

  it('carries each part’s row colours and its old direction colours, what does not read dropped', async () => {
    const up = { x: 0, y: 0, z: 1 }
    withParts([
      part('picked', {
        rowColors: [
          { row: 's1', color: 1 },
          { row: '', color: 2 },
        ],
        directionColors: [{ direction: up, color: 3 }],
      }),
      part('none', { rowColors: null as never, directionColors: null as never }),
    ])
    const page = await listQuotes('workspace-1', 1, NONE)
    expect(
      page.quotes[0]?.parts.map(({ id, rowColors, directionColors }) => ({
        id,
        rowColors,
        directionColors,
      })),
    ).toEqual([
      {
        id: 'picked',
        rowColors: [{ row: 's1', color: 1 }],
        directionColors: [{ direction: up, color: 3 }],
      },
      { id: 'none', rowColors: [], directionColors: [] },
    ])
  })
})
