import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { UploadError } from './engine'
import { engineBudget } from './engine-budget'
import {
  askUnaskedShapeMeshes,
  askStockShapeMeshes,
  forgetShapeMeshWaits,
  landShapeMeshes,
  MESH_FAILED,
  MESH_GONE,
  MESH_UNMEASURED,
  meshJobsWaitedOn,
  requestShapeMeshes,
  shapeMeshUrl,
  sizingMesh,
  type ShapeMesh,
} from './shape-meshes'
import { log } from '../log'
import type * as Engine from './engine'

/*
  A shape's display mesh asked, followed and served. Its landing on Postgres — from the job it
  names, the part sized where it had none — is `assembly-shapes.integration.test.ts`'s.
*/

const mocks = vi.hoisted(() => ({
  requestPartMesh: vi.fn(),
  getPartMesh: vi.fn(),
  getPartMeshBounds: vi.fn(),
  shapeUpdate: vi.fn<(where: unknown, values: unknown) => Promise<unknown>>(),
  shapeFindOne: vi.fn(),
  shapeFind: vi.fn(),
  /** Whether the shape is still unasked as its ask starts. */
  shapeUnasked: vi.fn(),
  /** A part given its shape's mesh size where it had none: its id and size. */
  partFill: vi.fn(),
  /** Whether that part had no size, so was given it. */
  partFilled: vi.fn(),
  findWorkspaceAssembly: vi.fn(),
  readFile: vi.fn(),
  sizeWanted: vi.fn(),
  assemblyFindOne: vi.fn(),
}))
vi.mock('./engine', async (importOriginal) => {
  const engine = await importOriginal<typeof Engine>()
  return {
    UploadError: engine.UploadError,
    isTransient: engine.isTransient,
    requestPartMesh: mocks.requestPartMesh,
    getPartMesh: mocks.getPartMesh,
    getPartMeshBounds: mocks.getPartMeshBounds,
    readFile: mocks.readFile,
  }
})
vi.mock('../data/entities/assembly-shape', () => ({
  AssemblyShape: {
    update: mocks.shapeUpdate,
    findOne: mocks.shapeFindOne,
    find: mocks.shapeFind,
    existsBy: mocks.shapeUnasked,
  },
}))
vi.mock('../data/entities/part', () => ({ Part: class Part {} }))
vi.mock('./workspace-records', () => ({ findWorkspaceAssembly: mocks.findWorkspaceAssembly }))
vi.mock('../data/entities/assembly', () => ({ Assembly: { findOne: mocks.assemblyFindOne } }))
vi.mock('../data/db', () => {
  /** A part's size filled as `fillPartSize` writes it: where it has none. */
  const builder = {
    partId: '',
    values: {} as Record<string, string>,
    update: () => builder,
    set: (values: Record<string, string>) => Object.assign(builder, { values }),
    where: (_sql: string, { partId }: { partId: string }) => Object.assign(builder, { partId }),
    andWhere: () => builder,
    execute: async () => {
      mocks.partFill(builder.partId, builder.values)
      return { affected: mocks.partFilled() === false ? 0 : 1 }
    },
  }
  const manager = {
    update: (_entity: unknown, where: unknown, values: unknown) => mocks.shapeUpdate(where, values),
    createQueryBuilder: () => builder,
  }
  return {
    getDb: async () => ({
      manager: 'manager',
      transaction: async (run: (m: typeof manager) => unknown) => run(manager),
    }),
  }
})
vi.mock('./stock-body-size', () => ({ sizeWanted: mocks.sizeWanted }))

const shape = (over: Partial<ShapeMesh> = {}): ShapeMesh => ({
  id: 'shape-1',
  assemblyId: 'assembly-1',
  shapeIndex: 0,
  enginePartId: 'engine-1',
  partId: 'part-1',
  meshJobId: 'mesh-1',
  meshStatus: 'pending',
  ...over,
})

beforeEach(() => {
  vi.resetAllMocks()
  forgetShapeMeshWaits()
  mocks.shapeUpdate.mockResolvedValue({ affected: 1 })
  mocks.shapeUnasked.mockResolvedValue(true)
})

