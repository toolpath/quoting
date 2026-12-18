import { IsNull, type FindOperator } from 'typeorm'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  FILE_SEND_LOST,
  MAX_FILE_PARTS,
  MODEL_SEND_LOST,
  SEND_LOST,
  SENDING_MS,
} from '@toolpath/quoting/pipeline'
import { AssemblyShape } from '../data/entities/assembly-shape'
import { Part } from '../data/entities/part'
import { UploadError } from './engine'
import { sendsSettled } from './detached-sends'
import {
  KEEP_HELD_MS,
  NOT_MARKED,
  planKeyOf,
  reconcile,
  requestRun,
  startFirstRun,
  UNMADE,
} from './part-pipeline'
import { partFingerprint } from './plan-hash'
import { log } from '../log'
import type * as Engine from './engine'

/*
  A part uploaded as a file: followed on its inspection job, then made parts of — one per distinct
  shape — and each part sent its first analysis and plan.
*/

const mocks = vi.hoisted(() => ({
  findWorkspacePart: vi.fn(),
  jobAnswer: vi.fn(),
  followJob: vi.fn(),
  releaseJobs: vi.fn(),
  getFileBodies: vi.fn(),
  /** Whether the file's inspection meshed it: yes unless a test says. */
  hasMesh: vi.fn(),
  requestPartMesh: vi.fn<(apiKey: string, enginePartId: string) => Promise<unknown>>(),
  inspectFile: vi.fn(),
  makeFileParts: vi.fn(),
  requeueAnalysis: vi.fn(),
  queueToolpaths:
    vi.fn<
      (
        apiKey: string,
        enginePartId: string,
        options: unknown,
        idempotencyKey?: string,
      ) => Promise<unknown>
    >(),
  update: vi.fn(),
  currentPart: vi.fn<(where: { id?: string; partId?: string }) => object>(),
  holdRevision: vi.fn(),
  insertShapeParts: vi.fn(),
  /** The file's shapes stored (`writeShapes`). */
  upsert: vi.fn(),
  planOptionsFor: vi.fn(),
  /** The stock a new part takes (`fallbackStock`): its process's, or the workspace's default. */
  fallbackStock: vi.fn(),
  findStockProfile: vi.fn(),
  draftFindOneBy: vi.fn<(where: unknown) => unknown>(),
  estimateFindOne: vi.fn(),
  /** The parts of the assembly cut from a body of the part's shape (`sizeNeeded`); none unless set. */
  cutFrom: vi.fn<() => Promise<unknown>>(),
}))
vi.mock('./workspace-records', () => ({ findWorkspacePart: mocks.findWorkspacePart }))
vi.mock('./part-measurements', () => ({ measureNow: vi.fn() }))
vi.mock('./baseline-holds', () => ({ withHolds: vi.fn() }))
vi.mock('./engine', async (importOriginal) => {
  const engine = await importOriginal<typeof Engine>()
  return {
    UploadError: engine.UploadError,
    isTransient: engine.isTransient,
    engineClient: engine.engineClient,
    unanswered: engine.unanswered,
    getEnginePlan: vi.fn(),
    getPartReport: vi.fn(),
    readPlan: vi.fn(),
    retryAfterOf: engine.retryAfterOf,
    // The file as read: its bodies as the test sets them, meshed unless it says not.
    readFile: async (key: string, id: string) => ({
      bodies: await mocks.getFileBodies(key, id),
      hasMesh: mocks.hasMesh() !== false,
    }),
    requestPartMesh: mocks.requestPartMesh,
    inspectFile: mocks.inspectFile,
    makeFileParts: mocks.makeFileParts,
    requeueAnalysis: mocks.requeueAnalysis,
    queueToolpaths: mocks.queueToolpaths,
  }
})
vi.mock('./job-stream', () => ({
  // What the job's stream last said, as the test sets it. The streams are `job-stream.test.ts`'s.
  followJob: (
    follower: string,
    apiKey: string,
    jobId: string,
    onNews: () => void,
    signal?: AbortSignal,
  ) => {
    mocks.followJob(follower, apiKey, jobId, onNews, signal)
    return Promise.resolve(mocks.jobAnswer(jobId))
  },
  releaseJobs: mocks.releaseJobs,
}))
vi.mock('./part-artifacts', () => ({ jsonBytes: vi.fn(), storePartArtifact: vi.fn() }))
vi.mock('./part-dfm', () => ({
  checkPartOrNull: vi.fn(),
  recheckChangedRules: vi.fn(),
  withAdjustments: vi.fn(),
}))
vi.mock('./profiles', () => ({
  planOptionsFor: mocks.planOptionsFor,
  fallbackStock: mocks.fallbackStock,
  stockProfiles: { find: mocks.findStockProfile },
}))
vi.mock('./revision-holds', () => ({
  holdRevision: mocks.holdRevision,
  unsendRevision: vi.fn(),
}))
vi.mock('./shape-parts', () => ({ insertShapeParts: mocks.insertShapeParts }))
vi.mock('../data/entities/part', () => ({ Part: class Part {} }))
vi.mock('../data/entities/assembly-shape', () => ({ AssemblyShape: class AssemblyShape {} }))
// An assembly's defaults, read for a part of no machine (`readPlannedDraft`): none.
vi.mock('../data/entities/assembly', () => ({
  Assembly: Object.assign(class Assembly {}, { findOneBy: async () => null }),
}))
vi.mock('../data/entities/part-estimate', () => ({
  PartEstimate: Object.assign(class PartEstimate {}, { findOne: mocks.estimateFindOne }),
}))
vi.mock('../data/entities/part-plan-draft', () => ({
  PartPlanDraft: Object.assign(class PartPlanDraft {}, { findOneBy: mocks.draftFindOneBy }),
}))
vi.mock('../data/db', () => {
  const manager = {
    update: mocks.update,
    upsert: mocks.upsert,
    find: () => mocks.cutFrom(),
    // The parts cut from a body of a shape (`sizeWanted`), read by their stock.
    createQueryBuilder: () => {
      const builder = {
        where: () => builder,
        andWhere: () => builder,
        getMany: () => mocks.cutFrom(),
      }
      return builder
    },
    // A shape as the file's parts stored it, its display mesh with it (`sizeNeeded`).
    findOne: (_entity: unknown, { where }: { where: { shapeIndex?: number } }) =>
      (mocks.upsert.mock.calls.at(-1)?.[1] as Array<{ shapeIndex: number }> | undefined)?.find(
        (row) => row.shapeIndex === where.shapeIndex,
      ) ?? null,
    // A draft by its part; any other row is the part, as it stands (`currentPart`).
    findOneBy: (entity: { name: string }, where: { id?: string; partId?: string }) =>
      entity.name === 'PartPlanDraft' ? mocks.draftFindOneBy(where) : mocks.currentPart(where),
  }
  return {
    getDb: async () => ({
      manager,
      transaction: async (run: (m: typeof manager) => unknown) => run(manager),
    }),
  }
})

