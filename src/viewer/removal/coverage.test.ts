import { describe, expect, it } from 'vitest'
import { BoxGeometry, Matrix4, OctahedronGeometry } from 'three'
import { playbackJob } from './action'
import { DexelGrid, intervalDepth } from './dexels'
import { boxMesh, simulationOf } from './test-support'
import { RemovalBudgetError } from './errors'
import { gridSurface } from './surface'
import type { RemovalAction } from './action'
import type { TriangleMesh } from './input'

const action = (): RemovalAction => ({
  tool: {
    kind: 'FlatEndmill',
    diameter: 4,
    fluteLength: 5,
    name: 'Test cutter',
  } as RemovalAction['tool'],
  toolpath: { points: [1, 1, 16, 59, 1, 16], sections: [{ start: 0, end: 2, kind: 'Cutting' }] },
  direction: [0, 0, 1],
  total: 360,
})
const layers = (count: number): TriangleMesh => {
  const source = boxMesh(),
    positions = new Float32Array(source.positions.length * count),
    indices = new Uint32Array(source.indices.length * count)
  for (let layer = 0; layer < count; layer++) {
    positions.set(
      source.positions.map((v, i) => v + (i % 3 === 2 ? layer * 40 : 0)),
      layer * source.positions.length,
    )
    indices.set(
      source.indices.map((index) => index + layer * 8),
      layer * source.indices.length,
    )
  }
  return { positions, indices }
}
describe('removal coverage beyond the original Lego spike', () => {
  it('accepts dense six-minute finishing paths based on bytes, not a 20,000-move cutoff', () => {
    const input = action(),
      count = 24059
    input.tool.kind = 'RadiusEndmill'
    input.tool.cornerRadius = 0.5
    input.toolpath.points = Array.from({ length: (count + 1) * 3 }, (_, i) =>
      i % 3 === 0 ? (i / 3) % 60 : i % 3 === 1 ? 1 : 16,
    )
    input.toolpath.sections = [{ start: 0, end: count + 1, kind: 'Cutting' }]
    const job = playbackJob(input)
    expect(job.timeline.ends.length).toBe(count)
    expect(job.timeline.total).toBe(360)
  })
  it('keeps more than 64 intersections and eight material layers without filling the gaps', () => {
    const grid = new DexelGrid(layers(40), [0, 0, 1], 48)
    expect(grid.state.counts.every((count) => count === 40)).toBe(true)
    expect(grid.state.overflow.size).toBe(grid.nx * grid.ny)
    expect(grid.volume()).toBeCloseTo(40 * 48000, 2)
    expect(intervalDepth(grid.state, 0, 39, 0)).toBeCloseTo(39 * 40 - 790, 2)
    expect(gridSurface(grid).positions.every(Number.isFinite)).toBe(true)
  })
  it('releases overflow storage when a ray returns to inline capacity', () => {
    const grid = new DexelGrid(layers(10), [0, 0, 1], 48)
    grid.subtract(0, -1000, 1000, new Float32Array(16))
    expect(grid.state.counts[0]).toBe(0)
    expect(grid.state.overflow.has(0)).toBe(false)
  })
  it('restores sparse layers as well as inline state after backward seeking', () => {
    const stock = layers(10),
      job = playbackJob(action())
    const jumped = simulationOf(job, stock, 48),
      reference = simulationOf(job, stock, 48)
    while (!jumped.advance(360)) {
      // Each call advances the simulation; repeat until it reports the target reached.
    }
    while (!jumped.advance(133)) {
      // Each call advances the simulation; repeat until it reports the target reached.
    }
    while (!reference.advance(133)) {
      // Each call advances the simulation; repeat until it reports the target reached.
    }
    expect(jumped.grid.volume()).toBeCloseTo(reference.grid.volume(), 3)
    jumped.advance(0)
    expect(jumped.grid.volume()).toBeCloseTo(jumped.initialVolume, 3)
    expect(jumped.grid.state.counts.every((count) => count === 10)).toBe(true)
    expect(jumped.grid.state.overflow.size).toBe(jumped.grid.nx * jumped.grid.ny)
  })
  it('bounds sparse storage instead of silently dropping excess layers', () => {
    expect(() => new DexelGrid(layers(200), [0, 0, 1], 48)).toThrow(RemovalBudgetError)
  })
  it('initializes rotated, thin-walled closed stock with shared triangle edges in double precision', () => {
    const geometry = new BoxGeometry(60, 40, 0.1)
    geometry.applyMatrix4(new Matrix4().makeRotationY(0.37))
    geometry.translate(100000, 0, 0)
    const stock = {
      positions: geometry.getAttribute('position').array as Float32Array,
      indices: Uint32Array.from(geometry.index!.array),
    }
    const grid = new DexelGrid(stock, [0, 0, 1], 96)
    expect(grid.volume()).toBeGreaterThan(200)
    expect(grid.volume()).toBeLessThan(280)
    geometry.dispose()
  })
  it('does not invent a material layer where a sampled ray only touches a closed solid vertex', () => {
    const source = boxMesh(),
      octahedron = new OctahedronGeometry(5, 0)
    octahedron.translate(15.15625, 10.15625, 30)
    const vertices = octahedron.getAttribute('position').array as Float32Array
    const positions = new Float32Array(source.positions.length + vertices.length)
    positions.set(source.positions)
    positions.set(vertices, source.positions.length)
    const indices = new Uint32Array(source.indices.length + vertices.length / 3)
    indices.set(source.indices)
    indices.set(
      Uint32Array.from({ length: vertices.length / 3 }, (_, i) => i + 8),
      source.indices.length,
    )
    const grid = new DexelGrid({ positions, indices }, [0, 0, 1], 192)
    expect(grid.state.counts[32 * grid.nx + 64]).toBe(1)
    expect(grid.state.counts[32 * grid.nx + 48]).toBe(2)
    octahedron.dispose()
  })
})
