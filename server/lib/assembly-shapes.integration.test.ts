import 'reflect-metadata'
import { randomUUID } from 'node:crypto'
import { DataSource } from 'typeorm'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { AppDataSource } from '../data/data-source'
import { connection, withAdmin } from '../data/migration-database'
import type { EngineFileBody, JobUpdate } from './engine'
import type * as EngineModule from './engine'
import type * as DbModule from '../data/db'

/*
  An assembly's shapes against a real Postgres, every migration run and every entity loaded: the
  writers' upserts (a part never unlinked by writing a shape again, whatever the batch), the
  revision copy's shapes and links, the store filled from a read of the file, and the display
  meshes asked of the shapes followed until they land — and a stock body's part sized by its
  shape's mesh, asked lazily where it never was, rather than measured.
*/

const TEST_DATABASE = 'quoting_assembly_shapes_test'

/** The Toolpath part made of a file's body: a uuid, as `parts.enginePartId` keeps it. */
const enginePartOf = (bodyIndex: number) =>
  `00000000-0000-4000-8000-${String(bodyIndex).padStart(12, '0')}`

const state = vi.hoisted(() => ({
  dataSource: null as DataSource | null,
  /** Each Toolpath part's mesh box, as the test has Toolpath measure it. */
  bounds: new Map<string, { x: number; y: number; z: number }>(),
  /** The Toolpath parts asked a display mesh, in order, with the key each was asked under. */
  meshesAsked: [] as Array<string>,
  keys: [] as Array<string | undefined>,
  /** How many asks Toolpath answers 429 before it answers. */
  busy: 0,
  /** The bodies the file is read with (`readFile`): none unless a test says. */
  fileBodies: [] as Array<EngineFileBody>,
  /** The Toolpath parts sent their analysis, billed, in order. */
  analysed: [] as Array<string>,
}))
vi.mock('./engine', async (importOriginal) => ({
  ...(await importOriginal<typeof EngineModule>()),
  getPartMeshBounds: async (_key: string, enginePartId: string) =>
    state.bounds.get(enginePartId) ?? null,
  readFile: async () => ({ bodies: state.fileBodies, hasMesh: true }),
  makeFileParts: async (_key: string, _file: string, bodyIndices: Array<number>) =>
    bodyIndices.map((index) => ({ partId: enginePartOf(index), count: 1 })),
  requeueAnalysis: async (_key: string, enginePartId: string) => {
    state.analysed.push(enginePartId)
    return { jobId: randomUUID() }
  },
  queueToolpaths: async () => ({ planJobId: randomUUID(), planId: randomUUID() }),
  requestPartMesh: async (_key: string, enginePartId: string, idempotencyKey?: string) => {
    state.meshesAsked.push(enginePartId)
    state.keys.push(idempotencyKey)
    if (state.busy > 0) {
      state.busy -= 1
      return { status: 429, message: 'Slow down.', transient: true, retryAfter: null }
    }
    return { jobId: `mesh-${enginePartId}` }
  },
}))
vi.mock('../data/db', async (importOriginal) => {
  const scratch = () => {
    if (!state.dataSource) {
      throw new Error('The scratch database is not up.')
    }
    return state.dataSource
  }
  type Db = typeof DbModule
  // As the module's own, against the scratch database: its `getDb` is not the one mocked here.
  const insertUnlessAny: Db['insertUnlessAny'] = async (entity, where, values) => {
    const db = scratch()
    if (!(await db.manager.existsBy(entity, where))) {
      await db.createQueryBuilder().insert().into(entity).values(values).orIgnore().execute()
    }
  }
  return {
    ...(await importOriginal<Db>()),
    getDb: async () => scratch(),
    insertUnlessAny,
  }
})

const { fillShapes, linkShapes, storedFileBodies, writeShapeBodies, writeShapes } =
  await import('./assembly-shapes')
const { createRevision } = await import('./quote-writes')
const { landShapeMeshes, revisionShapeMeshes, sizingMesh } = await import('./shape-meshes')
const { awaitsStockSize, sizeNeeded, stockBodyParts } = await import('./stock-body-size')
const { requestRun } = await import('./part-pipeline')
const { findWorkspacePart } = await import('./workspace-records')
const { markShapes, unmarkShape } = await import('./shape-marks')
const { sendsSettled } = await import('./detached-sends')

let dataSource: DataSource

const WORKSPACE = randomUUID()
const CUSTOMER = randomUUID()
const QUOTE = randomUUID()
const REVISION = randomUUID()
const ASSEMBLY = randomUUID()
const PLATE = randomUUID()
const BOLT = randomUUID()

