import { beforeEach, describe, expect, it, vi } from 'vitest'
import { STOCK_BODY_REFUSALS, type PlanStock } from '@toolpath/quoting/inputs'
import { STOCK_LEAVES_NONE_MADE } from '@toolpath/quoting'
import {
  assemblyBodies,
  measureStockBodies,
  recountWithCount,
  recountWithout,
  resolveStockBody,
  STOCK_BODY_OWN_SHAPE,
  stockBodyRecount,
  stockBodyTaken,
  writeRecount,
} from './stock-bodies'
import { log } from '../log'

const mocks = vi.hoisted(() => ({
  findWorkspacePart: vi.fn(),
  findWorkspaceAssembly: vi.fn(),
  parts: vi.fn<() => Promise<unknown>>(),
  update: vi.fn(),
  bodies: vi.fn(),
  requestRun: vi.fn(),
  sizeNeeded: vi.fn(),
  /** The display mesh job that sizes the stock body's shape's part free (`sizingMesh`), or null. */
  sizingMesh: vi.fn(),
  /** The assembly's shapes as stored: none unless a test says. */
  shapes: vi.fn<() => Promise<unknown>>(),
  /** The shapes' bodies stored after a read (`fillShapes`). */
  upsert: vi.fn(),
  /** The stock shapes with no part asked their display meshes, by the parts cut from them. */
  askStockShapeMeshes: vi.fn(),
}))

vi.mock('../data/entities/part', () => ({
  Part: Object.assign(class Part {}, {
    find: async () => mocks.parts(),
    findOne: async ({ where }: { where: { shapeIndex: number } }) =>
      ((await mocks.parts()) as Array<{ shapeIndex: number }>).find(
        (each) => each.shapeIndex === where.shapeIndex,
      ) ?? null,
  }),
}))
vi.mock('../data/entities/assembly-shape', () => ({
  AssemblyShape: Object.assign(class AssemblyShape {}, { find: async () => mocks.shapes() }),
}))
vi.mock('../data/db', () => ({ getDb: async () => ({ manager: { upsert: mocks.upsert } }) }))
const manager = { find: async () => mocks.parts(), update: mocks.update }
vi.mock('./engine', () => ({
  getFileBodies: mocks.bodies,
  UploadError: class UploadError extends Error {},
}))
vi.mock('./workspace-records', () => ({
  findWorkspaceAssembly: mocks.findWorkspaceAssembly,
  findWorkspacePart: mocks.findWorkspacePart,
}))
vi.mock('./part-pipeline', () => ({ requestRun: mocks.requestRun }))
vi.mock('./stock-body-size', () => ({ sizeNeeded: mocks.sizeNeeded }))
vi.mock('./shape-meshes', () => ({
  sizingMesh: mocks.sizingMesh,
  askStockShapeMeshes: mocks.askStockShapeMeshes,
}))

/*
  A bracket (shape 0, body 0), a bolt of three copies (shape 1, bodies 1–3) and a block (shape 2,
  body 4) placed twice.
*/
const placedAt = (x: number) => ({
  location: { x, y: 0, z: 0 },
  axis: { x: 0, y: 0, z: 1 },
  refDirection: { x: 1, y: 0, z: 0 },
})
const BODIES = [
  { index: 0, shape: 0, name: 'Bracket', shapeCount: 1, placements: [placedAt(0)] },
  { index: 1, shape: 1, name: 'Bolt', shapeCount: 3, placements: [placedAt(0)] },
  { index: 2, shape: 1, name: 'Bolt', shapeCount: 3, placements: [placedAt(10)] },
  { index: 3, shape: 1, name: 'Bolt', shapeCount: 3, placements: [placedAt(20)] },
  { index: 4, shape: 4, name: 'Block', shapeCount: 2, placements: [placedAt(0), placedAt(50)] },
]
const part = (
  id: string,
  shapeIndex: number,
  bodyIndex: number,
  shapeCount: number,
  over: Record<string, unknown> = {},
) => ({
  id,
  assemblyId: 'assembly-1',
  engineFileId: 'file-1',
  assembly: { id: 'assembly-1', name: 'bracket.step', engineFileId: 'file-1' },
  shapeIndex,
  bodyIndex,
  shapeCount,
  stockBodiesTaken: 0,
  machiningStock: null as PlanStock | null,
  countOverride: null as number | null,
  unmarked: false,
  ...over,
})
const bracket = part('bracket', 0, 0, 1)
const bolt = part('bolt', 1, 1, 3)
const block = part('block', 2, 4, 1)

