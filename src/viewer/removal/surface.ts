import type { DexelGrid } from './dexels'
import { DEXEL_LIMITS, intervalDepth } from './dexels'
import type { TriangleMesh } from './input'
import { RemovalBudgetError } from './errors'

export interface SurfaceMesh extends TriangleMesh {
  normals: Float32Array
}
export interface SurfaceBuffer extends SurfaceMesh {
  quads: number
  capacity?: number
  countOnly?: boolean
}
/** Exact same face traversal, without reserving mesh arrays, for early adaptive budget rejection. */
export const surfaceCounter = (capacity: number): SurfaceBuffer => ({
  positions: new Float32Array(),
  normals: new Float32Array(),
  indices: new Uint32Array(),
  quads: 0,
  capacity,
  countOnly: true,
})
export const surfaceBuffer = (quads = DEXEL_LIMITS.quads): SurfaceBuffer => ({
  positions: new Float32Array(quads * 12),
  normals: new Float32Array(quads * 12),
  indices: new Uint32Array(quads * 6),
  quads: 0,
})
export const finishSurface = (buffer: SurfaceBuffer): SurfaceMesh => ({
  positions: buffer.positions.slice(0, buffer.quads * 12),
  normals: buffer.normals.slice(0, buffer.quads * 12),
  indices: buffer.indices.slice(0, buffer.quads * 6),
})
const builders = new WeakMap<DexelGrid, SurfaceMesh>()
/** Emit exposed columns without smoothing or changing the sampled cut state. */
export const gridSurface = (grid: DexelGrid, target?: SurfaceBuffer): SurfaceMesh => {
  const { nx, ny, pitch, lowU, lowV, state, basis, epsilon } = grid
  const max = target ? (target.capacity ?? target.positions.length / 12) : DEXEL_LIMITS.quads
  let builder = target ?? builders.get(grid)
  if (!builder) {
    builder = {
      positions: new Float32Array(max * 12),
      normals: new Float32Array(max * 12),
      indices: new Uint32Array(max * 6),
    }
    builders.set(grid, builder)
  }
  const { positions, normals, indices } = builder
  let quads = target?.quads ?? 0
  const quad = (points: Array<[number, number, number]>, normal: [number, number, number]) => {
    if (quads >= max) {
      throw new RemovalBudgetError('Dexel surface buffer budget exceeded.')
    }
    if (target?.countOnly) {
      quads++
      return
    }
    const normalX = basis.u.x * normal[0] + basis.v.x * normal[1] + basis.w.x * normal[2]
    const normalY = basis.u.y * normal[0] + basis.v.y * normal[1] + basis.w.y * normal[2]
    const normalZ = basis.u.z * normal[0] + basis.v.z * normal[1] + basis.w.z * normal[2]
    for (let i = 0; i < 4; i++) {
      const [u, v, w] = points[i]!,
        at = quads * 12 + i * 3
      positions[at] = basis.origin.x + basis.u.x * u + basis.v.x * v + basis.w.x * w
      positions[at + 1] = basis.origin.y + basis.u.y * u + basis.v.y * v + basis.w.y * w
      positions[at + 2] = basis.origin.z + basis.u.z * u + basis.v.z * v + basis.w.z * w
      normals[at] = normalX
      normals[at + 1] = normalY
      normals[at + 2] = normalZ
    }
    const vertex = quads * 4
    indices.set([vertex, vertex + 1, vertex + 2, vertex, vertex + 2, vertex + 3], quads * 6)
    quads++
  }
  const at = (cell: number, span: number, end: number) => intervalDepth(state, cell, span, end)
  const maxSpans = state.counts.reduce((maximum, count) => Math.max(maximum, count), 0)
  for (let y = 0; y < ny; y++) {
    for (let span = 0; span < maxSpans; span++) {
      for (let end = 0; end < 2; end++) {
        for (let x = 0; x < nx;) {
          const cell = y * nx + x
          if (state.counts[cell]! <= span) {
            x++
            continue
          }
          const z = at(cell, span, end),
            begin = x
          x++
          while (x < nx && state.counts[y * nx + x]! > span && at(y * nx + x, span, end) === z) {
            x++
          }
          const a = lowU + begin * pitch,
            b = lowU + x * pitch,
            c = lowV + y * pitch,
            d = c + pitch
          const corners: Array<[number, number, number]> = [
            [a, c, z],
            [b, c, z],
            [b, d, z],
            [a, d, z],
          ]
          if (end === 0) {
            corners.reverse()
          }
          quad(corners, [0, 0, end === 0 ? -1 : 1])
        }
      }
    }
  }
  const emit = (
    side: number,
    a: number,
    b: number,
    c: number,
    d: number,
    lo: number,
    hi: number,
  ) => {
    if (hi - lo <= epsilon) {
      return
    }
    if (side === 0) {
      quad(
        [
          [a, c, lo],
          [a, c, hi],
          [a, d, hi],
          [a, d, lo],
        ],
        [-1, 0, 0],
      )
    }
    if (side === 1) {
      quad(
        [
          [b, d, lo],
          [b, d, hi],
          [b, c, hi],
          [b, c, lo],
        ],
        [1, 0, 0],
      )
    }
    if (side === 2) {
      quad(
        [
          [b, c, lo],
          [b, c, hi],
          [a, c, hi],
          [a, c, lo],
        ],
        [0, -1, 0],
      )
    }
    if (side === 3) {
      quad(
        [
          [a, d, lo],
          [a, d, hi],
          [b, d, hi],
          [b, d, lo],
        ],
        [0, 1, 0],
      )
    }
  }
  for (let y = 0; y < ny; y++) {
    for (let x = 0; x < nx; x++) {
      const cell = y * nx + x,
        a = lowU + x * pitch,
        b = a + pitch,
        c = lowV + y * pitch,
        d = c + pitch
      if (state.counts[cell]! === 0) {
        continue
      }
      for (let side = 0; side < 4; side++) {
        const neighbour =
          side === 0
            ? x > 0
              ? cell - 1
              : -1
            : side === 1
              ? x + 1 < nx
                ? cell + 1
                : -1
              : side === 2
                ? y > 0
                  ? cell - nx
                  : -1
                : y + 1 < ny
                  ? cell + nx
                  : -1
        for (let span = 0; span < state.counts[cell]!; span++) {
          let lo = at(cell, span, 0)
          const hi = at(cell, span, 1)
          for (let n = 0; neighbour >= 0 && n < state.counts[neighbour]! && lo < hi; n++) {
            const nextLo = at(neighbour, n, 0),
              nextHi = at(neighbour, n, 1)
            if (nextHi <= lo) {
              continue
            }
            if (nextLo >= hi) {
              break
            }
            emit(side, a, b, c, d, lo, Math.min(hi, nextLo))
            lo = Math.max(lo, nextHi)
          }
          emit(side, a, b, c, d, lo, hi)
        }
      }
    }
  }
  if (target) {
    target.quads = quads
    return target
  }
  return {
    positions: positions.slice(0, quads * 12),
    normals: normals.slice(0, quads * 12),
    indices: indices.slice(0, quads * 6),
  }
}
