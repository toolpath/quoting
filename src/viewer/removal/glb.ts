import { Matrix4, Quaternion, Vector3 } from 'three'
import type { TriangleMesh } from './input'
import { REMOVAL_LIMITS as LIMITS } from './limits'
import { finishWork, runWork } from './work'
import { RemovalBudgetError } from './errors'

interface Accessor {
  bufferView: number
  byteOffset?: number
  componentType: number
  count: number
  type: string
  sparse?: unknown
}
interface Node {
  mesh?: number
  children?: Array<number>
  matrix?: Array<number>
  translation?: [number, number, number]
  rotation?: [number, number, number, number]
  scale?: [number, number, number]
  skin?: number
}
interface Document {
  buffers: Array<{ byteLength: number; uri?: string }>
  bufferViews: Array<{
    buffer: number
    byteOffset?: number
    byteLength: number
    byteStride?: number
  }>
  accessors: Array<Accessor>
  meshes: Array<{
    primitives: Array<{
      attributes: { POSITION: number }
      indices?: number
      mode?: number
      extensions?: unknown
      targets?: unknown
    }>
  }>
  nodes: Array<Node>
  scenes: Array<{ nodes: Array<number> }>
  scene?: number
  extensionsRequired?: Array<string>
}
/** The arrays every stock read walks; the fields inside them are checked where they are read. */
const isDocument = (value: unknown): value is Document =>
  typeof value === 'object' &&
  value !== null &&
  'buffers' in value &&
  Array.isArray(value.buffers) &&
  'bufferViews' in value &&
  Array.isArray(value.bufferViews) &&
  'accessors' in value &&
  Array.isArray(value.accessors) &&
  'meshes' in value &&
  Array.isArray(value.meshes) &&
  'nodes' in value &&
  Array.isArray(value.nodes) &&
  'scenes' in value &&
  Array.isArray(value.scenes)
/** Bytes per component of each supported accessor component type. */
const COMPONENT_WIDTHS: Record<number, number> = { 5121: 1, 5123: 2, 5125: 4, 5126: 4 }

/** Restricted stock-only GLB reader: no materials, images, external URLs, skinning or compression. */
export const stockTriangles = (bytes: ArrayBuffer): TriangleMesh =>
  finishWork(stockTriangleWork(bytes))