/**
 * The same bodies as the assembly's shapes store them (`AssemblyShape.bodies`): each under its
 * shape's first body, without its shape or count, the last shape first.
 */
const STORED = [4, 1, 0].map((first) => ({
  shapeIndex: first === 4 ? 2 : first,
  bodyIndex: first,
  name: BODIES.find((each) => each.index === first)?.name ?? null,
  count: BODIES.find((each) => each.shape === first)?.shapeCount ?? 0,
  bodies: BODIES.filter((each) => each.shape === first).map(({ index, name, placements }) => ({
    index,
    name,
    faceCount: 6,
    boundingBox: null,
    placements,
  })),
}))

/** A body of the file as stock, of the shape given. */
const body = (bodyIndex: number, shapeIndex: number | null) =>
  ({ mode: 'body', bodyIndex, shapeIndex }) as const

beforeEach(() => {
  vi.resetAllMocks()
  const parts = [bracket, bolt, block]
  mocks.parts.mockResolvedValue(parts)
  mocks.findWorkspacePart.mockImplementation(async (_workspace: string, id: string) =>
    ((await mocks.parts()) as typeof parts).find((each) => each.id === id),
  )
  mocks.bodies.mockResolvedValue(BODIES)
  mocks.shapes.mockResolvedValue([])
})

describe('resolveStockBody: a body as Apply sends it, before the hold', () => {
  it('keeps the shape of the body chosen, a copy read as its shape’s', async () => {
    // Bodies 1–3 are the bolt's copies, shape 1; body 4 is the block, shape 2.
    for (const [index, shape] of [
      [1, 1],
      [2, 1],
      [3, 1],
      [4, 2],
    ] as const) {
      expect(await resolveStockBody('tp_key', bracket, index)).toEqual(body(index, shape))
    }
    expect(mocks.bodies).toHaveBeenCalledWith('tp_key', 'file-1')
  })

  it('refuses as Toolpath does: a part of no file, a body the file lacks, the part’s own body', async () => {
    const refused = (code: keyof typeof STOCK_BODY_REFUSALS) => ({
      error: code,
      message: STOCK_BODY_REFUSALS[code],
      status: 400,
    })
    const old = part('old', 0, 0, 1, {
      engineFileId: null,
      assembly: { id: 'assembly-1', name: 'old.step', engineFileId: null },
      bodyIndex: null,
    })
    expect(await resolveStockBody('tp_key', old, 1)).toEqual(refused('stock_body_requires_file'))
    expect(await resolveStockBody('tp_key', bracket, 9)).toEqual(refused('unknown_body'))
    expect(await resolveStockBody('tp_key', bolt, 1)).toEqual(refused('own_body'))
  })

  it('chooses from the shapes stored without reading the file, refusing as it would', async () => {
    mocks.shapes.mockResolvedValue(STORED)
    expect(await resolveStockBody('tp_key', bracket, 2)).toEqual(body(2, 1))
    expect(await resolveStockBody('tp_key', bracket, 9)).toEqual({
      error: 'unknown_body',
      message: STOCK_BODY_REFUSALS.unknown_body,
      status: 400,
    })
    expect(mocks.bodies).not.toHaveBeenCalled()
  })

  it('says why where Toolpath’s file can’t be read', async () => {
    const { UploadError } = await import('./engine')
    mocks.bodies.mockRejectedValue(
      new UploadError('Could not reach Toolpath for the file read.', 502),
    )
    expect(await resolveStockBody('tp_key', bracket, 2)).toEqual({
      error: 'bodies_unavailable',
      message: 'Could not reach Toolpath for the file read.',
      status: 502,
    })
  })
})

