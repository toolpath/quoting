import { Hono } from 'hono'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { registerPlaybackArtifacts } from './playback-artifacts'
import {
  fixtureMeshKey,
  stockMeshKey,
  storeFixtureMesh,
  storePlaybackManifest,
  storeStockMesh,
} from '../lib/playback-artifacts'
import { storeActionToolpath } from '../lib/part-toolpaths'
import type * as EngineArtifactsModule from '../lib/engine-artifacts'

const mocks = vi.hoisted(() => ({
  authorize: vi.fn(),
  part: vi.fn(),
  estimate: vi.fn(),
  live: vi.fn(),
  stock: vi.fn(),
  toolpath: vi.fn(),
  get: vi.fn(),
  put: vi.fn(),
}))
vi.mock('../lib/authorize', () => ({ workspaceForRequest: mocks.authorize }))
vi.mock('../lib/workspace-records', () => ({ findWorkspacePart: mocks.part }))
vi.mock('../data/entities/part-estimate', () => ({ PartEstimate: { findOneBy: mocks.estimate } }))
vi.mock('../lib/storage', () => ({ getObjectStore: () => ({ get: mocks.get, put: mocks.put }) }))
vi.mock('../lib/engine-artifacts', async (importOriginal) => ({
  ...(await importOriginal<typeof EngineArtifactsModule>()),
  readEngineArtifacts: mocks.live,
  fetchStockMesh: mocks.stock,
  fetchToolpathGeometry: mocks.toolpath,
}))

const partId = '978dfb11-9bdb-45c9-b80e-c6325c337d27'
const run = {
  planId: 'b1eab858-814b-461b-bfdd-f6e4c13b0dad',
  jobId: 'ca44a5cf-7e74-48bf-b248-bddcf7792f66',
}
const action = 'action'
const manifest = {
  run,
  initialStock: true,
  actions: [{ actionId: action, toolpath: true, stock: true }],
}
const path = { points: [0, 0, 0, 1, 0, 0], sections: [{ start: 0, end: 2, kind: 'Cutting' }] }
const bytes = new Uint8Array(12)
const header = new DataView(bytes.buffer)
header.setUint32(0, 0x46546c67, true)
header.setUint32(4, 2, true)
header.setUint32(8, 12, true)
const objects = new Map<string, Uint8Array>()
const request = (kind: string, actionId: string | null = null, job = run.jobId, extra = '') => {
  const app = new Hono()
  registerPlaybackArtifacts(app)
  return app.request(
    `/api/parts/${partId}/${kind}?plan=${run.planId}&run=${job}${actionId ? `&action=${actionId}` : ''}${extra}`,
  )
}
const fixtureRequest = (setup: string, job = run.jobId) =>
  request('fixture-mesh', null, job, `&setup=${setup}`)

beforeEach(() => {
  vi.resetAllMocks()
  objects.clear()
  mocks.authorize.mockResolvedValue({ workspace: { id: 'workspace' }, apiKey: 'secret' })
  mocks.part.mockResolvedValue({
    id: partId,
    pipeline: 'ready',
    planId: run.planId,
    planJobId: run.jobId,
  })
  mocks.estimate.mockResolvedValue({
    baseline: {
      artifactRun: run,
      setups: [
        { idx: 0, actions: [{ actionId: action }] },
        { idx: 1, actions: [] },
      ],
    },
  })
  mocks.get.mockImplementation(async (key: string) => objects.get(key) ?? null)
  mocks.put.mockImplementation(async (key: string, data: Uint8Array) => {
    objects.set(key, data)
  })
  mocks.live.mockResolvedValue({
    manifest,
    initialStockUrl: 'https://storage/initial?private',
    actions: new Map([
      [
        action,
        {
          stockAfterUrl: 'https://storage/ipg?private',
          toolpathUrl: 'https://storage/path?private',
        },
      ],
    ]),
    fixtureUrls: new Map([[0, 'https://storage/fixture?private']]),
  })
  mocks.stock.mockResolvedValue(bytes)
  mocks.toolpath.mockResolvedValue(path)
})

