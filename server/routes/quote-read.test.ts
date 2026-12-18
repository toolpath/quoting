import { Hono } from 'hono'
import { FindOperator } from 'typeorm'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { registerQuotes } from './quotes'
import type * as PartPipelineModule from '../lib/part-pipeline'
import type * as PartFlagsModule from '../lib/part-flags'
import type * as PartDfmModule from '../lib/part-dfm'
import type * as StockBodySizeModule from '../lib/stock-body-size'
import type * as RevisionHoldsModule from '../lib/revision-holds'
import type * as PurchaseOrdersModule from '../lib/purchase-orders'
import type * as TagsModule from '../lib/tags'

/*
  Reading a quote through its route, with the database stood in for: the parts a revision holds
  come back whole whatever the page searches for, since its list searches them itself.
*/

/** A shape of an assembly's file, as stored. */
interface Shape {
  assemblyId: string
  shapeIndex: number
  name: string | null
  partId: string | null
  enginePartId: string | null
  assembly: { id: string; name: string }
}

/** Whether a stored value is one a find's `where` asks for: `In`, `IsNull`, `Not`, or equal. */
const matches = (value: unknown, wanted: unknown): boolean => {
  if (!(wanted instanceof FindOperator)) {
    return value === wanted
  }
  if (wanted.type === 'in') {
    return (wanted.value as Array<unknown>).includes(value)
  }
  if (wanted.type === 'isNull') {
    return value === null
  }
  if (wanted.type === 'not') {
    return !matches(value, wanted.child ?? wanted.value)
  }
  throw new Error(`No stand-in for ${wanted.type}`)
}

const mocks = vi.hoisted(() => ({
  workspaceForRequest: vi.fn(),
  getDb: vi.fn(),
  findQuote: vi.fn(),
  findWorkspace: vi.fn(),
  findRevisions: vi.fn(),
  findPayment: vi.fn(),
  parts: [] as Array<unknown>,
  /** The revisions' assemblies' shapes, as stored: each read picks those its `where` asks for. */
  shapes: [] as Array<Shape>,
}))

vi.mock('../lib/authorize', () => ({ workspaceForRequest: mocks.workspaceForRequest }))
vi.mock('../data/db', () => ({ getDb: mocks.getDb }))
vi.mock('../data/entities/quote', () => ({ Quote: { findOne: mocks.findQuote } }))
vi.mock('../data/entities/workspace', () => ({ Workspace: { findOne: mocks.findWorkspace } }))
vi.mock('../data/entities/quote-revision', () => ({
  QuoteRevision: { find: mocks.findRevisions },
}))
vi.mock('../data/entities/quote-payment', () => ({
  QuotePayment: { findOne: mocks.findPayment },
}))
vi.mock('../data/entities/part', () => ({
  Part: {
    createQueryBuilder: () => {
      const query = {
        innerJoinAndSelect: () => query,
        where: () => query,
        orderBy: () => query,
        addOrderBy: () => query,
        getMany: async () => mocks.parts,
      }
      return query
    },
  },
}))
vi.mock('../data/entities/assembly-shape', () => ({
  AssemblyShape: {
    find: async ({ where }: { where: Record<string, unknown> }) =>
      mocks.shapes.filter((shape) =>
        Object.entries(where).every(([key, wanted]) =>
          matches(shape[key as keyof Shape], wanted as FindOperator<unknown>),
        ),
      ),
  },
}))
vi.mock('../lib/part-pipeline', async (original) => ({
  ...(await original<typeof PartPipelineModule>()),
  partStandingsFor: async () => new Map(),
  hasPlanned: () => false,
}))
vi.mock('../lib/part-flags', async (original) => ({
  ...(await original<typeof PartFlagsModule>()),
  flaggedParts: async () => new Set(),
}))
vi.mock('../lib/part-dfm', async (original) => ({
  ...(await original<typeof PartDfmModule>()),
  dfmSummaries: async () => new Map(),
}))
vi.mock('../lib/stock-body-size', async (original) => ({
  ...(await original<typeof StockBodySizeModule>()),
}))
vi.mock('../lib/revision-holds', async (original) => ({
  ...(await original<typeof RevisionHoldsModule>()),
  orderedRevisionIds: async () => new Set(),
}))
vi.mock('../lib/purchase-orders', async (original) => ({
  ...(await original<typeof PurchaseOrdersModule>()),
  purchaseOrderFor: async () => null,
}))
vi.mock('../lib/tags', async (original) => ({
  ...(await original<typeof TagsModule>()),
  tagsForQuotes: async () => new Map(),
}))

const WORKSPACE_ID = '00000000-0000-4000-8000-000000000001'
const QUOTE_ID = '00000000-0000-4000-8000-000000000002'
const REVISION_ID = '00000000-0000-4000-8000-000000000003'

/** A part of the revision's one assembly, "Fixture", as its row reads. */
const part = (id: string, name: string) => ({
  id,
  name,
  revisionId: REVISION_ID,
  assemblyId: 'a1',
  assembly: { noQuote: false, name: 'Fixture', quantity: 1 },
  material: null,
  finish: null,
  sourceFilename: 'fixture.step',
  machineProfileId: null,
  materialId: null,
  toolCrib: null,
  length: null,
  width: null,
  height: null,
  shapeCount: 1,
  shapeIndex: null,
  stockBodiesTaken: 0,
  machiningStock: null,
  countOverride: null,
  unmarked: false,
  directionsJobId: null,
  directionColors: null,
  enginePartId: null,
  analysisJobId: null,
})

