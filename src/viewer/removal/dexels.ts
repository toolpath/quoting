import { Vector3 } from 'three'
import { cuttingProfile, type RemovalJob, type TriangleMesh } from './input'
import { RemovalBudgetError } from './errors'
import { finishWork, runWork, sortWork } from './work'

import { REMOVAL_LIMITS } from './limits'
export const DEXEL_LIMITS = REMOVAL_LIMITS
export interface Basis {
  u: Vector3
  v: Vector3
  w: Vector3
  origin: Vector3
}
const basisWork = function* (
  mesh: TriangleMesh,
  direction: [number, number, number],
): Generator<void, Basis> {
  const w = new Vector3(...direction).normalize()
  // A squared length is never negative, so `> 0` is its truthiness: false for 0 and NaN.
  if (!(w.lengthSq() > 0) || !w.toArray().every(Number.isFinite)) {
    throw new Error('Invalid dexel axis.')
  }
  const u = new Vector3(...(Math.abs(w.z) < 0.9 ? ([0, 0, 1] as const) : ([0, 1, 0] as const)))
      .cross(w)
      .normalize(),
    v = w.clone().cross(u)
  const min = [Infinity, Infinity, Infinity],
    max = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i < mesh.positions.length; i++) {
    min[i % 3] = Math.min(min[i % 3]!, mesh.positions[i]!)
    max[i % 3] = Math.max(max[i % 3]!, mesh.positions[i]!)
    if (i % 3072 === 0) {
      yield
    }
  }
  return {
    u,
    v,
    w,
    origin: new Vector3((min[0]! + max[0]!) / 2, (min[1]! + max[1]!) / 2, (min[2]! + max[2]!) / 2),
  }
}
export interface ProjectedStock {
  positions: Float64Array
  minU: number
  minV: number
  maxU: number
  maxV: number
  minDepth: number
}
export const projectStock = (mesh: TriangleMesh, basis: Basis): ProjectedStock => {
  return finishWork(projectStockWork(mesh, basis))
}
export const projectStockWork = function* (
  mesh: TriangleMesh,
  basis: Basis,
): Generator<void, ProjectedStock> {
  const positions = new Float64Array(mesh.positions.length),
    p = new Vector3()
  let minU = Infinity,
    minV = Infinity,
    maxU = -Infinity,
    maxV = -Infinity,
    minDepth = Infinity
  for (let i = 0; i < mesh.positions.length; i += 3) {
    p.fromArray(mesh.positions, i).sub(basis.origin)
    const x = p.dot(basis.u),
      y = p.dot(basis.v),
      z = p.dot(basis.w)
    positions[i] = x
    positions[i + 1] = y
    positions[i + 2] = z
    minU = Math.min(minU, x)
    maxU = Math.max(maxU, x)
    minV = Math.min(minV, y)
    maxV = Math.max(maxV, y)
    minDepth = Math.min(minDepth, z)
    if (i % 3072 === 0) {
      yield
    }
  }
  return { positions, minU, minV, maxU, maxV, minDepth }
}
export interface GridState {
  inlineIntervals?: number
  counts: Uint16Array
  depths: Float32Array
  overflow: Map<number, Float32Array>
}
interface PackedCheckpoint {
  cells: Uint16Array
  counts: Uint16Array
  depths: Float32Array
  time: number
  move: number
  along: number
}
const MAX = DEXEL_LIMITS.intervals
const ownedEdge = (
  weight: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  sign: number,
) => {
  if (weight < -1e-12) {
    return false
  }
  if (weight > 1e-12) {
    return true
  }
  const dx = (bx - ax) * sign,
    dy = (by - ay) * sign
  return dy > 0 || (dy === 0 && dx < 0)
}
const copyState = (state: GridState): GridState => ({
  ...(state.inlineIntervals === undefined ? {} : { inlineIntervals: state.inlineIntervals }),
  counts: state.counts.slice(),
  depths: state.depths.slice(),
  overflow: new Map(Array.from(state.overflow, ([cell, spans]) => [cell, spans.slice()])),
})
export const intervalDepth = (
  state: GridState,
  cell: number,
  span: number,
  end: number,
): number => {
  const inline = state.inlineIntervals ?? MAX
  if (state.counts[cell]! <= inline) {
    return state.depths[cell * inline * 2 + span * 2 + end]!
  }
  const spans = state.overflow.get(cell)
  if (spans === undefined) {
    throw new Error('Overflow spans are missing for a dexel cell.')
  }
  return spans[span * 2 + end]!
}
const overflowSize = (state: GridState) =>
  Array.from(state.overflow.values()).reduce((bytes, spans) => bytes + spans.byteLength + 96, 0)