const at = (x: number) => ({
  location: { x, y: 0, z: 0 },
  axis: { x: 0, y: 0, z: 1 },
  refDirection: { x: 1, y: 0, z: 0 },
})
/** A body as `getFileBodies` reads it: its own shape, placed at each of `xs`. */
const body = (index: number, name: string, xs: Array<number>): EngineFileBody => ({
  index,
  shape: index,
  name,
  faceCount: 6 + index,
  boundingBox: { lower: { x: 0, y: 0, z: 0 }, upper: { x: 1, y: 2, z: 3 } },
  shapeCount: xs.length,
  placements: xs.map(at),
})
const kept = ({ shape: _shape, shapeCount: _count, ...rest }: EngineFileBody) => rest
/** A body of the file as a part's stock, of the shape given. */
const stockBody = (bodyIndex: number, shapeIndex: number) =>
  ({ mode: 'body', bodyIndex, shapeIndex }) as const
const PLATE_BODY = body(0, 'Plate', [0])
const BOLT_BODY = body(1, 'Bolt', [10, 20, 30])
const PIN_BODY = body(2, 'Pin', [40, 50])

interface Row {
  id: string
  shapeIndex: number
  bodyIndex: number
  name: string | null
  bodies: unknown
  count: number
  enginePartId: string | null
  partId: string | null
  meshJobId: string | null
  meshStatus: string | null
  meshBounds: unknown
  meshFailure: string | null
}

/** A shape never asked for a mesh. */
const NO_MESH = { meshJobId: null, meshStatus: null, meshBounds: null, meshFailure: null }

const shapesOf = async (assemblyId: string): Promise<Array<Row>> =>
  dataSource.query(
    `SELECT "id", "shapeIndex", "bodyIndex", "name", "bodies", "count", "enginePartId", "partId", "meshJobId", "meshStatus", "meshBounds", "meshFailure" FROM "assembly_shapes" WHERE "assemblyId" = $1 ORDER BY "shapeIndex"`,
    [assemblyId],
  )

const made = (bodies: EngineFileBody, enginePartId: string, shapeIndex: number) => ({
  shapeIndex,
  bodyIndex: bodies.index,
  name: bodies.name,
  bodies: [kept(bodies)],
  count: bodies.placements.length,
  enginePartId,
  // Its display mesh asked as its part was made.
  meshJobId: `mesh-${enginePartId}`,
  meshStatus: 'pending' as const,
  meshBounds: null,
  meshFailure: null,
})

beforeAll(async () => {
  await withAdmin(async (admin) => {
    await admin.query(`DROP DATABASE IF EXISTS "${TEST_DATABASE}" WITH (FORCE)`)
    await admin.query(`CREATE DATABASE "${TEST_DATABASE}"`)
  })
  dataSource = new DataSource({
    type: 'postgres',
    ...connection,
    database: TEST_DATABASE,
    entities: AppDataSource.options.entities!,
    migrations: AppDataSource.options.migrations!,
    synchronize: false,
  })
  await dataSource.initialize()
  await dataSource.runMigrations()
  state.dataSource = dataSource
  await dataSource.query(`INSERT INTO "workspaces" ("id", "lastSeenAt") VALUES ($1, now())`, [
    WORKSPACE,
  ])
  await dataSource.query(`INSERT INTO "customers" ("id", "workspaceId") VALUES ($1, $2)`, [
    CUSTOMER,
    WORKSPACE,
  ])
  await dataSource.query(
    `INSERT INTO "quotes" ("id", "workspaceId", "customerId") VALUES ($1, $2, $3)`,
    [QUOTE, WORKSPACE, CUSTOMER],
  )
  await dataSource.query(
    `INSERT INTO "quote_revisions" ("id", "quoteId", "number") VALUES ($1, $2, 1)`,
    [REVISION, QUOTE],
  )
  await dataSource.query(
    `INSERT INTO "assemblies" ("id", "revisionId", "name", "engineFileId") VALUES ($1, $2, 'bracket.step', $3)`,
    [ASSEMBLY, REVISION, randomUUID()],
  )
  await dataSource.query(
    `INSERT INTO "parts" ("id", "revisionId", "assemblyId", "name", "shapeIndex", "bodyIndex", "shapeCount", "position") VALUES ($1, $3, $4, 'Plate', 0, 0, 1, 0), ($2, $3, $4, 'Bolt', 1, 1, 3, 1)`,
    [PLATE, BOLT, REVISION, ASSEMBLY],
  )
})

afterAll(async () => {
  state.dataSource = null
  // Unset when `beforeAll` failed before it made the scratch database's connection.
  await (dataSource as DataSource | undefined)?.destroy()
  await withAdmin((admin) => admin.query(`DROP DATABASE IF EXISTS "${TEST_DATABASE}" WITH (FORCE)`))
})