describe('requestShapeMeshes', () => {
  const asks = (...ids: Array<string>) => ids.map((enginePartId) => ({ enginePartId }))

  it('asks each part’s mesh, in order, a refusal failed with its words', async () => {
    mocks.requestPartMesh.mockImplementation(async (_key: string, id: string) =>
      id === 'b'
        ? { status: 404, message: 'No such part.', transient: false }
        : { jobId: `job-${id}` },
    )
    expect(await requestShapeMeshes('tp_key', true, asks('a', 'b', 'c', 'd', 'e'))).toEqual([
      { meshJobId: 'job-a', meshStatus: 'pending', meshFailure: null },
      { meshJobId: null, meshStatus: 'failed', meshFailure: 'No such part.' },
      { meshJobId: 'job-c', meshStatus: 'pending', meshFailure: null },
      { meshJobId: 'job-d', meshStatus: 'pending', meshFailure: null },
      { meshJobId: 'job-e', meshStatus: 'pending', meshFailure: null },
    ])
  })

  it('asks none of a file not meshed: each has none', async () => {
    expect(await requestShapeMeshes('tp_key', false, asks('a', 'b'))).toEqual([
      { meshJobId: null, meshStatus: 'none', meshFailure: null },
      { meshJobId: null, meshStatus: 'none', meshFailure: null },
    ])
    expect(mocks.requestPartMesh).not.toHaveBeenCalled()
  })

  it('leaves a part unasked where Toolpath could not answer, and asks under the key given', async () => {
    mocks.requestPartMesh.mockResolvedValueOnce({
      status: 429,
      message: 'Slow down.',
      transient: true,
      retryAfter: null,
    })
    mocks.requestPartMesh.mockResolvedValueOnce({ jobId: 'job-b' })
    expect(
      await requestShapeMeshes('tp_key', true, [
        { enginePartId: 'a' },
        { enginePartId: 'b', idempotencyKey: 'shape-b' },
      ]),
    ).toEqual([
      { meshJobId: null, meshStatus: null, meshFailure: null },
      { meshJobId: 'job-b', meshStatus: 'pending', meshFailure: null },
    ])
    expect(mocks.requestPartMesh.mock.calls).toEqual([
      ['tp_key', 'a', undefined],
      ['tp_key', 'b', 'shape-b'],
    ])
  })
})

