import { beforeEach, describe, expect, it, vi } from 'vitest'
import { completeParts, createRevision } from './quote-writes'

/*
  Revising a quote copies its assemblies, then their parts into the copies; signing a revision off
  signs its assemblies off.
*/

const mocks = vi.hoisted(() => ({
  saved: [] as Array<Record<string, unknown>>,
  update: vi.fn(),
  /** The estimate stored for a part, by part id: none unless a test stores one. */
  estimates: new Map<string, Record<string, unknown>>(),
}))

const ASSEMBLIES = [
  {
    id: 'assembly-1',
    name: 'bracket.step',
    sourceFilename: 'bracket.step',
    engineFileId: 'file-1',
    stage: 'quote',
    completedAt: new Date(),
    quantity: 4,
    noQuote: false,
    deliveryMode: null as 'assembly' | 'parts' | null,
    position: 0,
  },
  {
    id: 'assembly-2',
    name: 'plate.step',
    sourceFilename: null,
    engineFileId: null,
    stage: 'review',
    completedAt: null,
    quantity: 1,
    noQuote: true,
    deliveryMode: null,
    position: 2,
  },
]
const PARTS = [
  {
    id: 'part-1',
    assemblyId: 'assembly-1',
    shapeCount: 2,
    countOverride: null,
    machiningStock: { mode: 'body' as const, bodyIndex: 4, shapeIndex: 1 },
    stockBodiesTaken: 0,
    position: 0,
    processId: 'three-axis',
    rowColors: [{ row: 's1', color: 5 }],
    directionColors: [{ direction: { x: 0, y: 0, z: 1 }, color: 6 }],
  },
  {
    id: 'part-2',
    assemblyId: 'assembly-1',
    shapeCount: 1,
    countOverride: 0,
    // A body the shop unmarked: still one on the copy.
    unmarked: true,
    machiningStock: null,
    stockBodiesTaken: 1,
    position: 1,
  },
  {
    id: 'part-3',
    assemblyId: 'assembly-2',
    shapeCount: 1,
    countOverride: 3,
    machiningStock: null,
    stockBodiesTaken: 0,
    position: 2,
  },
].map((part) => ({
  unmarked: false,
  ...part,
  pipelineJobId: null,
  revisionId: 'rev-1',
  name: part.id,
  // The bracket's parts are made of its stored shapes; the plate's shape was never stored.
  shapeId:
    ({ 'part-1': 'shape-plate', 'part-2': 'shape-bolt' } as Record<string, string>)[part.id] ??
    null,
}))
const BODY = { index: 0, name: 'Plate', faceCount: 6, boundingBox: null, placements: [] }
const SHAPES = [
  {
    id: 'shape-plate',
    name: 'Plate',
    shapeIndex: 0,
    bodyIndex: 0,
    partId: 'part-1',
    bodies: [BODY],
  },
  { id: 'shape-bolt', name: 'Bolt', shapeIndex: 1, bodyIndex: 1, partId: 'part-2', bodies: null },
  // A shape whose part was deleted.
  { id: 'shape-pin', name: 'Pin', shapeIndex: 2, bodyIndex: 3, partId: null, bodies: null },
].map((shape) => ({
  ...shape,
  assemblyId: 'assembly-1',
  count: 1,
  enginePartId: `engine-${shape.bodyIndex}`,
  // Its display mesh, landed: the copy draws and measures it the same.
  meshJobId: `mesh-${shape.bodyIndex}`,
  meshStatus: 'ready',
  meshBounds: { length: 10, width: 20, height: 30 + shape.bodyIndex },
  meshFailure: null,
}))