describe('writing a file’s shapes as its parts are made', () => {
  const rows = [
    made(PLATE_BODY, 'engine-plate', 0),
    made(BOLT_BODY, 'engine-bolt', 1),
    made(PIN_BODY, 'engine-pin', 2),
  ]

  it('stores each, names its part apart, and never unlinks one by writing it again', async () => {
    const ids = await dataSource.transaction(async (manager) => {
      const written = await writeShapes(manager, ASSEMBLY, rows)
      await linkShapes(manager, [
        { shapeId: written[0]!, partId: PLATE },
        { shapeId: written[1]!, partId: BOLT },
      ])
      return written
    })
    expect(ids).toHaveLength(3)
    await dataSource.query(
      `UPDATE "parts" SET "shapeId" = CASE "id" WHEN $1 THEN $3::uuid ELSE $4::uuid END WHERE "id" IN ($1, $2)`,
      [PLATE, BOLT, ids[0], ids[1]],
    )

    // Made parts of again, as a file tried again is: the same rows, their parts kept.
    const again = await dataSource.transaction((manager) => writeShapes(manager, ASSEMBLY, rows))
    expect(again).toEqual(ids)
    expect(await shapesOf(ASSEMBLY)).toEqual([
      { ...rows[0], id: ids[0], bodies: [kept(PLATE_BODY)], partId: PLATE },
      { ...rows[1], id: ids[1], bodies: [kept(BOLT_BODY)], partId: BOLT },
      { ...rows[2], id: ids[2], bodies: [kept(PIN_BODY)], partId: null },
    ])
  })

  it('writes bodies alone over a mixed batch — a shape with a part, one without, one new — unlinking none', async () => {
    await writeShapeBodies(dataSource.manager, ASSEMBLY, [
      { ...made(PLATE_BODY, '', 0), name: 'Plate (read)' },
      { ...made(PIN_BODY, '', 2), count: 9 },
      made(body(3, 'Washer', [0]), '', 3),
    ])
    const after = await shapesOf(ASSEMBLY)
    expect(
      after.map(({ shapeIndex, name, count, partId, enginePartId }) => ({
        shapeIndex,
        name,
        count,
        partId,
        enginePartId,
      })),
    ).toEqual([
      {
        shapeIndex: 0,
        name: 'Plate (read)',
        count: 1,
        partId: PLATE,
        enginePartId: 'engine-plate',
      },
      { shapeIndex: 1, name: 'Bolt', count: 3, partId: BOLT, enginePartId: 'engine-bolt' },
      { shapeIndex: 2, name: 'Pin', count: 9, partId: null, enginePartId: 'engine-pin' },
      { shapeIndex: 3, name: 'Washer', count: 1, partId: null, enginePartId: null },
    ])
    await dataSource.query(`DELETE FROM "assembly_shapes" WHERE "shapeIndex" = 3`)
  })

  it('copies the shapes into a revision’s copy, each naming its part’s copy', async () => {
    const next = await createRevision(WORKSPACE, QUOTE)
    if (typeof next === 'string') {
      throw new Error(next)
    }
    const [copy] = await dataSource.query<Array<{ id: string }>>(
      `SELECT "id" FROM "assemblies" WHERE "revisionId" = $1`,
      [next.id],
    )
    const parts = await dataSource.query<Array<{ id: string; name: string; shapeId: string }>>(
      `SELECT "id", "name", "shapeId" FROM "parts" WHERE "revisionId" = $1 ORDER BY "position"`,
      [next.id],
    )
    const shapes = await shapesOf(copy!.id)
    const original = await shapesOf(ASSEMBLY)
    expect(shapes.map(({ id: _id, partId: _partId, ...rest }) => rest)).toEqual(
      original.map(({ id: _id, partId: _partId, ...rest }) => rest),
    )
    // Each copied part and its shape's copy name each other; the pin's shape stays without one.
    expect(shapes.map((shape) => shape.partId)).toEqual([parts[0]!.id, parts[1]!.id, null])
    expect(parts.map((part) => part.shapeId)).toEqual([shapes[0]!.id, shapes[1]!.id])
    // The originals are as they were.
    expect(original.map((shape) => shape.partId)).toEqual([PLATE, BOLT, null])
  })

  it('refuses a mesh status that is none of the four', async () => {
    await expect(
      dataSource.query(
        `UPDATE "assembly_shapes" SET "meshStatus" = 'drawn' WHERE "assemblyId" = $1`,
        [ASSEMBLY],
      ),
    ).rejects.toThrow(/CHK_assembly_shapes_mesh_status/)
  })

  describe('following the display meshes asked', () => {
    const jobs = new Map<string, JobUpdate>()
    const follow = async (jobId: string) => jobs.get(jobId) ?? null
    const original = async () =>
      (await revisionShapeMeshes(WORKSPACE, [REVISION]))
        .filter((shape) => shape.assemblyId === ASSEMBLY)
        .sort((a, b) => a.shapeIndex - b.shapeIndex)

    it('reads the workspace’s revisions’ shapes only', async () => {
      expect((await original()).map((shape) => shape.meshStatus)).toEqual([
        'pending',
        'pending',
        'pending',
      ])
      expect(await revisionShapeMeshes(randomUUID(), [REVISION])).toEqual([])
    })

    it('leaves each as it is while its job runs', async () => {
      jobs.set('mesh-engine-plate', { status: 'running', error: null })
      const now = await landShapeMeshes(await original(), 'tp_key', follow)
      expect(now.map((shape) => shape.meshStatus)).toEqual(['pending', 'pending', 'pending'])
      expect((await shapesOf(ASSEMBLY)).map((shape) => shape.meshStatus)).toEqual([
        'pending',
        'pending',
        'pending',
      ])
    })

    it('lands each from the job it names: measured, its part sized where it had none, or failed', async () => {
      await dataSource.query(
        `UPDATE "parts" SET "length" = 1, "width" = 2, "height" = 3 WHERE "id" = $1`,
        [BOLT],
      )
      state.bounds.set('engine-plate', { x: 40, y: 20.5, z: 6 })
      state.bounds.set('engine-bolt', { x: 8, y: 8, z: 30 })
      jobs.set('mesh-engine-plate', { status: 'succeeded', error: null })
      jobs.set('mesh-engine-bolt', { status: 'succeeded', error: null })
      jobs.set('mesh-engine-pin', { status: 'failed', error: 'tessellation_failed: bad face' })
      const stale = await original()
      // The plate's mesh asked again meanwhile: its old job does not move the new one.
      const plateAgain = `UPDATE "assembly_shapes" SET "meshJobId" = $2 WHERE "assemblyId" = $1 AND "shapeIndex" = 0`
      await dataSource.query(plateAgain, [ASSEMBLY, 'mesh-again'])
      await landShapeMeshes(stale.slice(0, 1), 'tp_key', follow)
      expect((await shapesOf(ASSEMBLY))[0]).toMatchObject({ meshStatus: 'pending' })
      await dataSource.query(plateAgain, [ASSEMBLY, 'mesh-engine-plate'])

      const now = await landShapeMeshes(await original(), 'tp_key', follow)

      expect(now.map((shape) => shape.meshStatus)).toEqual(['ready', 'ready', 'failed'])
      expect(
        (await shapesOf(ASSEMBLY)).map(({ meshStatus, meshBounds, meshFailure }) => ({
          meshStatus,
          meshBounds,
          meshFailure,
        })),
      ).toEqual([
        {
          meshStatus: 'ready',
          meshBounds: { length: 40, width: 20.5, height: 6 },
          meshFailure: null,
        },
        { meshStatus: 'ready', meshBounds: { length: 8, width: 8, height: 30 }, meshFailure: null },
        { meshStatus: 'failed', meshBounds: null, meshFailure: 'tessellation_failed: bad face' },
      ])
      const sizes = await dataSource.query<
        Array<{ id: string; length: string; width: string; height: string }>
      >(`SELECT "id", "length", "width", "height" FROM "parts" WHERE "id" IN ($1, $2)`, [
        PLATE,
        BOLT,
      ])
      expect(Object.fromEntries(sizes.map(({ id, ...size }) => [id, size]))).toEqual({
        // Sized from its mesh, along the file's axes.
        [PLATE]: { length: '40.000', width: '20.500', height: '6.000' },
        // Its own size kept.
        [BOLT]: { length: '1.000', width: '2.000', height: '3.000' },
      })
    })
  })
})

