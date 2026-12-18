import { isObject } from '../../src/common/is-record'

/**
 * How big a part is, measured from the mesh its analysis produced.
 *
 * The Engine API reports no bounding box. The closest thing it offers is `directionZBounds`, which
 * gives extents only along the directions a part can be machined from — for many parts that leaves
 * out an axis entirely, so it cannot answer "how big is this". The mesh can, and the analysis has
 * already made one.
 */

/*
  Binary STL: an 80-byte header, a little-endian triangle count, then one 50-byte record per
  triangle — a 12-byte normal, three 12-byte vertices, and a 2-byte attribute word.
*/
const HEADER_BYTES = 80
const COUNT_BYTES = 4
const TRIANGLE_BYTES = 50
const NORMAL_BYTES = 12
const VERTEX_BYTES = 12
const VERTICES_PER_TRIANGLE = 3

export interface Dimensions {
  x: number
  y: number
  z: number
}

/**
 * The extents of a binary STL, in whatever units it was written in — millimetres, from this API.
 *
 * Null rather than a guess for anything that does not parse. The length check is also what rejects
 * an ASCII STL: its first four bytes past the header are text, so the count read there describes a
 * file far larger than the one in hand.
 */
export const stlBounds = (mesh: ArrayBuffer): Dimensions | null => {
  if (mesh.byteLength < HEADER_BYTES + COUNT_BYTES) {
    return null
  }
  const view = new DataView(mesh)
  const triangles = view.getUint32(HEADER_BYTES, true)
  if (triangles === 0) {
    return null
  }
  if (mesh.byteLength < HEADER_BYTES + COUNT_BYTES + triangles * TRIANGLE_BYTES) {
    return null
  }

  let minX = Infinity
  let minY = Infinity
  let minZ = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  let maxZ = -Infinity

  for (let triangle = 0; triangle < triangles; triangle += 1) {
    const vertices = HEADER_BYTES + COUNT_BYTES + triangle * TRIANGLE_BYTES + NORMAL_BYTES
    for (let vertex = 0; vertex < VERTICES_PER_TRIANGLE; vertex += 1) {
      const at = vertices + vertex * VERTEX_BYTES
      const x = view.getFloat32(at, true)
      const y = view.getFloat32(at + 4, true)
      const z = view.getFloat32(at + 8, true)
      // A mesh with a degenerate triangle in it is still a mesh; skipping the vertex measures the
      // rest of the part rather than reporting an infinite one.
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
        continue
      }
      minX = Math.min(minX, x)
      minY = Math.min(minY, y)
      minZ = Math.min(minZ, z)
      maxX = Math.max(maxX, x)
      maxY = Math.max(maxY, y)
      maxZ = Math.max(maxZ, z)
    }
  }

  if (!Number.isFinite(minX)) {
    return null
  }
  return { x: maxX - minX, y: maxY - minY, z: maxZ - minZ }
}

/*
  Binary glTF: a 12-byte header — the magic `glTF`, a version, the total length — then chunks, each
  a 4-byte length, a 4-byte type, and its data. The first is always the JSON.
*/
const GLB_MAGIC = 0x46546c67
const GLB_HEADER_BYTES = 12
const GLB_CHUNK_HEADER_BYTES = 8
const GLB_JSON_CHUNK = 0x4e4f534a

/**
 * The extents of a binary glTF, in whatever units it was written in — millimetres, from this API.
 *
 * Read out of the JSON chunk rather than off the vertices. glTF *requires* an accessor for a
 * POSITION attribute to carry its own `min` and `max`, so a GLB states its own bounding box in its
 * first few kilobytes: the binary chunk — which is nearly all of a multi-megabyte mesh — is never
 * looked at, let alone decoded.
 *
 * Node transforms are ignored, as they are for the STL this sits beside. A display mesh is one
 * body at the origin; a scene that scaled or rotated its meshes would measure them as authored.
 *
 * Null rather than a guess for anything that does not parse or states no positions.
 */
export const glbBounds = (mesh: ArrayBuffer): Dimensions | null => {
  if (mesh.byteLength < GLB_HEADER_BYTES + GLB_CHUNK_HEADER_BYTES) {
    return null
  }
  const view = new DataView(mesh)
  if (view.getUint32(0, true) !== GLB_MAGIC) {
    return null
  }
  const chunkLength = view.getUint32(GLB_HEADER_BYTES, true)
  if (
    view.getUint32(GLB_HEADER_BYTES + 4, true) !== GLB_JSON_CHUNK ||
    mesh.byteLength < GLB_HEADER_BYTES + GLB_CHUNK_HEADER_BYTES + chunkLength
  ) {
    return null
  }

  let json: unknown
  try {
    json = JSON.parse(
      new TextDecoder().decode(
        new Uint8Array(mesh, GLB_HEADER_BYTES + GLB_CHUNK_HEADER_BYTES, chunkLength),
      ),
    )
  } catch (_error) {
    return null
  }
  if (!isObject(json)) {
    return null
  }

  // Each part of the document checked as it is read: one of another shape states no positions.
  const accessors: Array<unknown> = Array.isArray(json.accessors) ? json.accessors : []
  const meshes: Array<unknown> = Array.isArray(json.meshes) ? json.meshes : []
  const low: [number, number, number] = [Infinity, Infinity, Infinity]
  const high: [number, number, number] = [-Infinity, -Infinity, -Infinity]
  for (const primitiveMesh of meshes) {
    const primitives: Array<unknown> =
      isObject(primitiveMesh) && Array.isArray(primitiveMesh.primitives)
        ? primitiveMesh.primitives
        : []
    for (const primitive of primitives) {
      const position =
        isObject(primitive) && isObject(primitive.attributes)
          ? primitive.attributes.POSITION
          : undefined
      const accessor = typeof position === 'number' ? accessors[position] : undefined
      const { min, max } = isObject(accessor) ? accessor : {}
      if (!Array.isArray(min) || !Array.isArray(max) || min.length !== 3 || max.length !== 3) {
        continue
      }
      for (const axis of [0, 1, 2] as const) {
        const lowest: unknown = min[axis]
        const highest: unknown = max[axis]
        if (
          typeof lowest === 'number' &&
          typeof highest === 'number' &&
          Number.isFinite(lowest) &&
          Number.isFinite(highest)
        ) {
          low[axis] = Math.min(low[axis], lowest)
          high[axis] = Math.max(high[axis], highest)
        }
      }
    }
  }

  return Number.isFinite(low[0]) && Number.isFinite(low[1]) && Number.isFinite(low[2])
    ? { x: high[0] - low[0], y: high[1] - low[1], z: high[2] - low[2] }
    : null
}
