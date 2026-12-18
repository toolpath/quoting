import { Hono } from 'hono'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { UploadError } from '../lib/engine'
import { registerQuotes } from './quotes'
import type * as WorkspaceRecordsModule from '../lib/workspace-records'
import type * as EngineModule from '../lib/engine'
import type * as PartArtifactsModule from '../lib/part-artifacts'
import type * as CaptureMeshesModule from '../lib/capture-meshes'

const mocks = vi.hoisted(() => ({
  workspaceForRequest: vi.fn(),
  findWorkspacePart: vi.fn(),
  getPartReport: vi.fn(),
  getPartMesh: vi.fn(),
  readPartArtifact: vi.fn(),
  storePartArtifact: vi.fn<typeof PartArtifactsModule.storePartArtifact>(),
  durableArtifactUrl: vi.fn(),
  capturePartMeshes: vi.fn(),
}))

vi.mock('../lib/authorize', () => ({ workspaceForRequest: mocks.workspaceForRequest }))
vi.mock('../lib/workspace-records', async (original) => ({
  ...(await original<typeof WorkspaceRecordsModule>()),
  findWorkspacePart: mocks.findWorkspacePart,
}))
vi.mock('../lib/part-measurements', () => ({
  modelAsked: () => true,
  captureDimensions: () => undefined,
}))
vi.mock('../lib/engine', async (original) => ({
  ...(await original<typeof EngineModule>()),
  getPartReport: mocks.getPartReport,
  getPartMesh: mocks.getPartMesh,
}))
vi.mock('../lib/part-artifacts', async (original) => ({
  ...(await original<typeof PartArtifactsModule>()),
  readPartArtifact: mocks.readPartArtifact,
  storePartArtifact: mocks.storePartArtifact,
}))
vi.mock('../lib/artifact-urls', () => ({ durableArtifactUrl: mocks.durableArtifactUrl }))
vi.mock('../lib/capture-meshes', async (original) => ({
  ...(await original<typeof CaptureMeshesModule>()),
  capturePartMeshes: mocks.capturePartMeshes,
}))

const WORKSPACE_ID = '00000000-0000-4000-8000-000000000001'
const PART_ID = '00000000-0000-4000-8000-000000000002'
const ENGINE_GLB = 'https://engine.example/mesh.glb?signature=live'
const DURABLE_GLB = 'https://store.example/mesh.glb?signature=ours'

/** A report as Engine writes it, of a mesh with these counts. */
const reportOf = (meshPointCount: number, meshTriangleCount: number) => ({
  meshGlbUrl: ENGINE_GLB,
  meshStlUrl: 'https://engine.example/mesh.stl?signature=live',
  meshPointCount,
  meshTriangleCount,
})
const BEFORE = reportOf(3788, 7632)
/** The same part once Engine has analyzed a direction it hadn't found: meshed again, finer. */
const AFTER = reportOf(3925, 7906)

const storedReport = (report: object) => ({
  body: new TextEncoder().encode(JSON.stringify(report)).buffer,
  contentType: 'application/json',
})

const get = (path: 'report' | 'mesh') => {
  const api = new Hono()
  registerQuotes(api)
  return api.request(`/api/parts/${PART_ID}/${path}`)
}

beforeEach(() => {
  vi.resetAllMocks()
  mocks.workspaceForRequest.mockResolvedValue({ workspace: { id: WORKSPACE_ID }, apiKey: 'key' })
  mocks.findWorkspacePart.mockResolvedValue({ id: PART_ID, enginePartId: 'engine-part' })
  mocks.durableArtifactUrl.mockImplementation(async (_part, kind) =>
    kind === 'glb' ? DURABLE_GLB : null,
  )
  mocks.readPartArtifact.mockResolvedValue(storedReport(BEFORE))
  mocks.capturePartMeshes.mockResolvedValue(true)
  mocks.storePartArtifact.mockResolvedValue(undefined)
})

describe('GET /api/parts/:id/report', () => {
  it('serves a report fresh from Engine with its own links, though copies are held', async () => {
    mocks.getPartReport.mockResolvedValue(AFTER)

    const response = await get('report')

    expect(await response.json()).toEqual(AFTER)
    expect(mocks.durableArtifactUrl).not.toHaveBeenCalled()
  })

  it('serves the stored report with our copies once Engine no longer has it', async () => {
    mocks.getPartReport.mockResolvedValue(null)

    const response = await get('report')

    expect(await response.json()).toMatchObject({ ...BEFORE, meshGlbUrl: DURABLE_GLB })
  })

  it('replaces the copies of a part Engine has meshed again, then stores its report', async () => {
    mocks.getPartReport.mockResolvedValue(AFTER)

    await get('report')

    await vi.waitFor(() => expect(mocks.storePartArtifact).toHaveBeenCalled())
    expect(mocks.capturePartMeshes).toHaveBeenCalledWith(
      WORKSPACE_ID,
      expect.anything(),
      'key',
      AFTER,
      true,
    )
    const [, , kind, bytes] = mocks.storePartArtifact.mock.calls[0]!
    expect(kind).toBe('report')
    expect(JSON.parse(new TextDecoder().decode(bytes))).toEqual(AFTER)
  })

  it('keeps the copies of the same mesh', async () => {
    mocks.getPartReport.mockResolvedValue(BEFORE)

    await get('report')

    await vi.waitFor(() => expect(mocks.storePartArtifact).toHaveBeenCalled())
    expect(mocks.capturePartMeshes).toHaveBeenCalledWith(
      WORKSPACE_ID,
      expect.anything(),
      'key',
      BEFORE,
      false,
    )
  })

  it('stores no new report while its mesh is not yet held, so the next read tries again', async () => {
    mocks.getPartReport.mockResolvedValue(AFTER)
    mocks.capturePartMeshes.mockResolvedValue(false)

    await get('report')

    await vi.waitFor(() => expect(mocks.capturePartMeshes).toHaveBeenCalled())
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(mocks.storePartArtifact).not.toHaveBeenCalled()
  })
})

describe('GET /api/parts/:id/mesh', () => {
  it('answers Engine’s link while Engine has the mesh, though a copy is held', async () => {
    mocks.getPartMesh.mockResolvedValue({ meshGlbUrl: ENGINE_GLB })

    const response = await get('mesh')

    expect(await response.json()).toEqual({ meshGlbUrl: ENGINE_GLB })
    expect(mocks.durableArtifactUrl).not.toHaveBeenCalled()
  })

  it('answers our copy once Engine has no mesh, or cannot be reached', async () => {
    mocks.getPartMesh.mockResolvedValue(null)
    expect(await (await get('mesh')).json()).toEqual({ meshGlbUrl: DURABLE_GLB })

    mocks.getPartMesh.mockRejectedValue(new UploadError('mesh read failed', 503))
    expect(await (await get('mesh')).json()).toEqual({ meshGlbUrl: DURABLE_GLB })
  })

  it('says why, with no copy held', async () => {
    mocks.durableArtifactUrl.mockResolvedValue(null)

    mocks.getPartMesh.mockResolvedValue(null)
    const none = await get('mesh')
    const noneBody: { error: string } = await none.json()
    expect([none.status, noneBody.error]).toEqual([404, 'not_meshed'])

    mocks.getPartMesh.mockRejectedValue(new UploadError('mesh read failed', 503))
    const down = await get('mesh')
    const downBody: { error: string } = await down.json()
    expect([down.status, downBody.error]).toEqual([503, 'mesh_unavailable'])
  })
})
