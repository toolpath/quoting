import { BufferAttribute, BufferGeometry, Vector3 } from 'three'
import { endpointEdges, endpointEdgesAsync } from './edges'
import { RemovalBudgetError } from './errors'
import { stockTriangles, stockTrianglesAsync } from './glb'
import { copyBufferAsync, runWork } from './work'
import type { TriangleMesh } from './input'
import type { SurfaceMesh } from './surface'

/** Endpoint geometry is authoritative; optional outlines must not veto otherwise usable stock. */
export const prepareEndpoint = (
  bytes: ArrayBuffer,
  decoded?: TriangleMesh,
): { mesh: SurfaceMesh; edges: Float32Array } => {
  // Outgoing endpoint buffers must not detach the immutable simulation checkpoint.
  const source = decoded
      ? { positions: decoded.positions.slice(), indices: decoded.indices.slice() }
      : stockTriangles(bytes),
    geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(source.positions, 3))
  geometry.setIndex(new BufferAttribute(source.indices, 1))
  try {
    geometry.computeVertexNormals()
    let edges: Float32Array
    try {
      edges = endpointEdges(source)
    } catch (error) {
      if (!(error instanceof RemovalBudgetError)) {
        throw error
      }
      edges = new Float32Array()
    }
    const normals = geometry.getAttribute('normal').array
    if (!(normals instanceof Float32Array)) {
      throw new Error('Endpoint normals must be 32-bit floats.')
    }
    // The session's overall overlap budget includes endpoint buffers, rather than imposing a
    // second, arbitrary per-endpoint ceiling independent of remaining simulation resources.
    return { mesh: { ...source, normals }, edges }
  } finally {
    geometry.dispose()
  }
}

/** Same Three.js indexed normal arithmetic and legacy edges, with cooperative background turns. */
export const prepareEndpointAsync = async (
  bytes: ArrayBuffer,
  yieldWork: () => Promise<void>,
  decoded?: TriangleMesh,
): Promise<ReturnType<typeof prepareEndpoint>> => {
  const source = decoded ?? (await stockTrianglesAsync(bytes, yieldWork))
  const positions = new Float32Array(
    await copyBufferAsync(
      source.positions.buffer,
      yieldWork,
      source.positions.byteOffset,
      source.positions.byteLength,
    ),
  )
  const indices = new Uint32Array(
    await copyBufferAsync(
      source.indices.buffer,
      yieldWork,
      source.indices.byteOffset,
      source.indices.byteLength,
    ),
  )
  const normals = await runWork(normalWork(source), yieldWork)
  let edges: Float32Array
  try {
    edges = await endpointEdgesAsync(source, yieldWork)
  } catch (error) {
    if (!(error instanceof RemovalBudgetError)) {
      throw error
    }
    edges = new Float32Array()
  }
  return { mesh: { positions, indices, normals }, edges }
}
const normalWork = function* ({ positions, indices }: TriangleMesh): Generator<void, Float32Array> {
  const normals = new Float32Array(positions.length),
    a = new Vector3(),
    b = new Vector3(),
    c = new Vector3(),
    cb = new Vector3(),
    ab = new Vector3(),
    na = new Vector3(),
    nb = new Vector3(),
    nc = new Vector3()
  for (let face = 0; face < indices.length; face += 3) {
    const va = indices[face]! * 3,
      vb = indices[face + 1]! * 3,
      vc = indices[face + 2]! * 3
    a.fromArray(positions, va)
    b.fromArray(positions, vb)
    c.fromArray(positions, vc)
    cb.subVectors(c, b)
    ab.subVectors(a, b)
    cb.cross(ab)
    na.fromArray(normals, va).add(cb)
    nb.fromArray(normals, vb).add(cb)
    nc.fromArray(normals, vc).add(cb)
    na.toArray(normals, va)
    nb.toArray(normals, vb)
    nc.toArray(normals, vc)
    if (face % 3072 === 0) {
      yield
    }
  }
  for (let at = 0; at < normals.length; at += 3) {
    na.fromArray(normals, at).normalize().toArray(normals, at)
    if (at % 3072 === 0) {
      yield
    }
  }
  return normals
}
