import { describe, expect, it } from 'vitest'
import type { RemovalJob, TriangleMesh } from './input'
import { DexelGrid, intervalDepth, validateClosedStock, validateClosedStockAsync } from './dexels'
import { boxMesh, simulationOf } from './test-support'
import { gridSurface } from './surface'

// Synthetic 60×40×20 mm raster/drilling paths for the production cutter and replay core.
const pocketJob = (kind = 'FlatEndmill'): RemovalJob => {
  const moves: Array<number> = [],
    ends: Array<number> = [],
    kinds: Array<number> = []
  if (kind === 'DrillBit') {
    for (let row = 0; row < 3; row++) {
      for (let column = 0; column < 5; column++) {
        const x = 60 * (0.2 + column * 0.15),
          y = 40 * (0.25 + row * 0.25)
        moves.push(x, y, 24, x, y, 1.6, x, y, 1.6, x, y, 24)
        ends.push(ends.length + 1, ends.length + 2)
        kinds.push(0, 2)
      }
    }
  } else {
    for (let layer = 1; layer <= 4; layer++) {
      for (let row = 0; row < 16; row++) {
        const y = 40 * (0.15 + (0.7 * row) / 15),
          z = 20 - 1.6 * layer
        moves.push(row % 2 === 0 ? 9 : 51, y, z, row % 2 === 0 ? 51 : 9, y, z)
        ends.push(ends.length + 1)
        kinds.push(0)
      }
    }
  }
  return {
    direction: [0, 0, 1],
    tool: {
      name: 'Test cutter',
      key: 'test',
      kind,
      diameter: 4,
      fluteLength: 20,
      cornerRadius: 2,
      tipAngleDeg: 118,
    },
    timeline: {
      moves: new Float32Array(moves),
      ends: new Float64Array(ends),
      kinds: new Uint8Array(kinds),
      total: ends.length,
    },
  }
}

const finish = (kind = 'FlatEndmill', fraction = 1) => {
  const stock = boxMesh(),
    job = pocketJob(kind),
    simulation = simulationOf(job, stock, 96)
  while (!simulation.advance(job.timeline.total * fraction, 2)) {
    /* deterministic worker chunks */
  }
  return simulation
}

