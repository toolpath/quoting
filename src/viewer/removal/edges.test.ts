import { createHash } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import { BoxGeometry, EdgesGeometry } from 'three'
import { endpointEdges, endpointEdgesAsync } from './edges'
import type { TriangleMesh } from './input'
import { RemovalBudgetError } from './errors'

const hash = (values: Float32Array | Uint32Array) =>
  createHash('sha256')
    .update(new Uint8Array(values.buffer, values.byteOffset, values.byteLength))
    .digest('hex')

const boxes = (count: number): TriangleMesh => {
  const box = new BoxGeometry(10, 10, 10),
    template = box.getAttribute('position').array,
    faces = box.index!.array,
    positions = new Float32Array(template.length * count),
    indices = new Uint32Array(faces.length * count)
  for (let i = 0; i < count; i++) {
    for (let p = 0; p < template.length; p++) {
      positions[i * template.length + p] = template[p]! + (p % 3 === 0 ? i * 20 : 0)
    }
    for (let face = 0; face < faces.length; face++) {
      indices[i * faces.length + face] = faces[face]! + (i * template.length) / 3
    }
  }
  box.dispose()
  return { positions, indices }
}

describe('bounded authoritative outlines', () => {
  it('matches the legacy outline on a split-vertex closed box without face diagonals', () => {
    const box = new BoxGeometry(10, 10, 10),
      legacy = new EdgesGeometry(box, 15)
    const edges = endpointEdges({
      positions: box.getAttribute('position').array as Float32Array,
      indices: Uint32Array.from(box.index!.array),
    })
    expect(edges.length).toBe(legacy.getAttribute('position').array.length)
    expect(edges.length).toBe(12 * 6)
    box.dispose()
    legacy.dispose()
  })
  // Frozen from the comparison-sort implementation before optimizing, not a second runtime backend.
  it.each([
    [16, 'e234ae297582e7292d5a3bbec883d8672d4b953b0f3521d91d9202b75c95b334'],
    [10000, '1b432cb281cd7b5665a3ad2c97736c4e2877c0dc3fae44d590908e6361a0e714'],
  ] as const)(
    'preserves outline bytes for %i boxes, including keys beyond 32 bits',
    async (count, expected) => {
      const mesh = boxes(count),
        positions = hash(mesh.positions),
        indices = hash(mesh.indices)
      expect(hash(endpointEdges(mesh))).toBe(expected)
      expect(hash(await endpointEdgesAsync(mesh, async () => {}))).toBe(expected)
      expect(hash(mesh.positions)).toBe(positions)
      expect(hash(mesh.indices)).toBe(indices)
    },
  )
  it('keeps the first source face at equal keys on a three-face contact', async () => {
    // The first face is 10° from the other two, which are 20° apart. An unstable tie changes
    // whether the shared edge is emitted at the unchanged 15° threshold.
    const mesh = {
      positions: new Float32Array([
        0, 0, 0, 10, 0, 0, 0, 10, 0, 0, 10, 1.7632698, 0, 10, -1.7632698,
      ]),
      indices: new Uint32Array([0, 1, 2, 0, 1, 3, 0, 1, 4]),
    }
    const expected = '37c0de2daa77cd52111353c78f3bcfa1108199f6fb962921d09c02dd60b9870f'
    expect(hash(endpointEdges(mesh))).toBe(expected)
    expect(hash(await endpointEdgesAsync(mesh, async () => {}))).toBe(expected)
  })
  it('retains the comparison path when coordinate scratch cannot hold the edge order', async () => {
    const mesh = boxes(1)
    mesh.indices = Uint32Array.from(
      Array.from({ length: 5 }, () => Array.from(mesh.indices)).flat(),
    )
    expect(mesh.positions.byteLength * 2).toBeLessThan(mesh.indices.byteLength)
    const expected = 'a3ce0a8b740e1cfe4ab531546360bcdc145450373cddc7a7718a4406c7b7aeff'
    expect(hash(endpointEdges(mesh))).toBe(expected)
    expect(hash(await endpointEdgesAsync(mesh, async () => {}))).toBe(expected)
  })
  it('sorts ignored degenerate edges to the end with the Infinity sentinel', async () => {
    const mesh = boxes(1)
    mesh.indices = new Uint32Array([...mesh.indices, 0, 0, 1])
    const expected = 'a3ce0a8b740e1cfe4ab531546360bcdc145450373cddc7a7718a4406c7b7aeff'
    expect(hash(endpointEdges(mesh))).toBe(expected)
    expect(hash(await endpointEdgesAsync(mesh, async () => {}))).toBe(expected)
  })
  it('still enforces the existing outline capacity', () => {
    expect(() => endpointEdges(boxes(20834))).toThrow(RemovalBudgetError)
  })
  it('reuses vertex-order memory for large histograms and can cancel during numerical sorting', async () => {
    const mesh = boxes(10000),
      positions = hash(mesh.positions),
      indices = hash(mesh.indices),
      fill = Uint32Array.prototype.fill,
      cancelled = new Error('Preparation cancelled')
    let sorting = false,
      histogramBufferBytes = 0
    const spy = vi.spyOn(Uint32Array.prototype, 'fill').mockImplementation(function (
      this: Uint32Array,
      value: number,
      start?: number,
      end?: number,
    ) {
      if (this.length >= 65536) {
        sorting = true
        histogramBufferBytes = this.buffer.byteLength
      }
      return fill.call(this, value, start, end)
    })
    const yieldWork = Object.assign(
      async () => {
        if (sorting) {
          throw cancelled
        }
      },
      { exhausted: () => true },
    )
    try {
      await expect(endpointEdgesAsync(mesh, yieldWork)).rejects.toBe(cancelled)
      expect(histogramBufferBytes).toBe((mesh.positions.length / 3) * 4)
      expect(hash(mesh.positions)).toBe(positions)
      expect(hash(mesh.indices)).toBe(indices)
    } finally {
      spy.mockRestore()
    }
  })
  it('keeps ignored edges after integer keys beyond 32 bits with simultaneous digit histograms', async () => {
    const mesh = boxes(10000),
      expected = hash(endpointEdges(mesh))
    mesh.indices = new Uint32Array([...mesh.indices, 0, 0, 1])
    expect(hash(endpointEdges(mesh))).toBe(expected)
    expect(hash(await endpointEdgesAsync(mesh, async () => {}))).toBe(expected)
  })
  it('handles empty and entirely degenerate meshes without inventing outlines', async () => {
    const empty = { positions: new Float32Array(), indices: new Uint32Array() },
      degenerate = { positions: new Float32Array(9), indices: new Uint32Array([0, 1, 2]) }
    for (const mesh of [empty, degenerate]) {
      expect(endpointEdges(mesh)).toHaveLength(0)
      expect(await endpointEdgesAsync(mesh, async () => {})).toHaveLength(0)
    }
  })
})
