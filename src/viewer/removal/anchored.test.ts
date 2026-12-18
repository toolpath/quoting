import { describe, expect, it, vi } from 'vitest'
import { AnchoredSession } from './anchored'
import { RemovalInterrupted } from './interrupted'
import { intervalDepth } from './dexels'
import { boxMesh, simulationOf, meshOf } from './test-support'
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
    tool: { key: 'test', name: 'test', kind: 'FlatEndmill', diameter: 20, fluteLength: 1 },
    direction: [0, 0, 1],
  }
  return { before, after, job }
}
describe('IPG-anchored column preview', () => {
  it('reconstructs the latest paused target after interrupting a partially advanced tile batch', async () => {
    const { before, after, job } = input()
    job.tool.diameter = 1
    let cancelled = false,
      interrupt = false,
      yields = 0
    const session = new AnchoredSession(job, before, after, 0.05, 0, async () => {
      if (interrupt && ++yields === 2) {
        cancelled = true
      }
    })
    const ready = await session.target(0, -1)
    let now = performance.now()
    const timer = vi.spyOn(performance, 'now').mockImplementation(() => (now += 10))
    try {
      interrupt = true
      await expect(session.target(0.9, ready.meshVersion, () => cancelled)).rejects.toBeInstanceOf(
        RemovalInterrupted,
      )
      expect(yields).toBe(2)
      interrupt = false
      cancelled = false
      const displayed = new Map(ready.tiles!.map((tile) => [tile.id, tile.mesh]))
      let acknowledgedVersion = ready.meshVersion
      for (const seconds of [0, 0.63, 0.12]) {
        const result = await session.target(seconds, acknowledgedVersion)
        acknowledgedVersion = result.meshVersion
        if (result.reset) {
          displayed.clear()
        }
        for (const tile of result.tiles ?? []) {
          displayed.set(tile.id, tile.mesh)
        }
        const fresh = new AnchoredSession(job, before, after, 0.05, 0, async () => {}),
          reference = await fresh.target(seconds, -1)
        expect(displayed).toEqual(new Map(reference.tiles!.map((tile) => [tile.id, tile.mesh])))
        expect(result.stats.remainingVolume).toBe(reference.stats.remainingVolume)
      }
    } finally {
      timer.mockRestore()
    }
  })
  it.each(['RadiusEndmill', 'BallEndmill'])(
    'uses an analytic %s tip rather than the coarse drawing polygon',
    (kind) => {
      const { before, job } = input()
      job.tool.kind = kind
      job.tool.diameter = 1
      job.tool.cornerRadius = 0.2
      job.timeline.moves = new Float32Array([1.5, 1, 0.2, 1.5, 1, 0.2])
      const simulation = simulationOf(job, before, 48)
      while (!simulation.advance(1)) {
        // Each call advances the simulation; repeat until it reports the target reached.
      }
      const grid = simulation.grid
      let checked = 0
      for (let cell = 0; cell < grid.state.counts.length; cell++) {
        const u = grid.lowU + ((cell % grid.nx) + 0.5) * grid.pitch,
          v = grid.lowV + (Math.floor(cell / grid.nx) + 0.5) * grid.pitch,
          radius = Math.hypot(u, v)
        if (radius > 0.5) {
          continue
        }
        const corner = kind === 'BallEndmill' ? 0.5 : 0.2,
          offset = Math.max(0, radius - (0.5 - corner))
        const expected = 0.2 + corner - Math.sqrt(corner * corner - offset * offset)
        expect(intervalDepth(grid.state, cell, 0, 1) + grid.basis.origin.z).toBeCloseTo(expected, 5)
        checked++
      }
      expect(checked).toBeGreaterThan(100)
    },
  )
  it('starts with only before-minus-after, leaves exact source meshes unchanged, and never cuts the base', async () => {
    const { before, after, job } = input(),
      source = before.positions.slice(),
      endpoint = after.positions.slice()
    const session = new AnchoredSession(job, before, after, 0.1, 0, async () => {})
    const ready = await session.target(0, -1)
    expect(ready.stats.initialRemovedVolume).toBeCloseTo(3, 3)
    expect(ready.stats.remainingVolume).toBeCloseTo(3, 3)
    const end = await session.target(1, ready.meshVersion)
    expect(end.stats.remainingVolume).toBe(0)
    expect(meshOf(end.tiles!).indices.length).toBe(0)
    expect(after.positions).toEqual(endpoint)
    expect(before.positions).toEqual(source)
    const reset = await session.target(0, end.meshVersion)
    expect(meshOf(reset.tiles!).positions).toEqual(meshOf(ready.tiles!).positions)
  })
  it('retains actual missed stock at completion instead of fading or forcing the endpoint', async () => {
    const { before, after, job } = input()
    job.tool.diameter = 1
    job.timeline.moves = new Float32Array([0, 1, 0.9, 3, 1, 0.9])
    const session = new AnchoredSession(job, before, after, 0.1, 0, async () => {})
    const ready = await session.target(0, -1)
    expect(ready.stats.initialRemovedVolume).toBeCloseTo(3, 3)
    const end = await session.target(1, ready.meshVersion)
    expect(end.stats.remainingVolume).toBeGreaterThan(0)
    expect(end.stats.maximumRemainingThickness).toBeGreaterThan(0.3)
    expect(meshOf(end.tiles!).indices.length).toBeGreaterThan(0)
    const repeated = await session.target(1, end.meshVersion)
    expect(repeated.tiles).toBeUndefined()
    expect(repeated.stats.remainingVolume).toBe(end.stats.remainingVolume)
  })
  it('uses identical shell state for checkpoint seeking and fresh replay', async () => {
    const { before, after, job } = input()
    job.tool.diameter = 1
    const jumped = new AnchoredSession(job, before, after, 0.1, 0, async () => {})
    const full = await jumped.target(1, -1)
    const replay = await jumped.target(0.37, full.meshVersion)
    const fresh = new AnchoredSession(job, before, after, 0.1, 0, async () => {})
    const reference = await fresh.target(0.37, -1)
    expect(meshOf(replay.tiles!).positions).toEqual(meshOf(reference.tiles!).positions)
    expect(replay.stats.remainingVolume).toBe(reference.stats.remainingVolume)
  })
  it('keeps endpoint delta outside the cutter footprint rather than exposing finished surfaces prematurely', async () => {
    const { before, after, job } = input()
    job.timeline.kinds[0] = 2
    const session = new AnchoredSession(job, before, after, 0.1, 0, async () => {})
    const ready = await session.target(0, -1)
    const end = await session.target(1, ready.meshVersion)
    expect(ready.stats.initialRemovedVolume).toBeCloseTo(3, 3)
    expect(end.stats.remainingVolume).toBe(ready.stats.remainingVolume)
  })
  it('bounds pitch and explicit sweep tolerance instead of silently inventing an expanded cutter', () => {
    const { before, after, job } = input()
    expect(() => new AnchoredSession(job, before, after, NaN)).toThrow('pitch')
    expect(() => new AnchoredSession(job, before, after, 0.1, 0, undefined, 1)).toThrow('tolerance')
  })
})
