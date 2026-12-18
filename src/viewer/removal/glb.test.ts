import { describe, expect, it, vi } from 'vitest'
import { stockTriangles, stockTrianglesAsync } from './glb'
import { REMOVAL_LIMITS as LIMITS } from './limits'
import { RemovalBudgetError } from './errors'

const encodeGLB = (document: object, binary: Uint8Array) => {
  const json = new TextEncoder().encode(JSON.stringify(document))
  const padded = Math.ceil(json.length / 4) * 4
  const bytes = new ArrayBuffer(12 + 8 + padded + 8 + binary.byteLength)
  const view = new DataView(bytes)
  view.setUint32(0, 0x46546c67, true)
  view.setUint32(4, 2, true)
  view.setUint32(8, bytes.byteLength, true)
  view.setUint32(12, padded, true)
  view.setUint32(16, 0x4e4f534a, true)
  new Uint8Array(bytes, 20, padded).fill(32)
  new Uint8Array(bytes, 20, json.length).set(json)
  view.setUint32(20 + padded, binary.byteLength, true)
  view.setUint32(24 + padded, 0x004e4942, true)
  new Uint8Array(bytes, 28 + padded).set(binary)
  return bytes
}

/** A one-triangle stock, its JSON changed by `edit`: for the documents a reader must refuse. */
const editedFixture = (edit: (document: Record<string, unknown>) => object) => {
  const positions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0])
  return encodeGLB(
    edit({
      asset: { version: '2.0' },
      buffers: [{ byteLength: positions.byteLength }],
      bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: positions.byteLength }],
      accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
      nodes: [{ mesh: 0 }],
      scenes: [{ nodes: [0] }],
      scene: 0,
    }),
    new Uint8Array(positions.buffer),
  )
}

const fixture = (translation = [0, 0, 0], scale = [1, 1, 1], triangles = 1) => {
  const positions = new Float32Array(triangles * 9)
  for (let i = 0; i < positions.length; i += 9) {
    positions.set([0, 0, 0, 1, 0, 0, 0, 1, 0], i)
  }
  return encodeGLB(
    {
      asset: { version: '2.0' },
      buffers: [{ byteLength: positions.byteLength }],
      bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: positions.byteLength }],
      accessors: [{ bufferView: 0, componentType: 5126, count: triangles * 3, type: 'VEC3' }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
      nodes: [
        { translation, children: [1] },
        { mesh: 0, scale },
      ],
      scenes: [{ nodes: [0] }],
      scene: 0,
    },
    new Uint8Array(positions.buffer),
  )
}

const indexedFixture = (triangles: number, accessor: object = {}, copies = 1) => {
  const positions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
    indices = new Uint32Array(triangles * 3),
    binary = new Uint8Array(positions.byteLength + indices.byteLength)
  for (let i = 0; i < indices.length; i++) {
    indices[i] = i % 3
  }
  binary.set(new Uint8Array(positions.buffer))
  binary.set(new Uint8Array(indices.buffer), positions.byteLength)
  return encodeGLB(
    {
      asset: { version: '2.0' },
      buffers: [{ byteLength: binary.byteLength }],
      bufferViews: [
        { buffer: 0, byteOffset: 0, byteLength: positions.byteLength },
        { buffer: 0, byteOffset: positions.byteLength, byteLength: indices.byteLength },
      ],
      accessors: [
        { bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' },
        { bufferView: 1, componentType: 5125, count: indices.length, type: 'SCALAR', ...accessor },
      ],
      meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }],
      nodes: Array.from({ length: copies }, () => ({ mesh: 0 })),
      scenes: [{ nodes: Array.from({ length: copies }, (_, i) => i) }],
    },
    binary,
  )
}