describe('filling the store from a read of the file', () => {
  const FILLED = randomUUID()
  const ONLY = randomUUID()

  beforeEach(async () => {
    await dataSource.query(`DELETE FROM "assemblies" WHERE "id" = $1`, [FILLED])
    await dataSource.query(
      `INSERT INTO "assemblies" ("id", "revisionId", "name") VALUES ($1, $2, 'old.step')`,
      [FILLED, REVISION],
    )
    await dataSource.query(
      `INSERT INTO "parts" ("id", "revisionId", "assemblyId", "name", "shapeIndex", "bodyIndex", "shapeCount", "position") VALUES ($1, $2, $3, 'Old plate', 0, 0, 1, 5) ON CONFLICT DO NOTHING`,
      [ONLY, REVISION, FILLED],
    )
    // Backfilled: the plate's shape with its part and no bodies; the bolt's part was gone by then.
    await dataSource.query(
      `INSERT INTO "assembly_shapes" ("assemblyId", "shapeIndex", "bodyIndex", "name", "count", "enginePartId", "partId") VALUES ($1, 0, 0, 'Old plate', 1, 'engine-old', $2)`,
      [FILLED, ONLY],
    )
  })

  it('serves nothing from the store until it is whole, then all of it', async () => {
    expect(await storedFileBodies(FILLED)).toBeNull()

    await fillShapes(FILLED, [PLATE_BODY, BOLT_BODY])

    expect(await shapesOf(FILLED)).toEqual([
      {
        id: expect.any(String),
        shapeIndex: 0,
        bodyIndex: 0,
        // Its name kept, and its parts.
        name: 'Old plate',
        bodies: [kept(PLATE_BODY)],
        count: 1,
        enginePartId: 'engine-old',
        partId: ONLY,
        ...NO_MESH,
      },
      {
        id: expect.any(String),
        shapeIndex: 1,
        bodyIndex: 1,
        name: 'Bolt',
        bodies: [kept(BOLT_BODY)],
        count: 3,
        enginePartId: null,
        partId: null,
        ...NO_MESH,
      },
    ])
    expect(await storedFileBodies(FILLED)).toEqual([PLATE_BODY, BOLT_BODY])
  })

  it('serves nothing from a store with a gap', async () => {
    await fillShapes(FILLED, [PLATE_BODY, BOLT_BODY])
    await dataSource.query(
      `UPDATE "assembly_shapes" SET "shapeIndex" = 2 WHERE "assemblyId" = $1 AND "shapeIndex" = 1`,
      [FILLED],
    )
    expect(await storedFileBodies(FILLED)).toBeNull()
  })
})