export const stockTrianglesAsync = (
  bytes: ArrayBuffer,
  yieldWork: () => Promise<void>,
  decodedLimit = LIMITS.inputBytes,
) => runWork(stockTriangleWork(bytes, decodedLimit), yieldWork)
const stockTriangleWork = function* (
  bytes: ArrayBuffer,
  decodedLimit = LIMITS.inputBytes,
): Generator<void, TriangleMesh> {
  if (bytes.byteLength < 20) {
    throw new Error('Stock GLB is missing or truncated.')
  }
  if (bytes.byteLength > LIMITS.inputBytes) {
    throw new Error(`Stock GLB exceeds the ${LIMITS.inputBytes / 1024 ** 2} MiB removal limit.`)
  }
  const view = new DataView(bytes)
  if (
    view.getUint32(0, true) !== 0x46546c67 ||
    view.getUint32(4, true) !== 2 ||
    view.getUint32(8, true) !== bytes.byteLength
  ) {
    throw new Error('Expected a valid GLB 2.0 file.')
  }
  let doc: Document | undefined, bin: DataView | undefined
  for (let at = 12; at < bytes.byteLength;) {
    if (at + 8 > bytes.byteLength) {
      throw new Error('Truncated GLB chunk.')
    }
    const length = view.getUint32(at, true),
      kind = view.getUint32(at + 4, true)
    at += 8
    if (at + length > bytes.byteLength) {
      throw new Error('Truncated GLB data.')
    }
    if (kind === 0x4e4f534a) {
      const parsed: unknown = JSON.parse(
        new TextDecoder().decode(new Uint8Array(bytes, at, length)),
      )
      if (!isDocument(parsed)) {
        throw new Error(
          'Stock GLB JSON lacks its buffers, views, accessors, meshes, nodes or scenes.',
        )
      }
      doc = parsed
    }
    if (kind === 0x004e4942) {
      bin = new DataView(bytes, at, length)
    }
    at += length
  }
  if (
    !doc ||
    !bin ||
    doc.buffers.length !== 1 ||
    doc.buffers[0]!.uri ||
    (doc.extensionsRequired?.length ?? 0) > 0
  ) {
    throw new Error('Only embedded, uncompressed stock GLBs are supported.')
  }
  const data = doc,
    binary = bin
  const read = function* (index: number, components: number): Generator<void, Float64Array> {
    const accessor = data.accessors[index],
      block = accessor === undefined ? undefined : data.bufferViews[accessor.bufferView]
    if (
      !accessor ||
      !block ||
      Boolean(accessor.sparse) ||
      block.buffer !== 0 ||
      accessor.type !== (components === 3 ? 'VEC3' : 'SCALAR')
    ) {
      throw new Error('Unsupported accessor.')
    }
    if (!Number.isInteger(accessor.count) || accessor.count < 0) {
      throw new Error('Invalid accessor count.')
    }
    if (accessor.count > LIMITS.triangles * 3) {
      throw new Error(`Stock accessor exceeds the ${LIMITS.triangles * 3} element removal limit.`)
    }
    const width = COMPONENT_WIDTHS[accessor.componentType]
    if (
      width === undefined ||
      (components === 3 && accessor.componentType !== 5126) ||
      (components === 1 && accessor.componentType === 5126)
    ) {
      throw new Error('Unsupported accessor component type.')
    }
    const offset = (block.byteOffset ?? 0) + (accessor.byteOffset ?? 0),
      stride = block.byteStride ?? width * components
    const last =
      accessor.count !== 0 ? offset + (accessor.count - 1) * stride + components * width : offset
    if (
      offset < 0 ||
      stride < width * components ||
      last > binary.byteLength ||
      last > (block.byteOffset ?? 0) + block.byteLength
    ) {
      throw new Error('Accessor outside buffer bounds.')
    }
    const output = new Float64Array(accessor.count * components)
    for (let i = 0; i < accessor.count; i++) {
      for (let c = 0; c < components; c++) {
        const at = offset + i * stride + c * width
        const value =
          accessor.componentType === 5126
            ? binary.getFloat32(at, true)
            : width === 1
              ? binary.getUint8(at)
              : width === 2
                ? binary.getUint16(at, true)
                : binary.getUint32(at, true)
        if (!Number.isFinite(value)) {
          throw new Error('Non-finite geometry.')
        }
        output[i * components + c] = value
      }
      if (i % 1024 === 0) {
        yield
      }
    }
    return output
  }
  const chunks: Array<TriangleMesh> = []
  let positionCount = 0,
    indexCount = 0
  const active = new Set<number>()
  const visit = function* (id: number, parent: Matrix4, depth: number): Generator<void, void> {
    const node = data.nodes[id]
    if (!node || node.skin !== undefined || active.has(id) || depth > 100) {
      throw new Error('Invalid or unsupported stock hierarchy.')
    }
    active.add(id)
    const local = node.matrix
      ? new Matrix4().fromArray(node.matrix)
      : new Matrix4().compose(
          new Vector3(...(node.translation ?? [0, 0, 0])),
          new Quaternion(...(node.rotation ?? [0, 0, 0, 1])),
          new Vector3(...(node.scale ?? [1, 1, 1])),
        )
    const world = parent.clone().multiply(local)
    if (!world.elements.every(Number.isFinite) || Math.abs(world.determinant()) < 1e-12) {
      throw new Error('Invalid stock transform.')
    }
    if (node.mesh !== undefined) {
      const mesh = data.meshes[node.mesh]
      if (!mesh) {
        throw new Error('Invalid stock mesh reference.')
      }
      for (const primitive of mesh.primitives) {
        if (
          (primitive.mode ?? 4) !== 4 ||
          Boolean(primitive.extensions) ||
          Boolean(primitive.targets)
        ) {
          throw new Error('Only static triangle primitives are supported.')
        }
        const vertices = yield* read(primitive.attributes.POSITION, 3)
        const faces =
          primitive.indices === undefined
            ? new Uint32Array(vertices.length / 3)
            : yield* read(primitive.indices, 1)
        if (primitive.indices === undefined) {
          for (let i = 0; i < faces.length; i++) {
            faces[i] = i
            if (i % 2048 === 0) {
              yield
            }
          }
        }
        if (faces.length % 3 !== 0 || faces.some((n) => n >= vertices.length / 3)) {
          throw new Error('Invalid stock primitive indices.')
        }
        if (indexCount + faces.length > LIMITS.triangles * 3) {
          throw new Error(`Stock exceeds the ${LIMITS.triangles} triangle removal limit.`)
        }
        if ((positionCount + vertices.length + indexCount + faces.length) * 4 > LIMITS.inputBytes) {
          throw new Error(
            `Decoded stock exceeds the ${LIMITS.inputBytes / 1024 ** 2} MiB removal limit.`,
          )
        }
        if ((positionCount + vertices.length + indexCount + faces.length) * 4 > decodedLimit) {
          throw new RemovalBudgetError(
            'Upcoming decoded stock exceeds shared memory room.',
            'shared-room',
          )
        }
        const base = positionCount / 3,
          positions = new Float32Array(vertices.length),
          indices = new Uint32Array(faces.length),
          point = new Vector3(),
          reversed = world.determinant() < 0
        for (let i = 0; i < vertices.length; i += 3) {
          point.set(vertices[i]!, vertices[i + 1]!, vertices[i + 2]).applyMatrix4(world)
          positions[i] = point.x
          positions[i + 1] = point.y
          positions[i + 2] = point.z
          if (i % 3072 === 0) {
            yield
          }
        }
        for (let i = 0; i < faces.length; i += 3) {
          indices[i] = base + faces[i]!
          indices[i + 1] = base + faces[i + (reversed ? 2 : 1)]!
          indices[i + 2] = base + faces[i + (reversed ? 1 : 2)]!
          if (i % 3072 === 0) {
            yield
          }
        }
        chunks.push({ positions, indices })
        positionCount += positions.length
        indexCount += indices.length
      }
    }
    for (const child of node.children ?? []) {
      yield* visit(child, world, depth + 1)
    }
    active.delete(id)
  }
  const scene = data.scenes[data.scene ?? 0]
  if (!scene) {
    throw new Error('Stock GLB has no scene to read.')
  }
  for (const root of scene.nodes) {
    yield* visit(root, new Matrix4(), 0)
  }
  if (indexCount === 0) {
    throw new Error('Stock contains no triangles.')
  }
  if (chunks.length === 1) {
    return chunks[0]!
  }
  const positions = new Float32Array(positionCount),
    indices = new Uint32Array(indexCount)
  let p = 0,
    i = 0
  for (const chunk of chunks) {
    for (let at = 0; at < chunk.positions.length; at += 3072) {
      positions.set(chunk.positions.subarray(at, at + 3072), p + at)
      yield
    }
    for (let at = 0; at < chunk.indices.length; at += 3072) {
      indices.set(chunk.indices.subarray(at, at + 3072), i + at)
      yield
    }
    p += chunk.positions.length
    i += chunk.indices.length
  }
  return { positions, indices }
}