describe('stockBodyRecount: the stocks as Apply leaves them, under the hold', () => {
  const named = <P extends { id: string }>(each: P) => ({ ...each, name: each.id })
  /** The assembly recounted with `stocks` applied, each part's [taken, before, after]. */
  const recounted = (
    parts: ReadonlyArray<ReturnType<typeof part>>,
    stocks: Record<string, PlanStock | null>,
  ) => {
    const counts = stockBodyRecount(parts.map(named), new Map(Object.entries(stocks)))
    return Array.isArray(counts)
      ? Object.fromEntries(
          counts.map((each) => [each.part.id, [each.taken, each.before, each.after]]),
        )
      : counts
  }

  it('cuts a part from a copy of another shape, taking that body off the shape’s count', () => {
    expect(recounted([bracket, bolt, block], { bracket: body(2, 1) })).toEqual({
      bracket: [0, 1, 1],
      bolt: [1, 3, 2],
      block: [0, 1, 1],
    })
  })

  it('clears it, a policy in its place, putting the body back on its shape’s count', () => {
    const parts = [
      { ...bracket, machiningStock: body(2, 1) },
      { ...bolt, stockBodiesTaken: 1 },
      block,
    ]
    const box = {
      mode: 'fixedBox',
      dimensions: { x: 10, y: 10, z: 10 },
      position: 'modelCentered',
    } as const
    for (const stock of [box, null]) {
      expect(recounted(parts, { bracket: stock })).toMatchObject({ bolt: [0, 2, 3] })
    }
  })

  it('counts a part again from 0 where its only body is no longer stock', () => {
    // The block's only body is the bracket's stock: the block is not made, until it is cleared.
    const parts = [
      { ...bracket, machiningStock: body(4, 2) },
      bolt,
      { ...block, stockBodiesTaken: 1 },
    ]
    expect(recounted(parts, { bracket: body(3, 1) })).toEqual({
      bracket: [0, 1, 1],
      bolt: [1, 3, 2],
      block: [0, 0, 1],
    })
  })

  it('takes a copy of the stock body’s shape for each piece of the part cut from it', () => {
    // A casting placed four times with the part machined from it: all four are stock.
    const casting = part('casting', 0, 0, 4)
    const machined = part('machined', 1, 1, 4)
    expect(recounted([casting, machined], { machined: body(0, 0) })).toEqual({
      casting: [4, 4, 0],
      machined: [0, 4, 4],
    })
  })

  it('recounts nothing where no part’s stock body changed', () => {
    const parts = [{ ...bracket, machiningStock: body(4, 2) }, bolt, block]
    expect(recounted(parts, {})).toBeNull()
    // The same body again, its shape sent or not; a policy edited on a part cut from none.
    expect(recounted(parts, { bracket: body(4, null), bolt: { mode: 'automaticFlatBar' } })).toBe(
      null,
    )
  })

  it('refuses a choice leaving no part made', () => {
    // The bolt, the one part made, kept from before as cut from another copy of its own shape (no
    // longer allowed): its three pieces take all three copies. The bracket, counted 0, cut from the
    // block leaves nothing made.
    const parts = [
      { ...bracket, countOverride: 0 },
      { ...bolt, machiningStock: body(2, 1), stockBodiesTaken: 3 },
      { ...block, countOverride: 0 },
    ]
    expect(recounted(parts, { bracket: body(4, 2) })).toEqual({
      refusal: { error: 'stock_leaves_none_made', message: STOCK_LEAVES_NONE_MADE, status: 409 },
      partId: 'bracket',
    })
  })

  it('refuses a body another part is cut from, as every part stands applied, naming it', () => {
    const parts = [
      { ...bracket, machiningStock: body(4, 2) },
      bolt,
      { ...block, stockBodiesTaken: 1 },
    ]
    expect(recounted(parts, { bolt: body(4, 2) })).toEqual({
      refusal: { error: 'stock_body_taken', message: stockBodyTaken('bracket'), status: 409 },
      partId: 'bolt',
    })
    expect(stockBodyTaken('Bracket')).toMatch(/already the stock for Bracket/)
    // Taken from the bracket in the same Apply, it is free: two parts may trade bodies.
    expect(recounted(parts, { bolt: body(4, 2), bracket: body(2, 1) })).toEqual({
      bracket: [0, 1, 1],
      bolt: [1, 3, 2],
      block: [1, 0, 0],
    })
  })

  it('refuses another copy of the part’s own shape', () => {
    for (const index of [2, 3]) {
      expect(recounted([bracket, bolt, block], { bolt: body(index, 1) })).toEqual({
        refusal: { error: 'stock_body_own_shape', message: STOCK_BODY_OWN_SHAPE, status: 409 },
        partId: 'bolt',
      })
    }
  })
})

