import type { TriangleMesh } from './input'
import { RemovalBudgetError } from './errors'
import { finishWork, runWork, sortWork } from './work'

/** Match the viewer's 15° legacy outline without unbounded string-keyed edge maps. */
export const endpointEdges = (mesh: TriangleMesh): Float32Array => finishWork(edgeWork(mesh))
export const endpointEdgesAsync = (mesh: TriangleMesh, yieldWork: () => Promise<void>) =>
  runWork(edgeWork(mesh, true), yieldWork)
const edgeWork = function* (
  { positions, indices }: TriangleMesh,
  cooperative = false,
): Generator<void, Float32Array> {
  const vertices = positions.length / 3
  const quantized = new Float64Array(positions.length)
  for (let i = 0; i < positions.length; i++) {
    quantized[i] = Math.round(positions[i]! * 10000)
    if (i % 2048 === 0) {
      yield
    }
  }
  const order = new Uint32Array(vertices),
    welded = new Uint32Array(vertices)
  for (let i = 0; i < vertices; i++) {
    order[i] = i
    if (i % 2048 === 0) {
      yield
    }
  }
  // `x || y` on numbers, written out: a zero or NaN difference falls through to the next axis.
  const compare = (a: number, b: number) => {
    const x = quantized[a * 3]! - quantized[b * 3]!
    if (x !== 0 && !Number.isNaN(x)) {
      return x
    }
    const y = quantized[a * 3 + 1]! - quantized[b * 3 + 1]!
    if (y !== 0 && !Number.isNaN(y)) {
      return y
    }
    return quantized[a * 3 + 2]! - quantized[b * 3 + 2]!
  }
  if (cooperative) {
    yield* sortWork(order, compare)
  } else {
    order.sort(compare)
  }
  let id = 0
  for (let at = 0; at < vertices; at++) {
    const i = order[at]!
    if (at !== 0) {
      const p = order[at - 1]!
      if (
        quantized[i * 3] !== quantized[p * 3] ||
        quantized[i * 3 + 1] !== quantized[p * 3 + 1] ||
        quantized[i * 3 + 2] !== quantized[p * 3 + 2]
      ) {
        id++
      }
    }
    welded[i] = id
    if (at % 2048 === 0) {
      yield
    }
  }
  const width = id + 1,
    keys = new Float64Array(indices.length),
    edgeOrder = new Uint32Array(indices.length),
    words =
      quantized.byteLength >= edgeOrder.byteLength && width * width <= Number.MAX_SAFE_INTEGER
        ? new Uint32Array(keys.buffer)
        : undefined
  const edgeKey = words
    ? (edge: number) =>
        words[edge * 2 + 1] === 0xffffffff
          ? Infinity
          : words[edge * 2 + 1]! * 2 ** 32 + words[edge * 2]!
    : (edge: number) => keys[edge]!
  for (let i = 0; i < indices.length; i++) {
    edgeOrder[i] = i
    if (i % 2048 === 0) {
      yield
    }
  }
  const normals = new Float32Array(indices.length)
  for (let face = 0; face < indices.length; face += 3) {
    if (face % 3072 === 0) {
      yield
    }
    const a = indices[face]! * 3,
      b = indices[face + 1]! * 3,
      c = indices[face + 2]! * 3
    const ux = positions[b]! - positions[a]!,
      uy = positions[b + 1]! - positions[a + 1]!,
      uz = positions[b + 2]! - positions[a + 2]!
    const vx = positions[c]! - positions[a]!,
      vy = positions[c + 1]! - positions[a + 1]!,
      vz = positions[c + 2]! - positions[a + 2]!
    const nx = uy * vz - uz * vy,
      ny = uz * vx - ux * vz,
      nz = ux * vy - uy * vx,
      length = Math.hypot(nx, ny, nz),
      // Math.hypot is never negative, so `> 0` is its truthiness: false for 0 and NaN.
      nonzero = length > 0,
      divisor = nonzero ? length : 1
    normals[face] = nx / divisor
    normals[face + 1] = ny / divisor
    normals[face + 2] = nz / divisor
    const ids = [welded[indices[face]!]!, welded[indices[face + 1]!]!, welded[indices[face + 2]!]!]
    for (let edge = 0; edge < 3; edge++) {
      const x = ids[edge]!,
        y = ids[(edge + 1) % 3]!
      const key =
        !nonzero || ids[0] === ids[1] || ids[1] === ids[2] || ids[0] === ids[2]
          ? Infinity
          : Math.min(x, y) * width + Math.max(x, y)
      if (words) {
        words[(face + edge) * 2] = key === Infinity ? 0xffffffff : key
        words[(face + edge) * 2 + 1] = key === Infinity ? 0xffffffff : Math.floor(key / 2 ** 32)
      } else {
        keys[face + edge] = key
      }
    }
  }
  if (words) {
    // Coordinate welding is finished: its scratch can now hold the stable sort's destination.
    // No extra edge-sized allocation, including in the cold foreground path.
    const keyBits = Math.max(1, Math.ceil(Math.log2(width * width))),
      wideCounts = Math.ceil(keyBits / 16) * 65536,
      byteCounts = Math.ceil(keyBits / 8) * 256
    yield* sortEdgeWork(
      edgeOrder,
      words,
      new Uint32Array(quantized.buffer, 0, edgeOrder.length),
      order.length >= wideCounts
        ? order.subarray(0, wideCounts)
        : order.length >= byteCounts
          ? order.subarray(0, byteCounts)
          : order.length >= 256
            ? order.subarray(0, 256)
            : new Uint32Array(256),
      keyBits,
    )
  } else if (cooperative) {
    yield* sortWork(edgeOrder, (a, b) => keys[a]! - keys[b]!)
  } else {
    edgeOrder.sort((a, b) => keys[a]! - keys[b]!)
  }
  const output = new Float32Array(Math.min(indices.length, 250000) * 6),
    threshold = Math.cos(Math.PI / 12)
  let used = 0
  for (let at = 0; at < edgeOrder.length;) {
    yield
    const edge = edgeOrder[at]!,
      key = edgeKey(edge),
      first = Math.floor(edge / 3) * 3
    if (!Number.isFinite(key)) {
      break
    }
    let end = at + 1,
      sharp = false
    while (end < edgeOrder.length && edgeKey(edgeOrder[end]!) === key) {
      const other = Math.floor(edgeOrder[end]! / 3) * 3
      const dot =
        normals[first]! * normals[other]! +
        normals[first + 1]! * normals[other + 1]! +
        normals[first + 2]! * normals[other + 2]!
      sharp ||= dot <= threshold
      end++
    }
    if (sharp || end === at + 1) {
      if (used + 6 > output.length) {
        throw new RemovalBudgetError('Endpoint outline exceeds bounded edge capacity.')
      }
      const face = Math.floor(edge / 3) * 3,
        a = indices[edge]! * 3,
        b = indices[face + (((edge % 3) + 1) % 3)]! * 3
      output.set(positions.subarray(a, a + 3), used)
      output.set(positions.subarray(b, b + 3), used + 3)
      used += 6
    }
    at = end
  }
  return output.slice(0, used)
}