const manager = {
  createQueryBuilder: () => {
    const query = {
      innerJoin: () => query,
      where: () => query,
      andWhere: () => query,
      getOne: async () => ({ id: 'rev-1', number: 1, lineItems: [], leadTime: null }),
    }
    return query
  },
  create: (entity: { name: string }, row: Record<string, unknown>) => ({
    entity: entity.name,
    ...row,
  }),
  save: async (row: Record<string, unknown>) => {
    mocks.saved.push(row)
    return { ...row, id: `copy-of-${String(row.id ?? row.name ?? row.number)}` }
  },
  find: async (entity: { name: string }) =>
    entity.name === 'Assembly'
      ? ASSEMBLIES
      : entity.name === 'Part'
        ? PARTS
        : entity.name === 'AssemblyShape'
          ? SHAPES
          : [],
  findOne: async (entity: { name: string }, { where }: { where: { partId?: string } }) =>
    entity.name === 'PartEstimate' ? (mocks.estimates.get(where.partId ?? '') ?? null) : null,
  update: mocks.update,
}
vi.mock('../data/db', () => ({
  getDb: async () => ({ transaction: async (run: (m: unknown) => unknown) => run(manager) }),
}))

beforeEach(() => {
  mocks.saved = []
  mocks.estimates.clear()
  mocks.update.mockReset()
})

/** What was saved of one entity. */
const savedOf = (entity: string) => mocks.saved.filter((row) => row.entity === entity)

