import { describe, expect, it } from 'vitest'
import { TiledSurfaceGeometry } from './tiled-geometry'
import type { SurfaceMesh } from './surface'
import type { TileSurface } from './anchored'
import type { BufferAttribute } from 'three'

const mesh = (x: number, quads: number): SurfaceMesh => {
  const positions = new Float32Array(quads * 12),
    normals = new Float32Array(quads * 12),
    indices = new Uint32Array(quads * 6)
  for (let q = 0; q < quads; q++) {
    positions.set([x, q, 0, x + 0.5, q, 0, x + 0.5, q + 0.5, 0, x, q + 0.5, 0], q * 12)
    normals.set([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1], q * 12)
    const v = q * 4
    // Retain the supplied triangle winding/index order, not just a presumed quad pattern.
    indices.set([v + 2, v + 1, v, v + 3, v + 2, v], q * 6)
  }
  return { positions, normals, indices }
}
const triangles = (
  positions: ArrayLike<number>,
  normals: ArrayLike<number>,
  indices: ArrayLike<number>,
  count = indices.length,
) => {
  const result: Array<string> = []
  for (let i = 0; i < count; i += 3) {
    if (indices[i] === indices[i + 1] || indices[i + 1] === indices[i + 2]) {
      continue
    }
    const triangle: Array<number> = []
    for (let corner = 0; corner < 3; corner++) {
      const at = indices[i + corner]! * 3
      triangle.push(
        positions[at]!,
        positions[at + 1]!,
        positions[at + 2]!,
        normals[at]!,
        normals[at + 1]!,
        normals[at + 2]!,
      )
    }
    result.push(JSON.stringify(triangle))
  }
  return result.sort()
}
const contents = (surface: TiledSurfaceGeometry) => {
  const geometry = surface.geometry
  return triangles(
    geometry.getAttribute('position').array,
    geometry.getAttribute('normal').array,
    geometry.index!.array,
    geometry.drawRange.count,
  )
}
describe('one-draw-call dirty tile geometry', () => {
  it('does not move or upload preceding indices when a late tile shrinks', () => {
    const surface = new TiledSurfaceGeometry(1000)
    surface.update(
      Array.from({ length: 100 }, (_, i) => ({ id: String(i), mesh: mesh(i, 10) })),
      true,
    )
    const index = surface.geometry.index!,
      prefix = index.array.slice(0, 990 * 6)
    index.clearUpdateRanges()
    surface.update([{ id: '99', mesh: mesh(99, 9) }], false)
    expect(index.array.slice(0, 990 * 6)).toEqual(prefix)
    expect(index.updateRanges).toEqual([])
    surface.dispose()
  })
  it('preserves winding through mixed growth/shrink batches and hidden accumulated uploads', () => {
    const surface = new TiledSurfaceGeometry(96),
      reference = new Map<string, SurfaceMesh>()
    let seed = 9123
    const random = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
      return seed
    }
    for (let turn = 0; turn < 250; turn++) {
      const tiles: Array<TileSurface> = [],
        ids = new Set<string>(),
        reset = turn % 73 === 0
      if (reset) {
        reference.clear()
      }
      for (let i = 0; i < 5; i++) {
        const id = String(random() % 12)
        if (!ids.has(id)) {
          ids.add(id)
          const next = mesh(Number(id), random() % 8)
          tiles.push({ id, mesh: next })
          reference.set(id, next)
        }
      }
      surface.update(tiles, reset)
      expect(contents(surface)).toEqual(
        Array.from(reference.values())
          .flatMap((m) => triangles(m.positions, m.normals, m.indices))
          .sort(),
      )
    }
    surface.dispose()
  })
  it('retains hot-tail locality across repeated size-changing edits', () => {
    const surface = new TiledSurfaceGeometry(1000)
    surface.update(
      Array.from({ length: 100 }, (_, i) => ({ id: String(i), mesh: mesh(i, 10) })),
      true,
    )
    surface.update([{ id: '0', mesh: mesh(0, 9) }], false)
    const index = surface.geometry.index!
    index.clearUpdateRanges()
    surface.update([{ id: '0', mesh: mesh(0, 8) }], false)
    expect(index.updateRanges).toEqual([])
    surface.dispose()
  })
  it('uploads changed winding even when the tile keeps its size and vertex slot', () => {
    const surface = new TiledSurfaceGeometry(4),
      initial = mesh(0, 4)
    surface.update([{ id: 'a', mesh: initial }], true)
    const index = surface.geometry.index!
    index.clearUpdateRanges()
    const next = mesh(1, 4)
    next.indices.set([0, 1, 2], 6)
    surface.update([{ id: 'a', mesh: next }], false)
    expect(index.updateRanges).toEqual([{ start: 6, count: 3 }])
    expect(contents(surface)).toEqual(triangles(next.positions, next.normals, next.indices))
    surface.dispose()
  })
  it('skips identical normals but uploads changed values and signed-zero bits exactly', () => {
    const surface = new TiledSurfaceGeometry(4),
      initial = mesh(0, 4)
    initial.normals[0] = -0
    surface.update([{ id: 'a', mesh: initial }], true)
    const normal = surface.geometry.getAttribute('normal') as BufferAttribute
    normal.clearUpdateRanges()
    surface.update([{ id: 'a', mesh: initial }], false)
    expect(normal.updateRanges).toEqual([])
    const next = mesh(1, 4)
    surface.update([{ id: 'a', mesh: next }], false)
    expect(normal.updateRanges).toEqual([{ start: 0, count: 1 }])
    expect(Object.is(normal.array[0], 0)).toBe(true)
    normal.clearUpdateRanges()
    next.normals[47] = 0.5
    surface.update([{ id: 'a', mesh: next }], false)
    expect(normal.updateRanges).toEqual([{ start: 47, count: 1 }])
    expect(normal.array).toEqual(next.normals)
    surface.dispose()
  })
  it('coalesces many dirty ranges without promoting a partial edit to a full-capacity upload', () => {
    const surface = new TiledSurfaceGeometry(1000)
    surface.update(
      Array.from({ length: 150 }, (_, i) => ({ id: String(i), mesh: mesh(i, 1) })),
      true,
    )
    const position = surface.geometry.getAttribute('position') as BufferAttribute
    expect(position.updateRanges).toEqual([{ start: 0, count: 150 * 12 }])
    position.clearUpdateRanges()
    surface.update(
      Array.from({ length: 70 }, (_, i) => ({ id: String(i * 2), mesh: mesh(-i, 1) })),
      false,
    )
    expect(position.updateRanges).toHaveLength(64)
    expect(position.updateRanges.reduce((sum, range) => sum + range.count, 0)).toBeLessThan(
      150 * 12,
    )
    for (let i = 0; i < 70; i++) {
      expect(
        position.updateRanges.some(
          (range) => range.start <= i * 24 && range.start + range.count >= i * 24 + 12,
        ),
      ).toBe(true)
    }
    surface.dispose()
  })
  it('keeps unrelated vertex slots stable while shrinking and packs only the live index range', () => {
    const surface = new TiledSurfaceGeometry(64)
    surface.update(
      [
        { id: 'a', mesh: mesh(0, 20) },
        { id: 'b', mesh: mesh(1, 20) },
        { id: 'c', mesh: mesh(2, 20) },
      ],
      true,
    )
    const position = surface.geometry.getAttribute('position') as BufferAttribute
    const b = position.array.slice(20 * 12, 40 * 12),
      c = position.array.slice(40 * 12, 60 * 12)
    position.clearUpdateRanges()
    surface.update([{ id: 'a', mesh: mesh(3, 1) }], false)
    expect(position.array.slice(20 * 12, 40 * 12)).toEqual(b)
    expect(position.array.slice(40 * 12, 60 * 12)).toEqual(c)
    expect(position.updateRanges).toEqual([{ start: 0, count: 12 }])
    expect(surface.geometry.drawRange.count).toBe(41 * 6)
    expect(contents(surface)).toEqual(
      [mesh(3, 1), mesh(1, 20), mesh(2, 20)]
        .flatMap((m) => triangles(m.positions, m.normals, m.indices))
        .sort(),
    )
    surface.dispose()
  })
  it('preserves every triangle through fragmentation, in-place compaction, resets and repeated scrubbing', () => {
    const surface = new TiledSurfaceGeometry(64),
      reference = new Map<string, SurfaceMesh>()
    const geometry = surface.geometry,
      positions = geometry.getAttribute('position').array
    for (let i = 0; i < 80; i++) {
      const id = `tile-${i % 8}`,
        next = mesh(i % 8, (i * 7) % 9),
        reset = i % 31 === 0
      if (reset) {
        reference.clear()
      }
      reference.set(id, next)
      surface.update([{ id, mesh: next }], reset)
      expect(contents(surface)).toEqual(
        Array.from(reference.values())
          .flatMap((m) => triangles(m.positions, m.normals, m.indices))
          .sort(),
      )
      expect(surface.geometry).toBe(geometry)
      expect(geometry.getAttribute('position').array).toBe(positions)
      expect(
        (geometry.getAttribute('position') as BufferAttribute).updateRanges.length,
      ).toBeLessThanOrEqual(64)
      expect(
        (geometry.getAttribute('normal') as BufferAttribute).updateRanges.length,
      ).toBeLessThanOrEqual(64)
      expect(geometry.index!.updateRanges.length).toBeLessThanOrEqual(64)
    }
    surface.update([], true)
    expect(surface.hasMaterial).toBe(false)
    expect(surface.geometry.drawRange.count).toBe(0)
    surface.dispose()
  })
  it('uploads only dirty attribute ranges, without retaining another copy of tile buffers', () => {
    const surface = new TiledSurfaceGeometry(64)
    const initial: Array<TileSurface> = [
      { id: 'a', mesh: mesh(0, 4) },
      { id: 'b', mesh: mesh(1, 4) },
    ]
    surface.update(initial, true)
    const geometry = surface.geometry,
      position = geometry.getAttribute('position') as BufferAttribute,
      normal = geometry.getAttribute('normal') as BufferAttribute,
      index = geometry.index!
    position.clearUpdateRanges()
    normal.clearUpdateRanges()
    index.clearUpdateRanges()
    surface.update([{ id: 'a', mesh: mesh(2, 4) }], false)
    expect(position.updateRanges).toEqual([{ start: 0, count: 48 }])
    expect(normal.updateRanges).toEqual([])
    expect(position.array.byteLength + normal.array.byteLength + index.array.byteLength).toBe(
      64 * 120,
    )
    expect(contents(surface)).toEqual(
      [
        ...triangles(mesh(2, 4).positions, mesh(2, 4).normals, mesh(2, 4).indices),
        ...triangles(
          initial[1]!.mesh.positions,
          initial[1]!.mesh.normals,
          initial[1]!.mesh.indices,
        ),
      ].sort(),
    )
    surface.dispose()
  })
  it('releases all changed tiles before growth and rejects invalid/oversized replies atomically', () => {
    const surface = new TiledSurfaceGeometry(4)
    surface.update(
      [
        { id: 'a', mesh: mesh(0, 1) },
        { id: 'b', mesh: mesh(1, 3) },
      ],
      true,
    )
    surface.update(
      [
        { id: 'a', mesh: mesh(0, 4) },
        { id: 'b', mesh: mesh(1, 0) },
      ],
      false,
    )
    const expected = contents(surface)
    expect(() => surface.update([{ id: 'c', mesh: mesh(2, 1) }], false)).toThrow('shared capacity')
    expect(contents(surface)).toEqual(expected)
    expect(() =>
      surface.update(
        [
          { id: 'a', mesh: mesh(0, 1) },
          { id: 'a', mesh: mesh(0, 1) },
        ],
        true,
      ),
    ).toThrow('Invalid removal tile')
    expect(contents(surface)).toEqual(expected)
    surface.dispose()
  })
})