describe('measureStockBodies: the part of each body’s shape, once Apply has committed', () => {
  /** The block, never analysed: its first run was sent nothing, counted 0 by the shop. */
  const unread = { ...block, analysisJobId: null, pipeline: 'analysis_failed' }
  const cutter = { ...bracket, machiningStock: body(4, 2) }

  beforeEach(() => {
    mocks.sizingMesh.mockResolvedValue(null)
  })

  it('sizes it from its free display mesh, asked where never asked, billing nothing', async () => {
    mocks.parts.mockResolvedValue([cutter, bolt, unread])
    mocks.sizeNeeded.mockResolvedValue(true)
    mocks.sizingMesh.mockResolvedValue({ meshJobId: 'mesh-block' })
    await measureStockBodies('workspace-1', 'tp_key', ['bracket'])
    expect(mocks.sizingMesh).toHaveBeenCalledExactlyOnceWith(
      'tp_key',
      expect.objectContaining({ id: 'block' }),
    )
    expect(mocks.requestRun).not.toHaveBeenCalled()
    // A body with no part, never asked its mesh: asked by the part cut from it.
    expect(mocks.askStockShapeMeshes).toHaveBeenCalledExactlyOnceWith('tp_key', [
      expect.objectContaining({ id: 'bracket' }),
    ])
  })

  it('sends it its analysis alone, as Try again does, where no mesh will size it', async () => {
    mocks.parts.mockResolvedValue([cutter, bolt, unread])
    mocks.sizeNeeded.mockResolvedValue(true)
    await measureStockBodies('workspace-1', 'tp_key', ['bracket'])
    expect(mocks.sizingMesh).toHaveBeenCalledOnce()
    expect(mocks.sizeNeeded).toHaveBeenCalledWith(
      expect.objectContaining({ upsert: mocks.upsert }),
      expect.objectContaining({ id: 'block' }),
    )
    expect(mocks.requestRun).toHaveBeenCalledExactlyOnceWith(
      'workspace-1',
      'tp_key',
      expect.objectContaining({ id: 'block' }),
    )
  })

  it('sends nothing where its size is not needed, it was analysed, or Toolpath has it', async () => {
    mocks.sizeNeeded.mockResolvedValue(true)
    for (const shape of [
      { ...unread, analysisJobId: 'job-1', pipeline: 'ready' },
      { ...unread, pipeline: 'sending' },
      { ...unread, pipeline: 'analyzing' },
    ]) {
      mocks.parts.mockResolvedValue([cutter, bolt, shape])
      await measureStockBodies('workspace-1', 'tp_key', ['bracket'])
    }
    mocks.parts.mockResolvedValue([cutter, bolt, unread])
    mocks.sizeNeeded.mockResolvedValue(false)
    await measureStockBodies('workspace-1', 'tp_key', ['bracket'])
    expect(mocks.requestRun).not.toHaveBeenCalled()
  })

  it('sends nothing for a part cut from no body', async () => {
    mocks.sizeNeeded.mockResolvedValue(true)
    mocks.parts.mockResolvedValue([bracket, bolt, unread])
    await measureStockBodies('workspace-1', 'tp_key', ['bracket', 'gone'])
    expect(mocks.sizingMesh).not.toHaveBeenCalled()
    expect(mocks.requestRun).not.toHaveBeenCalled()
  })

  it('stands whatever the send answers', async () => {
    mocks.parts.mockResolvedValue([cutter, bolt, unread])
    mocks.sizeNeeded.mockResolvedValue(true)
    vi.spyOn(log, 'error').mockImplementation(() => undefined)
    mocks.requestRun.mockRejectedValue(new Error('no answer'))
    await expect(measureStockBodies('workspace-1', 'tp_key', ['bracket'])).resolves.toBeUndefined()
  })
})