/** Preserve closed indexed topology; exact-position pairing handles split-vertex exports only. */
const validatedStock = new WeakSet<TriangleMesh>()
export const validateClosedStock = (mesh: TriangleMesh) => finishWork(validateStockWork(mesh))
export const validateClosedStockAsync = async (
  mesh: TriangleMesh,
  yieldWork: () => Promise<void>,
  immutable = false,
  cooperative = true,
) => {
  if (validatedStock.has(mesh)) {
    return
  }
  await runWork(validateStockWork(mesh, cooperative), yieldWork)
  if (immutable) {
    validatedStock.add(mesh)
  }
}
const validateStockWork = function* (
  mesh: TriangleMesh,
  cooperative = false,
): Generator<void, void> {
  if (mesh.positions.length % 3 !== 0 || mesh.indices.length % 3 !== 0) {
    throw new Error('Invalid stock triangle data.')
  }
  const count = mesh.positions.length / 3
  for (let i = 0; i < mesh.positions.length; i++) {
    if (!Number.isFinite(mesh.positions[i])) {
      throw new Error('Invalid stock triangle data.')
    }
    if (i % 2048 === 0) {
      yield
    }
  }
  for (let i = 0; i < mesh.indices.length; i++) {
    if (mesh.indices[i]! >= count) {
      throw new Error('Invalid stock triangle data.')
    }
    if (i % 2048 === 0) {
      yield
    }
  }
  const edges = new Float64Array(mesh.indices.length)
  const paired = function* (canonical?: Uint32Array, width = count): Generator<void, boolean> {
    for (let triangle = 0; triangle < mesh.indices.length; triangle += 3) {
      for (let edge = 0; edge < 3; edge++) {
        const from = mesh.indices[triangle + edge]!,
          to = mesh.indices[triangle + ((edge + 1) % 3)]!,
          a = canonical ? canonical[from]! : from,
          b = canonical ? canonical[to]! : to
        if (
          a === b ||
          (mesh.positions[from * 3] === mesh.positions[to * 3] &&
            mesh.positions[from * 3 + 1] === mesh.positions[to * 3 + 1] &&
            mesh.positions[from * 3 + 2] === mesh.positions[to * 3 + 2])
        ) {
          throw new Error('Degenerate stock edge; no automatic repair is attempted.')
        }
        edges[triangle + edge] = (Math.min(a, b) * width + Math.max(a, b)) * 2 + (a < b ? 0 : 1)
      }
      if (triangle % 3072 === 0) {
        yield
      }
    }
    if (cooperative) {
      yield* sortWork(edges, (a, b) => a - b)
    } else {
      edges.sort()
    }
    for (let edge = 0; edge < edges.length; edge += 2) {
      if (
        edges[edge + 1] !== edges[edge]! + 1 ||
        // Keys are nonnegative exact integers, often beyond 32 bits. Avoid floating remainder
        // (and bitwise truncation) while checking exactly the same directed-edge parity.
        edges[edge] !== Math.floor(edges[edge]! / 2) * 2 ||
        (edge + 2 < edges.length &&
          Math.floor(edges[edge + 2]! / 2) === Math.floor(edges[edge]! / 2))
      ) {
        return false
      }
      if (edge % 2048 === 0) {
        yield
      }
    }
    return true
  }
  // Distinct closed edges may share coordinates (e.g. a tiny self-contact in an IPG).
  // Welding an already closed indexed mesh would invent a four-face edge and reject it.
  if (yield* paired()) {
    return
  }
  // Split vertices at export seams still need exact-position pairing. No geometry is changed,
  // and both paths require two oppositely directed faces per edge; sampled crossings must close too.
  const order = new Uint32Array(count),
    canonical = new Uint32Array(count)
  for (let i = 0; i < count; i++) {
    order[i] = i
    if (i % 2048 === 0) {
      yield
    }
  }
  // Positions are finite (checked above), so a difference is falsy only when it is zero.
  const compare = (a: number, b: number) => {
    const x = mesh.positions[a * 3]! - mesh.positions[b * 3]!
    if (x !== 0) {
      return x
    }
    const y = mesh.positions[a * 3 + 1]! - mesh.positions[b * 3 + 1]!
    if (y !== 0) {
      return y
    }
    return mesh.positions[a * 3 + 2]! - mesh.positions[b * 3 + 2]!
  }
  if (cooperative) {
    yield* sortWork(order, compare)
  } else {
    order.sort(compare)
  }
  let id = 0
  for (let at = 0; at < count; at++) {
    const i = order[at]!
    if (at !== 0) {
      const previous = order[at - 1]!
      if (
        mesh.positions[i * 3] !== mesh.positions[previous * 3] ||
        mesh.positions[i * 3 + 1] !== mesh.positions[previous * 3 + 1] ||
        mesh.positions[i * 3 + 2] !== mesh.positions[previous * 3 + 2]
      ) {
        id++
      }
    }
    canonical[i] = id
    if (at % 2048 === 0) {
      yield
    }
  }
  if (!(yield* paired(canonical, id + 1))) {
    throw new Error(
      'Stock is open, inconsistently wound, or nonmanifold; no automatic repair is attempted.',
    )
  }
}