const app = () => {
  const api = new Hono()
  registerQuotes(api)
  return api
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.shapes = []
  mocks.workspaceForRequest.mockResolvedValue({ workspace: { id: WORKSPACE_ID }, apiKey: null })
  mocks.getDb.mockResolvedValue({ manager: {} })
  mocks.findQuote.mockResolvedValue({
    id: QUOTE_ID,
    reference: null,
    customer: { id: 'c1', firstName: null, lastName: null, companyName: 'Acme', email: null },
    createdAt: new Date(0),
    dueAt: null,
    expiresAt: null,
  })
  mocks.findWorkspace.mockResolvedValue(null)
  mocks.findRevisions.mockResolvedValue([
    {
      id: REVISION_ID,
      number: 1,
      lockedAt: null,
      createdAt: new Date(0),
      sentAt: null,
      outcome: null,
      lineItems: [],
      leadTime: null,
      estimateProfileId: null,
      payToken: null,
    },
  ])
  mocks.findPayment.mockResolvedValue(null)
  mocks.parts = [part('p1', 'Plate'), part('p2', 'Bolt')]
})

describe('GET /api/quotes/:id', () => {
  it('returns every part of the revision whatever ?q= searches for', async () => {
    const response = await app().request(`/api/quotes/${QUOTE_ID}?q=bolt`)
    expect(response.status).toBe(200)
    const quote = (await response.json()) as { partCount: number; parts: Array<{ id: string }> }
    expect(quote.parts.map((each) => each.id)).toEqual(['p1', 'p2'])
    expect(quote.partCount).toBe(2)
  })

  it('counts the parts marked, listing every part', async () => {
    mocks.parts = [part('p1', 'Plate'), { ...part('p2', 'Bolt'), unmarked: true }]
    const response = await app().request(`/api/quotes/${QUOTE_ID}`)
    const quote = (await response.json()) as { partCount: number; parts: Array<{ id: string }> }
    expect(quote.parts.map((each) => each.id)).toEqual(['p1', 'p2'])
    expect(quote.partCount).toBe(1)
  })

  /** A shape of the file: with a part (`partId`), or none; made a part of by Toolpath, or not. */
  const shape = (
    shapeIndex: number,
    { partId = null as string | null, made = true, assemblyId = 'a1' } = {},
  ): Shape => ({
    assemblyId,
    shapeIndex,
    name: null,
    partId,
    enginePartId: made ? `engine-${shapeIndex}` : null,
    assembly: { id: assemblyId, name: 'frame' },
  })
  const unmarkedOf = async () => {
    const response = await app().request(`/api/quotes/${QUOTE_ID}`)
    const quote = (await response.json()) as {
      parts: Array<{ assemblyBodiesUnmarked: number }>
    }
    return quote.parts.map((each) => each.assemblyBodiesUnmarked)
  }

  it('says on every part how many of its assembly’s bodies are not quoted', async () => {
    mocks.parts = [
      { ...part('p1', 'Plate'), shapeIndex: 0 },
      { ...part('p2', 'Bolt'), shapeIndex: 1, unmarked: true },
    ]
    mocks.shapes = [
      shape(0, { partId: 'p1' }),
      shape(1, { partId: 'p2' }),
      shape(2),
      shape(3),
      shape(0, { assemblyId: 'a9' }),
    ]
    // Two shapes with no part, and the part not marked: not the shapes with parts, nor another
    // assembly's.
    expect(await unmarkedOf()).toEqual([3, 3])
  })

  it('says the body of its file each part is cut from, or none', async () => {
    mocks.parts = [
      {
        ...part('p1', 'Plate'),
        shapeIndex: 1,
        machiningStock: { mode: 'body' as const, bodyIndex: 0, shapeIndex: 0 },
      },
      { ...part('p2', 'Bolt'), shapeIndex: 2 },
    ]
    const response = await app().request(`/api/quotes/${QUOTE_ID}`)
    const quote = (await response.json()) as { parts: Array<{ stockBodyIndex: number | null }> }
    expect(quote.parts.map((each) => each.stockBodyIndex)).toEqual([0, null])
  })

  it('leaves out a shape Toolpath made no part of: it can’t be marked', async () => {
    mocks.parts = [{ ...part('p1', 'Plate'), shapeIndex: 0 }]
    mocks.shapes = [shape(0, { partId: 'p1' }), shape(1), shape(2, { made: false })]
    expect(await unmarkedOf()).toEqual([1])
  })

  it('leaves out the blank a part marked is cut from, with no part or one not marked', async () => {
    const cut = {
      ...part('p1', 'Plate'),
      shapeIndex: 1,
      machiningStock: { mode: 'body' as const, bodyIndex: 0, shapeIndex: 0 },
    }
    mocks.shapes = [shape(0), shape(1, { partId: 'p1' })]
    mocks.parts = [cut]
    expect(await unmarkedOf()).toEqual([0])
    // The upload's part of the blank, flagged not marked: no more a body left off.
    mocks.shapes = [shape(0, { partId: 'p0' }), shape(1, { partId: 'p1' })]
    mocks.parts = [{ ...part('p0', 'Blank'), shapeIndex: 0, unmarked: true }, cut]
    expect(await unmarkedOf()).toEqual([0, 0])
    // Cut by a part not marked, it is a body left off again, as that part is.
    mocks.parts = [
      { ...part('p0', 'Blank'), shapeIndex: 0, unmarked: true },
      { ...cut, unmarked: true },
    ]
    expect(await unmarkedOf()).toEqual([2, 2])
  })
})