describe('sizingMesh', () => {
  /** The block, counted 0, its body another part's stock, unmeasured. */
  const block = {
    assemblyId: 'assembly-1',
    shapeIndex: 2,
    shapeCount: 1,
    stockBodiesTaken: 1,
    countOverride: null,
    unmarked: false,
    length: null,
    width: null,
    height: null,
  }
  /** Its shape as stored, then as each later read finds it. */
  const stored = (...rows: Array<Partial<ShapeMesh>>) => {
    for (const row of rows) {
      mocks.shapeFindOne.mockResolvedValueOnce({
        id: 'shape-2',
        enginePartId: 'engine-2',
        meshJobId: null,
        meshStatus: null,
        ...row,
      })
    }
  }
  beforeEach(() => {
    mocks.sizeWanted.mockResolvedValue(true)
    mocks.assemblyFindOne.mockResolvedValue({ id: 'assembly-1', engineFileId: 'file-1' })
    mocks.readFile.mockResolvedValue({ bodies: [], hasMesh: true })
    mocks.requestPartMesh.mockResolvedValue({ jobId: 'mesh-2' })
  })

  it('asks a shape never asked its free mesh, once, and answers its job', async () => {
    stored({}, { meshJobId: 'mesh-2', meshStatus: 'pending' })
    expect(await sizingMesh('tp_key', block)).toEqual({ meshJobId: 'mesh-2' })
    expect(mocks.sizeWanted).toHaveBeenCalledWith('manager', block)
    expect(mocks.shapeFindOne).toHaveBeenCalledWith(
      expect.objectContaining({ where: { assemblyId: 'assembly-1', shapeIndex: 2 } }),
    )
    expect(mocks.readFile).toHaveBeenCalledWith('tp_key', 'file-1')
    // Under its shape's id: two servers asking at once start one tessellation.
    expect(mocks.requestPartMesh).toHaveBeenCalledExactlyOnceWith('tp_key', 'engine-2', 'shape-2')
    expect(mocks.shapeUpdate).toHaveBeenCalledExactlyOnceWith(
      { id: 'shape-2', meshStatus: expect.objectContaining({ _type: 'isNull' }) },
      { meshJobId: 'mesh-2', meshStatus: 'pending', meshFailure: null },
    )
  })

  it('tries where the file can’t be read, and asks none of a file not meshed', async () => {
    mocks.readFile.mockRejectedValueOnce(new UploadError('No answer.', 502))
    stored({}, { meshJobId: 'mesh-2', meshStatus: 'pending' })
    expect(await sizingMesh('tp_key', block)).toEqual({ meshJobId: 'mesh-2' })
    expect(mocks.requestPartMesh).toHaveBeenCalledOnce()

    mocks.readFile.mockResolvedValueOnce({ bodies: [], hasMesh: false })
    stored({}, { meshStatus: 'none' })
    expect(await sizingMesh('tp_key', block)).toBeNull()
    expect(mocks.requestPartMesh).toHaveBeenCalledOnce()
    expect(mocks.shapeUpdate).toHaveBeenLastCalledWith(expect.anything(), {
      meshJobId: null,
      meshStatus: 'none',
      meshFailure: null,
    })
  })

  it('answers a mesh being read as it is, asking nothing', async () => {
    stored({ meshJobId: 'mesh-1', meshStatus: 'pending' })
    expect(await sizingMesh('tp_key', block)).toEqual({ meshJobId: 'mesh-1' })
    expect(mocks.requestPartMesh).not.toHaveBeenCalled()
    expect(mocks.shapeUpdate).not.toHaveBeenCalled()
  })

  it('asks once for two asking at once, both answered its job', async () => {
    let answer = (_: unknown) => {}
    mocks.requestPartMesh.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
    mocks.shapeFindOne.mockResolvedValue({
      id: 'shape-2',
      enginePartId: 'engine-2',
      meshJobId: null,
      meshStatus: null,
    })
    const first = sizingMesh('tp_key', block)
    const second = sizingMesh('tp_key', block)
    await vi.waitFor(() => expect(mocks.requestPartMesh).toHaveBeenCalled())
    mocks.shapeFindOne.mockResolvedValue({
      id: 'shape-2',
      enginePartId: 'engine-2',
      meshJobId: 'mesh-2',
      meshStatus: 'pending',
    })
    answer({ jobId: 'mesh-2' })
    expect(await Promise.all([first, second])).toEqual([
      { meshJobId: 'mesh-2' },
      { meshJobId: 'mesh-2' },
    ])
    expect(mocks.requestPartMesh).toHaveBeenCalledOnce()
    expect(mocks.shapeUpdate).toHaveBeenCalledOnce()
  })

  it('leaves a shape Toolpath could not be asked for unasked, to ask again later', async () => {
    mocks.requestPartMesh.mockResolvedValueOnce({
      status: 429,
      message: 'Slow down.',
      transient: true,
      retryAfter: null,
    })
    // Read once: not asked, it is not read again.
    stored({})
    expect(await sizingMesh('tp_key', block)).toBe('later')
    expect(mocks.shapeUpdate).not.toHaveBeenCalled()

    stored({}, { meshJobId: 'mesh-2', meshStatus: 'pending' })
    expect(await sizingMesh('tp_key', block)).toEqual({ meshJobId: 'mesh-2' })
    expect(mocks.requestPartMesh).toHaveBeenCalledTimes(2)
  })

  it('gives the part its mesh’s box where the mesh was read but the part never sized', async () => {
    stored({
      meshStatus: 'ready',
      meshJobId: 'mesh-1',
      partId: 'block',
      meshBounds: { length: 50, width: 30, height: 12 },
    } as Partial<ShapeMesh>)
    expect(await sizingMesh('tp_key', block)).toBe('sized')
    expect(mocks.partFill).toHaveBeenCalledExactlyOnceWith('block', {
      length: '50.000',
      width: '30.000',
      height: '12.000',
    })
    expect(mocks.requestPartMesh).not.toHaveBeenCalled()
  })

  it('is none — measured, billed — where no mesh will size it, asking nothing', async () => {
    stored(
      { meshStatus: 'none' },
      { meshStatus: 'failed' },
      { meshStatus: 'ready', meshJobId: 'mesh-1' },
      { enginePartId: null },
    )
    for (let read = 0; read < 4; read += 1) {
      expect(await sizingMesh('tp_key', block)).toBeNull()
    }
    // No shape stored at all.
    expect(await sizingMesh('tp_key', block)).toBeNull()
    expect(mocks.requestPartMesh).not.toHaveBeenCalled()
    expect(mocks.shapeUpdate).not.toHaveBeenCalled()
  })

  it('reads nothing where its size is not wanted', async () => {
    mocks.sizeWanted.mockResolvedValue(false)
    expect(await sizingMesh('tp_key', block)).toBeNull()
    expect(await sizingMesh('tp_key', { ...block, shapeIndex: null })).toBeNull()
    expect(mocks.shapeFindOne).not.toHaveBeenCalled()
  })
})