/** The part as its upload stored it: a file waiting on its inspection, no Toolpath part yet. */
const uploaded = (over: Record<string, unknown> = {}) => ({
  id: 'part-1',
  revisionId: 'rev-1',
  // The upload's name: its file's, without the extension.
  name: 'assembly',
  sourceFilename: 'assembly.step',
  position: 0,
  assemblyId: 'assembly-1',
  shapeCount: 1,
  stockBodiesTaken: 0,
  countOverride: null as number | null,
  engineFileId: 'file-1',
  enginePartId: null as string | null,
  analysisJobId: null as string | null,
  planId: null,
  planJobId: null,
  plannedJobId: null,
  directionsJobId: null,
  runFingerprint: null as string | null,
  pipeline: 'inspecting',
  pipelineJobId: 'inspect-1' as string | null,
  pipelineError: null as string | null,
  pipelineChangedAt: new Date(),
  stockProfileId: 'cylinder' as string | null,
  machiningStock: { mode: 'automaticFlatBar' } as Record<string, unknown> | null,
  materialId: 'steel',
  machineProfileId: null,
  toolCrib: [],
  processId: null as string | null,
  ...over,
})

/** The fingerprint the upload's inputs have, with nothing stated: what its first run is asked for. */
const FINGERPRINT = partFingerprint(uploaded() as never, null)

const body = (index: number, shape: number, name: string | null = null) => ({
  index,
  shape,
  name,
})

const IDENTITY = {
  location: { x: 0, y: 0, z: 0 },
  axis: { x: 0, y: 0, z: 1 },
  refDirection: { x: 1, y: 0, z: 0 },
}

/** A body placed once, at the identity, with its box and face count: what the two-body rule reads. */
const solid = (
  index: number,
  shape: number,
  faceCount: number,
  [lx, ly, lz]: [number, number, number],
  [ux, uy, uz]: [number, number, number],
) => ({
  ...body(index, shape),
  faceCount,
  boundingBox: { lower: { x: lx, y: ly, z: lz }, upper: { x: ux, y: uy, z: uz } },
  placements: [IDENTITY],
})
/** A plain block: the stock. */
const blank = (index: number) => solid(index, index, 6, [0, 0, 0], [100, 50, 20])
/** A part machined from it: inside it, with more faces. */
const machined = (index: number) => solid(index, index, 40, [5, 5, 2], [95, 45, 18])

/** What the upload's row is written with as a shape marked, cut from nothing: its stock stands. */
const MARKED = {
  unmarked: false,
  stockBodiesTaken: 0,
}
/** And as a shape not marked: a body, counted 0. */
const UNMARKED = { ...MARKED, unmarked: true }

type Update = [unknown, Record<string, unknown>, Record<string, unknown>]
const updates = () => mocks.update.mock.calls as Array<Update>

/** The upload's row as its marking wrote it: flagged or not, and what it is cut from. */
const uploadMarks = () =>
  Object.assign(
    {},
    ...updates()
      .filter(([, where, to]) => where.id === 'part-1' && 'unmarked' in to)
      .map(([, , to]) => to),
  ) as Record<string, unknown>

/** Run `during` as the upload's row, not marked, is taken off its hold: while the rest wait. */
const duringUploadTurn = (during: () => void) => {
  mocks.update.mockImplementation(
    async (_entity: unknown, where: { id?: string }, to: Record<string, unknown>) => {
      if (where.id === 'part-1' && to.pipeline === 'analysis_failed') {
        during()
      }
      return { affected: 1 }
    },
  )
}

/** The part's pipeline moves, as `[from job, to, error]`. */
const moves = () =>
  updates()
    .filter(([, , to]) => 'pipeline' in to)
    .map(([, where, to]) => [where.pipelineJobId, to.pipeline, to.pipelineError])

const isStamp = (to: Record<string, unknown>) => Object.keys(to).join() === 'pipelineChangedAt'

/** A hold stamped as its part's turn comes, by the part it was for. */
const stamps = () =>
  updates()
    .filter(([, where, to]) => isStamp(to) && 'id' in where)
    .map(([, where]) => where.id)

/** The holds stamped with each part's turn, still waiting theirs, in turn. */
const waitingStamps = () =>
  updates()
    .filter(([, where, to]) => isStamp(to) && !('id' in where))
    .map(([, where]) => where.pipelineJobId)

/** What a part was written with that is neither a move nor a stamp: its Toolpath part and shape. */
const writes = () =>
  updates()
    .filter(([, , to]) => !('pipeline' in to) && !('pipelineChangedAt' in to))
    .map(([, , to]) => to)

/** A look at the part, and the sends it left behind it (`sendDetached`) settled. */
const look = async () => {
  await reconcile('workspace-1', 'part-1', 'tp_key')
  await sendsSettled()
}

/** Each part sent its first analysis, by its Toolpath part. */
const analyzed = () => mocks.requeueAnalysis.mock.calls.map(([, id]) => id as string)

/** The further shapes' rows, by id, as `insertShapeParts` added them. */
const added = new Map<string, Record<string, unknown>>()

beforeEach(() => {
  vi.resetAllMocks()
  added.clear()
  mocks.update.mockResolvedValue({ affected: 1 })
  // Each shape stored under an id of its index.
  mocks.upsert.mockImplementation(
    async (_entity: unknown, rows: Array<{ shapeIndex: number }>) => ({
      identifiers: rows.map((row) => ({ id: `shape-${row.shapeIndex}` })),
    }),
  )
  mocks.holdRevision.mockResolvedValue('open')
  mocks.planOptionsFor.mockResolvedValue({ material: 'LowCarbonSteel' })
  mocks.fallbackStock.mockResolvedValue({
    stockProfileId: 'default',
    machiningStock: { mode: 'automaticRoundStock' },
  })
  mocks.findStockProfile.mockResolvedValue({ settings: { mode: 'automaticRoundStock' } })
  mocks.draftFindOneBy.mockResolvedValue(null)
  mocks.estimateFindOne.mockResolvedValue(null)
  mocks.cutFrom.mockResolvedValue([])
  mocks.findWorkspacePart.mockResolvedValue(uploaded())
  // The upload's row as its shape's marking left it, or a further shape's as it was added.
  mocks.currentPart.mockImplementation(
    (where: { id?: string }) =>
      added.get(where.id ?? '') ?? {
        ...uploaded(),
        enginePartId: 'engine-0',
        runFingerprint: FINGERPRINT,
        ...uploadMarks(),
      },
  )
  mocks.jobAnswer.mockResolvedValue({ status: 'succeeded', error: null })
  mocks.requeueAnalysis.mockImplementation(async (_key: string, enginePartId: string) => ({
    jobId: `analysis-${enginePartId}`,
  }))
  mocks.queueToolpaths.mockImplementation(async (_key: string, enginePartId: string) => ({
    planJobId: `plan-job-${enginePartId}`,
    planId: `plan-${enginePartId}`,
  }))
  // Toolpath's count for each shape: one, unless a test says otherwise.
  mocks.requestPartMesh.mockImplementation(async (_key: string, enginePartId: string) => ({
    jobId: `mesh-${enginePartId}`,
  }))
  mocks.makeFileParts.mockImplementation(
    async (_key: string, _file: string, bodies: Array<number>) =>
      bodies.map((index) => ({ partId: `engine-${index}`, count: 1 })),
  )
  mocks.insertShapeParts.mockImplementation(
    async (
      _manager: unknown,
      part: object,
      shapes: Array<Record<string, unknown>>,
      stock: object,
    ) =>
      shapes.map((shape, index) => {
        const row = {
          ...part,
          ...shape,
          ...stock,
          id: `part-${index + 2}`,
          pipeline: 'sending',
          pipelineJobId: shape.hold,
        }
        added.set(row.id, row)
        return row
      }),
  )
})