/** Eight inline spans per ray, with bounded sparse storage for more complex material layers. */
export class DexelGrid {
  readonly projection: ProjectedStock
  readonly basis: Basis
  readonly nx: number
  readonly ny: number
  readonly pitch: number
  readonly lowU: number
  readonly lowV: number
  readonly state: GridState
  readonly epsilon: number
  bufferBudgetBytes = 0
  overflowCapacityBytes = 0
  version = 0
  materialCells = 0
  private overflowBytes = 0
  private spanScratch = new Float32Array(MAX * 2)
  constructor(
    mesh: TriangleMesh,
    direction: [number, number, number],
    quality: number,
    match?: Pick<DexelGrid, 'basis' | 'pitch' | 'nx' | 'ny' | 'lowU' | 'lowV'>,
    extraBytes = 0,
    sampling: {
      inlineIntervals?: number
      validated?: boolean
      allowEmpty?: boolean
      projection?: ProjectedStock
      faces?: Uint32Array
      deferred?: boolean
      basis?: Basis
      scratchBytes?: number
    } = {},
  ) {
    if (!Number.isInteger(quality) || quality < 48 || quality > DEXEL_LIMITS.quality) {
      throw new Error('Dexel quality must be 48–256 cells on the longest axis.')
    }
    if (!sampling.validated) {
      validateClosedStock(mesh)
    }
    const inline = sampling.inlineIntervals ?? MAX
    if (!Number.isInteger(inline) || inline < 1 || inline > MAX) {
      throw new Error('Invalid inline interval storage.')
    }
    this.basis = match?.basis ?? sampling.basis ?? finishWork(basisWork(mesh, direction))
    // Transform in double precision: Float32 projection can collapse nearby crossings at a new setup.
    this.projection = sampling.projection ?? projectStock(mesh, this.basis)
    const { minU, minV, maxU, maxV } = this.projection
    this.pitch = match?.pitch ?? Math.max(maxU - minU, maxV - minV) / quality
    if (!Number.isFinite(this.pitch) || this.pitch <= 0) {
      throw new Error('Stock has degenerate projected bounds.')
    }
    this.lowU = match?.lowU ?? minU
    this.lowV = match?.lowV ?? minV
    this.nx = match?.nx ?? Math.max(1, Math.ceil((maxU - minU) / this.pitch))
    this.ny = match?.ny ?? Math.max(1, Math.ceil((maxV - minV) / this.pitch))
    this.epsilon = this.pitch * 1e-5
    const cells = this.nx * this.ny
    // Conservative typed-array overlap: decode/topology, hit scratch, all checkpoints, builder,
    // outgoing surface, and two renderer meshes. Runtime/driver allocator overhead is separate.
    const bytes =
      extraBytes +
      mesh.positions.byteLength * 5 +
      mesh.indices.byteLength * 3 +
      cells * (12 + (2 + inline * 8) * 5) +
      DEXEL_LIMITS.quads * 120 * 4
    if (bytes > DEXEL_LIMITS.cpuBytes) {
      throw new RemovalBudgetError('Dexel typed-buffer budget exceeded.')
    }
    this.state = {
      inlineIntervals: inline,
      counts: new Uint16Array(cells),
      depths: new Float32Array(cells * inline * 2),
      overflow: new Map(),
    }
    if (!sampling.deferred) {
      finishWork(this.sampleWork(mesh, sampling, bytes))
    }
  }

  static async create(
    mesh: TriangleMesh,
    direction: [number, number, number],
    quality: number,
    match: ConstructorParameters<typeof DexelGrid>[3],
    extraBytes: number,
    sampling: ConstructorParameters<typeof DexelGrid>[5],
    yieldWork: () => Promise<void>,
  ) {
    if (!sampling?.validated) {
      await validateClosedStockAsync(mesh, yieldWork)
    }
    const basis =
      match?.basis ?? sampling?.basis ?? (await runWork(basisWork(mesh, direction), yieldWork))
    const projection =
      sampling?.projection ?? (await runWork(projectStockWork(mesh, basis), yieldWork))
    const grid = new DexelGrid(mesh, direction, quality, match, extraBytes, {
      ...sampling,
      validated: true,
      basis,
      projection,
      deferred: true,
    })
    const inline = sampling?.inlineIntervals ?? MAX,
      cells = grid.nx * grid.ny
    const bytes =
      extraBytes +
      mesh.positions.byteLength * 5 +
      mesh.indices.byteLength * 3 +
      cells * (12 + (2 + inline * 8) * 5) +
      DEXEL_LIMITS.quads * 120 * 4
    const scratchBytes =
      sampling?.scratchBytes ??
      ('scratchBytes' in yieldWork && typeof yieldWork.scratchBytes === 'number'
        ? yieldWork.scratchBytes
        : undefined)
    await runWork(
      grid.sampleWork(
        mesh,
        { ...sampling, ...(scratchBytes === undefined ? {} : { scratchBytes }) },
        bytes,
      ),
      yieldWork,
    )
    return grid
  }