describe('a stock body’s part sized by its shape’s display mesh', () => {
  const STOCKED = randomUUID()
  const BRACKET = randomUUID()
  const BLOCK = randomUUID()
  /** The block, counted 0: its only body is the bracket's stock. */
  const block = async () =>
    (
      await dataSource.query<
        Array<{
          assemblyId: string
          shapeIndex: number
          shapeCount: number
          stockBodiesTaken: number
          countOverride: number | null
          unmarked: boolean
          length: string | null
          width: string | null
          height: string | null
        }>
      >(`SELECT * FROM "parts" WHERE "id" = $1`, [BLOCK])
    )[0]!
  const bracketWaits = async () =>
    awaitsStockSize(
      { assemblyId: STOCKED, machiningStock: stockBody(1, 1) },
      await stockBodyParts([{ assemblyId: STOCKED, machiningStock: stockBody(1, 1) }]),
    )

  beforeAll(async () => {
    await dataSource.query(
      `INSERT INTO "assemblies" ("id", "revisionId", "name", "engineFileId") VALUES ($1, $2, 'blade.step', $3)`,
      [STOCKED, REVISION, randomUUID()],
    )
    await dataSource.query(
      `INSERT INTO "parts" ("id", "revisionId", "assemblyId", "name", "shapeIndex", "bodyIndex", "shapeCount", "machiningStock", "stockBodiesTaken", "position") VALUES ($1, $3, $4, 'Blade', 0, 0, 1, '{"mode":"body","bodyIndex":1,"shapeIndex":1}', 0, 0), ($2, $3, $4, 'Blank', 1, 1, 1, NULL, 1, 1)`,
      [BRACKET, BLOCK, REVISION, STOCKED],
    )
    // Backfilled: its shapes never asked a mesh.
    await dataSource.query(
      `INSERT INTO "assembly_shapes" ("assemblyId", "shapeIndex", "bodyIndex", "name", "count", "enginePartId", "partId") VALUES ($1, 0, 0, 'Blade', 1, 'engine-blade', $2), ($1, 1, 1, 'Blank', 1, 'engine-blank', $3)`,
      [STOCKED, BRACKET, BLOCK],
    )
  })

  const blankShape = async () =>
    (
      await dataSource.query<
        Array<{ id: string; meshStatus: string | null; meshJobId: string | null }>
      >(
        `SELECT "id", "meshStatus", "meshJobId" FROM "assembly_shapes" WHERE "assemblyId" = $1 AND "shapeIndex" = 1`,
        [STOCKED],
      )
    )[0]!

  it('leaves the never-asked shape unasked where Toolpath is busy, billing nothing', async () => {
    // Never asked: it is asked free, never billed for.
    expect(await sizeNeeded(dataSource.manager, await block())).toBe(false)
    state.busy = 1
    expect(await sizingMesh('tp_key', await block())).toBe('later')
    expect(await blankShape()).toMatchObject({ meshStatus: null, meshJobId: null })
    expect(await sizeNeeded(dataSource.manager, await block())).toBe(false)
  })

  it('asks it once for two asking at once, under its id, then measures nothing billed while it is read', async () => {
    state.meshesAsked = []
    state.keys = []
    const [first, second] = await Promise.all([
      sizingMesh('tp_key', await block()),
      sizingMesh('tp_key', await block()),
    ])
    expect(first).toEqual({ meshJobId: 'mesh-engine-blank' })
    expect(second).toEqual({ meshJobId: 'mesh-engine-blank' })
    // A second look finds it pending.
    expect(await sizingMesh('tp_key', await block())).toEqual({ meshJobId: 'mesh-engine-blank' })
    expect(state.meshesAsked).toEqual(['engine-blank'])
    expect(state.keys).toEqual([(await blankShape()).id])
    expect(await sizeNeeded(dataSource.manager, await block())).toBe(false)
    expect(await bracketWaits()).toBe(true)
  })

  it('asks it no more for a look that read it unasked before an ask settled', async () => {
    const before = [...state.meshesAsked]
    const { AssemblyShape } = await import('../data/entities/assembly-shape')
    const asked = await AssemblyShape.findOneByOrFail({ assemblyId: STOCKED, shapeIndex: 1 })
    // The look's read comes from before the ask landed: unasked.
    const read = vi
      .spyOn(AssemblyShape, 'findOne')
      .mockResolvedValueOnce(Object.assign(asked, { meshStatus: null, meshJobId: null }))
    try {
      expect(await sizingMesh('tp_key', await block())).toEqual({
        meshJobId: 'mesh-engine-blank',
      })
    } finally {
      read.mockRestore()
    }
    expect(state.meshesAsked).toEqual(before)
  })

  it('sizes the part as the mesh lands, so the part cut from it is priced: a part sized in part too', async () => {
    // Its upload gave it a length alone: it has no size.
    await dataSource.query(`UPDATE "parts" SET "length" = 7 WHERE "id" = $1`, [BLOCK])
    state.bounds.set('engine-blank', { x: 50, y: 30, z: 12 })
    const shapes = (await revisionShapeMeshes(WORKSPACE, [REVISION])).filter(
      (shape) => shape.assemblyId === STOCKED,
    )
    await landShapeMeshes(shapes, 'tp_key', async () => ({ status: 'succeeded', error: null }))

    expect(await block()).toMatchObject({ length: '50.000', width: '30.000', height: '12.000' })
    expect(await bracketWaits()).toBe(false)
    expect(await sizeNeeded(dataSource.manager, await block())).toBe(false)
  })

  it('gives a part its read mesh’s box where the landing left it unsized', async () => {
    await dataSource.query(
      `UPDATE "parts" SET "length" = NULL, "width" = NULL, "height" = NULL WHERE "id" = $1`,
      [BLOCK],
    )
    expect(await bracketWaits()).toBe(true)
    expect(await sizingMesh('tp_key', await block())).toBe('sized')
    expect(await block()).toMatchObject({ length: '50.000', width: '30.000', height: '12.000' })
    expect(await bracketWaits()).toBe(false)
  })

  it('measures, billed, where its mesh failed', async () => {
    await dataSource.query(
      `UPDATE "parts" SET "length" = NULL, "width" = NULL, "height" = NULL WHERE "id" = $1`,
      [BLOCK],
    )
    await dataSource.query(
      `UPDATE "assembly_shapes" SET "meshStatus" = 'failed' WHERE "assemblyId" = $1 AND "shapeIndex" = 1`,
      [STOCKED],
    )
    expect(await sizingMesh('tp_key', await block())).toBeNull()
    expect(state.meshesAsked).toEqual(['engine-blank'])
    expect(await sizeNeeded(dataSource.manager, await block())).toBe(true)
    // And where its shape has no Toolpath part to ask.
    await dataSource.query(
      `UPDATE "assembly_shapes" SET "meshStatus" = NULL, "enginePartId" = NULL WHERE "assemblyId" = $1 AND "shapeIndex" = 1`,
      [STOCKED],
    )
    expect(await sizingMesh('tp_key', await block())).toBeNull()
    expect(await sizeNeeded(dataSource.manager, await block())).toBe(true)
  })
})