describe('stock-only GLB extraction', () => {
  it('applies nested transforms exactly once and creates indices for unindexed triangles', () => {
    const mesh = stockTriangles(fixture([5, 6, 7], [2, 2, 2]))
    expect(Array.from(mesh.positions)).toEqual([5, 6, 7, 7, 6, 7, 5, 8, 7])
    expect(Array.from(mesh.indices)).toEqual([0, 1, 2])
  })
  it('reverses winding for reflected mesh transforms', () => {
    expect(Array.from(stockTriangles(fixture([0, 0, 0], [-1, 1, 1])).indices)).toEqual([0, 2, 1])
  })
  it('rejects truncated chunks and degenerate transforms', () => {
    expect(() => stockTriangles(fixture().slice(0, 30))).toThrow('Expected a valid GLB 2.0 file.')
    expect(() => stockTriangles(fixture([0, 0, 0], [0, 1, 1]))).toThrow('Invalid stock transform.')
  })
  it('decodes supported stock above the former 16 MiB and 250,000-triangle limits cooperatively', async () => {
    const bytes = fixture([0, 0, 0], [1, 1, 1], 470_000),
      yieldWork = vi.fn(async () => {})
    expect(bytes.byteLength).toBeGreaterThan(16 * 1024 ** 2)
    const mesh = await stockTrianglesAsync(bytes, yieldWork)
    expect(mesh.indices.length / 3).toBe(470_000)
    expect(mesh.positions.byteLength + mesh.indices.byteLength).toBeGreaterThan(16 * 1024 ** 2)
    expect(Array.from(mesh.positions.subarray(-9))).toEqual([0, 0, 0, 1, 0, 0, 0, 1, 0])
    expect(Array.from(mesh.indices.subarray(-3))).toEqual([1_409_997, 1_409_998, 1_409_999])
    expect(yieldWork).toHaveBeenCalled()
  })
  it('accepts the triangle cap exactly and reports excessive element counts as size failures', () => {
    expect(stockTriangles(indexedFixture(LIMITS.triangles)).indices.length / 3).toBe(1_250_000)
    expect(() => stockTriangles(indexedFixture(1, { count: LIMITS.triangles * 3 + 1 }))).toThrow(
      'Stock accessor exceeds the 3750000 element removal limit.',
    )
  })
  it('enforces the triangle cap across instantiated meshes, not just individual accessors', () => {
    expect(() => stockTriangles(indexedFixture(625_001, {}, 2))).toThrow(
      'Stock exceeds the 1250000 triangle removal limit.',
    )
  })
  it('distinguishes missing, oversized-file and oversized-decoded-stock errors', () => {
    expect(() => stockTriangles(new ArrayBuffer(0))).toThrow('Stock GLB is missing or truncated.')
    expect(() => stockTriangles(new ArrayBuffer(LIMITS.inputBytes + 1))).toThrow(
      'Stock GLB exceeds the 40 MiB removal limit.',
    )
    const triangles = Math.floor(LIMITS.inputBytes / 48) + 1
    expect(() => stockTriangles(fixture([0, 0, 0], [1, 1, 1], triangles))).toThrow(
      'Decoded stock exceeds the 40 MiB removal limit.',
    )
  })
  it('still refuses decode beyond spare shared room', async () => {
    await expect(stockTrianglesAsync(fixture(), async () => {}, 0)).rejects.toBeInstanceOf(
      RemovalBudgetError,
    )
  })
  it.each([-1, 1.5])(
    'rejects malformed accessor count %s independently of its size cap',
    (count) => {
      expect(() => stockTriangles(indexedFixture(1, { count }))).toThrow('Invalid accessor count.')
    },
  )
  it('reads the edited fixture untouched, so each refusal below is its edit’s', () => {
    expect(Array.from(stockTriangles(editedFixture((document) => document)).indices)).toEqual([
      0, 1, 2,
    ])
  })
  it('refuses a node naming a mesh the document lacks', () => {
    expect(() =>
      stockTriangles(editedFixture((document) => ({ ...document, nodes: [{ mesh: 5 }] }))),
    ).toThrow('Invalid stock mesh reference.')
  })
  it('refuses a document whose scene is not among its scenes', () => {
    expect(() => stockTriangles(editedFixture((document) => ({ ...document, scene: 3 })))).toThrow(
      'Stock GLB has no scene to read.',
    )
  })
  it.each(['meshes', 'nodes', 'scenes', 'accessors'])(
    'refuses a document with no %s, naming what it lacks',
    (key) => {
      expect(() => stockTriangles(editedFixture(({ [key]: _, ...document }) => document))).toThrow(
        'Stock GLB JSON lacks its buffers, views, accessors, meshes, nodes or scenes.',
      )
    },
  )
  it('keeps genuinely unsupported and out-of-bounds accessors rejected', () => {
    expect(() => stockTriangles(indexedFixture(1, { sparse: {} }))).toThrow('Unsupported accessor.')
    expect(() => stockTriangles(indexedFixture(1, { componentType: 5126 }))).toThrow(
      'Unsupported accessor component type.',
    )
    expect(() => stockTriangles(indexedFixture(1, { count: 6 }))).toThrow(
      'Accessor outside buffer bounds.',
    )
    expect(() => stockTriangles(indexedFixture(1, { count: 2 }))).toThrow(
      'Invalid stock primitive indices.',
    )
  })
})