  private *sampleWork(
    mesh: TriangleMesh,
    sampling: ConstructorParameters<typeof DexelGrid>[5],
    bytes: number,
  ): Generator<void, void> {
    const cells = this.nx * this.ny,
      { positions: projected, minDepth } = this.projection
    const scratchLimit = sampling?.scratchBytes ?? DEXEL_LIMITS.hitBytes
    // Counts/offsets are scratch too. The ordinary foreground reservation is unchanged; the
    // concurrent standby sampler explicitly bounds ALL of its live crossing work arrays.
    const metadataBytes = sampling?.scratchBytes === undefined ? 0 : cells * 8 + 4
    if (metadataBytes > scratchLimit) {
      throw new RemovalBudgetError(
        'Upcoming crossing metadata exceeds shared memory room.',
        'shared-room',
      )
    }
    const counts = new Uint32Array(cells)
    // Two-pass compact crossing storage: complex rays do not reserve a fixed hit count for every cell.
    const { lowU, lowV, pitch, nx, ny } = this
    const rasterize = function* (
      visit: (cell: number, crossing: number) => void,
      depths: boolean,
    ): Generator<void, void> {
      let visited = 0
      for (let entry = 0; entry < (sampling?.faces?.length ?? mesh.indices.length / 3); entry++) {
        if (entry % 256 === 0) {
          yield
        }
        const face = sampling?.faces ? sampling.faces[entry]! : entry * 3
        const a = mesh.indices[face]! * 3,
          b = mesh.indices[face + 1]! * 3,
          c = mesh.indices[face + 2]! * 3
        const ax = projected[a]!,
          ay = projected[a + 1]!,
          bx = projected[b]!,
          by = projected[b + 1]!,
          cx = projected[c]!,
          cy = projected[c + 1]!
        const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax)
        if (area === 0) {
          continue
        }
        const x0 = Math.max(0, Math.ceil((Math.min(ax, bx, cx) - lowU) / pitch - 0.5))
        const x1 = Math.min(nx - 1, Math.floor((Math.max(ax, bx, cx) - lowU) / pitch - 0.5))
        const y0 = Math.max(0, Math.ceil((Math.min(ay, by, cy) - lowV) / pitch - 0.5))
        const y1 = Math.min(ny - 1, Math.floor((Math.max(ay, by, cy) - lowV) / pitch - 0.5))
        const sign = Math.sign(area),
          cax = cx - ax,
          cay = cy - ay,
          bax = bx - ax,
          bay = by - ay
        const slopes = [sign * cay, -sign * bay, sign * (bay - cay)]
        const clipRows =
          Math.abs(area) > 1e-10 * Math.max(cax * cax + cay * cay, bax * bax + bay * bay)
        for (let y = y0; y <= y1; y++) {
          const py = lowV + (y + 0.5) * pitch
          let first = x0,
            last = x1
          if (clipRows) {
            // Clip against the three barycentric half-planes before visiting rays. Wider tolerance
            // than ownedEdge plus a full-ray guard makes this a conservative accelerator only;
            // ownership/depth still use the original exact arithmetic below.
            const constants = [
              -sign * (py - ay) * cax,
              sign * bax * (py - ay),
              Math.abs(area) + sign * (py - ay) * (cax - bax),
            ]
            let low = -Infinity,
              high = Infinity
            for (let edge = 0; edge < 3; edge++) {
              const slope = slopes[edge]!,
                value = constants[edge]!,
                threshold = -Math.abs(area) * 1e-10
              if (slope > 0) {
                low = Math.max(low, ax + (threshold - value) / slope)
              } else if (slope < 0) {
                high = Math.min(high, ax + (threshold - value) / slope)
              } else if (value < threshold) {
                low = Infinity
                break
              }
            }
            first = Math.max(first, Math.ceil((low - lowU) / pitch - 0.5) - 1)
            last = Math.min(last, Math.floor((high - lowU) / pitch - 0.5) + 1)
          }
          for (let x = first; x <= last; x++) {
            if (++visited % 2048 === 0) {
              yield
            }
            const px = lowU + (x + 0.5) * pitch
            const wb = ((px - ax) * cay - (py - ay) * cax) / area
            const wc = (bax * (py - ay) - bay * (px - ax)) / area,
              wa = 1 - wb - wc
            // Half-open triangle footprints assign shared edges to one face, not both. Opposite
            // crossings at a tangency then cancel rather than creating a fake material interval.
            if (
              !ownedEdge(wa, bx, by, cx, cy, sign) ||
              !ownedEdge(wb, cx, cy, ax, ay, sign) ||
              !ownedEdge(wc, ax, ay, bx, by, sign)
            ) {
              continue
            }
            const depth = depths
              ? wa * projected[a + 2]! + wb * projected[b + 2]! + wc * projected[c + 2]!
              : 0
            visit(y * nx + x, depths ? sign * (Math.max(0, depth - minDepth) + 1) : 0)
          }
        }
      }
    }
    // Fine tiles normally have just two crossings per occupied ray. Keep a bounded, tile-local
    // crossing stream so those triangles are rasterized once, not twice. Complex tiles fall back
    // to the same compact two-pass path; neither hit nor aggregate budgets increase.
    let stream =
      cells <= 2048 && metadataBytes + cells * 48 <= scratchLimit
        ? { cells: new Uint32Array(cells * 4), depths: new Float64Array(cells * 4) }
        : undefined
    let streamSize = 0
    yield* rasterize((cell, depth) => {
      counts[cell]!++
      if (stream && streamSize < stream.cells.length) {
        stream.cells[streamSize] = cell
        stream.depths[streamSize++] = depth
      } else {
        stream = undefined
      }
    }, Boolean(stream))
    const offsets = new Uint32Array(cells + 1)
    let maxHits = 0
    for (let cell = 0; cell < cells; cell++) {
      offsets[cell + 1] = offsets[cell]! + counts[cell]!
      maxHits = Math.max(maxHits, counts[cell]!)
      if (metadataBytes + offsets[cell + 1]! * 8 + maxHits * 4 > scratchLimit) {
        if (sampling?.scratchBytes !== undefined) {
          throw new RemovalBudgetError(
            'Upcoming crossing buffers exceed shared memory room.',
            'shared-room',
          )
        }
        throw new RemovalBudgetError('Stock crossing storage exceeds its compact-buffer budget.')
      }
    }
    const crossingBytes = offsets[cells]! * 8 + maxHits * 4
    const streamBytes = stream ? stream.cells.byteLength + stream.depths.byteLength : 0
    if (
      metadataBytes + crossingBytes + streamBytes > scratchLimit ||
      bytes + crossingBytes + streamBytes > DEXEL_LIMITS.cpuBytes
    ) {
      stream = undefined
    }
    if (bytes + crossingBytes > DEXEL_LIMITS.cpuBytes) {
      throw new RemovalBudgetError('Stock crossing buffers exceed the overall overlap budget.')
    }
    // Reserve sparse layers only from actual remaining room. Ordinary one-span grids should not
    // lose quality merely because an unused maximum overflow allocation could have existed.
    this.overflowCapacityBytes = Math.min(
      DEXEL_LIMITS.overflowBytes,
      Math.floor((DEXEL_LIMITS.cpuBytes - bytes - crossingBytes) / 7),
    )
    this.bufferBudgetBytes = bytes + crossingBytes + this.overflowCapacityBytes * 7
    const hits = new Float64Array(offsets[cells]!),
      spans = new Float32Array(maxHits)
    counts.fill(0)
    if (stream) {
      for (let i = 0; i < streamSize; i++) {
        const cell = stream.cells[i]!
        hits[offsets[cell]! + counts[cell]!++] = stream.depths[i]!
        if (i % 2048 === 0) {
          yield
        }
      }
      stream = undefined
    } else {
      yield* rasterize((cell, depth) => {
        hits[offsets[cell]! + counts[cell]!++] = depth
      }, true)
    }
    for (let cell = 0; cell < cells; cell++) {
      if (cell % 256 === 0) {
        yield
      }
      if (offsets[cell] === offsets[cell + 1]) {
        continue
      }
      const ray = hits.subarray(offsets[cell], offsets[cell + 1])
      if (ray.length === 2) {
        if (Math.abs(ray[0]!) > Math.abs(ray[1]!)) {
          const first = ray[0]!
          ray[0] = ray[1]!
          ray[1] = first
        }
      } else if (ray.length > 2) {
        ray.sort((a, b) => Math.abs(a) - Math.abs(b))
      }
      let winding = 0,
        begin = 0,
        used = 0
      for (let i = 0; i < ray.length;) {
        const depth = Math.abs(ray[i]!) - 1 + minDepth
        let delta = 0,
          end = i
        while (end < ray.length && Math.abs(ray[end]!) - Math.abs(ray[i]!) <= this.epsilon) {
          delta += Math.sign(ray[end++]!)
        }
        const next = winding + delta
        if (winding === 0 && next !== 0) {
          begin = depth
        }
        if (winding !== 0 && next === 0 && depth - begin > this.epsilon) {
          spans[used++] = begin
          spans[used++] = depth
        }
        winding = next
        i = end
      }
      if (winding !== 0) {
        throw new Error(
          `Stock crossings do not close at sampled ray ${cell} (${ray.length} intersections); stock was not repaired or filled.`,
        )
      }
      this.writeSpans(cell, spans, used / 2)
    }
    // Volume sums positive span lengths, so `> 0` is its truthiness: false for 0 and NaN.
    if (!sampling?.allowEmpty && !(this.volume() > 0)) {
      throw new Error('Stock contains no resolvable material at this grid pitch.')
    }
  }

  project(point: [number, number, number]): [number, number, number] {
    const p = new Vector3(...point).sub(this.basis.origin)
    return [p.dot(this.basis.u), p.dot(this.basis.v), p.dot(this.basis.w)]
  }

  volume() {
    let length = 0
    for (let cell = 0; cell < this.state.counts.length; cell++) {
      for (let span = 0; span < this.state.counts[cell]!; span++) {
        length +=
          intervalDepth(this.state, cell, span, 1) - intervalDepth(this.state, cell, span, 0)
      }
    }
    return length * this.pitch ** 2
  }

  private writeSpans(cell: number, spans: Float32Array, count: number) {
    const inline = this.state.inlineIntervals ?? MAX
    const previous = this.state.overflow.get(cell)
    const bytes =
      this.overflowBytes -
      (previous ? previous.byteLength + 96 : 0) +
      (count > inline ? count * 8 + 96 : 0)
    if (count > 65535 || bytes > this.overflowCapacityBytes) {
      throw new RemovalBudgetError(
        'Stock layer storage exceeds the bounded sparse-interval budget.',
      )
    }
    if (count > inline) {
      // Reuse the allocation when a sweep leaves the span count unchanged.
      const target = previous?.length === count * 2 ? previous : new Float32Array(count * 2)
      target.set(spans.subarray(0, count * 2))
      this.state.overflow.set(cell, target)
    } else {
      this.state.depths.set(spans.subarray(0, count * 2), cell * inline * 2)
      this.state.overflow.delete(cell)
    }
    this.overflowBytes = bytes
    this.materialCells += Number(count > 0) - Number(this.state.counts[cell]! > 0)
    this.state.counts[cell] = count
  }

  restoreState(state: GridState) {
    this.state.counts.set(state.counts)
    this.state.depths.set(state.depths)
    this.state.overflow.clear()
    for (const [cell, spans] of state.overflow) {
      this.state.overflow.set(cell, spans.slice())
    }
    this.overflowBytes = overflowSize(this.state)
    this.materialCells = this.state.counts.reduce((sum, count) => sum + Number(count > 0), 0)
  }

  restorePacked(state: PackedCheckpoint) {
    this.state.counts.fill(0)
    this.state.overflow.clear()
    this.overflowBytes = 0
    this.materialCells = 0
    let at = 0
    for (let i = 0; i < state.cells.length; i++) {
      const count = state.counts[i]!
      this.writeSpans(state.cells[i]!, state.depths.subarray(at, at + count * 2), count)
      at += count * 2
    }
  }

  subtract(cell: number, lo: number, hi: number, scratch: Float32Array) {
    const { counts } = this.state
    if (counts[cell] === 1) {
      const a = intervalDepth(this.state, cell, 0, 0),
        b = intervalDepth(this.state, cell, 0, 1)
      if (hi <= a || lo >= b) {
        return
      }
      if (lo <= a && hi >= b) {
        counts[cell] = 0
        this.materialCells--
        this.version++
        return
      }
    }
    const required = (counts[cell]! + 1) * 2
    if (scratch.length < required) {
      if (this.spanScratch.length < required) {
        this.spanScratch = new Float32Array(2 ** Math.ceil(Math.log2(required)))
      }
      scratch = this.spanScratch
    }
    let used = 0
    for (let i = 0; i < counts[cell]!; i++) {
      const a = intervalDepth(this.state, cell, i, 0),
        b = intervalDepth(this.state, cell, i, 1)
      if (hi <= a || lo >= b) {
        if (b - a > this.epsilon) {
          scratch[used * 2] = a
          scratch[used * 2 + 1] = b
          used++
        }
      } else {
        const first = Math.min(lo, b),
          second = Math.max(hi, a)
        if (first - a > this.epsilon) {
          scratch[used * 2] = a
          scratch[used * 2 + 1] = first
          used++
        }
        if (b - second > this.epsilon) {
          scratch[used * 2] = second
          scratch[used * 2 + 1] = b
          used++
        }
      }
    }
    let changed = used !== counts[cell]
    for (let i = 0; !changed && i < used * 2; i++) {
      changed = scratch[i] !== intervalDepth(this.state, cell, Math.floor(i / 2), i % 2)
    }
    if (!changed) {
      return
    }
    this.writeSpans(cell, scratch, used)
    this.version++
  }
}

