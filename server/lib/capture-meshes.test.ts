import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest'
import type { Part } from '../data/entities/part'
import { capturePartMeshes, meshChanged } from './capture-meshes'
import type * as PartArtifactsModule from './part-artifacts'

const mocks = vi.hoisted(() => ({
  hasPartArtifact: vi.fn(),
  storePartArtifact: vi.fn<typeof PartArtifactsModule.storePartArtifact>(),
  getPartMesh: vi.fn(),
}))

vi.mock('./part-artifacts', () => ({
  hasPartArtifact: mocks.hasPartArtifact,
  storePartArtifact: mocks.storePartArtifact,
}))
vi.mock('./engine', () => ({ getPartMesh: mocks.getPartMesh }))

const PART = { id: 'part', enginePartId: 'engine-part' } as Part
const REPORT = {
  meshGlbUrl: 'https://engine.example/mesh.glb',
  meshStlUrl: 'https://engine.example/mesh.stl',
}

let fetch: MockInstance<typeof globalThis.fetch>
beforeEach(() => {
  vi.resetAllMocks()
  mocks.hasPartArtifact.mockResolvedValue(true)
  fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response('mesh'))
})
afterEach(() => vi.restoreAllMocks())

describe('meshChanged', () => {
  const stored = { meshPointCount: 3788, meshTriangleCount: 7632 }

  it('is false with nothing stored, and for the same mesh', () => {
    expect(meshChanged(null, stored)).toBe(false)
    expect(meshChanged(stored, { ...stored })).toBe(false)
  })

  it('is true for a part Engine has meshed again: either count moved', () => {
    expect(meshChanged(stored, { meshPointCount: 3925, meshTriangleCount: 7906 })).toBe(true)
    expect(meshChanged(stored, { ...stored, meshTriangleCount: 7906 })).toBe(true)
    expect(meshChanged(stored, { ...stored, meshPointCount: 3925 })).toBe(true)
  })
})

describe('capturePartMeshes', () => {
  it('keeps the copies it holds', async () => {
    expect(await capturePartMeshes('workspace', PART, 'key', REPORT)).toBe(true)
    expect(fetch).not.toHaveBeenCalled()
    expect(mocks.storePartArtifact).not.toHaveBeenCalled()
  })

  it('stores both meshes again on `replace`, held or not', async () => {
    expect(await capturePartMeshes('workspace', PART, 'key', REPORT, true)).toBe(true)
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([REPORT.meshGlbUrl, REPORT.meshStlUrl])
    expect(mocks.storePartArtifact.mock.calls.map((call) => call[2])).toEqual(['glb', 'stl'])
  })

  it('says a download failed, storing nothing for it', async () => {
    fetch.mockImplementation(async (url) =>
      (url instanceof Request ? url.url : url.toString()).endsWith('.stl')
        ? new Response(null, { status: 403 })
        : new Response('mesh'),
    )
    expect(await capturePartMeshes('workspace', PART, 'key', REPORT, true)).toBe(false)
    expect(mocks.storePartArtifact.mock.calls.map((call) => call[2])).toEqual(['glb'])
  })
})
