import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  AdaptiveAnchoredSession,
  anchoredPitches,
  REMOVAL_SWEEP_TOLERANCE,
} from './adaptive-anchored'
import { AnchoredSession } from './anchored'
import { DEXEL_LIMITS } from './dexels'
import { boxMesh, meshOf } from './test-support'
import { RemovalBudgetError } from './errors'
import type { RemovalJob } from './input'

const input = () => {
  const before = boxMesh()
  before.positions = before.positions.map((value) => value / 20)
  const after = {
    positions: before.positions.map((value, i) => (i % 3 === 2 ? value / 2 : value)),
    indices: before.indices.slice(),
  }
  const job: RemovalJob = {
    timeline: {
      moves: new Float32Array([0, 1, 0.5, 3, 1, 0.5]),
      ends: new Float64Array([1]),
      kinds: new Uint8Array([0]),
      total: 1,
    },
    tool: { key: 'test', name: 'test', kind: 'FlatEndmill', diameter: 1, fluteLength: 1 },
    direction: [0, 0, 1],
  }
  return { before, after, job }
}
afterEach(() => vi.restoreAllMocks())
describe('automatic anchored sampling', () => {
  it('reconciles a small checkpoint/sweep mismatch only as the cutter passes, preserving exact sources', async () => {
    const { before, after, job } = input()
    job.tool.diameter = 20
    job.timeline.moves = new Float32Array([0, 1, 0.51, 3, 1, 0.51])
    const originalBefore = { positions: before.positions.slice(), indices: before.indices.slice() },
      originalAfter = { positions: after.positions.slice(), indices: after.indices.slice() }
    const strict = new AnchoredSession(job, before, after, 0.1, 0, async () => {}),
      strictEnd = await strict.target(1, -1)
    expect(strictEnd.stats.remainingVolume).toBeGreaterThan(0.05)
    const session = new AdaptiveAnchoredSession(job, before, after, 0, [0.1], async () => {}),
      ready = await session.target(0, -1),
      end = await session.target(1, ready.meshVersion)
    expect(REMOVAL_SWEEP_TOLERANCE).toBe(0.02)
    expect(ready.stats.remainingVolume).toBeCloseTo(3, 3)
    expect(end.stats.sweepTolerance).toBe(0.02)
    expect(end.stats.remainingVolume).toBe(0)
    expect(meshOf(end.tiles!).indices.length).toBe(0)
    expect(before).toEqual(originalBefore)
    expect(after).toEqual(originalAfter)
    const repeated = await session.target(1, end.meshVersion)
    expect(repeated.tiles).toBeUndefined()
    const reset = await session.target(0, repeated.meshVersion)
    expect(reset.tiles).toEqual(ready.tiles)
  })
  it('retains uncut stock outside the approved depth margin at completion', async () => {
    const { before, after, job } = input()
    job.tool.diameter = 20
    job.timeline.moves = new Float32Array([0, 1, 0.54, 3, 1, 0.54])
    const session = new AdaptiveAnchoredSession(job, before, after, 0, [0.1], async () => {}),
      ready = await session.target(0, -1),
      end = await session.target(1, ready.meshVersion)
    expect(end.stats.remainingVolume).toBeCloseTo(0.12, 5)
    expect(end.stats.maximumRemainingThickness).toBeCloseTo(0.02, 5)
    expect(meshOf(end.tiles!).indices.length).toBeGreaterThan(0)
    const repeated = await session.target(1, end.meshVersion)
    expect(repeated.stats.remainingVolume).toBe(end.stats.remainingVolume)
    expect(repeated.tiles).toBeUndefined()
  })
  it.each(['rapid', 'outside footprint'])(
    'does not reconcile stock during %s moves',
    async (kind) => {
      const { before, after, job } = input()
      if (kind === 'rapid') {
        job.timeline.kinds[0] = 2
      } else {
        job.timeline.moves = new Float32Array([-10, -10, 0.5, -9, -10, 0.5])
      }
      const session = new AdaptiveAnchoredSession(job, before, after, 0, [0.1], async () => {}),
        ready = await session.target(0, -1),
        end = await session.target(1, ready.meshVersion)
      expect(end.stats.remainingVolume).toBe(ready.stats.initialRemovedVolume)
      expect(end.tiles).toBeUndefined()
    },
  )
  it('uses the same toleranced tiled geometry for backward seeks, reset and fresh replay', async () => {
    const { before, after, job } = input()
    job.tool.kind = 'RadiusEndmill'
    job.tool.cornerRadius = 0.2
    const session = new AdaptiveAnchoredSession(job, before, after, 0, [0.1], async () => {}),
      displayed = new Map()
    let version = -1
    for (const seconds of [0, 1, 0.37, 0.08, 1, 0]) {
      const result = await session.target(seconds, version)
      version = result.meshVersion
      if (result.reset) {
        displayed.clear()
      }
      for (const tile of result.tiles ?? []) {
        displayed.set(tile.id, tile.mesh)
      }
      const fresh = new AdaptiveAnchoredSession(job, before, after, 0, [0.1], async () => {}),
        reference = await fresh.target(seconds, -1)
      expect(displayed).toEqual(new Map(reference.tiles!.map((tile) => [tile.id, tile.mesh])))
      expect(result.stats.remainingVolume).toBe(reference.stats.remainingVolume)
      expect(result.stats.sweepTolerance).toBe(0.02)
    }
  })
  it('starts finer for small cutters and reports the actual pitch', async () => {
    const { before, after, job } = input()
    expect(anchoredPitches(job.tool.diameter)[0]).toBe(0.05)
    expect(anchoredPitches(6.35)[0]).toBe(0.1)
    const session = new AdaptiveAnchoredSession(job, before, after, 0, undefined, async () => {})
    const ready = await session.target(0, -1)
    expect(ready.stats.pitch).toBe(0.05)
    expect(ready.stats.sweepTolerance).toBe(REMOVAL_SWEEP_TOLERANCE)
    expect(ready.stats.bufferBudgetBytes).toBeLessThanOrEqual(DEXEL_LIMITS.cpuBytes)
    const repeated = await session.target(0, ready.meshVersion)
    expect(repeated.tiles).toBeUndefined()
    const unacknowledged = await session.target(0, -1)
    expect(unacknowledged.tiles).toEqual(ready.tiles)
  })
  it('replays exact input at the requested time on resource pressure, with monotonic transport versions', async () => {
    const { before, after, job } = input()
    const session = new AdaptiveAnchoredSession(job, before, after, 0, [0.05, 0.1], async () => {})
    const ready = await session.target(0, -1)
    const target = vi
      .spyOn(AnchoredSession.prototype, 'target')
      .mockRejectedValueOnce(new RemovalBudgetError('surface'))
    const retry = await session.target(0.37, ready.meshVersion)
    expect(target).toHaveBeenCalledTimes(2)
    expect(retry.stats.pitch).toBe(0.1)
    expect(retry.meshVersion).toBeGreaterThan(ready.meshVersion)
    const fresh = new AdaptiveAnchoredSession(job, before, after, 0, [0.1], async () => {})
    const reference = await fresh.target(0.37, -1)
    expect(meshOf(retry.tiles!).positions).toEqual(meshOf(reference.tiles!).positions)
    expect(retry.stats.remainingVolume).toBe(reference.stats.remainingVolume)
    const reset = await session.target(0, retry.meshVersion)
    expect(reset.stats.remainingVolume).toBe(reset.stats.initialRemovedVolume)
  })
  it('does not hide invalid geometry or retry above its final sampling budget', async () => {
    const { before, after, job } = input()
    const target = vi
      .spyOn(AnchoredSession.prototype, 'target')
      .mockRejectedValue(new Error('invalid source'))
    const session = new AdaptiveAnchoredSession(job, before, after)
    await expect(session.target(0, -1)).rejects.toThrow('invalid source')
    expect(target).toHaveBeenCalledOnce()
    target.mockRejectedValue(new RemovalBudgetError('over budget'))
    const bounded = new AdaptiveAnchoredSession(job, before, after, 0, [0.1, 0.2], async () => {})
    await expect(bounded.target(0, -1)).rejects.toThrow('over budget')
    expect(target).toHaveBeenCalledTimes(3)
  })
  it('acknowledges time changes without forcing geometry when the checkpoints are identical', async () => {
    const { before, job } = input()
    const session = new AdaptiveAnchoredSession(job, before, before, 0, [0.1], async () => {})
    const ready = await session.target(0, -1)
    expect(meshOf(ready.tiles!).indices.length).toBe(0)
    const end = await session.target(1, ready.meshVersion)
    expect(end.tiles).toBeUndefined()
    expect(end.seconds).toBe(1)
    expect(end.stats.remainingVolume).toBe(0)
    const replay = await session.target(0.37, end.meshVersion)
    expect(replay.tiles).toBeUndefined()
    const reference = await session.target(0.37, -1)
    expect(meshOf(reference.tiles!).indices.length).toBe(0)
  })
  it('reuses initialized upcoming grids without reducing quality or retaining the background yield callback', async () => {
    const { before, after, job } = input()
    let cancelled = false
    const prepared = new AdaptiveAnchoredSession(job, before, after, 0, [0.05, 0.1], async () => {
      if (cancelled) {
        throw new Error('background cancelled')
      }
    })
    const bytes = await prepared.prepare(16 * 1024 ** 2)
    expect(bytes).toBeLessThan(16 * 1024 ** 2)
    cancelled = true
    prepared.reserveEndpoint(1024)
    const initialize = vi.spyOn(AnchoredSession.prototype, 'initialize')
    const result = await prepared.target(0.37, -1)
    expect(initialize).toHaveBeenCalledOnce()
    const fresh = new AdaptiveAnchoredSession(job, before, after, 1024, [0.05, 0.1], async () => {})
    const expected = await fresh.target(0.37, -1)
    expect(result.tiles).toEqual(expected.tiles)
    expect(result.stats.pitch).toBe(expected.stats.pitch)
    expect(result.stats.sweepTolerance).toBe(REMOVAL_SWEEP_TOLERANCE)
    expect(result.stats.sweepTolerance).toBe(expected.stats.sweepTolerance)
    expect(result.stats.bufferBudgetBytes).toBe(expected.stats.bufferBudgetBytes)
  })
  it('never retries coarser sampling to fit the shared preparation room', async () => {
    const { before, after, job } = input()
    const initialize = vi.spyOn(AnchoredSession.prototype, 'initialize')
    const session = new AdaptiveAnchoredSession(job, before, after, 0, [0.05, 0.1], async () => {})
    await expect(session.prepare(1)).rejects.toThrow('shared memory room')
    expect(initialize).toHaveBeenCalledOnce()
  })
  it('retains preparation above the old aggregate gate without changing foreground capacity or geometry', async () => {
    const { before, after, job } = input()
    const fresh = new AdaptiveAnchoredSession(job, before, after, 0, [0.05, 0.1], async () => {})
    const expected = await fresh.target(0.37, -1)
    const release = vi.fn(async () => {})
    const session = new AdaptiveAnchoredSession(job, before, after, 0, [0.05, 0.1], async () => {})
    session.reserveShared(() => DEXEL_LIMITS.cpuBytes, release)
    const result = await session.target(0.37, -1)
    expect(release).not.toHaveBeenCalled()
    expect(result.stats.bufferBudgetBytes).toBe(expected.stats.bufferBudgetBytes)
    expect(result.stats.bufferBudgetBytes).toBeLessThanOrEqual(DEXEL_LIMITS.cpuBytes)
    expect(result.stats.pitch).toBe(expected.stats.pitch)
    expect(result.tiles).toEqual(expected.tiles)
  })
  it('evicts optional preparation before allocating foreground geometry, without changing pitch', async () => {
    const { before, after, job } = input()
    let shared = DEXEL_LIMITS.overlapBytes
    const release = vi.fn(async () => {
      shared = 0
    })
    const session = new AdaptiveAnchoredSession(job, before, after, 0, [0.05, 0.1], async () => {})
    session.reserveShared(() => shared, release)
    const result = await session.target(0.37, -1)
    expect(release).toHaveBeenCalledOnce()
    expect(result.stats.pitch).toBe(0.05)
    expect(result.stats.bufferBudgetBytes).toBeLessThanOrEqual(DEXEL_LIMITS.cpuBytes)
    const fresh = new AdaptiveAnchoredSession(job, before, after, 0, [0.05], async () => {})
    expect(result.tiles).toEqual((await fresh.target(0.37, -1)).tiles)
  })
})