describe('a part uploaded as a file, while Toolpath reads it', () => {
  it('follows the inspection job on its event stream, and moves nothing while it runs', async () => {
    mocks.jobAnswer.mockResolvedValue({ status: 'running', error: null })

    await look()

    expect(mocks.followJob).toHaveBeenCalledWith(
      expect.stringMatching(/^read:/),
      'tp_key',
      'inspect-1',
      expect.any(Function),
      undefined,
    )
    // A read follows the job for that pass alone, and lets it go.
    expect(mocks.releaseJobs).toHaveBeenCalledWith(mocks.followJob.mock.calls[0]![0])
    expect(moves()).toEqual([])
    expect(mocks.getFileBodies).not.toHaveBeenCalled()
  })

  it('follows it for a quote’s stream under the stream’s own name, which lets it go itself', async () => {
    mocks.jobAnswer.mockResolvedValue({ status: 'queued', error: null })
    const onNews = vi.fn()

    await reconcile('workspace-1', 'part-1', 'tp_key', { follower: 'quote:1', onNews })

    expect(mocks.followJob).toHaveBeenCalledWith(
      'quote:1',
      'tp_key',
      'inspect-1',
      onNews,
      undefined,
    )
    expect(mocks.releaseJobs).not.toHaveBeenCalled()
  })

  it('fails with Toolpath’s words when it could not read the file, making nothing', async () => {
    mocks.jobAnswer.mockResolvedValue({
      status: 'failed',
      error: 'no_solid_bodies: the file holds no solid body',
    })

    await look()

    expect(moves()).toEqual([
      ['inspect-1', 'inspection_failed', 'Toolpath found no solid body in this file.'],
    ])
    expect(mocks.makeFileParts).not.toHaveBeenCalled()
  })
})