describe('marking a file’s shapes', () => {
  const OPEN_QUOTE = randomUUID()
  const OPEN_REVISION = randomUUID()
  /** A blank (shape 0) and the part machined from it (shape 1). */
  const BLANK_FIRST = randomUUID()
  /** The part (shape 0) machined from a blank (shape 1). */
  const PART_FIRST = randomUUID()
  const uploads = { [BLANK_FIRST]: randomUUID(), [PART_FIRST]: randomUUID() }

  /** A body alone in its shape, placed once at the identity, with its box and faces. */
  const solid = (
    index: number,
    name: string,
    faceCount: number,
    inset: number,
  ): EngineFileBody => ({
    index,
    shape: index,
    name,
    faceCount,
    boundingBox: {
      lower: { x: inset, y: inset, z: inset },
      upper: { x: 100 - inset, y: 50 - inset, z: 20 - inset },
    },
    shapeCount: 1,
    placements: [at(0)],
  })
  const blank = (index: number) => solid(index, 'Blank', 6, 0)
  const machined = (index: number) => solid(index, 'Bracket', 40, 2)

  interface PartRow {
    id: string
    name: string
    shapeIndex: number
    unmarked: boolean
    machiningStock: unknown
    stockBodiesTaken: number
    pipeline: string
    pipelineError: string | null
    materialId: string | null
    position: number
  }
  const partsOf = (assemblyId: string): Promise<Array<PartRow>> =>
    dataSource.query(
      `SELECT "id", "name", "shapeIndex", "unmarked", "machiningStock", "stockBodiesTaken", "pipeline", "pipelineError", "materialId", "position" FROM "parts" WHERE "assemblyId" = $1 ORDER BY "position", "createdAt"`,
      [assemblyId],
    )

  /** Make the upload's file parts, as Try again on its inspection does. */
  const makeParts = async (assemblyId: string, bodies: Array<EngineFileBody>) => {
    state.fileBodies = bodies
    const upload = await findWorkspacePart(WORKSPACE, uploads[assemblyId]!)
    if (!upload) {
      throw new Error('No upload row.')
    }
    await requestRun(WORKSPACE, 'tp_key', upload)
  }

  beforeAll(async () => {
    await dataSource.query(
      `INSERT INTO "quotes" ("id", "workspaceId", "customerId") VALUES ($1, $2, $3)`,
      [OPEN_QUOTE, WORKSPACE, CUSTOMER],
    )
    await dataSource.query(
      `INSERT INTO "quote_revisions" ("id", "quoteId", "number") VALUES ($1, $2, 1)`,
      [OPEN_REVISION, OPEN_QUOTE],
    )
    for (const [index, assemblyId] of [BLANK_FIRST, PART_FIRST].entries()) {
      const file = randomUUID()
      await dataSource.query(
        `INSERT INTO "assemblies" ("id", "revisionId", "name", "engineFileId", "position") VALUES ($1, $2, 'frame.step', $3, $4)`,
        [assemblyId, OPEN_REVISION, file, index],
      )
      // The upload's row, its file read but not made parts of: Try again makes them.
      await dataSource.query(
        `INSERT INTO "parts" ("id", "revisionId", "assemblyId", "name", "engineFileId", "pipeline", "pipelineError", "position") VALUES ($1, $2, $3, 'frame', $4, 'inspection_failed', 'Could not reach Toolpath.', $5)`,
        [uploads[assemblyId], OPEN_REVISION, assemblyId, file, index * 10],
      )
    }
  })

  beforeEach(() => {
    state.analysed = []
  })

  it('makes a two-body file’s inner body the part, cut from the outer, which stays the upload’s row unmarked', async () => {
    await makeParts(BLANK_FIRST, [blank(0), machined(1)])

    const [upload, part, ...none] = await partsOf(BLANK_FIRST)
    expect(none).toEqual([])
    expect(upload).toMatchObject({
      id: uploads[BLANK_FIRST],
      shapeIndex: 0,
      name: 'Blank',
      unmarked: true,
      stockBodiesTaken: 1,
      pipeline: 'analysis_failed',
    })
    expect(part).toMatchObject({
      shapeIndex: 1,
      name: 'Bracket',
      unmarked: false,
      machiningStock: stockBody(0, 0),
      stockBodiesTaken: 0,
      pipeline: 'analyzing',
    })
    // Only the part is billed.
    expect(state.analysed).toEqual([enginePartOf(1)])
    expect((await shapesOf(BLANK_FIRST)).map((shape) => shape.partId)).toEqual([
      uploads[BLANK_FIRST],
      part!.id,
    ])
  })

  it('makes no part of the outer body where the upload’s row is the inner, sizing its stock from the outer’s mesh', async () => {
    await makeParts(PART_FIRST, [machined(0), blank(1)])

    const [upload, ...none] = await partsOf(PART_FIRST)
    expect(none).toEqual([])
    expect(upload).toMatchObject({
      unmarked: false,
      machiningStock: stockBody(1, 1),
      pipeline: 'analyzing',
    })
    expect(state.analysed).toEqual([enginePartOf(0)])
    expect((await shapesOf(PART_FIRST)).map((shape) => shape.partId)).toEqual([
      uploads[PART_FIRST],
      null,
    ])
    // The blank has no part: priced from its shape's display mesh once that lands.
    const cut = { assemblyId: PART_FIRST, machiningStock: stockBody(1, 1) }
    expect(awaitsStockSize(cut, await stockBodyParts([cut]))).toBe(true)
    state.bounds.set(enginePartOf(1), { x: 100, y: 50, z: 20 })
    const shapes = (await revisionShapeMeshes(WORKSPACE, [OPEN_REVISION])).filter(
      (shape) => shape.assemblyId === PART_FIRST,
    )
    await landShapeMeshes(shapes, 'tp_key', async () => ({ status: 'succeeded', error: null }))
    expect(awaitsStockSize(cut, await stockBodyParts([cut]))).toBe(false)
  })

  it('marks the outer body, making its part with the upload’s inputs, linked, its copy the stock', async () => {
    // The upload was started from a process naming no stock: its parts take the workspace's
    // default.
    const [process] = await dataSource.query<Array<{ id: string }>>(
      `INSERT INTO "processes" ("workspaceId", "name") VALUES ($1, 'Frames') RETURNING "id"`,
      [WORKSPACE],
    )
    await dataSource.query(
      `UPDATE "parts" SET "materialId" = NULL, "finish" = 'Anodize', "processId" = $2 WHERE "id" = $1`,
      [uploads[PART_FIRST], process!.id],
    )
    expect(await markShapes(WORKSPACE, 'tp_key', PART_FIRST, 1, false)).toBe(true)
    // Its sends go on behind the answer.
    await sendsSettled()

    const [upload, blankPart] = await partsOf(PART_FIRST)
    expect(blankPart).toMatchObject({
      shapeIndex: 1,
      name: 'Blank',
      unmarked: false,
      // Its one copy is the part's stock: counted 0, so its first run sends nothing.
      stockBodiesTaken: 1,
      pipeline: 'analysis_failed',
      position: upload!.position + 1,
    })
    // Made and moved by this release, for the pods of the one before.
    const counted = await dataSource.query<Array<{ pipelineMoves: number }>>(
      `SELECT "pipelineMoves" FROM "parts" WHERE "id" = $1`,
      [blankPart!.id],
    )
    expect(counted[0]!.pipelineMoves).toBeGreaterThan(0)
    // The upload's inputs, and its shape's mesh's size: the part cut from it stays priced.
    expect(
      (
        await dataSource.query<Array<unknown>>(
          `SELECT "finish", "length", "width", "height" FROM "parts" WHERE "id" = $1`,
          [blankPart!.id],
        )
      )[0],
    ).toEqual({ finish: 'Anodize', length: '100.000', width: '50.000', height: '20.000' })
    // Started from the upload's process, as the upload was.
    expect(
      (
        await dataSource.query<Array<unknown>>(`SELECT "processId" FROM "parts" WHERE "id" = $1`, [
          blankPart!.id,
        ])
      )[0],
    ).toEqual({ processId: process!.id })
    // Not the upload's stock, a body only one part may be cut from: the workspace's first by name,
    // its process naming none.
    const [profile] = await dataSource.query<[{ id: string; settings: unknown }]>(
      `SELECT "id", "settings" FROM "stock_profiles" WHERE "workspaceId" = $1 ORDER BY "name", "id" LIMIT 1`,
      [WORKSPACE],
    )
    expect(
      (
        await dataSource.query<Array<unknown>>(
          `SELECT "stockProfileId", "machiningStock" FROM "parts" WHERE "id" = $1`,
          [blankPart!.id],
        )
      )[0],
    ).toEqual({ stockProfileId: profile.id, machiningStock: profile.settings })
    const cut = { assemblyId: PART_FIRST, machiningStock: stockBody(1, 1) }
    expect(awaitsStockSize(cut, await stockBodyParts([cut]))).toBe(false)
    expect((await shapesOf(PART_FIRST)).map((shape) => shape.partId)).toEqual([
      uploads[PART_FIRST],
      blankPart!.id,
    ])
    expect(state.analysed).toEqual([])
  })

  it('unmarks a part, keeping it and its stock body, and frees the body it was cut from', async () => {
    const [, part] = await partsOf(BLANK_FIRST)
    expect(await unmarkShape(WORKSPACE, 'tp_key', BLANK_FIRST, 1, false)).toBe(true)
    await sendsSettled()

    const [upload, after] = await partsOf(BLANK_FIRST)
    expect(after).toMatchObject({
      id: part!.id,
      unmarked: true,
      machiningStock: stockBody(0, 0),
    })
    expect(upload).toMatchObject({ unmarked: true, stockBodiesTaken: 0 })
    // Nothing left marked: the assembly can't move on, but it stands.
    expect(state.analysed).toEqual([])
  })

  it('marks every shape again: flags cleared, the part counted again asked for its run', async () => {
    expect(await markShapes(WORKSPACE, 'tp_key', BLANK_FIRST, 'all', false)).toBe(true)
    await sendsSettled()

    const [upload, part, ...none] = await partsOf(BLANK_FIRST)
    expect(none).toEqual([])
    expect(upload).toMatchObject({ unmarked: false, stockBodiesTaken: 1 })
    expect(part).toMatchObject({ unmarked: false })
    // The blank, marked but all stock, is counted 0 still; the part's run is of the inputs it had.
    expect(state.analysed).toEqual([])
  })

  it('refuses a mark or unmark outside Plan Part', async () => {
    await dataSource.query(`UPDATE "assemblies" SET "stage" = 'estimate' WHERE "id" = $1`, [
      BLANK_FIRST,
    ])
    expect(await unmarkShape(WORKSPACE, 'tp_key', BLANK_FIRST, 1, false)).toBe('not_in_plan')
    expect(await markShapes(WORKSPACE, 'tp_key', BLANK_FIRST, 'all', false)).toBe('not_in_plan')
    expect((await partsOf(BLANK_FIRST))[1]).toMatchObject({ unmarked: false })
  })
})