describe('createRevision', () => {
  it('copies each assembly — out of Quote, unapproved, with its quantity and No quote — then its parts into it', async () => {
    await createRevision('workspace-1', 'quote-1')
    expect(savedOf('Assembly')).toEqual([
      expect.objectContaining({
        name: 'bracket.step',
        engineFileId: 'file-1',
        stage: 'estimate',
        quantity: 4,
        noQuote: false,
        position: 0,
      }),
      expect.objectContaining({ name: 'plate.step', stage: 'review', quantity: 1, noQuote: true }),
    ])
    expect(savedOf('Assembly')[0]).not.toHaveProperty('completedAt')
    // Each copy in its assembly's copy, with its count, its mark, its stock body and its bodies
    // taken.
    expect(
      savedOf('Part').map(
        ({
          name,
          assemblyId,
          shapeCount,
          countOverride,
          unmarked,
          machiningStock,
          stockBodiesTaken,
        }) => ({
          name,
          assemblyId,
          shapeCount,
          countOverride,
          unmarked,
          machiningStock,
          stockBodiesTaken,
        }),
      ),
    ).toEqual([
      {
        name: 'part-1',
        assemblyId: 'copy-of-bracket.step',
        shapeCount: 2,
        countOverride: null,
        unmarked: false,
        machiningStock: { mode: 'body' as const, bodyIndex: 4, shapeIndex: 1 },
        stockBodiesTaken: 0,
      },
      {
        name: 'part-2',
        assemblyId: 'copy-of-bracket.step',
        shapeCount: 1,
        countOverride: 0,
        unmarked: true,
        machiningStock: null,
        stockBodiesTaken: 1,
      },
      {
        name: 'part-3',
        assemblyId: 'copy-of-plate.step',
        shapeCount: 1,
        countOverride: 3,
        unmarked: false,
        machiningStock: null,
        stockBodiesTaken: 0,
      },
    ])
  })

  it('copies the process each part was started from', async () => {
    await createRevision('workspace-1', 'quote-1')
    expect(savedOf('Part').map(({ processId }) => processId)).toEqual([
      'three-axis',
      undefined,
      undefined,
    ])
  })

  it('says this release made each copy, for the pods of the one before', async () => {
    await createRevision('workspace-1', 'quote-1')
    expect(savedOf('Part').map(({ pipelineMoves }) => pipelineMoves)).toEqual([1, 1, 1])
  })

  it('copies the colours picked for each part’s rows, and those picked before for its directions', async () => {
    await createRevision('workspace-1', 'quote-1')
    expect(savedOf('Part')[0]).toMatchObject({
      rowColors: [{ row: 's1', color: 5 }],
      directionColors: [{ direction: { x: 0, y: 0, z: 1 }, color: 6 }],
    })
  })

  it('keeps a revised quote’s offers and delivery mode', async () => {
    const offer = {
      version: 1,
      revision: 4,
      nextId: 6,
      quantities: [{ id: 'q1', quantity: 4, discountPercent: 0, assemblyQuantity: 4 }],
      deliveries: [{ id: 'd5', source: 'rush', name: 'Rush' }],
      options: [{ quantityId: 'q1', deliveryId: 'd5', businessDays: 10, markupPercent: 25 }],
    }
    mocks.estimates.set('part-1', { partId: 'part-1', patches: {}, userLines: [], offer })
    // A part estimated and never given options: it still reads its starting offer on the copy.
    mocks.estimates.set('part-3', { partId: 'part-3', patches: {}, userLines: [], offer: null })
    ASSEMBLIES[0]!.deliveryMode = 'parts'
    try {
      await createRevision('workspace-1', 'quote-1')
    } finally {
      ASSEMBLIES[0]!.deliveryMode = null
    }
    // The ids and the revision as they were: a customer's pick of d5 still names Rush.
    expect(savedOf('PartEstimate')).toEqual([
      expect.objectContaining({ partId: 'copy-of-part-1', offer }),
      expect.objectContaining({ partId: 'copy-of-part-3', offer: null }),
    ])
    expect(savedOf('Assembly').map(({ deliveryMode }) => deliveryMode)).toEqual(['parts', null])
  })

  it('copies each assembly’s shapes into its copy, each naming its part’s copy', async () => {
    await createRevision('workspace-1', 'quote-1')
    expect(savedOf('AssemblyShape')).toEqual(
      SHAPES.map(({ id: _id, partId: _partId, ...shape }) => ({
        entity: 'AssemblyShape',
        ...shape,
        assemblyId: 'copy-of-bracket.step',
        // Named once its part's copy is made.
        partId: null,
      })),
    )
    // Each part's copy names its shape's copy; a part of no stored shape, none.
    expect(savedOf('Part').map(({ name, shapeId }) => [name, shapeId])).toEqual([
      ['part-1', 'copy-of-Plate'],
      ['part-2', 'copy-of-Bolt'],
      ['part-3', null],
    ])
    // Each shape's copy names its part's copy; a shape with none — never marked, or its part
    // deleted — stays without one.
    expect(
      mocks.update.mock.calls.filter(
        ([entity]) => (entity as { name: string }).name === 'AssemblyShape',
      ),
    ).toEqual([
      [expect.anything(), { id: 'copy-of-Plate' }, { partId: 'copy-of-part-1' }],
      [expect.anything(), { id: 'copy-of-Bolt' }, { partId: 'copy-of-part-2' }],
    ])
  })

  it('copies a part’s plan as edited, whether Toolpath may add folders, its threads and its hole splits too', async () => {
    const draft = {
      partId: 'part-1',
      // With the version its plan is stamped with, so the copy reads it as its latest save.
      plan: { mayAddSetups: true, setups: [], version: 3 },
      version: 3,
      setups: [],
      kernelVersion: 'k1',
      doneRegions: [4],
      doneKernelVersion: 'k1',
      additionalDirections: [],
      threads: [{ regions: [3], preparationId: 'prep-1', threading: null }],
      holeSplits: [{ regions: [7, 8], preparationId: 'prep-1', from: null }],
    }
    const findOne = manager.findOne
    manager.findOne = async (entity: { name: string }, { where }: { where: { partId?: string } }) =>
      entity.name === 'PartPlanDraft' && where.partId === 'part-1' ? draft : null
    try {
      await createRevision('workspace-1', 'quote-1')
    } finally {
      manager.findOne = findOne
    }
    expect(savedOf('PartPlanDraft')).toEqual([
      { entity: 'PartPlanDraft', ...draft, partId: 'copy-of-part-1' },
    ])
  })
})

describe('completeParts', () => {
  it('signs off every assembly on the quote, keeping an approval already given, and moves it to Quote', async () => {
    const now = new Date()
    await completeParts(manager as never, 'rev-1', now)
    expect(mocks.update.mock.calls).toEqual([
      [
        expect.objectContaining({ name: 'Assembly' }),
        { revisionId: 'rev-1', noQuote: false, completedAt: expect.anything() },
        { completedAt: now },
      ],
      [
        expect.objectContaining({ name: 'Assembly' }),
        { revisionId: 'rev-1', noQuote: false },
        { stage: 'quote' },
      ],
    ])
  })
})