describe('landShapeMeshes', () => {
  const land = (job: unknown, over: Partial<ShapeMesh> = {}) =>
    landShapeMeshes([shape(over)], 'tp_key', async () => job as never)
  const landed = () => mocks.shapeUpdate.mock.calls.map(([where, values]) => [where, values])

  it('follows only pending shapes with a job, and leaves one whose job runs', async () => {
    const follow = vi.fn(async () => ({ status: 'running' as const, error: null }))
    const shapes = [
      shape(),
      shape({ id: 'ready', meshStatus: 'ready' }),
      shape({ id: 'none', meshStatus: 'none', meshJobId: null }),
    ]
    expect(await landShapeMeshes(shapes, 'tp_key', follow)).toEqual(shapes)
    expect(follow).toHaveBeenCalledExactlyOnceWith('mesh-1')
    expect(mocks.shapeUpdate).not.toHaveBeenCalled()
    expect(meshJobsWaitedOn(shapes)).toEqual(['mesh-1'])
  })

  it('measures a mesh that landed, from its job, giving its part its size where it has none', async () => {
    mocks.getPartMeshBounds.mockResolvedValue({ x: 10, y: 20, z: 30 })
    const [now] = await land({ status: 'succeeded', error: null })
    expect(mocks.getPartMeshBounds).toHaveBeenCalledWith('tp_key', 'engine-1', 'mesh-1')
    expect(landed()).toEqual([
      [
        { id: 'shape-1', meshJobId: 'mesh-1', meshStatus: 'pending' },
        {
          meshStatus: 'ready',
          meshBounds: { length: 10, width: 20, height: 30 },
          meshFailure: null,
        },
      ],
    ])
    expect(mocks.partFill).toHaveBeenCalledExactlyOnceWith('part-1', {
      length: '10.000',
      width: '20.000',
      height: '30.000',
    })
    expect(now?.meshStatus).toBe('ready')
  })

  it('sizes no part for a shape with none, and none from a job a later one replaced', async () => {
    mocks.getPartMeshBounds.mockResolvedValue({ x: 1, y: 1, z: 1 })
    await land({ status: 'succeeded', error: null }, { partId: null })
    expect(mocks.partFill).not.toHaveBeenCalled()
    mocks.shapeUpdate.mockResolvedValue({ affected: 0 })
    const [now] = await land({ status: 'succeeded', error: null })
    expect(mocks.partFill).not.toHaveBeenCalled()
    expect(now?.meshStatus).toBe('pending')
  })

  it('fails a mesh whose job failed or is gone, or that can’t be measured, saying why', async () => {
    const failure = async (job: unknown) => {
      mocks.shapeUpdate.mockClear()
      await land(job)
      return (landed()[0]?.[1] as { meshFailure: string } | undefined)?.meshFailure
    }
    expect(await failure({ status: 'failed', error: 'tessellation_failed' })).toBe(
      'tessellation_failed',
    )
    expect(await failure({ status: 'failed', error: ' ' })).toBe(MESH_FAILED)
    mocks.getPartMeshBounds.mockResolvedValue(null)
    expect(await failure({ status: 'gone', error: null })).toBe(MESH_GONE)
    expect(await failure({ status: 'succeeded', error: null })).toBe(MESH_UNMEASURED)
    mocks.getPartMeshBounds.mockRejectedValue(new UploadError('The part is gone.', 410))
    expect(await failure({ status: 'succeeded', error: null })).toBe('The part is gone.')
    expect(mocks.partFill).not.toHaveBeenCalled()
  })

  it('lands a job gone from Toolpath’s list whose mesh is still there', async () => {
    mocks.getPartMeshBounds.mockResolvedValue({ x: 4, y: 5, z: 6 })
    const [now] = await land({ status: 'gone', error: null })
    expect(mocks.getPartMeshBounds).toHaveBeenCalledWith('tp_key', 'engine-1', 'mesh-1')
    expect(now?.meshStatus).toBe('ready')
    expect(landed()[0]?.[1]).toMatchObject({ meshBounds: { length: 4, width: 5, height: 6 } })
  })

  it('reads again only once the wait Toolpath asked for, else a while, has passed', async () => {
    vi.useFakeTimers()
    try {
      mocks.getPartMeshBounds.mockRejectedValue(
        new UploadError('Toolpath is busy.', 503, null, 'refused'),
      )
      const [now] = await land({ status: 'succeeded', error: null })
      expect(mocks.shapeUpdate).not.toHaveBeenCalled()
      expect(now?.meshStatus).toBe('pending')
      await land({ status: 'succeeded', error: null })
      expect(mocks.getPartMeshBounds).toHaveBeenCalledOnce()
      vi.advanceTimersByTime(20_000)
      mocks.getPartMeshBounds.mockRejectedValue(new UploadError('Slow down.', 429, 60, 'refused'))
      await land({ status: 'succeeded', error: null })
      expect(mocks.getPartMeshBounds).toHaveBeenCalledTimes(2)
      vi.advanceTimersByTime(30_000)
      await land({ status: 'succeeded', error: null })
      expect(mocks.getPartMeshBounds).toHaveBeenCalledTimes(2)
      vi.advanceTimersByTime(30_000)
      mocks.getPartMeshBounds.mockResolvedValue({ x: 1, y: 1, z: 1 })
      const [later] = await land({ status: 'succeeded', error: null })
      expect(later?.meshStatus).toBe('ready')
    } finally {
      vi.useRealTimers()
    }
  })

  it('follows several at once, so a job whose stream hangs holds up none of the others', async () => {
    mocks.getPartMeshBounds.mockResolvedValue({ x: 1, y: 1, z: 1 })
    let release = () => {}
    const hanging = new Promise<null>((resolve) => (release = () => resolve(null)))
    const follow = vi.fn(async (jobId: string) =>
      jobId === 'mesh-hangs' ? hanging : { status: 'succeeded' as const, error: null },
    )
    const landing = landShapeMeshes(
      [
        shape({ id: 'hangs', meshJobId: 'mesh-hangs' }),
        shape({ id: 'two', meshJobId: 'mesh-two' }),
        shape({ id: 'three', meshJobId: 'mesh-three' }),
      ],
      'tp_key',
      follow,
    )
    await vi.waitFor(() => expect(mocks.shapeUpdate).toHaveBeenCalledTimes(2))
    release()
    expect((await landing).map((each) => each.meshStatus)).toEqual(['pending', 'ready', 'ready'])
  })
})