/** Cutting-only revolved polygon sampled radially; never a holder/shank or a mesh boolean. */
export class Cutter {
  readonly radius: number
  readonly lo: Float32Array
  readonly hi: Float32Array
  readonly flat: boolean
  readonly analytic: boolean
  /** NaN when the tool states none, which is never analytic. */
  private readonly cornerRadius: number
  private readonly job: RemovalJob
  constructor(job: RemovalJob) {
    this.job = job
    const polygon = cuttingProfile(job.tool)
    this.radius = Math.max(...polygon.map(([r]) => r))
    this.cornerRadius =
      job.tool.kind === 'BallEndmill' ? this.radius : (job.tool.cornerRadius ?? NaN)
    this.analytic =
      (job.tool.kind === 'BallEndmill' || job.tool.kind === 'RadiusEndmill') &&
      Number.isFinite(this.cornerRadius) &&
      this.cornerRadius > 0 &&
      this.cornerRadius <= this.radius &&
      job.tool.fluteLength >= this.cornerRadius
    this.lo = new Float32Array(257)
    this.hi = new Float32Array(257)
    for (let bin = 0; bin <= 256; bin++) {
      const radius = Math.max(1e-8, this.radius * Math.min(bin / 256, 1 - 1e-8))
      let lo = Infinity,
        hi = -Infinity
      for (let i = 0; i < polygon.length; i++) {
        const a = polygon[i]!,
          b = polygon[(i + 1) % polygon.length]!
        if (a[0] === b[0] || radius < Math.min(a[0], b[0]) || radius > Math.max(a[0], b[0])) {
          continue
        }
        const z = a[1] + ((b[1] - a[1]) * (radius - a[0])) / (b[0] - a[0])
        lo = Math.min(lo, z)
        hi = Math.max(hi, z)
      }
      if (!Number.isFinite(lo) || hi < lo) {
        throw new Error('Cutting profile is not a usable rotational envelope.')
      }
      this.lo[bin] = lo
      this.hi[bin] = hi
    }
    this.flat =
      this.lo.every((v) => Math.abs(v - this.lo[0]!) < 1e-6) &&
      this.hi.every((v) => Math.abs(v - this.hi[0]!) < 1e-6)
  }
  depth(radius: number, table: Float32Array) {
    if (this.analytic) {
      if (table === this.hi) {
        return this.job.tool.fluteLength
      }
      const corner = this.cornerRadius,
        offset = Math.max(0, Math.min(this.radius, radius) - (this.radius - corner))
      return corner - Math.sqrt(Math.max(0, corner * corner - offset * offset))
    }
    const bin = Math.min(256, Math.max(0, (radius / this.radius) * 256)),
      at = Math.min(255, Math.floor(bin))
    return table[at]! + (table[at + 1]! - table[at]!) * (bin - at)
  }
}