describe('a file read, made parts of', () => {
  it('holds the part only from the inspection it waits in, recording the inputs its run is for', async () => {
    mocks.getFileBodies.mockResolvedValue([body(0, 0)])

    await look()

    const [, where, to] = updates()[0]!
    expect(where).toEqual({ id: 'part-1', pipelineJobId: 'inspect-1', pipeline: 'inspecting' })
    expect(to).toMatchObject({ pipeline: 'sending', runFingerprint: FINGERPRINT })
  })

  it('makes a file of one body a part, and sends it on as an upload was', async () => {
    mocks.getFileBodies.mockResolvedValue([body(0, 0)])

    await look()

    expect(mocks.makeFileParts).toHaveBeenCalledWith('tp_key', 'file-1', [0])
    expect(writes()).toContainEqual({
      // Its body unnamed: the upload's name, as it was.
      name: 'assembly',
      enginePartId: 'engine-0',
      bodyIndex: 0,
      shapeIndex: 0,
      shapeCount: 1,
      // A file of one shape marks itself.
      ...MARKED,
    })
    // No further shapes: nothing added beside it.
    expect(mocks.insertShapeParts).not.toHaveBeenCalled()
    // Held from the inspection, then waiting on the analysis queued with its plan.
    const [[from, held], [hold, analyzing]] = moves() as [Array<unknown>, Array<unknown>]
    expect(from).toBe('inspect-1')
    expect(held).toBe('sending')
    expect(analyzing).toBe('analyzing')
    // Stamped as its turn came, and again between its analysis and its plan.
    expect(stamps()).toEqual(['part-1', 'part-1'])
    expect(analyzed()).toEqual(['engine-0'])
    // Under the key made of its analysis's job, which a plan sent once it lands is sent under too.
    expect(mocks.queueToolpaths).toHaveBeenCalledWith(
      'tp_key',
      'engine-0',
      { material: 'LowCarbonSteel', stock: { mode: 'automaticFlatBar' } },
      planKeyOf('analysis-engine-0'),
    )
    expect(planKeyOf('analysis-engine-0')).not.toBe(hold)
    expect(writes()).toContainEqual({
      analysisJobId: 'analysis-engine-0',
      planJobId: 'plan-job-engine-0',
      planId: 'plan-engine-0',
      runFingerprint: FINGERPRINT,
    })
  })

  it('makes one part of copies of one shape, counted by Toolpath, with nothing beside it', async () => {
    mocks.getFileBodies.mockResolvedValue([body(0, 0), body(1, 0), body(2, 0)])
    mocks.makeFileParts.mockResolvedValue([{ partId: 'engine-0', count: 3 }])

    await look()

    expect(mocks.makeFileParts).toHaveBeenCalledWith('tp_key', 'file-1', [0])
    expect(writes()).toContainEqual({
      name: 'assembly',
      enginePartId: 'engine-0',
      bodyIndex: 0,
      shapeIndex: 0,
      shapeCount: 3,
      ...MARKED,
    })
    expect(mocks.insertShapeParts).not.toHaveBeenCalled()
    expect(analyzed()).toEqual(['engine-0'])
  })

  it('names the first shape’s part after its lowest body, leaving the assembly the file’s name', async () => {
    mocks.getFileBodies.mockResolvedValue([body(0, 0, 'insert3'), body(1, 1, 'Pin')])

    await look()

    // Named as it is bound, in the one write.
    expect(writes()).toContainEqual({
      name: 'insert3',
      enginePartId: 'engine-0',
      bodyIndex: 0,
      shapeIndex: 0,
      shapeCount: 1,
      // Two bodies the two-body rule can't read: neither marked.
      ...UNMARKED,
    })
    // Only parts and their shapes written: the assembly is not renamed.
    expect(updates().every(([entity]) => entity === Part || entity === AssemblyShape)).toBe(true)
  })

  it('keeps a name given while the file was read, its lowest body’s name or not', async () => {
    mocks.getFileBodies.mockResolvedValue([body(0, 0, 'insert3'), body(1, 1, 'Pin')])
    // Renamed while it was inspected: the row as it stands under the hold.
    const fallback = mocks.currentPart.getMockImplementation()
    mocks.currentPart.mockImplementation((where: { id?: string }) => ({
      ...fallback?.(where),
      name: 'Bracket',
    }))

    await look()

    const bound = writes().find((to) => to.shapeIndex === 0)
    expect(bound).toMatchObject({ enginePartId: 'engine-0', shapeIndex: 0 })
    expect(bound).not.toHaveProperty('name')
    expect(writes().some((to) => 'name' in to)).toBe(false)
  })

  it('names a file of one shape’s part after the upload, never its body', async () => {
    mocks.getFileBodies.mockResolvedValue([body(0, 0, 'insert3'), body(1, 0, 'insert3')])

    await look()

    expect(writes()).toContainEqual(expect.objectContaining({ name: 'assembly', shapeIndex: 0 }))
    // Its shape keeps its body's name as the file gives it.
    const [, rows] = mocks.upsert.mock.calls[0] as [unknown, Array<Record<string, unknown>>]
    expect(rows.map(({ name, shapeIndex }) => [shapeIndex, name])).toEqual([[0, 'insert3']])
  })

  it('numbers a Fusion export’s shapes, every body `Body1`, by their place: never the upload’s name', async () => {
    mocks.getFileBodies.mockResolvedValue([body(0, 0, 'Body1'), body(1, 1, 'Body1'), body(2, 2)])

    await look()

    expect(writes()).toContainEqual(expect.objectContaining({ name: 'Body 1', shapeIndex: 0 }))
    // Each shape stored with its body's name as the file gives it.
    const [, rows] = mocks.upsert.mock.calls[0] as [unknown, Array<Record<string, unknown>>]
    expect(rows.map(({ name, shapeIndex }) => [shapeIndex, name])).toEqual([
      [0, 'Body1'],
      [1, 'Body1'],
      [2, null],
    ])
  })

  it('refuses a file of more shapes than one request makes: no parts, nothing billed', async () => {
    mocks.getFileBodies.mockResolvedValue(
      Array.from({ length: MAX_FILE_PARTS + 1 }, (_, index) => body(index, index)),
    )

    await look()

    expect(moves()).toEqual([
      ['inspect-1', 'sending', null],
      [
        expect.any(String),
        'inspection_failed',
        'This file has 101 distinct bodies. At most 100 can be quoted from one file.',
      ],
    ])
    expect(mocks.makeFileParts).not.toHaveBeenCalled()
    expect(mocks.insertShapeParts).not.toHaveBeenCalled()
    expect(mocks.requeueAnalysis).not.toHaveBeenCalled()
    expect(mocks.queueToolpaths).not.toHaveBeenCalled()
  })

  it('marks none of three shapes or more: the upload’s row a body, no part beside it, nothing billed', async () => {
    mocks.getFileBodies.mockResolvedValue([
      body(0, 0, 'Plate'),
      body(1, 1, 'Bolt'),
      body(2, 1, 'Bolt'),
      body(3, 3),
    ])
    mocks.makeFileParts.mockResolvedValue([
      { partId: 'engine-0', count: 1 },
      { partId: 'engine-1', count: 2 },
      { partId: 'engine-3', count: 1 },
    ])

    await look()

    // One request, one body of each shape: its lowest. Unmetered.
    expect(mocks.makeFileParts).toHaveBeenCalledTimes(1)
    expect(mocks.makeFileParts).toHaveBeenCalledWith('tp_key', 'file-1', [0, 1, 3])
    expect(writes()).toContainEqual({
      name: 'Plate',
      enginePartId: 'engine-0',
      bodyIndex: 0,
      shapeIndex: 0,
      shapeCount: 1,
      ...UNMARKED,
    })
    // Every shape stored, but only shape 0 has a part: the upload's row.
    const [, rows] = mocks.upsert.mock.calls[0] as [unknown, Array<Record<string, unknown>>]
    expect(rows.map((row) => row.shapeIndex)).toEqual([0, 1, 2])
    expect(mocks.insertShapeParts).not.toHaveBeenCalled()
    expect(updates()).toContainEqual([AssemblyShape, { id: 'shape-0' }, { partId: 'part-1' }])
    // Nothing billed: the upload's row is taken off its hold, saying why, with no run recorded.
    expect(mocks.requeueAnalysis).not.toHaveBeenCalled()
    expect(mocks.queueToolpaths).not.toHaveBeenCalled()
    expect(moves().at(-1)).toEqual([expect.any(String), 'analysis_failed', NOT_MARKED])
    expect(updates().at(-1)?.[2]).toMatchObject({ runFingerprint: null })
  })

  it('marks the inner of two bodies the part, cut from the outer, which is left a body', async () => {
    // Shape 0 the blank, shape 1 the part machined from it.
    mocks.getFileBodies.mockResolvedValue([blank(0), machined(1)])

    await look()

    // The upload's row is the blank's: not marked, its one copy taken as the part's stock.
    expect(writes()).toContainEqual(
      expect.objectContaining({ shapeIndex: 0, ...UNMARKED, stockBodiesTaken: 1 }),
    )
    // The part machined from it made beside it, cut from its body, named by its place: its body has
    // no name.
    expect(mocks.insertShapeParts).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ id: 'part-1' }),
      [
        expect.objectContaining({
          name: 'Body 2',
          shapeIndex: 1,
          enginePartId: 'engine-1',
          shapeId: 'shape-1',
        }),
      ],
      { stockProfileId: 'cylinder', machiningStock: { mode: 'automaticFlatBar' } },
    )
    expect(updates()).toContainEqual([
      Part,
      { id: 'part-2' },
      {
        unmarked: false,
        machiningStock: { mode: 'body' as const, bodyIndex: 0, shapeIndex: 0 },
        stockProfileId: null,
        stockBodiesTaken: 0,
      },
    ])
    // Only the part is billed, planned from the blank; the blank is sent nothing.
    expect(analyzed()).toEqual(['engine-1'])
    expect(mocks.queueToolpaths).toHaveBeenCalledWith(
      'tp_key',
      'engine-1',
      { material: 'LowCarbonSteel', stock: { mode: 'body', bodyIndex: 0 } },
      expect.any(String),
    )
    expect(
      updates().find(
        ([, where, to]) => where.id === 'part-1' && to.pipeline === 'analysis_failed',
      )?.[2],
    ).toMatchObject({ pipelineError: NOT_MARKED, runFingerprint: null })
    // Its turn stamped the part's hold, waiting behind it, and again before its plan was sent.
    expect(stamps()).toEqual(['part-1', 'part-2', 'part-2'])
    expect(waitingStamps()).toHaveLength(1)
  })

  it('marks the upload’s row the part where it is the inner body, making no part of the outer', async () => {
    mocks.getFileBodies.mockResolvedValue([machined(0), blank(1)])

    await look()

    expect(writes()).toContainEqual(
      expect.objectContaining({
        shapeIndex: 0,
        unmarked: false,
        machiningStock: { mode: 'body' as const, bodyIndex: 1, shapeIndex: 1 },
        stockProfileId: null,
        stockBodiesTaken: 0,
      }),
    )
    expect(mocks.insertShapeParts).not.toHaveBeenCalled()
    expect(updates()).not.toContainEqual([AssemblyShape, { id: 'shape-1' }, expect.anything()])
    expect(analyzed()).toEqual(['engine-0'])
    expect(mocks.queueToolpaths.mock.calls[0]?.[2]).toEqual({
      material: 'LowCarbonSteel',
      stock: { mode: 'body', bodyIndex: 1 },
    })
  })

  it('marks neither of two bodies where neither holds the other, or the inner has no more faces', async () => {
    for (const bodies of [
      // Side by side.
      [blank(0), solid(1, 1, 40, [200, 0, 0], [210, 10, 10])],
      // Inside, but no more faces than the outer: not read as machined from it.
      [blank(0), solid(1, 1, 6, [5, 5, 2], [95, 45, 18])],
      // Inside only where its placement is not applied.
      [
        blank(0),
        { ...machined(1), placements: [{ ...IDENTITY, location: { x: 500, y: 0, z: 0 } }] },
      ],
    ]) {
      mocks.update.mockClear()
      mocks.insertShapeParts.mockClear()
      mocks.requeueAnalysis.mockClear()
      mocks.getFileBodies.mockResolvedValue(bodies)

      await look()

      expect(writes()).toContainEqual(expect.objectContaining({ shapeIndex: 0, ...UNMARKED }))
      expect(mocks.insertShapeParts).not.toHaveBeenCalled()
      expect(mocks.requeueAnalysis).not.toHaveBeenCalled()
    }
  })

  it('stores each shape with its bodies, count and Toolpath part, naming its part', async () => {
    const BOX = { lower: { x: 0, y: 0, z: 0 }, upper: { x: 5, y: 5, z: 40 } }
    const at = (x: number) => ({
      location: { x, y: 0, z: 0 },
      axis: { x: 0, y: 0, z: 1 },
      refDirection: { x: 1, y: 0, z: 0 },
    })
    /** A body as `getFileBodies` reads it, and as its shape stores it: without its shape. */
    const read = (index: number, shape: number, name: string, xs: Array<number>) => {
      const kept = {
        index,
        name,
        faceCount: 12 + index,
        boundingBox: BOX,
        placements: xs.map(at),
      }
      return { body: { ...kept, shape }, kept }
    }
    const plate = read(0, 0, 'Plate', [0])
    const bolt = read(1, 1, 'Bolt', [10, 20])
    const boltCopy = read(2, 1, 'Bolt', [30])
    mocks.getFileBodies.mockResolvedValue([plate.body, bolt.body, boltCopy.body])
    mocks.makeFileParts.mockResolvedValue([
      { partId: 'engine-0', count: 1 },
      { partId: 'engine-1', count: 3 },
    ])

    await look()

    expect(mocks.upsert).toHaveBeenCalledTimes(1)
    expect(mocks.upsert).toHaveBeenCalledWith(
      AssemblyShape,
      [
        {
          assemblyId: 'assembly-1',
          shapeIndex: 0,
          bodyIndex: 0,
          name: 'Plate',
          bodies: [plate.kept],
          count: 1,
          enginePartId: 'engine-0',
          // A free display mesh asked of its Toolpath part, followed until it lands.
          meshJobId: 'mesh-engine-0',
          meshStatus: 'pending',
          meshBounds: null,
          meshFailure: null,
        },
        {
          assemblyId: 'assembly-1',
          shapeIndex: 1,
          bodyIndex: 1,
          name: 'Bolt',
          // Every body of the shape, each with its copies' placements.
          bodies: [bolt.kept, boltCopy.kept],
          count: 3,
          enginePartId: 'engine-1',
          meshJobId: 'mesh-engine-1',
          meshStatus: 'pending',
          meshBounds: null,
          meshFailure: null,
        },
      ],
      { conflictPaths: ['assemblyId', 'shapeIndex'] },
    )
    // Every row the same columns, and none its part: an upsert writes a column one row gives over
    // every row's, so a part given for one would unlink the rest. Parts are named apart.
    const [, rows] = mocks.upsert.mock.calls[0] as [unknown, Array<Record<string, unknown>>]
    expect(new Set(rows.map((row) => Object.keys(row).sort().join())).size).toBe(1)
    expect(rows.some((row) => 'partId' in row)).toBe(false)
    // The upload's row names its shape, and is named back; the bolt, not marked, has no part.
    expect(updates()).toContainEqual([Part, { id: 'part-1' }, { shapeId: 'shape-0' }])
    expect(updates()).toContainEqual([AssemblyShape, { id: 'shape-0' }, { partId: 'part-1' }])
    expect(mocks.insertShapeParts).not.toHaveBeenCalled()
    expect(updates()).not.toContainEqual([AssemblyShape, { id: 'shape-1' }, expect.anything()])
  })

  it('asks a display mesh of each shape’s Toolpath part, after making the parts', async () => {
    mocks.getFileBodies.mockResolvedValue([body(0, 0), body(1, 1), body(2, 2)])
    mocks.requestPartMesh.mockImplementation(async (_key: string, enginePartId: string) =>
      enginePartId === 'engine-2'
        ? { status: 409, message: 'This part’s file is gone.' }
        : { jobId: `mesh-${enginePartId}` },
    )

    await look()

    expect(mocks.requestPartMesh.mock.calls.map(([, id]) => id)).toEqual([
      'engine-0',
      'engine-1',
      'engine-2',
    ])
    expect(mocks.requestPartMesh.mock.invocationCallOrder[0]).toBeGreaterThan(
      mocks.makeFileParts.mock.invocationCallOrder[0]!,
    )
    const [, rows] = mocks.upsert.mock.calls[0] as [unknown, Array<Record<string, unknown>>]
    expect(
      rows.map(({ meshJobId, meshStatus, meshFailure }) => [meshJobId, meshStatus, meshFailure]),
    ).toEqual([
      ['mesh-engine-0', 'pending', null],
      ['mesh-engine-1', 'pending', null],
      // Refused: failed, saying why.
      [null, 'failed', 'This part’s file is gone.'],
    ])
  })

  it('asks no mesh of a file its inspection did not mesh: each shape has none', async () => {
    mocks.getFileBodies.mockResolvedValue([machined(0), blank(1)])
    mocks.hasMesh.mockReturnValue(false)

    await look()

    expect(mocks.requestPartMesh).not.toHaveBeenCalled()
    const [, rows] = mocks.upsert.mock.calls[0] as [unknown, Array<Record<string, unknown>>]
    expect(rows.map(({ meshJobId, meshStatus }) => [meshJobId, meshStatus])).toEqual([
      [null, 'none'],
      [null, 'none'],
    ])
    // The part marked is sent all the same.
    expect(analyzed()).toEqual(['engine-0'])
  })

  it('stores no shapes where another ask took the file meanwhile', async () => {
    mocks.getFileBodies.mockResolvedValue([body(0, 0), body(1, 1)])
    // Held, then off the hold as its parts are written: the other ask has the file.
    mocks.update.mockResolvedValueOnce({ affected: 1 }).mockResolvedValueOnce({ affected: 0 })

    await look()

    expect(mocks.upsert).not.toHaveBeenCalled()
    expect(mocks.insertShapeParts).not.toHaveBeenCalled()
  })

  it('gives the further shapes the default stock where the upload’s is a fixed size', async () => {
    mocks.findWorkspacePart.mockResolvedValue(
      uploaded({
        stockProfileId: 'box',
        machiningStock: { mode: 'fixedBox', dimensions: { x: 1, y: 1, z: 1 } },
      }),
    )
    mocks.getFileBodies.mockResolvedValue([blank(0), machined(1)])

    await look()

    // The upload was started from no process: the default process's, or the workspace's default.
    expect(mocks.fallbackStock).toHaveBeenCalledWith('workspace-1', null)
    expect(mocks.insertShapeParts).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.any(Array),
      { stockProfileId: 'default', machiningStock: { mode: 'automaticRoundStock' } },
    )
  })

  it('gives the further shapes their process’s stock where the upload is cut from a body', async () => {
    mocks.findWorkspacePart.mockResolvedValue(
      uploaded({
        stockProfileId: null,
        machiningStock: { mode: 'body', bodyIndex: 2, shapeIndex: null },
        processId: 'three-axis',
      }),
    )
    mocks.getFileBodies.mockResolvedValue([blank(0), machined(1)])

    await look()

    expect(mocks.fallbackStock).toHaveBeenCalledWith('workspace-1', 'three-axis')
    // One part only may claim a body: the shape marked does not copy it.
    expect(mocks.insertShapeParts).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.any(Array),
      { stockProfileId: 'default', machiningStock: { mode: 'automaticRoundStock' } },
    )
  })

  it('answers the look before the parts are sent, sending them behind it', async () => {
    mocks.getFileBodies.mockResolvedValue([body(0, 0)])
    let answer: (queued: { planJobId: string; planId: string }) => void = () => undefined
    mocks.queueToolpaths.mockImplementation(
      () =>
        new Promise((resolve) => {
          answer = resolve
        }),
    )

    await reconcile('workspace-1', 'part-1', 'tp_key')

    // Answered with the part held for its send, its plan still on its way and nothing recorded.
    await vi.waitFor(() => expect(mocks.queueToolpaths).toHaveBeenCalled())
    expect(moves().map(([, to]) => to)).toEqual(['sending'])
    answer({ planJobId: 'plan-job-engine-0', planId: 'plan-engine-0' })
    await sendsSettled()
    expect(moves().map(([, to]) => to)).toEqual(['sending', 'analyzing'])
    expect(writes()).toContainEqual(expect.objectContaining({ planJobId: 'plan-job-engine-0' }))
  })

  it('sends no plan where the hold was taken as lost while its analysis was sent', async () => {
    mocks.getFileBodies.mockResolvedValue([body(0, 0)])
    // The second stamp, between the analysis and the plan, finds the hold gone.
    let stamped = 0
    mocks.update.mockImplementation(
      async (_entity: unknown, where: { id?: string }, to: Record<string, unknown>) =>
        where.id === 'part-1' && isStamp(to) && (stamped += 1) === 2
          ? { affected: 0 }
          : { affected: 1 },
    )

    await look()

    expect(analyzed()).toEqual(['engine-0'])
    expect(mocks.queueToolpaths).not.toHaveBeenCalled()
    // Nothing recorded from the hold, which a look failed already.
    expect(moves().map(([, to]) => to)).toEqual(['sending'])
  })

  it('sends no part taken as lost before its turn', async () => {
    mocks.getFileBodies.mockResolvedValue([blank(0), machined(1)])
    // The reaper failed part-2's hold while part-1 was read: its stamp finds no hold.
    mocks.update.mockImplementation(
      async (_entity: unknown, where: { id: string }, to: Record<string, unknown>) =>
        where.id === 'part-2' && Object.keys(to).join() === 'pipelineChangedAt'
          ? { affected: 0 }
          : { affected: 1 },
    )

    await look()

    expect(analyzed()).toEqual([])
    expect(mocks.queueToolpaths).not.toHaveBeenCalled()
  })

  it('stamps the hold again once its analysis is sent, slowed down or not, before its plan', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      mocks.getFileBodies.mockResolvedValue([body(0, 0)])
      const turn = Date.now()
      // Toolpath slowed the key down: the analysis went once a minute and more had passed.
      mocks.requeueAnalysis.mockImplementation(async () => {
        vi.advanceTimersByTime(90_000)
        return { jobId: 'analysis-engine-0' }
      })

      await look()

      const stamped = updates()
        .map((update, index) => [update, mocks.update.mock.invocationCallOrder[index]] as const)
        .filter(([[, where, to]]) => isStamp(to) && where.id === 'part-1')
      expect(stamped.map(([[, , to]]) => (to.pipelineChangedAt as Date).getTime())).toEqual([
        turn,
        turn + 90_000,
      ])
      // Under the hold, and before the plan was sent.
      expect(stamped[1]?.[0][1]).toMatchObject({ pipelineJobId: expect.any(String) })
      expect(stamped[1]?.[1]).toBeLessThan(mocks.queueToolpaths.mock.invocationCallOrder[0] ?? 0)
    } finally {
      vi.useRealTimers()
    }
  })

  it('sends nothing for a part counted 0 before its turn, its run left to ask for once counted again', async () => {
    mocks.getFileBodies.mockResolvedValue([blank(0), machined(1)])
    // Counted 0 while the upload's row had its turn.
    duringUploadTurn(() => added.set('part-2', { ...added.get('part-2'), countOverride: 0 }))

    await look()

    expect(analyzed()).toEqual([])
    expect(mocks.queueToolpaths).not.toHaveBeenCalled()
    // Off its hold with no run recorded, so a count above 0 asks for its analysis and plan.
    const hold = added.get('part-2')?.pipelineJobId
    expect(
      updates().filter(
        ([, where, to]) => (where as { id?: string }).id === 'part-2' && 'pipeline' in to,
      ),
    ).toEqual([
      [
        expect.anything(),
        { id: 'part-2', pipelineJobId: hold },
        expect.objectContaining({
          pipeline: 'analysis_failed',
          pipelineJobId: null,
          pipelineError: UNMADE,
          runFingerprint: null,
        }),
      ],
    ])
  })

  describe('the two-body rule’s stock, the upload’s row not marked, which the part is priced from', () => {
    beforeEach(() => {
      mocks.getFileBodies.mockResolvedValue([blank(0), machined(1)])
      // The part machined from it, marked: what wants its size.
      mocks.cutFrom.mockResolvedValue([
        { shapeCount: 1, stockBodiesTaken: 0, countOverride: null, unmarked: false },
      ])
    })

    it('is sent nothing billed: its shape’s display mesh, asked as it was made, sizes it', async () => {
      await look()

      expect(mocks.requestPartMesh.mock.calls.map(([, id]) => id)).toContain('engine-0')
      expect(analyzed()).toEqual(['engine-1'])
      expect(
        updates().find(
          ([, where, to]) => where.id === 'part-1' && to.pipeline === 'analysis_failed',
        )?.[2],
      ).toMatchObject({ pipelineError: NOT_MARKED, runFingerprint: null })
    })

    it('has its model read alone where the file has no mesh to size it', async () => {
      mocks.hasMesh.mockReturnValue(false)

      await look()

      // Its analysis, to measure it; no plan, and no run of its inputs recorded.
      expect(analyzed()).toEqual(['engine-0', 'engine-1'])
      expect(mocks.queueToolpaths.mock.calls.map(([, id]) => id)).toEqual(['engine-1'])
      expect(
        updates().find(([, where, to]) => where.id === 'part-1' && 'analysisJobId' in to)?.[2],
      ).toEqual({
        analysisJobId: 'analysis-engine-0',
        planJobId: null,
        planId: null,
        runFingerprint: null,
      })
    })
  })

  it('sends a part the stock body chosen for it while it waited its turn', async () => {
    mocks.getFileBodies.mockResolvedValue([blank(0), machined(1)])
    // Part 2's stock body replaced by a policy while the upload's row had its turn.
    duringUploadTurn(() =>
      added.set('part-2', {
        ...added.get('part-2'),
        machiningStock: { mode: 'automaticFlatBar' },
      }),
    )

    await look()

    const plan2 = mocks.queueToolpaths.mock.calls[0]!
    expect(plan2[1]).toBe('engine-1')
    expect(plan2[2]).toEqual({
      material: 'LowCarbonSteel',
      stock: { mode: 'automaticFlatBar' },
    })
    // Recorded as a run of the inputs it was sent with.
    const recorded = updates().find(
      ([, where, to]) => (where as { id?: string }).id === 'part-2' && 'analysisJobId' in to,
    )
    expect(recorded?.[2].runFingerprint).toBe(partFingerprint(added.get('part-2') as never, null))
    // Not the inputs it was made with, cut from the blank.
    expect(recorded?.[2].runFingerprint).not.toBe(
      partFingerprint(
        {
          // As stored, the inputs a fingerprint reads; none stated, as on a part with none.
          machineProfileId: null,
          toolCrib: [],
          ...added.get('part-2'),
          machiningStock: { mode: 'body' as const, bodyIndex: 0, shapeIndex: 0 },
        },
        null,
      ),
    )
  })

  it('fails a part whose send throws, saying so', async () => {
    mocks.getFileBodies.mockResolvedValue([blank(0), machined(1)])
    mocks.requeueAnalysis.mockRejectedValue(new Error('socket closed'))
    vi.spyOn(log, 'error').mockImplementation(() => undefined)

    await look()

    expect(analyzed()).toEqual(['engine-1'])
    const failed = updates().filter(
      ([, where, to]) => where.id === 'part-2' && to.pipeline === 'analysis_failed',
    )
    expect(failed).toHaveLength(1)
    expect(failed[0]![2]).toMatchObject({ pipelineError: MODEL_SEND_LOST })
    expect(moves().filter(([, to]) => to === 'analyzing')).toHaveLength(0)
  })

  it('puts the part back on its inspection for the next look when Toolpath may get past it by itself', async () => {
    for (const error of [
      new UploadError('Could not reach Toolpath for the file read.', 502, null, 'unanswered'),
      new UploadError('Slow down.', 429),
      new UploadError('Unavailable.', 503),
    ]) {
      mocks.update.mockClear()
      mocks.getFileBodies.mockRejectedValueOnce(error)

      await look()

      expect(moves()).toEqual([
        ['inspect-1', 'sending', null],
        [expect.any(String), 'inspecting', null],
      ])
      const [, , back] = updates()[1]!
      expect(back.pipelineJobId).toBe('inspect-1')
    }
    expect(mocks.makeFileParts).not.toHaveBeenCalled()
  })

  it('fails the file with Toolpath’s words when it refuses to read it or make its parts', async () => {
    mocks.getFileBodies.mockRejectedValue(new UploadError('The file is no longer available.', 410))

    await look()

    expect(moves()).toEqual([
      ['inspect-1', 'sending', null],
      [expect.any(String), 'inspection_failed', 'The file is no longer available.'],
    ])

    mocks.update.mockClear()
    mocks.getFileBodies.mockResolvedValue([body(0, 0)])
    mocks.makeFileParts.mockRejectedValue(
      new UploadError(
        'Toolpath answered with parts this app cannot read.',
        502,
        null,
        'unreadable',
      ),
    )

    await look()

    expect(moves()).toEqual([
      ['inspect-1', 'sending', null],
      [
        expect.any(String),
        'inspection_failed',
        'Toolpath answered with parts this app cannot read.',
      ],
    ])
    expect(mocks.requeueAnalysis).not.toHaveBeenCalled()
  })

  it('fails a file whose inspection Toolpath lost with none of its bodies listed', async () => {
    mocks.jobAnswer.mockResolvedValue({ status: 'gone', error: null })
    mocks.getFileBodies.mockResolvedValue([])

    await look()

    expect(moves()).toEqual([
      ['inspect-1', 'sending', null],
      [
        expect.any(String),
        'inspection_failed',
        'Toolpath no longer has the job reading this file. Try again to read it.',
      ],
    ])
    // Not read again on its own: a person tries again.
    expect(mocks.inspectFile).not.toHaveBeenCalled()
  })

  it('makes nothing where another ask holds the file first', async () => {
    mocks.update.mockResolvedValueOnce({ affected: 0 })

    await look()

    expect(mocks.getFileBodies).not.toHaveBeenCalled()
    expect(mocks.makeFileParts).not.toHaveBeenCalled()
  })

  it('sends nothing where the hold moved on before the parts were recorded', async () => {
    mocks.getFileBodies.mockResolvedValue([body(0, 0)])
    mocks.update.mockImplementation(
      async (_entity: unknown, _where: unknown, to: Record<string, unknown>) =>
        'enginePartId' in to ? { affected: 0 } : { affected: 1 },
    )

    await look()

    expect(mocks.insertShapeParts).not.toHaveBeenCalled()
    expect(mocks.requeueAnalysis).not.toHaveBeenCalled()
  })

  it('fails the file, sending nothing, where its revision closed before the parts were recorded', async () => {
    mocks.getFileBodies.mockResolvedValue([body(0, 0)])
    mocks.holdRevision.mockResolvedValueOnce('open').mockResolvedValueOnce('locked')

    await look()

    expect(moves()).toEqual([
      ['inspect-1', 'sending', null],
      [
        expect.any(String),
        'inspection_failed',
        'The quote was revised or ordered while this file was read.',
      ],
    ])
    expect(mocks.requeueAnalysis).not.toHaveBeenCalled()
  })

  it('fails the file at once where recording its parts throws, rather than leaving it held', async () => {
    mocks.getFileBodies.mockResolvedValue([blank(0), machined(1)])
    mocks.insertShapeParts.mockRejectedValue(new Error('unique violation'))

    await expect(reconcile('workspace-1', 'part-1', 'tp_key')).rejects.toThrow('unique violation')

    expect(moves()).toEqual([
      ['inspect-1', 'sending', null],
      [expect.any(String), 'inspection_failed', 'Making parts of this file failed. Try again.'],
    ])
    expect(mocks.requeueAnalysis).not.toHaveBeenCalled()
  })

  it('sends nothing, billing nothing, where the revision closed before the part’s turn', async () => {
    mocks.getFileBodies.mockResolvedValue([body(0, 0)])
    // Open to hold and to record the parts; closed by the part's turn.
    mocks.holdRevision
      .mockResolvedValueOnce('open')
      .mockResolvedValueOnce('open')
      .mockResolvedValueOnce('locked')

    await look()

    expect(mocks.requeueAnalysis).not.toHaveBeenCalled()
    expect(mocks.queueToolpaths).not.toHaveBeenCalled()
    expect(moves().at(-1)).toEqual([
      expect.any(String),
      'analysis_failed',
      'The quote was revised or ordered before this part was sent.',
    ])
  })

  it('takes a new part off its hold where its revision closed as it was sent', async () => {
    mocks.getFileBodies.mockResolvedValue([body(0, 0)])
    // Open to hold, to record the parts and at its turn; closed by the time the analysis is recorded.
    mocks.holdRevision
      .mockResolvedValueOnce('open')
      .mockResolvedValueOnce('open')
      .mockResolvedValueOnce('open')
      .mockResolvedValueOnce('locked')
    vi.spyOn(log, 'warn').mockImplementation(() => undefined)

    await look()

    expect(moves().at(-1)).toEqual([
      expect.any(String),
      'analysis_failed',
      'The quote was revised or ordered while this part was sent.',
    ])
  })

  it('fails a new part’s model with Toolpath’s words when it will not analyze it', async () => {
    mocks.getFileBodies.mockResolvedValue([body(0, 0)])
    mocks.requeueAnalysis.mockResolvedValue({ status: 402, message: 'Out of credit.' })

    await look()

    const failed = updates().find(([, , to]) => to.pipeline === 'analysis_failed')
    expect(failed?.[2]).toMatchObject({
      pipelineError: 'Out of credit.',
      // A failed run of its inputs: a save does not send it again, Try again does.
      runFingerprint: FINGERPRINT,
    })
    expect(mocks.queueToolpaths).not.toHaveBeenCalled()
  })
})