describe('shapeMeshUrl', () => {
  const url = () => shapeMeshUrl('workspace-1', 'tp_key', 'assembly-1', 0)

  beforeEach(() => {
    mocks.findWorkspaceAssembly.mockResolvedValue({ id: 'assembly-1' })
  })

  it('serves a ready shape’s mesh, the one its job made', async () => {
    mocks.shapeFindOne.mockResolvedValue({
      enginePartId: 'engine-1',
      meshJobId: 'mesh-1',
      meshStatus: 'ready',
    })
    const mesh = {
      meshGlbUrl: 'https://storage.example/mesh.glb',
      meshPointCount: 8,
      meshTriangleCount: 12,
      faceTriangleCounts: [2, 2, 2, 2, 2, 2],
    }
    mocks.getPartMesh.mockResolvedValue(mesh)
    // With its counts and face spans, which the viewer draws and picks it by.
    expect(await url()).toEqual(mesh)
    expect(mocks.getPartMesh).toHaveBeenCalledWith('tp_key', 'engine-1', 'mesh-1')
  })

  it('finds no shape of another workspace’s assembly, or at an index with none', async () => {
    mocks.findWorkspaceAssembly.mockResolvedValueOnce(null)
    expect(await url()).toMatchObject({ error: 'not_found', status: 404 })
    expect(mocks.shapeFindOne).not.toHaveBeenCalled()
    mocks.shapeFindOne.mockResolvedValue(null)
    expect(await url()).toMatchObject({ error: 'not_found', status: 404 })
  })

  it('has no mesh to serve until it is ready, or where Toolpath has none', async () => {
    for (const meshStatus of ['pending', 'failed', 'none', null]) {
      mocks.shapeFindOne.mockResolvedValueOnce({
        enginePartId: 'engine-1',
        meshJobId: 'mesh-1',
        meshStatus,
      })
      expect(await url()).toMatchObject({ error: 'not_meshed', status: 404 })
    }
    expect(mocks.getPartMesh).not.toHaveBeenCalled()
    mocks.shapeFindOne.mockResolvedValue({
      enginePartId: 'engine-1',
      meshJobId: 'mesh-1',
      meshStatus: 'ready',
    })
    mocks.getPartMesh.mockResolvedValueOnce(null)
    expect(await url()).toMatchObject({ error: 'not_meshed', status: 404 })
    mocks.getPartMesh.mockRejectedValueOnce(new UploadError('Gone.', 410))
    expect(await url()).toMatchObject({ error: 'mesh_unavailable', status: 410 })
    mocks.getPartMesh.mockRejectedValueOnce(new UploadError('Refused.', 403))
    expect(await url()).toMatchObject({ error: 'mesh_unavailable', status: 502 })
  })
})

