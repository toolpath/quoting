import { describe, expect, it } from 'vitest'
import { glbBounds, stlBounds } from './mesh-bounds'

const HEADER_BYTES = 80
const COUNT_BYTES = 4
const TRIANGLE_BYTES = 50

/** A binary STL holding one triangle per vertex triple given. */
const stl = (triangles: Array<Array<[number, number, number]>>): ArrayBuffer => {
  const buffer = new ArrayBuffer(HEADER_BYTES + COUNT_BYTES + triangles.length * TRIANGLE_BYTES)
  const view = new DataView(buffer)
  view.setUint32(HEADER_BYTES, triangles.length, true)
  triangles.forEach((vertices, index) => {
    // Past the 12-byte normal, which the bounds do not care about.
    const at = HEADER_BYTES + COUNT_BYTES + index * TRIANGLE_BYTES + 12
    vertices.forEach(([x, y, z], vertex) => {
      view.setFloat32(at + vertex * 12, x, true)
      view.setFloat32(at + vertex * 12 + 4, y, true)
      view.setFloat32(at + vertex * 12 + 8, z, true)
    })
  })
  return buffer
}

describe('stlBounds', () => {
  it('measures the extents of a mesh', () => {
    const bounds = stlBounds(
      stl([
        [
          [0, 0, 0],
          [10, 0, 0],
          [0, 4, 0],
        ],
        [
          [0, 0, 2],
          [10, 4, 2],
          [5, 2, 2],
        ],
      ]),
    )
    expect(bounds).toEqual({ x: 10, y: 4, z: 2 })
  })

  it('measures from the extremes rather than from the origin', () => {
    const bounds = stlBounds(
      stl([
        [
          [-5, 100, 3],
          [-1, 104, 3],
          [-3, 102, 3],
        ],
      ]),
    )
    // A part sitting away from the origin is as big as it is, not as far away as it is.
    expect(bounds).toEqual({ x: 4, y: 4, z: 0 })
  })

  it('skips degenerate vertices rather than reporting an infinite part', () => {
    const buffer = stl([
      [
        [0, 0, 0],
        [6, 3, 1],
        [3, 1, 0],
      ],
    ])
    new DataView(buffer).setFloat32(HEADER_BYTES + COUNT_BYTES + 12, Number.NaN, true)
    // The spoiled vertex is dropped, so the part measures across the two that are left.
    expect(stlBounds(buffer)).toEqual({ x: 3, y: 2, z: 1 })
  })

  it('is null for a mesh with no triangles', () => {
    expect(stlBounds(stl([]))).toBeNull()
  })

  it('is null for a file too short for the triangles it claims', () => {
    const buffer = stl([
      [
        [0, 0, 0],
        [1, 1, 1],
        [2, 2, 2],
      ],
    ])
    new DataView(buffer).setUint32(HEADER_BYTES, 5000, true)
    expect(stlBounds(buffer)).toBeNull()
  })

  it('is null for an ASCII STL, whose triangle count is text', () => {
    const ascii = new TextEncoder().encode(
      `solid part\n${'facet normal 0 0 1\nouter loop\nvertex 0 0 0\nendloop\nendfacet\n'.repeat(4)}endsolid part\n`,
    )
    expect(stlBounds(ascii.buffer)).toBeNull()
  })

  it('is null for a file too short to hold a count', () => {
    expect(stlBounds(new ArrayBuffer(8))).toBeNull()
  })
})

/**
 * A GLB carrying one JSON chunk: header, chunk length, chunk type, then the document.
 *
 * Built by hand rather than fetched, because what is being tested is the byte layout — a fixture
 * produced by the same assumptions would agree with them whether or not they were right.
 */
const glb = (document: unknown, { magic = 0x46546c67, type = 0x4e4f534a } = {}): ArrayBuffer => {
  const json = new TextEncoder().encode(JSON.stringify(document))
  const buffer = new ArrayBuffer(12 + 8 + json.length)
  const view = new DataView(buffer)
  view.setUint32(0, magic, true)
  view.setUint32(4, 2, true)
  view.setUint32(8, buffer.byteLength, true)
  view.setUint32(12, json.length, true)
  view.setUint32(16, type, true)
  new Uint8Array(buffer).set(json, 20)
  return buffer
}

const positions = (min: Array<number>, max: Array<number>) => ({
  meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
  accessors: [{ min, max }],
})

describe('glbBounds', () => {
  it('reads the bounding box the file states about itself', () => {
    // glTF requires a POSITION accessor to carry its own min and max, so the binary chunk — which
    // is nearly all of a real mesh — never has to be looked at.
    expect(glbBounds(glb(positions([-10, -20, -5], [30, 20, 15])))).toEqual({ x: 40, y: 40, z: 20 })
  })

  it('measures across every primitive in the file', () => {
    expect(
      glbBounds(
        glb({
          meshes: [
            { primitives: [{ attributes: { POSITION: 0 } }, { attributes: { POSITION: 1 } }] },
          ],
          accessors: [
            { min: [0, 0, 0], max: [10, 1, 1] },
            { min: [-5, 0, 0], max: [1, 4, 1] },
          ],
        }),
      ),
    ).toEqual({ x: 15, y: 4, z: 1 })
  })

  it('is null for a file that is not a GLB', () => {
    expect(glbBounds(glb(positions([0, 0, 0], [1, 1, 1]), { magic: 0x12345678 }))).toBeNull()
  })

  it('is null when the first chunk is not the JSON', () => {
    expect(glbBounds(glb(positions([0, 0, 0], [1, 1, 1]), { type: 0x004e4942 }))).toBeNull()
  })

  it('is null for a document that states no positions', () => {
    expect(glbBounds(glb({ meshes: [], accessors: [] }))).toBeNull()
    expect(glbBounds(glb({ meshes: [{ primitives: [{ attributes: {} }] }] }))).toBeNull()
  })

  it('is null for an accessor missing its bounds, rather than measuring nothing', () => {
    expect(
      glbBounds(glb({ ...positions([0, 0, 0], [1, 1, 1]), accessors: [{ min: [0, 0, 0] }] })),
    ).toBeNull()
  })

  it('is null for a truncated file', () => {
    expect(glbBounds(new ArrayBuffer(8))).toBeNull()
  })
})
