import type { Basis, ProjectedStock } from './dexels'
import type { RemovalJob, TriangleMesh } from './input'
import { RemovalBudgetError } from './errors'
import { finishWork, runWork } from './work'

import { REMOVAL_LIMITS } from './limits'
export const INDEX_BYTES = REMOVAL_LIMITS.indexBytes
export interface TileLayout {
  lowU: number
  lowV: number
  size: number
  columns: number
  rows: number
}
/** Tile column and row from an `x,y` tile key. */
export const tileOf = (key: string): [number, number] => {
  const [x, y] = key.split(',').map(Number)
  if (x === undefined || y === undefined) {
    throw new Error('Invalid tile key.')
  }
  return [x, y]
}
const visitRegion = function* (
  layout: TileLayout,
  bounds: readonly [number, number, number, number],
  visit: (tile: number) => void,
): Generator<void, void> {
  const x0 = Math.max(0, Math.floor((bounds[0] - layout.lowU) / layout.size)),
    y0 = Math.max(0, Math.floor((bounds[1] - layout.lowV) / layout.size)),
    x1 = Math.min(layout.columns - 1, Math.floor((bounds[2] - layout.lowU) / layout.size)),
    y1 = Math.min(layout.rows - 1, Math.floor((bounds[3] - layout.lowV) / layout.size))
  let visited = 0
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      visit(y * layout.columns + x)
      if (++visited % 256 === 0) {
        yield
      }
    }
  }
}
/** CSR-style typed lists in source order; conservative footprints cannot omit intersecting rays. */
const buildIndexWork = function* (
  keys: ReadonlySet<string>,
  entries: number,
  layout: TileLayout,
  bounds: (entry: number) => readonly [number, number, number, number] | null,
  value: (entry: number) => number,
  budget: number,
  intersects: (entry: number, key: string) => boolean = () => true,
): Generator<void, { lists: Map<string, Uint32Array>; bytes: number }> {
  const names = Array.from(keys),
    ordinal = new Map<number, number>(),
    counts = new Uint32Array(names.length)
  names.forEach((key, i) => {
    const [x, y] = tileOf(key)
    ordinal.set(y * layout.columns + x, i)
  })
  let bytes = keys.size * 128
  for (let entry = 0; entry < entries; entry++) {
    if (entry % 128 === 0) {
      yield
    }
    const region = bounds(entry)
    if (!region) {
      continue
    }
    yield* visitRegion(layout, region, (tile) => {
      const slot = ordinal.get(tile)
      if (slot === undefined || !intersects(entry, names[slot]!)) {
        return
      }
      counts[slot]!++
      bytes += 4
      if (bytes > budget) {
        throw new RemovalBudgetError('Anchored spatial index exceeds its 8 MiB budget.')
      }
    })
  }
  const offsets = new Uint32Array(names.length + 1)
  for (let i = 0; i < counts.length; i++) {
    offsets[i + 1] = offsets[i]! + counts[i]!
  }
  const storage = new Uint32Array(offsets[names.length]!)
  const lists = new Map(
    names.map((key, i) => [key, storage.subarray(offsets[i], offsets[i + 1])] as const),
  )
  counts.fill(0)
  for (let entry = 0; entry < entries; entry++) {
    if (entry % 128 === 0) {
      yield
    }
    const region = bounds(entry)
    if (!region) {
      continue
    }
    yield* visitRegion(layout, region, (tile) => {
      const slot = ordinal.get(tile)
      if (slot === undefined || !intersects(entry, names[slot]!)) {
        return
      }
      storage[offsets[slot]! + counts[slot]!++] = value(entry)
    })
  }
  return { lists, bytes }
}
const faceWork = function* (
  mesh: TriangleMesh,
  projected: ProjectedStock,
  keys: ReadonlySet<string>,
  layout: TileLayout,
  budget: number,
): Generator<void, { lists: Map<string, Uint32Array>; bytes: number }> {
  const names = Array.from(keys),
    ordinal = new Map<number, number>(),
    counts = new Uint32Array(names.length),
    offsets = new Uint32Array(names.length + 1),
    p = projected.positions,
    indices = mesh.indices
  let lowX = layout.columns,
    lowY = layout.rows,
    highX = -1,
    highY = -1
  names.forEach((key, slot) => {
    const [x, y] = tileOf(key)
    ordinal.set(y * layout.columns + x, slot)
    lowX = Math.min(lowX, x)
    lowY = Math.min(lowY, y)
    highX = Math.max(highX, x)
    highY = Math.max(highY, y)
  })
  let bytes = keys.size * 128,
    storage: Uint32Array | undefined,
    visited = 0
  // Same two-pass CSR allocation and source ordering, without a bounds array, generator and
  // callback per triangle. Clip only to integer candidate bounds after the original tile rounding.
  for (let pass = 0; pass < 2; pass++) {
    if (pass !== 0) {
      for (let i = 0; i < counts.length; i++) {
        offsets[i + 1] = offsets[i]! + counts[i]!
      }
      storage = new Uint32Array(offsets[names.length]!)
      counts.fill(0)
    }
    for (let face = 0; face < indices.length; face += 3) {
      if (face % 384 === 0) {
        yield
      }
      const a = indices[face]! * 3,
        b = indices[face + 1]! * 3,
        c = indices[face + 2]! * 3,
        x0 = Math.max(
          0,
          lowX,
          Math.floor((Math.min(p[a]!, p[b]!, p[c]!) - layout.lowU) / layout.size),
        ),
        y0 = Math.max(
          0,
          lowY,
          Math.floor((Math.min(p[a + 1]!, p[b + 1]!, p[c + 1]!) - layout.lowV) / layout.size),
        ),
        x1 = Math.min(
          layout.columns - 1,
          highX,
          Math.floor((Math.max(p[a]!, p[b]!, p[c]!) - layout.lowU) / layout.size),
        ),
        y1 = Math.min(
          layout.rows - 1,
          highY,
          Math.floor((Math.max(p[a + 1]!, p[b + 1]!, p[c + 1]!) - layout.lowV) / layout.size),
        )
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
          const slot = ordinal.get(y * layout.columns + x)
          if (slot !== undefined) {
            if (storage) {
              storage[offsets[slot]! + counts[slot]!++] = face
            } else {
              counts[slot]!++
              bytes += 4
              if (bytes > budget) {
                throw new RemovalBudgetError('Anchored spatial index exceeds its 8 MiB budget.')
              }
            }
          }
          if (++visited % 256 === 0) {
            yield
          }
        }
      }
    }
  }
  // The second pass always allocates it; the guard proves that to the type checker.
  const filled = storage
  if (!filled) {
    throw new Error('The face index has no storage after its second pass.')
  }
  const lists = new Map(
    names.map((key, i) => [key, filled.subarray(offsets[i], offsets[i + 1])] as const),
  )
  return { lists, bytes }
}
export const indexFaces = (...args: Parameters<typeof faceWork>) => finishWork(faceWork(...args))
export const indexFacesAsync = (
  args: Parameters<typeof faceWork>,
  yieldWork: () => Promise<void>,
) => runWork(faceWork(...args), yieldWork)
export const projectMoves = (job: RemovalJob, basis: Basis) =>
  finishWork(projectMoveWork(job, basis))