describe('assemblyBodies', () => {
  it('lists each body with its shape, its shape’s part, whether that is marked, its own part, the parts cut from it and its copies’ placements', async () => {
    mocks.findWorkspaceAssembly.mockResolvedValue({ id: 'assembly-1', engineFileId: 'file-1' })
    // The block unmarked: a body, not quoted, its part kept.
    mocks.parts.mockResolvedValue([
      { ...bracket, machiningStock: body(2, 1) },
      bolt,
      { ...block, unmarked: true },
    ])
    const bodies = await assemblyBodies('workspace-1', 'tp_key', 'assembly-1')
    expect(bodies).toEqual([
      {
        index: 0,
        name: 'Bracket',
        shapeIndex: 0,
        partId: 'bracket',
        marked: true,
        made: true,
        ownPartId: 'bracket',
        stockFor: [],
        placements: [placedAt(0)],
        meshStatus: null,
        meshJobId: null,
      },
      {
        index: 1,
        name: 'Bolt',
        shapeIndex: 1,
        partId: 'bolt',
        marked: true,
        made: true,
        ownPartId: 'bolt',
        stockFor: [],
        placements: [placedAt(0)],
        meshStatus: null,
        meshJobId: null,
      },
      {
        index: 2,
        name: 'Bolt',
        shapeIndex: 1,
        partId: 'bolt',
        marked: true,
        made: true,
        ownPartId: null,
        stockFor: ['bracket'],
        placements: [placedAt(10)],
        meshStatus: null,
        meshJobId: null,
      },
      {
        index: 3,
        name: 'Bolt',
        shapeIndex: 1,
        partId: 'bolt',
        marked: true,
        made: true,
        ownPartId: null,
        stockFor: [],
        placements: [placedAt(20)],
        meshStatus: null,
        meshJobId: null,
      },
      {
        index: 4,
        name: 'Block',
        shapeIndex: 2,
        partId: 'block',
        marked: false,
        made: true,
        ownPartId: 'block',
        stockFor: [],
        placements: [placedAt(0), placedAt(50)],
        meshStatus: null,
        meshJobId: null,
      },
    ])
  })

  it('says which shapes Toolpath made a part of: with a part, or none yet but made', async () => {
    mocks.findWorkspaceAssembly.mockResolvedValue({ id: 'assembly-1', engineFileId: 'file-1' })
    mocks.parts.mockResolvedValue([bracket])
    // The bolt's shape made a part of, never marked; the block's not made.
    mocks.shapes.mockResolvedValue(
      STORED.map((shape) => ({
        ...shape,
        enginePartId: shape.shapeIndex === 1 ? 'engine-bolt' : null,
      })),
    )
    const bodies = await assemblyBodies('workspace-1', 'tp_key', 'assembly-1')
    expect(
      Array.isArray(bodies) && bodies.map(({ index, partId, made }) => [index, partId, made]),
    ).toEqual([
      [0, 'bracket', true],
      [1, null, true],
      [2, null, true],
      [3, null, true],
      [4, null, false],
    ])
  })

  it('lists them from the shapes stored, in the file’s order, without reading the file', async () => {
    mocks.findWorkspaceAssembly.mockResolvedValue({ id: 'assembly-1', engineFileId: 'file-1' })
    mocks.parts.mockResolvedValue([{ ...bracket, machiningStock: body(2, 1) }, bolt, block])
    const read = await assemblyBodies('workspace-1', 'tp_key', 'assembly-1')
    expect(mocks.bodies).toHaveBeenCalledTimes(1)
    mocks.bodies.mockClear()

    mocks.shapes.mockResolvedValue(STORED)
    expect(await assemblyBodies('workspace-1', 'tp_key', 'assembly-1')).toEqual(read)
    expect(mocks.bodies).not.toHaveBeenCalled()
  })

  it('names each body as its shape is named over the file’s, every copy of a shape alike', async () => {
    mocks.findWorkspaceAssembly.mockResolvedValue({
      id: 'assembly-1',
      name: 'bracket',
      engineFileId: 'file-1',
    })
    // A Fusion export: every body `Body1`, but the bolt's shape renamed in the file.
    mocks.shapes.mockResolvedValue(
      STORED.map((shape) => ({ ...shape, name: shape.shapeIndex === 1 ? 'Bolt' : 'Body1' })),
    )
    const bodies = await assemblyBodies('workspace-1', 'tp_key', 'assembly-1')
    expect(Array.isArray(bodies) && bodies.map(({ index, name }) => [index, name])).toEqual([
      [0, 'Body 1'],
      [1, 'Bolt'],
      [2, 'Bolt'],
      [3, 'Bolt'],
      [4, 'Body 3'],
    ])
  })

  it('names the body of a file of one shape after the upload, whatever the file calls it', async () => {
    mocks.findWorkspaceAssembly.mockResolvedValue({
      id: 'assembly-1',
      name: 'bracket',
      engineFileId: 'file-1',
    })
    mocks.shapes.mockResolvedValue([
      {
        shapeIndex: 0,
        bodyIndex: 0,
        name: 'Body1',
        count: 1,
        bodies: STORED.find((shape) => shape.bodyIndex === 0)?.bodies,
      },
    ])
    mocks.parts.mockResolvedValue([bracket])
    const bodies = await assemblyBodies('workspace-1', 'tp_key', 'assembly-1')
    expect(Array.isArray(bodies) && bodies.map(({ index, name }) => [index, name])).toEqual([
      [0, 'bracket'],
    ])
  })

  it('says where each body’s shape’s display mesh stands', async () => {
    mocks.findWorkspaceAssembly.mockResolvedValue({ id: 'assembly-1', engineFileId: 'file-1' })
    const statuses = ['ready', 'pending', 'none'] as const
    mocks.shapes.mockResolvedValue(
      STORED.map((shape) => ({
        ...shape,
        meshStatus: statuses[shape.shapeIndex],
        meshJobId: statuses[shape.shapeIndex] === 'none' ? null : `mesh-${shape.shapeIndex}`,
      })),
    )
    const bodies = await assemblyBodies('workspace-1', 'tp_key', 'assembly-1')
    expect(
      Array.isArray(bodies) &&
        bodies.map(({ index, meshStatus, meshJobId }) => [index, meshStatus, meshJobId]),
    ).toEqual([
      [0, 'ready', 'mesh-0'],
      [1, 'pending', 'mesh-1'],
      [2, 'pending', 'mesh-1'],
      [3, 'pending', 'mesh-1'],
      [4, 'none', null],
    ])
  })

  it('reads the file where any shape’s bodies are not stored', async () => {
    mocks.findWorkspaceAssembly.mockResolvedValue({ id: 'assembly-1', engineFileId: 'file-1' })
    // A shape backfilled from its part: its bodies never stored.
    mocks.shapes.mockResolvedValue([
      ...STORED.slice(0, 2),
      { shapeIndex: 0, bodyIndex: 0, name: 'Bracket', count: 1, bodies: null },
    ])
    const bodies = await assemblyBodies('workspace-1', 'tp_key', 'assembly-1')
    expect(mocks.bodies).toHaveBeenCalledWith('tp_key', 'file-1')
    expect(Array.isArray(bodies) && bodies.map((body) => body.index)).toEqual([0, 1, 2, 3, 4])
  })

  describe('an assembly whose shapes were backfilled, its bodies not stored', () => {
    type Row = Record<string, unknown> & { shapeIndex: number }
    /** The shapes as the backfill left them: the block's unnamed. */
    const backfilled = (): Array<Row> => [
      { shapeIndex: 0, bodyIndex: 0, name: 'Bracket', bodies: null, partId: 'bracket' },
      { shapeIndex: 1, bodyIndex: 1, name: 'Bolt', bodies: null, partId: 'bolt' },
      { shapeIndex: 2, bodyIndex: 4, name: null, bodies: null, partId: 'block' },
    ]
    let rows: Array<Row>

    beforeEach(() => {
      rows = backfilled()
      mocks.findWorkspaceAssembly.mockResolvedValue({
        id: 'assembly-1',
        name: 'bracket.step',
        engineFileId: 'file-1',
      })
      mocks.shapes.mockImplementation(async () => rows)
      // The upsert as Postgres runs it: each row's columns given, written over its index's, or a
      // shape added at an index with none.
      mocks.upsert.mockImplementation(async (_entity: unknown, written: Array<Row>) => {
        rows = [
          ...rows.map((row) => ({
            ...row,
            ...written.find((each) => each.shapeIndex === row.shapeIndex),
          })),
          ...written.filter((each) => !rows.some((row) => row.shapeIndex === each.shapeIndex)),
        ]
        return { identifiers: [] }
      })
    })

    it('stores the bodies read, so the next read is from the store, the same', async () => {
      const first = await assemblyBodies('workspace-1', 'tp_key', 'assembly-1')
      expect(mocks.bodies).toHaveBeenCalledTimes(1)
      expect(mocks.upsert).toHaveBeenCalledWith(
        expect.anything(),
        [
          expect.objectContaining({ shapeIndex: 0, name: 'Bracket', count: 1 }),
          // Toolpath's count for the shape; its first body's name where it had none.
          expect.objectContaining({ shapeIndex: 1, name: 'Bolt', count: 3 }),
          expect.objectContaining({ shapeIndex: 2, bodyIndex: 4, name: 'Block', count: 2 }),
        ],
        { conflictPaths: ['assemblyId', 'shapeIndex'] },
      )
      // Never its parts.
      for (const written of mocks.upsert.mock.calls[0]![1] as Array<Row>) {
        expect(written).not.toHaveProperty('partId')
        expect(written).not.toHaveProperty('enginePartId')
      }
      expect(rows.map((row) => row.partId)).toEqual(['bracket', 'bolt', 'block'])

      mocks.bodies.mockClear()
      expect(await assemblyBodies('workspace-1', 'tp_key', 'assembly-1')).toEqual(first)
      expect(mocks.bodies).not.toHaveBeenCalled()
    })

    it('leaves a shape the file has none of as it is', async () => {
      rows = [...backfilled(), { shapeIndex: 7, bodyIndex: 9, name: 'Gone', bodies: null }]
      await assemblyBodies('workspace-1', 'tp_key', 'assembly-1')
      expect((mocks.upsert.mock.calls[0]![1] as Array<Row>).map((each) => each.shapeIndex)).toEqual(
        [0, 1, 2],
      )
      expect(rows.at(-1)).toEqual({ shapeIndex: 7, bodyIndex: 9, name: 'Gone', bodies: null })
    })

    it('answers with the bodies read where they can’t be stored', async () => {
      const error = vi.spyOn(log, 'error').mockImplementation(() => {})
      mocks.upsert.mockRejectedValue(new Error('connection lost'))
      const bodies = await assemblyBodies('workspace-1', 'tp_key', 'assembly-1')
      expect(Array.isArray(bodies) && bodies.map((body) => body.index)).toEqual([0, 1, 2, 3, 4])
      expect(error).toHaveBeenCalled()
      error.mockRestore()
    })

    describe('one shape with no row: its part was deleted before the backfill', () => {
      beforeEach(() => {
        rows = backfilled().filter((row) => row.shapeIndex !== 1)
        mocks.parts.mockResolvedValue([bracket, block])
      })

      it('is read from the file, the gap not served from the store', async () => {
        rows = STORED.filter((row) => row.shapeIndex !== 1)
        await assemblyBodies('workspace-1', 'tp_key', 'assembly-1')
        expect(mocks.bodies).toHaveBeenCalledTimes(1)
      })

      it('is added as the rest are filled, with no part, and served from the store after', async () => {
        const first = await assemblyBodies('workspace-1', 'tp_key', 'assembly-1')
        expect(mocks.bodies).toHaveBeenCalledTimes(1)
        const added = rows.find((row) => row.shapeIndex === 1)
        expect(added).toMatchObject({
          assemblyId: 'assembly-1',
          shapeIndex: 1,
          bodyIndex: 1,
          // Named as its part would be: the bolt body's own name.
          name: 'Bolt',
          count: 3,
        })
        expect(
          (added?.bodies as Array<{ index: number }> | undefined)?.map((body) => body.index),
        ).toEqual([1, 2, 3])
        expect(added).not.toHaveProperty('partId')

        mocks.bodies.mockClear()
        const second = await assemblyBodies('workspace-1', 'tp_key', 'assembly-1')
        expect(second).toEqual(first)
        expect(Array.isArray(second) && second.map((body) => body.shapeIndex)).toEqual([
          0, 1, 1, 1, 2,
        ])
        // Its body chosen as stock from the store, no file read.
        expect(await resolveStockBody('tp_key', bracket, 2)).toEqual(body(2, 1))
        expect(mocks.bodies).not.toHaveBeenCalled()
      })
    })
  })

  it('lists none for an assembly of no file, and finds none of another workspace', async () => {
    mocks.findWorkspaceAssembly.mockResolvedValueOnce({ id: 'assembly-1', engineFileId: null })
    expect(await assemblyBodies('workspace-1', 'tp_key', 'assembly-1')).toEqual([])
    expect(mocks.bodies).not.toHaveBeenCalled()
    mocks.findWorkspaceAssembly.mockResolvedValueOnce(null)
    expect(await assemblyBodies('workspace-2', 'tp_key', 'assembly-1')).toBe('not_found')
  })
})

