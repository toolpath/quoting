import { afterEach, describe, expect, it, vi } from 'vitest'
import { AnchoredSession, type TileSurface } from './anchored'
import { DexelSimulation, DexelGrid, projectStock } from './dexels'
import { boxMesh, meshOf } from './test-support'
import type { RemovalJob } from './input'
import { RemovalInterrupted } from './interrupted'
import { INDEX_BYTES, indexFaces, indexMoves, projectMoves } from './spatial'

const input = () => {
  const before = boxMesh()
  before.positions = before.positions.map((value) => value / 10)
  const after = {
    positions: before.positions.map((v, i) => (i % 3 === 2 ? v / 2 : v)),
    indices: before.indices,
  }
  const job: RemovalJob = {
    tool: { key: 'test', name: 'test', kind: 'FlatEndmill', diameter: 1, fluteLength: 2 },
    direction: [0, 0, 1],
    timeline: {
      moves: new Float32Array([0, 1, 1, 6, 1, 1, 6, 3, 1, 0, 3, 1]),
      ends: new Float64Array([1, 2]),
      kinds: new Uint8Array([0, 0]),
      total: 2,
    },
  }
  return { before, after, job }
}
const apply = (
  chunks: Map<string, TileSurface>,
  tiles: Array<TileSurface> | undefined,
  reset: boolean,
) => {
  if (reset) {
    chunks.clear()
  }
  for (const tile of tiles ?? []) {
    chunks.set(tile.id, tile)
  }
}
const positions = (chunks: Map<string, TileSurface>) =>
  Array.from(chunks.values()).flatMap(({ mesh }) => Array.from(mesh.positions))
afterEach(() => vi.restoreAllMocks())

describe('indexed, interruptible anchored playback', () => {
  it('keeps dirty tile updates identical to fresh replay through updates and seeks', async () => {
    const { before, after, job } = input()
    const tiled = new AnchoredSession(job, before, after, 0.05, 0, async () => {})
    const chunks = new Map<string, TileSurface>()
    let version = -1
    for (const seconds of [0, 0.37, 0.7, 1.4, 2, 0.8, 0, 2]) {
      const result = await tiled.target(seconds, version)
      apply(chunks, result.tiles, result.reset)
      version = result.meshVersion
      const fresh = new AnchoredSession(job, before, after, 0.05, 0, async () => {})
      const expected = await fresh.target(seconds, -1)
      expect(positions(chunks)).toEqual(Array.from(meshOf(expected.tiles!).positions))
      expect(result.stats.remainingVolume).toBe(expected.stats.remainingVolume)
      expect(result.stats.maximumRemainingThickness).toBe(expected.stats.maximumRemainingThickness)
    }
    const unchanged = await tiled.target(2, version)
    expect(unchanged.tiles).toBeUndefined()
    expect(unchanged.meshVersion).toBe(version)
  })
  it('sends only dirty tiles and reconstructs all tiles when a version was not acknowledged', async () => {
    const { before, after, job } = input()
    const session = new AnchoredSession(job, before, after, 0.05, 0, async () => {})
    const ready = await session.target(0, -1)
    const update = await session.target(0.2, ready.meshVersion)
    expect(update.reset).toBe(false)
    expect(update.tiles!.length).toBeLessThan(ready.tiles!.length)
    const lost = await session.target(0.2, ready.meshVersion)
    expect(lost.reset).toBe(true)
    expect(lost.tiles).toHaveLength(ready.tiles!.length)
  })
  it('uses cached future checkpoints for forward seeks instead of replaying every intervening cut', async () => {
    const { before, after, job } = input()
    const session = new AnchoredSession(job, before, after, 0.05, 0, async () => {})
    const end = await session.target(2, -1)
    const reset = await session.target(0, end.meshVersion)
    const actual = DexelSimulation.prototype.advance,
      restored: Array<number> = []
    vi.spyOn(DexelSimulation.prototype, 'advance').mockImplementation(function (
      this: DexelSimulation,
      ...args
    ) {
      const done = actual.apply(this, args)
      restored.push(this.restoredFrom)
      return done
    })
    await session.target(1.5, reset.meshVersion)
    expect(restored.some((time) => time === 1)).toBe(true)
  })
  it('does not publish partial replay or consume transport versions when superseded', async () => {
    const { before, after, job } = input()
    let cancelled = false
    const session = new AnchoredSession(job, before, after, 0.05, 0, async () => {
      cancelled = true
    })
    const ready = await session.target(0, -1)
    cancelled = false
    let now = 0
    vi.spyOn(performance, 'now').mockImplementation(() => (now += 8))
    await expect(session.target(2, ready.meshVersion, () => cancelled)).rejects.toBeInstanceOf(
      RemovalInterrupted,
    )
    const latest = await session.target(0.37, ready.meshVersion)
    const fresh = new AnchoredSession(job, before, after, 0.05, 0, async () => {})
    const expected = await fresh.target(0.37, -1)
    const chunks = new Map<string, TileSurface>()
    apply(chunks, ready.tiles, true)
    apply(chunks, latest.tiles, latest.reset)
    expect(positions(chunks)).toEqual(
      expected.tiles!.flatMap(({ mesh }) => Array.from(mesh.positions)),
    )
    expect(latest.meshVersion).toBe(ready.meshVersion + 1)
  })
  it('conservatively indexes face boundaries and excludes only rapid moves, within a byte cap', () => {
    const { before, job } = input()
    const reference = new DexelGrid(before, job.direction, 48)
    const projection = projectStock(before, reference.basis)
    const layout = { lowU: 0, lowV: 0, size: 2, columns: 3, rows: 2 }
    const keys = new Set(['0,0', '1,0', '2,0', '0,1', '1,1', '2,1'])
    const faces = indexFaces(before, projection, keys, layout, INDEX_BYTES)
    expect(faces.bytes).toBeLessThan(INDEX_BYTES)
    expect(() => indexFaces(before, projection, keys, layout, 1)).toThrow('spatial index')
    const moves = projectMoves(job, reference.basis)
    const index = indexMoves(job, moves, 1, keys, layout, INDEX_BYTES)
    expect(Array.from(index.lists.get('1,0')!)).toEqual([0, 1])
    job.timeline.kinds[0] = 2
    expect(
      Array.from(indexMoves(job, moves, 1, keys, layout, INDEX_BYTES).lists.get('1,0')!),
    ).toEqual([1])
  })
})
