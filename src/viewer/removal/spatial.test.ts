import { describe, expect, it } from 'vitest'
import { INDEX_BYTES, indexFaces, indexFacesAsync, tileOf, type TileLayout } from './spatial'
import type { ProjectedStock } from './dexels'
import type { TriangleMesh } from './input'

const stock = (coordinates: Array<number>) => {
  const projected: ProjectedStock = {
    positions: Float64Array.from(coordinates),
    minU: 0,
    minV: 0,
    maxU: 0,
    maxV: 0,
    minDepth: 0,
  }
  const mesh: TriangleMesh = {
    positions: Float32Array.from(coordinates),
    indices: Uint32Array.from({ length: coordinates.length / 3 }, (_, i) => i),
  }
  return { mesh, projected }
}

// Small, tile-centric membership oracle, independent of the production face-centric CSR traversal.
const expected = (
  mesh: TriangleMesh,
  projected: ProjectedStock,
  keys: Set<string>,
  layout: TileLayout,
) => {
  const lists = new Map<string, Uint32Array>()
  let bytes = keys.size * 128
  for (const key of keys) {
    const [x, y] = tileOf(key),
      faces: Array<number> = [],
      p = projected.positions
    for (let face = 0; face < mesh.indices.length; face += 3) {
      const a = mesh.indices[face]! * 3,
        b = mesh.indices[face + 1]! * 3,
        c = mesh.indices[face + 2]! * 3
      if (
        x >= Math.max(0, Math.floor((Math.min(p[a]!, p[b]!, p[c]!) - layout.lowU) / layout.size)) &&
        x <=
          Math.min(
            layout.columns - 1,
            Math.floor((Math.max(p[a]!, p[b]!, p[c]!) - layout.lowU) / layout.size),
          ) &&
        y >=
          Math.max(
            0,
            Math.floor((Math.min(p[a + 1]!, p[b + 1]!, p[c + 1]!) - layout.lowV) / layout.size),
          ) &&
        y <=
          Math.min(
            layout.rows - 1,
            Math.floor((Math.max(p[a + 1]!, p[b + 1]!, p[c + 1]!) - layout.lowV) / layout.size),
          )
      ) {
        faces.push(face)
        bytes += 4
      }
    }
    lists.set(key, Uint32Array.from(faces))
  }
  return { lists, bytes }
}

describe('bounded face spatial indexing', () => {
  it.each([0.05, 0.1, 0.2, 0.4, 0.8])(
    'preserves exact membership and source order at pitch %s',
    async (pitch) => {
      const layout = { lowU: -13.7, lowV: 8.3, size: pitch * 32, columns: 16, rows: 12 },
        keys = new Set(['7,8', '2,1', '15,11', '3,1', '0,0']),
        coordinates: Array<number> = []
      let seed = 91
      for (let face = 0; face < 80; face++) {
        for (let vertex = 0; vertex < 3; vertex++) {
          seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
          const x = (seed % 23) - 3
          seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
          const y = (seed % 19) - 3
          coordinates.push(layout.lowU + x * layout.size, layout.lowV + y * layout.size, vertex)
        }
      }
      const { mesh, projected } = stock(coordinates),
        original = projected.positions.slice(),
        reference = expected(mesh, projected, keys, layout)
      expect(indexFaces(mesh, projected, keys, layout, INDEX_BYTES)).toEqual(reference)
      expect(
        await indexFacesAsync([mesh, projected, keys, layout, INDEX_BYTES], async () => {}),
      ).toEqual(reference)
      expect(projected.positions).toEqual(original)
    },
  )
  it('preserves rounded tile-boundary membership, including immediately adjacent doubles', () => {
    const coordinates: Array<number> = []
    for (const x of [1 - Number.EPSILON, 1, 1 + Number.EPSILON, -Number.EPSILON, 4]) {
      coordinates.push(x, 1, 0, x, 1, 1, x, 1, 2)
    }
    const { mesh, projected } = stock(coordinates),
      keys = new Set(['3,1', '1,1', '0,1', '2,1']),
      layout = { lowU: 0, lowV: 0, size: 1, columns: 4, rows: 4 }
    expect(indexFaces(mesh, projected, keys, layout, INDEX_BYTES)).toEqual(
      expected(mesh, projected, keys, layout),
    )
  })
  it('keeps the exact byte boundary and one contiguous membership allocation', () => {
    const { mesh, projected } = stock([0, 0, 0, 3, 0, 0, 0, 3, 0]),
      keys = new Set(['0,0', '2,2', '1,1']),
      layout = { lowU: 0, lowV: 0, size: 1, columns: 4, rows: 4 },
      reference = expected(mesh, projected, keys, layout),
      result = indexFaces(mesh, projected, keys, layout, reference.bytes)
    expect(result).toEqual(reference)
    expect(new Set(Array.from(result.lists.values(), (list) => list.buffer)).size).toBe(1)
    expect(() => indexFaces(mesh, projected, keys, layout, reference.bytes - 1)).toThrow(
      'spatial index',
    )
  })
  it('handles empty candidates and triangles completely outside sparse candidates', () => {
    const { mesh, projected } = stock([0, 0, 0, 1, 0, 0, 0, 1, 0]),
      layout = { lowU: 0, lowV: 0, size: 1, columns: 1000000, rows: 1000000 }
    for (const keys of [new Set<string>(), new Set(['999999,999999'])]) {
      expect(indexFaces(mesh, projected, keys, layout, INDEX_BYTES)).toEqual(
        expected(mesh, projected, keys, layout),
      )
    }
  })
  it('can cancel inside a single wide triangle without changing source buffers', async () => {
    const { mesh, projected } = stock([0, 0, 0, 32, 0, 0, 0, 32, 0]),
      layout = { lowU: 0, lowV: 0, size: 1, columns: 32, rows: 32 },
      keys = new Set(Array.from({ length: 1024 }, (_, i) => `${i % 32},${Math.floor(i / 32)}`)),
      original = projected.positions.slice(),
      cancelled = new Error('Cancelled')
    let turns = 0
    const yieldWork = Object.assign(
      async () => {
        if (++turns === 2) {
          throw cancelled
        }
      },
      { exhausted: () => true },
    )
    await expect(
      indexFacesAsync([mesh, projected, keys, layout, INDEX_BYTES], yieldWork),
    ).rejects.toBe(cancelled)
    expect(projected.positions).toEqual(original)
  })
})