describe('askStockShapeMeshes', () => {
  /** A part made, cut from a body of shape 1 of its assembly. */
  const cutter = {
    assemblyId: 'assembly-1',
    machiningStock: { mode: 'body' as const, bodyIndex: 1, shapeIndex: 1 },
    shapeCount: 1,
    stockBodiesTaken: 0,
    countOverride: null,
    unmarked: false,
  }
  /** The stock shape, with no part, never asked its mesh. */
  const unasked = {
    id: 'shape-1',
    assemblyId: 'assembly-1',
    shapeIndex: 1,
    enginePartId: 'engine-1',
    meshStatus: null,
  }
  beforeEach(() => {
    mocks.assemblyFindOne.mockResolvedValue({ id: 'assembly-1', engineFileId: 'file-1' })
    mocks.readFile.mockResolvedValue({ bodies: [], hasMesh: true })
    mocks.requestPartMesh.mockResolvedValue({ jobId: 'mesh-1' })
    mocks.shapeFind.mockResolvedValue([unasked])
  })

  it('asks the mesh of a stock shape with no part, never asked, that a part made is cut from', async () => {
    await askStockShapeMeshes('tp_key', [cutter])

    expect(mocks.shapeFind).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          assemblyId: expect.objectContaining({ _value: ['assembly-1'] }),
          partId: expect.objectContaining({ _type: 'isNull' }),
          meshStatus: expect.objectContaining({ _type: 'isNull' }),
        },
      }),
    )
    expect(mocks.requestPartMesh).toHaveBeenCalledExactlyOnceWith('tp_key', 'engine-1', 'shape-1')
    expect(mocks.shapeUpdate).toHaveBeenCalledExactlyOnceWith(
      { id: 'shape-1', meshStatus: expect.objectContaining({ _type: 'isNull' }) },
      { meshJobId: 'mesh-1', meshStatus: 'pending', meshFailure: null },
    )
  })

  it('asks nothing for a part not made, one cut from no body, or a shape not its stock', async () => {
    await askStockShapeMeshes('tp_key', [
      { ...cutter, unmarked: true },
      { ...cutter, countOverride: 0 },
      { ...cutter, machiningStock: null },
    ])
    expect(mocks.shapeFind).not.toHaveBeenCalled()
    await askStockShapeMeshes('tp_key', [
      { ...cutter, machiningStock: { mode: 'body' as const, bodyIndex: 2, shapeIndex: 2 } },
    ])
    expect(mocks.requestPartMesh).not.toHaveBeenCalled()
  })

  it('leaves one Toolpath could not be asked for a while, then asks it again', async () => {
    vi.useFakeTimers()
    try {
      mocks.requestPartMesh.mockResolvedValueOnce({
        status: 429,
        message: 'Slow down.',
        transient: true,
        retryAfter: null,
      })
      await askStockShapeMeshes('tp_key', [cutter])
      // The next look, at once: not asked again.
      await askStockShapeMeshes('tp_key', [cutter])
      expect(mocks.requestPartMesh).toHaveBeenCalledOnce()
      expect(mocks.shapeUpdate).not.toHaveBeenCalled()
      vi.advanceTimersByTime(20_001)
      await askStockShapeMeshes('tp_key', [cutter])
      expect(mocks.requestPartMesh).toHaveBeenCalledTimes(2)
      expect(mocks.shapeUpdate).toHaveBeenCalledOnce()
    } finally {
      vi.useRealTimers()
    }
  })

  it('never raises: the read failing is logged', async () => {
    vi.spyOn(log, 'error').mockImplementation(() => undefined)
    mocks.shapeFind.mockRejectedValueOnce(new Error('no database'))
    await expect(askStockShapeMeshes('tp_key', [cutter])).resolves.toBeUndefined()
  })
})