describe('a first run on its way', () => {
  it('keeps its hold and the holds waiting behind it alive, and theirs once its own is gone', async () => {
    vi.useFakeTimers()
    try {
      let answer: (queued: { jobId: string }) => void = () => undefined
      mocks.requeueAnalysis.mockImplementation(
        () =>
          new Promise((resolve) => {
            answer = resolve
          }),
      )
      const part = { ...uploaded(), enginePartId: 'engine-0', pipeline: 'sending' }
      const sent = startFirstRun('workspace-1', 'tp_key', part as never, 'engine-0', 'hold-1', [
        'hold-2',
        'hold-3',
      ])
      await vi.waitFor(() => expect(mocks.requeueAnalysis).toHaveBeenCalled())
      /** The holds each keep-alive stamp found, own or waiting. */
      const kept = () =>
        updates()
          .filter(([, , to]) => isStamp(to))
          .map(([, where]) =>
            'id' in where
              ? where.pipelineJobId
              : (where.pipelineJobId as FindOperator<Array<string>>).value,
          )
      const turn = kept().length

      await vi.advanceTimersByTimeAsync(KEEP_HELD_MS)
      expect(kept().slice(turn)).toEqual(['hold-1', ['hold-2', 'hold-3']])

      // Its own hold gone — the part deleted, say: the parts behind it are still kept alive.
      mocks.update.mockImplementation(async (_entity: unknown, where: { id?: string }) =>
        where.id === 'part-1' ? { affected: 0 } : { affected: 1 },
      )
      await vi.advanceTimersByTimeAsync(KEEP_HELD_MS * 2)
      expect(kept().slice(turn + 2)).toEqual(['hold-1', ['hold-2', 'hold-3'], ['hold-2', 'hold-3']])
      answer({ jobId: 'analysis-engine-0' })
      await sent
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('a send that never said how it went', () => {
  // Held since long before `SENDING_MS`.
  const lost = { pipeline: 'sending', pipelineJobId: 'hold-1', pipelineChangedAt: new Date(0) }

  it('fails a file not made parts yet as unread, to be tried again', async () => {
    mocks.findWorkspacePart.mockResolvedValue(uploaded(lost))

    await look()

    expect(moves()).toEqual([['hold-1', 'inspection_failed', FILE_SEND_LOST]])
  })

  it('fails a send only while it is still lost: not one stamped since it was read', async () => {
    for (const part of [
      uploaded(lost),
      // A part uploaded before files, its plan's send lost: reaped as it always was.
      uploaded({ ...lost, engineFileId: null, enginePartId: 'engine-0', analysisJobId: 'a' }),
    ]) {
      mocks.update.mockClear()
      mocks.findWorkspacePart.mockResolvedValue(part)
      const before = Date.now()

      await look()

      const [, where] = updates()[0]!
      expect(where).toMatchObject({ id: 'part-1', pipelineJobId: 'hold-1' })
      const age = where.pipelineChangedAt as FindOperator<Date>
      expect(age.type).toBe('lessThan')
      // Held since before `SENDING_MS` ago, as the reaper read it.
      expect(age.value.getTime()).toBeLessThanOrEqual(Date.now() - SENDING_MS)
      expect(age.value.getTime()).toBeGreaterThanOrEqual(before - SENDING_MS)
    }
    expect(moves().at(-1)).toEqual(['hold-1', 'plan_failed', SEND_LOST])
  })

  it('fails a part made of it, never analyzed, as a model to send again', async () => {
    mocks.findWorkspacePart.mockResolvedValue(uploaded({ ...lost, enginePartId: 'engine-0' }))

    await look()

    expect(moves()).toEqual([['hold-1', 'analysis_failed', MODEL_SEND_LOST]])
  })
})

describe('Try again on a file that failed', () => {
  const failed = uploaded({
    pipeline: 'inspection_failed',
    pipelineJobId: null,
    pipelineError: 'Could not reach Toolpath.',
  })

  it('makes its parts from the bodies Toolpath listed, held only from its failure', async () => {
    mocks.getFileBodies.mockResolvedValue([body(0, 0)])

    const result = await requestRun('workspace-1', 'tp_key', failed as never)

    expect(result).toEqual({ jobId: 'analysis-engine-0' })
    expect(updates()[0]![1]).toEqual({
      id: 'part-1',
      pipelineJobId: IsNull(),
      pipeline: 'inspection_failed',
    })
    expect(mocks.makeFileParts).toHaveBeenCalledWith('tp_key', 'file-1', [0])
    expect(mocks.inspectFile).not.toHaveBeenCalled()
  })

  it('reads the file again where none of its bodies are listed, and waits on that job', async () => {
    mocks.getFileBodies.mockResolvedValue([])
    mocks.inspectFile.mockResolvedValue({ jobId: 'inspect-2' })

    const result = await requestRun('workspace-1', 'tp_key', failed as never)

    expect(result).toEqual({ jobId: 'inspect-2' })
    expect(moves()).toEqual([
      [IsNull(), 'sending', null],
      [expect.any(String), 'inspecting', null],
    ])
    expect(mocks.makeFileParts).not.toHaveBeenCalled()
  })

  it('reports what went wrong with Toolpath’s status, even what may pass by itself', async () => {
    mocks.getFileBodies.mockRejectedValue(new UploadError('Unavailable.', 503))

    expect(await requestRun('workspace-1', 'tp_key', failed as never)).toEqual({
      error: 'analysis_unavailable',
      message: 'Unavailable.',
      status: 503,
    })
    expect(moves().at(-1)).toEqual([expect.any(String), 'inspection_failed', 'Unavailable.'])
  })

  it('refuses again, saying why, a file of more shapes than one request makes', async () => {
    mocks.getFileBodies.mockResolvedValue(
      Array.from({ length: MAX_FILE_PARTS + 1 }, (_, index) => body(index, index)),
    )

    const result = await requestRun('workspace-1', 'tp_key', failed as never)

    expect(result).toEqual({
      error: 'analysis_unavailable',
      message: 'This file has 101 distinct bodies. At most 100 can be quoted from one file.',
      status: 409,
    })
    expect(mocks.makeFileParts).not.toHaveBeenCalled()
  })

  it('is refused as busy where somebody else is trying it already', async () => {
    mocks.update.mockResolvedValueOnce({ affected: 0 })

    expect(await requestRun('workspace-1', 'tp_key', failed as never)).toBe('busy')
    expect(mocks.getFileBodies).not.toHaveBeenCalled()
  })
})