export class DexelSimulation {
  readonly grid: DexelGrid
  readonly initial: GridState
  readonly initialVolume: number
  readonly stateBytes: number
  private readonly cutter: Cutter
  private readonly scratch = new Float32Array(MAX * 2)
  private readonly checkpoints: Array<PackedCheckpoint> = []
  private packedBytes = 0
  private checkpointVersion = -1
  private cursor = 0
  private along = 0
  private checkpointBucket = 0
  seconds = 0
  restoredFrom = 0
  readonly job: RemovalJob
  private readonly indexed: { moves: Uint32Array; projected: Float64Array; cutter: Cutter }
  private readonly sweepTolerance: number
  constructor(
    job: RemovalJob,
    grid: DexelGrid,
    indexed: { moves: Uint32Array; projected: Float64Array; cutter: Cutter },
    sweepTolerance = 0,
  ) {
    this.job = job
    this.indexed = indexed
    this.sweepTolerance = sweepTolerance
    this.grid = grid
    this.initial = copyState(this.grid.state)
    this.initialVolume = this.grid.volume()
    this.cutter = indexed.cutter
    this.stateBytes =
      (this.initial.counts.byteLength + this.initial.depths.byteLength) *
        (2 + DEXEL_LIMITS.checkpoints) +
      overflowSize(this.initial) * (2 + DEXEL_LIMITS.checkpoints)
    if (this.stateBytes > 32 * 1024 ** 2) {
      throw new RemovalBudgetError('Dexel state/checkpoint budget exceeded.')
    }
  }