describe('askUnaskedShapeMeshes', () => {
  beforeEach(() => {
    mocks.assemblyFindOne.mockResolvedValue({ id: 'assembly-1', engineFileId: 'file-1' })
    mocks.readFile.mockResolvedValue({ bodies: [], hasMesh: true })
    mocks.requestPartMesh.mockResolvedValue({ jobId: 'mesh-1' })
  })
  afterEach(() => {
    engineBudget.clear()
  })

  /** A shape Toolpath could not be asked its mesh for as its file's parts were made. */
  const unasked = shape({ meshJobId: null, meshStatus: null })

  it('asks again each shape never asked, and none asked already', async () => {
    await askUnaskedShapeMeshes('tp_key', [
      unasked,
      shape({ id: 'shape-2', meshStatus: 'pending' }),
      shape({ id: 'shape-3', meshJobId: null, meshStatus: 'failed' }),
    ])
    expect(mocks.requestPartMesh).toHaveBeenCalledExactlyOnceWith('tp_key', 'engine-1', 'shape-1')
    expect(mocks.shapeUpdate).toHaveBeenCalledExactlyOnceWith(
      { id: 'shape-1', meshStatus: expect.objectContaining({ _type: 'isNull' }) },
      { meshJobId: 'mesh-1', meshStatus: 'pending', meshFailure: null },
    )
  })

  it('asks nothing while the key has no requests to spare', async () => {
    engineBudget.pause('tp_key', 5)
    await askUnaskedShapeMeshes('tp_key', [unasked])
    expect(mocks.readFile).not.toHaveBeenCalled()
    expect(mocks.requestPartMesh).not.toHaveBeenCalled()
  })

  it('asks one slowed down again only once the wait Toolpath named, else a while, has passed', async () => {
    vi.useFakeTimers()
    try {
      mocks.requestPartMesh.mockResolvedValueOnce({
        status: 429,
        message: 'Slow down.',
        transient: true,
        retryAfter: 45,
      })
      await askUnaskedShapeMeshes('tp_key', [unasked])
      vi.advanceTimersByTime(44_999)
      await askUnaskedShapeMeshes('tp_key', [unasked])
      expect(mocks.requestPartMesh).toHaveBeenCalledOnce()
      vi.advanceTimersByTime(1)
      await askUnaskedShapeMeshes('tp_key', [unasked])
      expect(mocks.requestPartMesh).toHaveBeenCalledTimes(2)
      expect(mocks.shapeUpdate).toHaveBeenCalledOnce()

      // Naming no wait, it is asked again after a while.
      mocks.requestPartMesh.mockResolvedValueOnce({
        status: 503,
        message: 'Down.',
        transient: true,
        retryAfter: null,
      })
      const other = { ...unasked, id: 'shape-2' }
      await askUnaskedShapeMeshes('tp_key', [other])
      vi.advanceTimersByTime(19_999)
      await askUnaskedShapeMeshes('tp_key', [other])
      expect(mocks.requestPartMesh).toHaveBeenCalledTimes(3)
      vi.advanceTimersByTime(1)
      await askUnaskedShapeMeshes('tp_key', [other])
      expect(mocks.requestPartMesh).toHaveBeenCalledTimes(4)
    } finally {
      vi.useRealTimers()
    }
  })

  it('never raises: an ask failing is logged', async () => {
    vi.spyOn(log, 'error').mockImplementation(() => undefined)
    mocks.assemblyFindOne.mockRejectedValueOnce(new Error('no database'))
    await expect(askUnaskedShapeMeshes('tp_key', [unasked])).resolves.toBeUndefined()
  })
})