describe('recounting from the parts alone', () => {
  /** A casting ×4 (shape 0, body 0) and the part machined from it, its shape's copies kept. */
  const casting = part('casting', 0, 0, 4, { stockBodiesTaken: 4 })
  const machined = part('machined', 1, 1, 4, { machiningStock: body(0, 0) })
  const counted = (counts: ReturnType<typeof recountWithCount>) =>
    Object.fromEntries(counts.map((each) => [each.part.id, [each.taken, each.before, each.after]]))

  it('moves the stock shape’s count with the count of the part cut from it', () => {
    // Machined ×2: two castings are stock, two made, counted again from 0.
    expect(counted(recountWithCount([casting, machined], 'machined', 2))).toEqual({
      casting: [2, 0, 2],
      machined: [0, 4, 2],
    })
    // Its own count again follows the shape: all four castings are stock once more.
    const overridden = { ...machined, countOverride: 2 }
    expect(
      counted(recountWithCount([{ ...casting, stockBodiesTaken: 2 }, overridden], 'machined', 4)),
    ).toEqual({ casting: [4, 2, 0], machined: [0, 2, 4] })
  })

  it('puts a deleted cutter’s copies back on the stock shape', () => {
    expect(counted(recountWithout([casting, machined], 'machined'))).toEqual({
      casting: [0, 0, 4],
    })
  })

  it('leaves a part cut from a body of the deleted part’s shape its body, nothing written', async () => {
    const recounted = recountWithout([casting, machined], 'casting')
    expect(counted(recounted)).toEqual({ machined: [0, 4, 4] })
    expect(recounted[0]?.part.machiningStock).toEqual(body(0, 0))
    // No stock write and no draft's version moved: a page holding the body may still apply it.
    expect(await writeRecount(manager as never, recounted)).toEqual([])
    expect(mocks.update).not.toHaveBeenCalled()
  })
})