/** Sort exact integer edge IDs, not their Float64 exponent/mantissa representation.
 * Stable digit passes retain the first source face at ties, matching comparison-sort outlines.
 * Two integer words occupy the same eight bytes per key, without conversion passes or scratch growth.
 * Unusual meshes without enough scratch/safe integer keys keep the bounded comparison path.
 */
const sortEdgeWork = function* (
  order: Uint32Array,
  words: Uint32Array,
  scratch: Uint32Array,
  counts: Uint32Array,
  keyBits: number,
): Generator<void, void> {
  const bits = counts.length >= 65536 ? 16 : 8,
    buckets = 2 ** bits,
    mask = buckets - 1,
    passes = Math.ceil(keyBits / bits),
    allCounts = counts.length >= passes * buckets
  let source = order,
    target = scratch
  // Histograms are permutation-independent. When the finished vertex-order buffer fits them,
  // count all digits in one sequential key walk instead of gathering keys again after each pass.
  if (allCounts) {
    counts.fill(0)
    for (let i = 0; i < source.length; i++) {
      const edge = source[i]!
      for (let pass = 0; pass < passes; pass++) {
        const bit = pass * bits,
          word = bit < 32 ? 0 : 1
        counts[pass * buckets + ((words[edge * 2 + word]! >>> (bit % 32)) & mask)]!++
      }
      if (i % 2048 === 0) {
        yield
      }
    }
  }
  for (let bit = 0; bit < keyBits; bit += bits) {
    const word = bit < 32 ? 0 : 1,
      shift = bit % 32,
      digitCounts = allCounts
        ? counts.subarray((bit / bits) * buckets, (bit / bits + 1) * buckets)
        : counts
    if (!allCounts) {
      digitCounts.fill(0)
      for (let i = 0; i < source.length; i++) {
        digitCounts[(words[source[i]! * 2 + word]! >>> shift) & mask]!++
        if (i % 2048 === 0) {
          yield
        }
      }
    }
    if (digitCounts.some((count) => count === source.length)) {
      continue
    }
    let offset = 0
    for (let i = 0; i < digitCounts.length; i++) {
      const count = digitCounts[i]!
      digitCounts[i] = offset
      offset += count
    }
    for (let i = 0; i < source.length; i++) {
      const edge = source[i]!,
        bucket = (words[edge * 2 + word]! >>> shift) & mask
      target[digitCounts[bucket]!++] = edge
      if (i % 2048 === 0) {
        yield
      }
    }
    ;[source, target] = [target, source]
  }
  if (source !== order) {
    for (let i = 0; i < source.length; i += 2048) {
      order.set(source.subarray(i, i + 2048), i)
      yield
    }
  }
}