const splitVertices = (mesh: TriangleMesh): TriangleMesh => ({
  positions: Float32Array.from(
    Array.from(mesh.indices).flatMap((index) =>
      Array.from(mesh.positions.subarray(index * 3, index * 3 + 3)),
    ),
  ),
  indices: Uint32Array.from(mesh.indices, (_, i) => i),
})
describe('bounded fixed-axis dexels', () => {
  it('initializes a closed stock exactly on a regular grid', () => {
    const grid = new DexelGrid(boxMesh(), [0, 0, 1], 96)
    expect(grid.volume()).toBeCloseTo(48000, 3)
    expect(grid.state.counts.every((count) => count === 1)).toBe(true)
  })
  it('rejects an open vertical wall even when projected rays still have even intersections', () => {
    const stock = boxMesh()
    stock.indices = stock.indices.slice(0, -6)
    expect(() => validateClosedStock(stock)).toThrow('open')
  })
  it.each([
    [0, 0, 1],
    [1, 0, 0],
    [0, -1, 0],
  ] as Array<[number, number, number]>)(
    'preserves distinct closed edges at identical positions along axis (%i, %i, %i)',
    async (...direction) => {
      // Two unit boxes touch along one edge but do not share its vertex indices. Exact-position
      // welding would merge that contact into a four-face edge, as in the IMTS operation-56 IPG.
      const source = boxMesh(),
        unit = source.positions.map((value, i) => value / [60, 40, 20][i % 3]!),
        positions = new Float32Array(unit.length * 2),
        indices = new Uint32Array(source.indices.length * 2)
      positions.set(unit)
      positions.set(
        unit.map((value, i) => value + (i % 3 === 2 ? 0 : 1)),
        unit.length,
      )
      indices.set(source.indices)
      indices.set(
        source.indices.map((index) => index + unit.length / 3),
        source.indices.length,
      )
      const mesh = { positions, indices },
        original = { positions: positions.slice(), indices: indices.slice() }
      expect(() => validateClosedStock(mesh)).not.toThrow()
      await expect(validateClosedStockAsync(mesh, async () => {})).resolves.toBeUndefined()
      const grid = new DexelGrid(mesh, direction, 64)
      expect(grid.volume()).toBeCloseTo(2, 6)
      expect(mesh).toEqual(original)
      expect(mesh.positions).toBe(positions)
      expect(mesh.indices).toBe(indices)
      // Actually sharing those indices makes this a four-face edge, which must still fail.
      const merged = {
        positions,
        indices: indices.map((index) => (index === 8 ? 2 : index === 12 ? 6 : index)),
      }
      expect(() => validateClosedStock(merged)).toThrow('nonmanifold')
      await expect(validateClosedStockAsync(merged, async () => {})).rejects.toThrow('nonmanifold')
    },
  )
  it('still accepts exact split-vertex export seams without changing buffers', async () => {
    const mesh = splitVertices(boxMesh()),
      original = { positions: mesh.positions.slice(), indices: mesh.indices.slice() }
    expect(() => validateClosedStock(mesh)).not.toThrow()
    await expect(validateClosedStockAsync(mesh, async () => {})).resolves.toBeUndefined()
    expect(new DexelGrid(mesh, [0, 0, 1], 96).volume()).toBeCloseTo(48000, 3)
    expect(mesh).toEqual(original)
  })
  it.each(['open', 'winding', 'nonmanifold', 'degenerate'] as const)(
    'rejects %s stock in both indexed and split-vertex exports',
    async (defect) => {
      const mesh = boxMesh()
      if (defect === 'open') {
        mesh.indices = mesh.indices.slice(0, -6)
      } else if (defect === 'winding') {
        const previous = mesh.indices[1]!
        mesh.indices[1] = mesh.indices[2]!
        mesh.indices[2] = previous
      } else if (defect === 'nonmanifold') {
        mesh.indices = Uint32Array.from([...mesh.indices, ...mesh.indices.slice(0, 3)])
      } else {
        // The index topology remains closed, but this geometric edge has collapsed.
        mesh.positions.set(mesh.positions.subarray(0, 3), 3)
      }
      for (const candidate of [mesh, splitVertices(mesh)]) {
        expect(() => validateClosedStock(candidate)).toThrow(/no automatic repair is attempted/)
        await expect(validateClosedStockAsync(candidate, async () => {})).rejects.toThrow(
          /no automatic repair is attempted/,
        )
      }
    },
  )
  it('accepts globally reversed winding without replacing geometry', () => {
    const stock = boxMesh()
    for (let i = 0; i < stock.indices.length; i += 3) {
      const old = stock.indices[i + 1]!
      stock.indices[i + 1] = stock.indices[i + 2]!
      stock.indices[i + 2] = old
    }
    expect(new DexelGrid(stock, [0, 0, 1], 96).volume()).toBeCloseTo(48000, 3)
  })
  it('validates directed-edge parity beyond 32 bits without truncating keys', async () => {
    const source = boxMesh(),
      base = 131072,
      positions = new Float32Array(base * 3 + source.positions.length),
      indices = source.indices.map((index) => index + base)
    positions.set(source.positions, base * 3)
    const mesh = { positions, indices }
    expect(() => validateClosedStock(mesh)).not.toThrow()
    await expect(validateClosedStockAsync(mesh, async () => {})).resolves.toBeUndefined()
    const malformed = { positions, indices: indices.slice() }
    ;[malformed.indices[1], malformed.indices[2]] = [malformed.indices[2]!, malformed.indices[1]!]
    expect(() => validateClosedStock(malformed)).toThrow('inconsistently wound')
    await expect(validateClosedStockAsync(malformed, async () => {})).rejects.toThrow(
      'inconsistently wound',
    )
  })
  it.each(['position', 'index'] as const)(
    'retains invalid-%s prechecks in both execution paths',
    async (kind) => {
      const mesh = boxMesh()
      if (kind === 'position') {
        mesh.positions[mesh.positions.length - 1] = NaN
      } else {
        mesh.indices[mesh.indices.length - 1] = mesh.positions.length / 3
      }
      expect(() => validateClosedStock(mesh)).toThrow('Invalid stock triangle data')
      await expect(validateClosedStockAsync(mesh, async () => {})).rejects.toThrow(
        'Invalid stock triangle data',
      )
    },
  )
  it('can cancel preliminary validation without marking incomplete immutable stock as valid', async () => {
    const mesh = boxMesh(),
      cancelled = new Error('Cancelled')
    const yieldWork = Object.assign(
      async () => {
        throw cancelled
      },
      { exhausted: () => true },
    )
    await expect(validateClosedStockAsync(mesh, yieldWork, true)).rejects.toBe(cancelled)
    mesh.positions[mesh.positions.length - 1] = NaN
    await expect(validateClosedStockAsync(mesh, async () => {}, true)).rejects.toThrow(
      'Invalid stock triangle data',
    )
  })
  it('retains separated material intervals instead of filling cavities', () => {
    const source = boxMesh(),
      positions = new Float32Array(source.positions.length * 2),
      indices = new Uint32Array(source.indices.length * 2)
    positions.set(source.positions)
    positions.set(
      source.positions.map((v, i) => v + (i % 3 === 2 ? 40 : 0)),
      source.positions.length,
    )
    indices.set(source.indices)
    indices.set(
      source.indices.map((v) => v + 8),
      source.indices.length,
    )
    const grid = new DexelGrid({ positions, indices }, [0, 0, 1], 96)
    expect(grid.state.counts.every((count) => count === 2)).toBe(true)
    expect(grid.volume()).toBeCloseTo(96000, 3)
  })
  it.each(['FlatEndmill', 'BallEndmill', 'DrillBit', 'ChamferEndmill', 'RadiusEndmill'])(
    'cuts monotonically using a cutting-only %s profile',
    (kind) => {
      const stock = boxMesh(),
        job = pocketJob(kind),
        simulation = simulationOf(job, stock, 96)
      let previous = simulation.initialVolume
      for (let step = 1; step <= 20; step++) {
        while (!simulation.advance((job.timeline.total * step) / 20)) {
          /* worker chunks */
        }
        const volume = simulation.grid.volume()
        expect(volume).toBeLessThanOrEqual(previous + 1e-4)
        previous = volume
      }
      expect(previous).toBeLessThan(simulation.initialVolume)
    },
  )
  it.each(['Unknown', 'FormingTap'])(
    'rejects the display-only %s envelope before creating a simulation',
    (kind) => {
      expect(() => simulationOf(pocketJob(kind), boxMesh(), 96)).toThrow('supported')
    },
  )
  it('rapids never remove material, while engaged leads do', () => {
    const stock = boxMesh(),
      job = pocketJob()
    job.timeline.kinds.fill(2)
    const simulation = simulationOf(job, stock, 96)
    while (!simulation.advance(job.timeline.total)) {
      /* worker chunks */
    }
    expect(simulation.grid.volume()).toBeCloseTo(48000, 3)
    job.timeline.kinds.fill(1)
    const leads = simulationOf(job, stock, 96)
    while (!leads.advance(job.timeline.total)) {
      /* worker chunks */
    }
    expect(leads.grid.volume()).toBeLessThan(48000)
  })
  it('large target jumps cover all intervening moves and backward seeks replay deterministically', () => {
    const jumped = finish(),
      reference = finish('FlatEndmill', 0.37)
    while (!jumped.advance(jumped.job.timeline.total * 0.99)) {
      // Each call advances the simulation; repeat until it reports the target reached.
    }
    expect(jumped.restoredFrom).toBeGreaterThan(0)
    expect(jumped.grid.volume()).toBeCloseTo(finish('FlatEndmill', 0.99).grid.volume(), 2)
    while (!jumped.advance(jumped.job.timeline.total * 0.37)) {
      /* restore checkpoint */
    }
    expect(jumped.grid.volume()).toBeCloseTo(reference.grid.volume(), 2)
    expect(jumped.advance(0)).toBe(true)
    expect(jumped.grid.volume()).toBeCloseTo(jumped.initialVolume, 3)
    while (!jumped.advance(jumped.job.timeline.total)) {
      /* replay after reset */
    }
    expect(jumped.grid.volume()).toBeCloseTo(finish().grid.volume(), 2)
  })
  it('aligns a tipped cutter with the setup axis, without using stickout as cutting length', () => {
    const stock = boxMesh(),
      job = pocketJob()
    job.tool.diameter = 4
    job.tool.fluteLength = 5
    job.tool.stickout = 100
    job.direction = [0, -1, 0]
    job.timeline = {
      moves: new Float32Array([30, 40, 10, 30, 40, 10]),
      kinds: new Uint8Array([0]),
      ends: new Float64Array([1]),
      total: 1,
    }
    const correct = simulationOf(job, stock, 96)
    correct.advance(1)
    const removed = correct.initialVolume - correct.grid.volume()
    expect(removed).toBeGreaterThan(45)
    expect(removed).toBeLessThan(80)
    job.direction = [0, 1, 0]
    const reversed = simulationOf(job, stock, 96)
    reversed.advance(1)
    expect(reversed.grid.volume()).toBeCloseTo(reversed.initialVolume, 3)
  })
  it('splits beyond eight inline intervals without discarding material', () => {
    const grid = new DexelGrid(boxMesh(), [0, 0, 1], 96),
      scratch = new Float32Array(16)
    grid.state.counts[0] = 8
    grid.state.depths.set([0, 3, 4, 7, 8, 11, 12, 15, 16, 19, 20, 23, 24, 27, 28, 31], 0)
    grid.subtract(0, 1, 2, scratch)
    expect(grid.state.counts[0]).toBe(9)
    expect(grid.state.overflow.has(0)).toBe(true)
    expect(
      Array.from({ length: 18 }, (_, i) => intervalDepth(grid.state, 0, Math.floor(i / 2), i % 2)),
    ).toEqual([0, 1, 2, 3, 4, 7, 8, 11, 12, 15, 16, 19, 20, 23, 24, 27, 28, 31])
  })
  it('builds bounded, finite, outward-facing exposed geometry with worker normals', () => {
    const grid = new DexelGrid(boxMesh(), [0, 0, 1], 96),
      mesh = gridSurface(grid)
    expect(mesh.positions.every(Number.isFinite)).toBe(true)
    expect(mesh.normals.length).toBe(mesh.positions.length)
    let volume = 0
    for (let i = 0; i < mesh.indices.length; i += 3) {
      const a = mesh.indices[i]! * 3,
        b = mesh.indices[i + 1]! * 3,
        c = mesh.indices[i + 2]! * 3,
        p = mesh.positions
      volume +=
        (p[a]! * (p[b + 1]! * p[c + 2]! - p[b + 2]! * p[c + 1]!) +
          p[a + 1]! * (p[b + 2]! * p[c]! - p[b]! * p[c + 2]!) +
          p[a + 2]! * (p[b]! * p[c + 1]! - p[b + 1]! * p[c]!)) /
        6
    }
    expect(volume).toBeCloseTo(48000, 1)
    expect(mesh.indices.length / 3).toBeLessThan(200000)
  })
  it('fails closed for invalid resolution and malformed stock', () => {
    expect(() => new DexelGrid(boxMesh(), [0, 0, 1], 1024)).toThrow(
      'Dexel quality must be 48–256 cells',
    )
    const invalid: TriangleMesh = {
      positions: new Float32Array([0, 0, 0]),
      indices: new Uint32Array([0, 0, 0]),
    }
    expect(() => validateClosedStock(invalid)).toThrow('Degenerate stock edge')
  })
})