  private restore(target: number) {
    const checkpoint = this.checkpoints
      .filter((c) => c.time <= target)
      .sort((a, b) => b.time - a.time)[0]
    if (checkpoint) {
      this.grid.restorePacked(checkpoint)
    } else {
      this.grid.restoreState(this.initial)
    }
    this.grid.version++
    this.cursor = checkpoint?.move ?? 0
    this.along = checkpoint?.along ?? 0
    this.seconds = checkpoint?.time ?? 0
    this.restoredFrom = this.seconds
  }

  /** Exact continuous cylindrical sweep for flat tools; bounded spatial samples for shaped tips. */
  private sweep(a: [number, number, number], b: [number, number, number]) {
    if (this.grid.materialCells === 0) {
      return
    }
    const grid = this.grid,
      r = this.cutter.radius + this.sweepTolerance,
      dx = b[0] - a[0],
      dy = b[1] - a[1],
      dz = b[2] - a[2],
      d2 = dx * dx + dy * dy
    const x0 = Math.max(0, Math.ceil((Math.min(a[0], b[0]) - r - grid.lowU) / grid.pitch - 0.5)),
      x1 = Math.min(
        grid.nx - 1,
        Math.floor((Math.max(a[0], b[0]) + r - grid.lowU) / grid.pitch - 0.5),
      )
    const y0 = Math.max(0, Math.ceil((Math.min(a[1], b[1]) - r - grid.lowV) / grid.pitch - 0.5)),
      y1 = Math.min(
        grid.ny - 1,
        Math.floor((Math.max(a[1], b[1]) + r - grid.lowV) / grid.pitch - 0.5),
      )
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const cell = y * grid.nx + x
        if (grid.state.counts[cell]! === 0) {
          continue
        }
        const ox = grid.lowU + (x + 0.5) * grid.pitch - a[0],
          oy = grid.lowV + (y + 0.5) * grid.pitch - a[1]
        let t0 = 0,
          t1 = 1,
          nearest = 0
        if (d2 > 1e-16) {
          nearest = (ox * dx + oy * dy) / d2
          const perpendicular = Math.max(0, ox * ox + oy * oy - nearest * nearest * d2)
          if (perpendicular > r * r) {
            continue
          }
          const half = Math.sqrt((r * r - perpendicular) / d2)
          t0 = Math.max(0, nearest - half)
          t1 = Math.min(1, nearest + half)
          if (t0 > t1) {
            continue
          }
        } else if (ox * ox + oy * oy > r * r) {
          continue
        }
        let lo = Math.min(a[2] + dz * t0, a[2] + dz * t1) + this.cutter.lo[0]!
        let hi = Math.max(a[2] + dz * t0, a[2] + dz * t1) + this.cutter.hi[0]!
        if (this.cutter.analytic) {
          const depthAt = (t: number) =>
            a[2] +
            dz * t +
            this.cutter.depth(
              Math.max(0, Math.hypot(ox - dx * t, oy - dy * t) - this.sweepTolerance),
              this.cutter.lo,
            )
          // Radius/ball lower envelopes are convex along a straight fixed-axis move. Minimize
          // continuously rather than approximating the corner arc with the display polygon.
          const closest = Math.max(t0, Math.min(t1, nearest))
          lo = Math.min(depthAt(t0), depthAt(t1), depthAt(closest))
          if (Math.abs(dz) > 1e-8 && t1 > t0) {
            let left = t0,
              right = t1
            const ratio = (Math.sqrt(5) - 1) / 2
            let first = right - ratio * (right - left),
              second = left + ratio * (right - left)
            let firstDepth = depthAt(first),
              secondDepth = depthAt(second)
            for (let iteration = 0; iteration < 28; iteration++) {
              if (firstDepth < secondDepth) {
                right = second
                second = first
                secondDepth = firstDepth
                first = right - ratio * (right - left)
                firstDepth = depthAt(first)
              } else {
                left = first
                first = second
                firstDepth = secondDepth
                second = left + ratio * (right - left)
                secondDepth = depthAt(second)
              }
            }
            lo = Math.min(lo, depthAt((left + right) / 2))
          }
          hi = Math.max(a[2] + dz * t0, a[2] + dz * t1) + this.job.tool.fluteLength
        } else if (!this.cutter.flat) {
          lo = Infinity
          hi = -Infinity
          const samples = Math.max(
            2,
            Math.min(32, Math.ceil((Math.sqrt(d2) * (t1 - t0)) / (grid.pitch * 0.5))),
          )
          for (let n = 0; n <= samples + 1; n++) {
            const t =
              n > samples ? Math.max(t0, Math.min(t1, nearest)) : t0 + ((t1 - t0) * n) / samples
            const distance = Math.max(
                0,
                Math.hypot(ox - dx * t, oy - dy * t) - this.sweepTolerance,
              ),
              z = a[2] + dz * t
            lo = Math.min(lo, z + this.cutter.depth(distance, this.cutter.lo))
            hi = Math.max(hi, z + this.cutter.depth(distance, this.cutter.hi))
          }
        }
        grid.subtract(cell, lo - this.sweepTolerance, hi + this.sweepTolerance, this.scratch)
      }
    }
  }

  /** Process every intervening move. The worker yields between short chunks, not between frames. */
  advance(target: number, budgetMs = 8): boolean {
    if (!Number.isFinite(target)) {
      throw new Error('Invalid target time.')
    }
    target = Math.max(0, Math.min(this.job.timeline.total, target))
    if (
      target < this.seconds - 1e-8 ||
      this.checkpoints.some(
        (checkpoint) => checkpoint.time > this.seconds && checkpoint.time <= target,
      )
    ) {
      this.restore(target)
    }
    const start = performance.now(),
      { timeline } = this.job
    const length = this.indexed.moves.length
    while (this.cursor < length) {
      const i = this.indexed.moves[this.cursor]!,
        before = i === 0 ? 0 : timeline.ends[i - 1]!,
        end = timeline.ends[i]!
      if (before >= target && target < timeline.total) {
        this.seconds = target
        break
      }
      const fraction =
        end > before ? Math.max(0, Math.min(1, (target - before) / (end - before))) : 1
      if (fraction <= this.along && fraction < 1) {
        break
      }
      if (timeline.kinds[i] !== 2) {
        const at = i * 6
        const a: [number, number, number] = [
          this.indexed.projected[at]!,
          this.indexed.projected[at + 1]!,
          this.indexed.projected[at + 2]!,
        ]
        const b: [number, number, number] = [
          this.indexed.projected[at + 3]!,
          this.indexed.projected[at + 4]!,
          this.indexed.projected[at + 5]!,
        ]
        const dx = b[0] - a[0],
          dy = b[1] - a[1],
          dz = b[2] - a[2]
        this.sweep(
          [a[0] + dx * this.along, a[1] + dy * this.along, a[2] + dz * this.along],
          [a[0] + dx * fraction, a[1] + dy * fraction, a[2] + dz * fraction],
        )
      }
      this.seconds = Math.min(end, target)
      this.along = fraction
      if (fraction === 1) {
        this.cursor++
        this.along = 0
      }
      const bucket = Math.floor((this.seconds / timeline.total) * 32)
      if (
        bucket > this.checkpointBucket &&
        this.seconds < timeline.total &&
        this.checkpointVersion !== this.grid.version
      ) {
        let spans = 0
        for (const count of this.grid.state.counts) {
          spans += count
        }
        const bytes = this.grid.materialCells * 4 + spans * 8
        const capacity =
          (this.initial.counts.byteLength +
            this.initial.depths.byteLength +
            overflowSize(this.initial)) *
          DEXEL_LIMITS.checkpoints
        if (bytes <= capacity) {
          const cells = new Uint16Array(this.grid.materialCells),
            counts = new Uint16Array(cells.length),
            depths = new Float32Array(spans * 2)
          let cellAt = 0,
            at = 0
          for (let cell = 0; cell < this.grid.state.counts.length; cell++) {
            const count = this.grid.state.counts[cell]!
            if (count === 0) {
              continue
            }
            cells[cellAt] = cell
            counts[cellAt++] = count
            for (let span = 0; span < count; span++) {
              depths[at++] = intervalDepth(this.grid.state, cell, span, 0)
              depths[at++] = intervalDepth(this.grid.state, cell, span, 1)
            }
          }
          // Same checkpoint byte reservation, but pack only occupied rays.
          while (this.packedBytes + bytes > capacity || this.checkpoints.length >= 32) {
            const oldest = this.checkpoints.shift()
            if (oldest === undefined) {
              throw new Error('Checkpoint room is exhausted with no checkpoint to evict.')
            }
            this.packedBytes -=
              oldest.cells.byteLength + oldest.counts.byteLength + oldest.depths.byteLength
          }
          this.checkpoints.push({
            cells,
            counts,
            depths,
            time: this.seconds,
            move: this.cursor,
            along: this.along,
          })
          this.packedBytes += bytes
        }
        this.checkpointBucket = bucket
        this.checkpointVersion = this.grid.version
      }
      if (this.seconds >= target || performance.now() - start >= budgetMs) {
        break
      }
    }
    if (this.cursor >= length) {
      this.seconds = target
    }
    return this.seconds >= target - 1e-8
  }

  get retainedStateBytes() {
    return [this.grid.state, this.initial, ...this.checkpoints].reduce(
      (bytes, state) =>
        bytes +
        state.counts.byteLength +
        state.depths.byteLength +
        ('cells' in state ? state.cells.byteLength : overflowSize(state)),
      0,
    )
  }
}
