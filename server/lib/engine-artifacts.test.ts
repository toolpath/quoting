import { createServer } from 'node:http'
import { gzipSync } from 'node:zlib'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fetchStockMesh, getEngineArtifacts } from './engine-artifacts'

vi.mock('../config', () => ({ config: { toolpath: { apiUrl: 'https://engine.example' } } }))
const run = { planId: 'plan', jobId: 'job' }
// What the Engine answers beside a run's setups (Engine API 1.53: always a list).
const answer = { ...run, camExports: [] }
afterEach(() => vi.restoreAllMocks())

describe('Engine artifact contract', () => {
  it('rejects ambiguous or malformed machining order', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch')
    for (const setups of [
      [
        { idx: 0, actions: [] },
        { idx: 0, actions: [] },
      ],
      [{ idx: -1, actions: [] }],
      [{ idx: 0, actions: [{ actionId: 'a' }] }],
      [
        {
          idx: 0,
          actions: [
            { idx: 0, actionId: 'a' },
            { idx: 0, actionId: 'b' },
          ],
        },
      ],
    ]) {
      fetch.mockResolvedValueOnce(new Response(JSON.stringify({ ...answer, setups })))
      await expect(getEngineArtifacts('secret', run)).rejects.toMatchObject({ status: 502 })
    }
  })
  it('reads initial/action URLs in setup and action idx order, with only availability in the public manifest', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          ...answer,
          initialStockUrl: 'https://storage.example/initial.glb?signature=private',
          setups: [
            {
              idx: 1,
              actions: [{ idx: 0, actionId: 'b', stockAfterUrl: null, toolpathUrl: null }],
            },
            {
              idx: 0,
              actions: [
                { idx: 1, actionId: 'a2' },
                { idx: 0, actionId: 'a', stockAfterUrl: 'https://storage.example/a.glb' },
              ],
            },
          ],
        }),
      ),
    )
    const artifacts = await getEngineArtifacts('secret', run)
    expect(artifacts?.manifest.actions.map((action) => action.actionId)).toEqual(['a', 'a2', 'b'])
    expect(artifacts?.manifest.initialStock).toBe(true)
    expect(JSON.stringify(artifacts?.manifest)).not.toContain('signature')
    expect(JSON.stringify(artifacts?.manifest)).not.toContain('https:')
  })
  it('keeps each setup’s fixture URL by its idx, with only which setups have one in the manifest', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          ...answer,
          setups: [
            { idx: 2, actions: [], fixtureUrl: 'https://storage.example/f2.glb?signature=private' },
            { idx: 0, actions: [], fixtureUrl: 'https://storage.example/f0.glb' },
            { idx: 1, actions: [], fixtureUrl: null },
            { idx: 3, actions: [], fixtureUrl: 'not a url' },
          ],
        }),
      ),
    )
    const artifacts = await getEngineArtifacts('secret', run)
    expect(artifacts?.manifest.fixtures).toEqual([0, 2])
    expect(artifacts?.fixtureUrls).toEqual(
      new Map([
        [0, 'https://storage.example/f0.glb'],
        [2, 'https://storage.example/f2.glb?signature=private'],
      ]),
    )
    expect(JSON.stringify(artifacts?.manifest)).not.toContain('https:')
  })
  it('refuses an in-place recalculation even when the plan and action IDs are reused', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ ...answer, jobId: 'new-job', setups: [] })),
    )
    await expect(getEngineArtifacts('secret', run)).rejects.toMatchObject({ status: 409 })
  })
  it('distinguishes genuine absence from transient failure', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch')
    fetch.mockResolvedValueOnce(new Response(null, { status: 404 }))
    expect(await getEngineArtifacts('secret', run)).toBeNull()
    fetch.mockResolvedValueOnce(new Response(null, { status: 429 }))
    await expect(getEngineArtifacts('secret', run)).rejects.toMatchObject({ status: 429 })
    fetch.mockResolvedValueOnce(new Response(null, { status: 503 }))
    await expect(fetchStockMesh('https://storage.example/mesh')).rejects.toMatchObject({
      status: 502,
    })
  })
  it('rejects malformed stock rather than caching non-GLB bytes', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('not a glb'))
    await expect(fetchStockMesh('https://storage.example/mesh')).rejects.toThrow('Invalid stock')
  })
  it('fetch really decompresses gzipped GLB bodies before durable copying', async () => {
    const bytes = new Uint8Array(12)
    const header = new DataView(bytes.buffer)
    header.setUint32(0, 0x46546c67, true)
    header.setUint32(4, 2, true)
    header.setUint32(8, 12, true)
    const server = createServer((_request, response) => {
      response.writeHead(200, { 'Content-Type': 'model/gltf-binary', 'Content-Encoding': 'gzip' })
      response.end(gzipSync(bytes))
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    try {
      const address = server.address() as { port: number }
      expect(await fetchStockMesh(`http://127.0.0.1:${address.port}/stock`)).toEqual(bytes)
    } finally {
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      )
    }
  })
})