describe('run-scoped playback artifact routes', () => {
  it('does not infer accepted provenance when revising an in-flight legacy recalculation restores ready', async () => {
    // createRevision retains the old baseline, but restores the original part to ready with
    // the newer queued planJobId. Ready is not evidence that this baseline came from that job.
    mocks.estimate.mockResolvedValue({
      baseline: { planId: run.planId, setups: [{ actions: [{ actionId: action }] }] },
    })
    expect((await request('playback-artifacts')).status).toBe(409)
    expect((await request('stock-mesh')).status).toBe(409)
    expect((await request('toolpath', action)).status).toBe(409)
    expect(mocks.get).not.toHaveBeenCalled()
    expect(mocks.live).not.toHaveBeenCalled()
  })
  it('uses the accepted baseline on a ready historical part that still names a newer job', async () => {
    await storeStockMesh('workspace', partId, run, null, bytes)
    mocks.part.mockResolvedValue({
      id: partId,
      pipeline: 'ready',
      planId: run.planId,
      planJobId: '00000000-0000-0000-0000-000000000001',
    })
    expect((await request('stock-mesh')).status).toBe(200)
    expect((await request('stock-mesh', null, '00000000-0000-0000-0000-000000000001')).status).toBe(
      409,
    )
    expect(mocks.live).not.toHaveBeenCalled()
  })
  it('does not let a later empty Engine listing hide previously discovered durable stock', async () => {
    await storePlaybackManifest('workspace', partId, manifest)
    await storePlaybackManifest('workspace', partId, {
      ...manifest,
      initialStock: false,
      actions: [{ actionId: action, stock: false, toolpath: false }],
    })
    const response = await request('playback-artifacts')
    expect(await response.json()).toEqual({ ...manifest, fixtures: [] })
  })
  it('does not let a later Engine listing hide a fixture model already discovered', async () => {
    await storePlaybackManifest('workspace', partId, { ...manifest, fixtures: [1] })
    await storePlaybackManifest('workspace', partId, { ...manifest, fixtures: [0] })
    const response = await request('playback-artifacts')
    expect(await response.json()).toEqual({ ...manifest, fixtures: [0, 1] })
  })
  it('reuses the original accepted artifacts after revision copying and Engine expiry', async () => {
    const original = '00000000-0000-0000-0000-000000000002'
    await storeStockMesh('workspace', original, run, action, bytes)
    await storeActionToolpath('workspace', original, action, path, run)
    await storeFixtureMesh('workspace', original, run, 0, bytes)
    await storePlaybackManifest('workspace', original, manifest)
    mocks.estimate.mockResolvedValue({
      baseline: {
        artifactPartId: original,
        artifactRun: run,
        setups: [{ idx: 0, actions: [{ actionId: action }] }],
      },
    })
    mocks.live.mockRejectedValue(new Error('Engine expired'))
    expect((await request('stock-mesh', action)).status).toBe(200)
    expect((await request('toolpath', action)).status).toBe(200)
    expect((await request('playback-artifacts')).status).toBe(200)
    expect((await fixtureRequest('0')).status).toBe(200)
    expect(mocks.live).not.toHaveBeenCalled()
  })
  it('requires authentication and workspace membership before accessing geometry', async () => {
    mocks.authorize.mockResolvedValueOnce(null)
    expect((await request('stock-mesh')).status).toBe(401)
    expect(mocks.part).not.toHaveBeenCalled()
    mocks.part.mockResolvedValueOnce(null)
    expect((await request('stock-mesh')).status).toBe(404)
    expect(mocks.get).not.toHaveBeenCalled()
    expect(mocks.live).not.toHaveBeenCalled()
  })
  it('serves stock read-through bytes without gzip or credential/URL leakage, and keeps a durable copy', async () => {
    const response = await request('stock-mesh', action)
    expect(response.status).toBe(200)
    expect(response.headers.get('Content-Type')).toBe('model/gltf-binary')
    expect(response.headers.get('Content-Encoding')).toBeNull()
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(bytes)
    expect(objects.get(stockMeshKey('workspace', partId, run, action))).toEqual(bytes)
    mocks.live.mockRejectedValue(new Error('Engine expired'))
    expect((await request('stock-mesh', action)).status).toBe(200)
    expect((await request('playback-artifacts')).status).toBe(200)
  })
  it('does not expose another run or an action outside the displayed baseline', async () => {
    expect(
      (await request('stock-mesh', action, '00000000-0000-0000-0000-000000000001')).status,
    ).toBe(409)
    expect((await request('stock-mesh', 'unknown')).status).toBe(404)
    expect(mocks.get).not.toHaveBeenCalled()
    expect(mocks.live).not.toHaveBeenCalled()
  })
  it('rejects a late response after the baseline changes, even for cached bytes', async () => {
    await storeStockMesh('workspace', partId, run, action, bytes)
    mocks.estimate
      .mockResolvedValueOnce({
        baseline: { artifactRun: run, setups: [{ actions: [{ actionId: action }] }] },
      })
      .mockResolvedValueOnce({ baseline: { artifactRun: { ...run, jobId: 'next-job' } } })
    expect((await request('stock-mesh', action)).status).toBe(409)
  })
  it('never reuses initial stock or toolpaths from another calculation of the same plan/action', async () => {
    const older = { ...run, jobId: 'old-job' }
    await storeStockMesh('workspace', partId, older, null, bytes)
    await storeActionToolpath('workspace', partId, action, path, older)
    await storePlaybackManifest('workspace', partId, { ...manifest, run: older })
    mocks.live.mockResolvedValue(null)
    expect((await request('stock-mesh')).status).toBe(404)
    expect((await request('toolpath', action)).status).toBe(404)
    expect((await request('playback-artifacts')).status).toBe(404)
  })
  it('serves a setup’s fixture model read through, and keeps a copy beside the run’s stock', async () => {
    const response = await fixtureRequest('0')
    expect(response.status).toBe(200)
    expect(response.headers.get('Content-Type')).toBe('model/gltf-binary')
    expect(response.headers.get('Content-Encoding')).toBeNull()
    expect(response.headers.get('Cache-Control')).toBe('private, no-store')
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(bytes)
    expect(mocks.stock).toHaveBeenCalledWith('https://storage/fixture?private')
    const key = fixtureMeshKey('workspace', partId, run, 0)
    expect(key.endsWith(`/runs/${run.jobId}/setups/0/fixture.glb`)).toBe(true)
    expect(objects.get(key)).toEqual(bytes)
    mocks.live.mockRejectedValue(new Error('Engine expired'))
    expect((await fixtureRequest('0')).status).toBe(200)
  })
  it('answers 404 for a setup with no fixture model, or one outside the displayed baseline', async () => {
    expect((await fixtureRequest('1')).status).toBe(404)
    expect(objects.has(fixtureMeshKey('workspace', partId, run, 1))).toBe(false)
    mocks.live.mockClear()
    expect((await fixtureRequest('2')).status).toBe(404)
    expect((await fixtureRequest('-1')).status).toBe(404)
    expect((await request('fixture-mesh')).status).toBe(404)
    expect(mocks.live).not.toHaveBeenCalled()
  })
  it('guards a fixture model by the workspace and the accepted run', async () => {
    mocks.authorize.mockResolvedValueOnce(null)
    expect((await fixtureRequest('0')).status).toBe(401)
    mocks.part.mockResolvedValueOnce(null)
    expect((await fixtureRequest('0')).status).toBe(404)
    expect((await fixtureRequest('0', '00000000-0000-0000-0000-000000000001')).status).toBe(409)
    expect(mocks.get).not.toHaveBeenCalled()
    expect(mocks.live).not.toHaveBeenCalled()
  })
  it('keeps transient fetch failure retryable, rather than storing it as missing', async () => {
    mocks.stock.mockRejectedValueOnce(new Error('network'))
    expect((await request('stock-mesh', action)).status).toBe(502)
    expect(objects.has(stockMeshKey('workspace', partId, run, action))).toBe(false)
    expect((await request('stock-mesh', action)).status).toBe(200)
  })
})