export const projectMoveWork = function* (
  job: RemovalJob,
  basis: Basis,
): Generator<void, Float64Array> {
  const positions = new Float64Array(job.timeline.moves.length),
    p = basis.origin.clone()
  for (let at = 0; at < positions.length; at += 3) {
    p.fromArray(job.timeline.moves, at).sub(basis.origin)
    positions[at] = p.dot(basis.u)
    positions[at + 1] = p.dot(basis.v)
    positions[at + 2] = p.dot(basis.w)
    if (at % 3072 === 0) {
      yield
    }
  }
  return positions
}
const moveWork = (
  job: RemovalJob,
  projected: Float64Array,
  radius: number,
  keys: ReadonlySet<string>,
  layout: TileLayout,
  budget: number,
) =>
  buildIndexWork(
    keys,
    job.timeline.ends.length,
    layout,
    (entry) => {
      if (job.timeline.kinds[entry] === 2) {
        return null
      }
      const at = entry * 6,
        p = projected
      return [
        Math.min(p[at]!, p[at + 3]!) - radius,
        Math.min(p[at + 1]!, p[at + 4]!) - radius,
        Math.max(p[at]!, p[at + 3]!) + radius,
        Math.max(p[at + 1]!, p[at + 4]!) + radius,
      ]
    },
    (entry) => entry,
    budget,
    (entry, key) => {
      const at = entry * 6
      if (projected[at] === projected[at + 3] || projected[at + 1] === projected[at + 4]) {
        return true
      }
      const [x, y] = tileOf(key)
      // A disk sweep is contained by this square-radius sweep. Slab clipping rejects only
      // tiles outside that conservative footprint; coarse IPG-delta candidates remain intact.
      let low = 0,
        high = 1
      for (let axis = 0; axis < 2; axis++) {
        const minimum =
          (axis === 0 ? layout.lowU + x * layout.size : layout.lowV + y * layout.size) - radius
        const maximum = minimum + layout.size + radius * 2
        const start = projected[at + axis]!,
          delta = projected[at + 3 + axis]! - start
        if (delta === 0) {
          if (start < minimum || start > maximum) {
            return false
          }
        } else {
          const a = (minimum - start) / delta,
            b = (maximum - start) / delta
          low = Math.max(low, Math.min(a, b))
          high = Math.min(high, Math.max(a, b))
          if (low > high + 1e-12) {
            return false
          }
        }
      }
      return true
    },
  )
export const indexMoves = (...args: Parameters<typeof moveWork>) => finishWork(moveWork(...args))
export const indexMovesAsync = (
  args: Parameters<typeof moveWork>,
  yieldWork: () => Promise<void>,
) => runWork(moveWork(...args), yieldWork)
