import {
  DexelGrid,
  DexelSimulation,
  DEXEL_LIMITS,
  intervalDepth,
  validateClosedStockAsync,
  projectStockWork,
  Cutter,
  type ProjectedStock,
} from './dexels'
import { RemovalBudgetError } from './errors'
import { cuttingProfile, validateJobAsync, type RemovalJob, type TriangleMesh } from './input'
import { INDEX_BYTES, indexFacesAsync, indexMovesAsync, projectMoveWork, tileOf } from './spatial'
import { runWork, yieldTask, yieldDue } from './work'
import { RemovalInterrupted, RemovalPreparationPressure } from './interrupted'
import {
  finishSurface,
  gridSurface,
  surfaceBuffer,
  surfaceCounter,
  type SurfaceBuffer,
} from './surface'

import { REMOVAL_LIMITS } from './limits'
const TILE = REMOVAL_LIMITS.tileSize
const MAX_TILES = REMOVAL_LIMITS.tiles
export interface AnchoredSources {
  reference: DexelGrid
  after: ProjectedStock
  moves: Float64Array
  cutter: Cutter
  coarseAfter?: DexelGrid
  timings?: Record<string, number>
}
export const prepareAnchoredSourcesAsync = async (
  job: RemovalJob,
  before: TriangleMesh,
  after: TriangleMesh,
  yieldWork: () => Promise<void>,
): Promise<AnchoredSources> => {
  const timings: Record<string, number> = {},
    start = performance.now()
  await validateJobAsync(job, yieldWork)
  await validateClosedStockAsync(before, yieldWork)
  await validateClosedStockAsync(after, yieldWork)
  timings.validationMs = performance.now() - start
  const referenceStart = performance.now()
  const reference = await DexelGrid.create(
    before,
    job.direction,
    48,
    undefined,
    0,
    { validated: true },
    yieldWork,
  )
  const projection = await runWork(projectStockWork(after, reference.basis), yieldWork)
  const moves = await runWork(projectMoveWork(job, reference.basis), yieldWork)
  timings.projectionAndReferenceMs = performance.now() - referenceStart
  return { reference, after: projection, moves, cutter: new Cutter(job), timings }
}
const stateBytes = (grid: DexelGrid) =>
  grid.state.counts.byteLength +
  grid.state.depths.byteLength +
  Array.from(grid.state.overflow.values()).reduce(
    (bytes, spans) => bytes + spans.byteLength + 96,
    0,
  )

export interface AnchoredStats {
  surfaceQuads: number
  pitch: number
  sweepTolerance: number
  tiles: number
  cells: number
  initialRemovedVolume: number
  remainingVolume: number
  maximumRemainingThickness: number
  endpointAddedVolume: number
  bufferBudgetBytes: number
  initMs: number
  preparation?: Record<string, number>
}
export interface TileSurface {
  id: string
  mesh: ReturnType<typeof finishSurface>
}

/** Experimental exact after-IPG plus a finely sampled, cutter-driven before-minus-after shell. */
export class AnchoredSession {
  private readonly tiles = new Map<string, DexelSimulation>()
  private buffer: SurfaceBuffer | null = null
  private version = 0
  private initialized = false
  private builtVersions: Array<number> = []
  private initialRemovedVolume = 0
  private endpointAddedVolume = 0
  private initMs = 0
  private budgetBytes = 0
  private surfaceQuads = DEXEL_LIMITS.quads
  private indexBytes = 0
  private initialStateBudget = 0
  private tileQuads: Array<number> = []
  private readonly tileStats = new Map<
    string,
    { version: number; volume: number; thickness: number }
  >()
  private preparationLimit = Infinity
  private preparationResidentBytes = 0
  private sharedReservation: () => number = () => 0
  private timings: Record<string, number> = {}
  private readonly job: RemovalJob
  private readonly before: TriangleMesh
  private readonly after: TriangleMesh
  readonly pitch: number
  private extraBytes: number
  private yieldWork: () => Promise<void>
  readonly sweepTolerance: number
  private sources: AnchoredSources | undefined
  constructor(
    job: RemovalJob,
    before: TriangleMesh,
    after: TriangleMesh,
    pitch = 0.1,
    extraBytes = 0,
    yieldWork: () => Promise<void> = yieldTask,
    sweepTolerance = 0,
    sources?: AnchoredSources,
  ) {
    this.job = job
    this.before = before
    this.after = after
    this.pitch = pitch
    this.extraBytes = extraBytes
    this.yieldWork = yieldWork
    this.sweepTolerance = sweepTolerance
    this.sources = sources
    if (!Number.isFinite(pitch) || pitch < 0.025 || pitch > 1) {
      throw new Error('Anchored sampling pitch must be 0.025–1 mm.')
    }
    if (!Number.isFinite(sweepTolerance) || sweepTolerance < 0 || sweepTolerance > 0.025) {
      throw new Error(
        'Anchored sweep tolerance must be 0–0.025 mm and is applied only inside the IPG delta.',
      )
    }
  }

  private checkBudget(initializing = false) {
    const states = initializing
      ? this.initialStateBudget
      : Array.from(this.tiles.values()).reduce(
          (bytes, tile) =>
            bytes +
            Math.max(
              tile.retainedStateBytes,
              Math.max(
                stateBytes(tile.grid),
                tile.initial.counts.byteLength +
                  tile.initial.depths.byteLength +
                  Array.from(tile.initial.overflow.values()).reduce(
                    (sum, spans) => sum + spans.byteLength + 96,
                    0,
                  ),
              ) *
                (2 + DEXEL_LIMITS.checkpoints),
            ),
          0,
        )
    // One shared builder, outgoing mesh, renderer/GPU overlap, source projection/topology and tile scratch.
    const baseBytes =
      this.extraBytes +
      this.indexBytes +
      (this.sources?.moves.byteLength ?? 0) +
      (this.sources?.coarseAfter ? stateBytes(this.sources.coarseAfter) : 0) +
      states +
      (this.before.positions.byteLength + this.after.positions.byteLength) * 5 +
      (this.before.indices.byteLength + this.after.indices.byteLength) * 3 +
      DEXEL_LIMITS.hitBytes
    // A prepared session has no builder, outgoing shell or seek checkpoints yet. Ray scratch
    // is sequential on the shared worker, already reserved by the foreground session.
    this.preparationResidentBytes = baseBytes - DEXEL_LIMITS.hitBytes - (states * 3) / 5
    if (!this.buffer && this.preparationResidentBytes > this.preparationLimit) {
      throw new RemovalBudgetError(
        'Upcoming removal preparation exceeds shared memory room.',
        'shared-room',
      )
    }
    const capacity = Math.min(
      DEXEL_LIMITS.quads,
      Math.floor((DEXEL_LIMITS.cpuBytes - baseBytes) / (120 * 4)),
    )
    if (capacity < 1 || (this.buffer && capacity < this.surfaceQuads)) {
      throw new RemovalBudgetError(
        'Anchored source/state buffers leave insufficient surface overlap capacity.',
      )
    }
    if (!this.buffer) {
      this.surfaceQuads = capacity
    }
    this.budgetBytes = baseBytes + this.surfaceQuads * 120 * 4
    if (this.budgetBytes + this.sharedReservation() > DEXEL_LIMITS.overlapBytes) {
      throw new RemovalPreparationPressure(
        'Evict upcoming preparation before foreground allocation.',
      )
    }
    if (this.budgetBytes > DEXEL_LIMITS.cpuBytes) {
      throw new RemovalBudgetError(
        `Anchored shell exceeds its ${DEXEL_LIMITS.cpuBytes / 1024 ** 2} MiB simulation budget; increase pitch explicitly.`,
      )
    }
  }

  async initialize(prepareOnly = false, preparationLimit = Infinity) {
    if (this.initialized) {
      return
    }
    const start = performance.now()
    this.preparationLimit = preparationLimit
    this.sources ??= await prepareAnchoredSourcesAsync(
      this.job,
      this.before,
      this.after,
      this.yieldWork,
    )
    this.timings = { ...this.sources.timings }
    this.checkBudget(true)
    const { reference } = this.sources
    const width = reference.nx * reference.pitch,
      height = reference.ny * reference.pitch
    const tileSize = TILE * this.pitch
    const columns = Math.ceil(width / tileSize),
      rows = Math.ceil(height / tileSize)
    const radius =
      Math.max(...cuttingProfile(this.job.tool).map(([r]) => r)) + this.pitch + this.sweepTolerance
    const candidates = new Set<string>()
    const addRegion = (lowU: number, lowV: number, highU: number, highV: number) => {
      const x0 = Math.max(0, Math.floor((lowU - reference.lowU) / tileSize)),
        x1 = Math.min(columns - 1, Math.floor((highU - reference.lowU) / tileSize)),
        y0 = Math.max(0, Math.floor((lowV - reference.lowV) / tileSize)),
        y1 = Math.min(rows - 1, Math.floor((highV - reference.lowV) / tileSize))
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
          candidates.add(`${x},${y}`)
          if (candidates.size > MAX_TILES) {
            throw new RemovalBudgetError('Anchored initialization exceeds 2,048 candidate tiles.')
          }
        }
      }
    }
    // Coarse endpoint differences seed additional regions too. A missed/unsupported sweep must
    // leave stock behind, not expose the after-IPG early merely because no cutter footprint found it.
    const coarseStart = performance.now()
    const coarseAfter = (this.sources.coarseAfter ??= await DexelGrid.create(
      this.after,
      this.job.direction,
      48,
      reference,
      0,
      {
        validated: true,
        projection: this.sources.after,
      },
      this.yieldWork,
    ))
    this.timings.coarseAfterMs = performance.now() - coarseStart
    for (let cell = 0; cell < reference.state.counts.length; cell++) {
      let removed = 0
      for (let i = 0; i < reference.state.counts[cell]!; i++) {
        const lo = intervalDepth(reference.state, cell, i, 0),
          hi = intervalDepth(reference.state, cell, i, 1)
        let common = 0
        for (let j = 0; j < coarseAfter.state.counts[cell]!; j++) {
          common += Math.max(
            0,
            Math.min(hi, intervalDepth(coarseAfter.state, cell, j, 1)) -
              Math.max(lo, intervalDepth(coarseAfter.state, cell, j, 0)),
          )
        }
        removed += hi - lo - common
      }
      if (removed > reference.epsilon) {
        const u = reference.lowU + (cell % reference.nx) * reference.pitch,
          v = reference.lowV + Math.floor(cell / reference.nx) * reference.pitch
        addRegion(
          u - reference.pitch,
          v - reference.pitch,
          u + reference.pitch * 2,
          v + reference.pitch * 2,
        )
      }
    }
    // Include the complete projected footprint of every cutting/lead move, not just coarse delta hits.
    // Small removed features can be absent from a coarse prepass; they must not be skipped.
    let candidatesYieldedAt = performance.now()
    for (let move = 0; move < this.job.timeline.ends.length; move++) {
      if (move % 256 === 0 && yieldDue(this.yieldWork, candidatesYieldedAt, 2)) {
        await this.yieldWork()
        candidatesYieldedAt = performance.now()
      }
      if (this.job.timeline.kinds[move] === 2) {
        continue
      }
      const at = move * 6,
        p = this.sources.moves
      addRegion(
        Math.min(p[at]!, p[at + 3]!) - radius,
        Math.min(p[at + 1]!, p[at + 4]!) - radius,
        Math.max(p[at]!, p[at + 3]!) + radius,
        Math.max(p[at + 1]!, p[at + 4]!) + radius,
      )
    }
    const layoutIndex = {
      lowU: reference.lowU,
      lowV: reference.lowV,
      size: tileSize,
      columns,
      rows,
    }
    const indexLimit = Math.min(INDEX_BYTES, this.preparationLimit - this.preparationResidentBytes)
    const indexStart = performance.now(),
      sources = this.sources
    const buildIndices = async () => {
      try {
        const beforeIndex = await indexFacesAsync(
          [this.before, reference.projection, candidates, layoutIndex, indexLimit],
          this.yieldWork,
        )
        const afterIndex = await indexFacesAsync(
          [this.after, sources.after, candidates, layoutIndex, indexLimit - beforeIndex.bytes],
          this.yieldWork,
        )
        const moveIndex = await indexMovesAsync(
          [
            this.job,
            sources.moves,
            radius,
            candidates,
            layoutIndex,
            indexLimit - beforeIndex.bytes - afterIndex.bytes,
          ],
          this.yieldWork,
        )
        return { beforeIndex, afterIndex, moveIndex }
      } catch (error) {
        if (indexLimit < INDEX_BYTES && error instanceof RemovalBudgetError) {
          throw new RemovalBudgetError(
            'Upcoming spatial preparation exceeds shared memory room.',
            'shared-room',
          )
        }
        throw error
      }
    }
    const { beforeIndex, afterIndex, moveIndex } = await buildIndices()
    this.timings.indicesMs = performance.now() - indexStart
    this.indexBytes = beforeIndex.bytes + afterIndex.bytes + moveIndex.bytes
    const counter = surfaceCounter(DEXEL_LIMITS.quads)
    let yieldedAt = performance.now()
    const tileStart = yieldedAt
    for (const key of candidates) {
      const [x, y] = tileOf(key)
      const layout = {
        basis: reference.basis,
        pitch: this.pitch,
        nx: TILE,
        ny: TILE,
        lowU: reference.lowU + x * tileSize,
        lowV: reference.lowV + y * tileSize,
      }
      const sampling = { inlineIntervals: 1, validated: true, allowEmpty: true }
      const beforeFaces = beforeIndex.lists.get(key),
        afterFaces = afterIndex.lists.get(key),
        moves = moveIndex.lists.get(key)
      if (!beforeFaces || !afterFaces || !moves) {
        throw new Error('Every candidate tile has an index list.')
      }
      const grid = await DexelGrid.create(
        this.before,
        this.job.direction,
        48,
        layout,
        0,
        {
          ...sampling,
          projection: reference.projection,
          faces: beforeFaces,
        },
        this.yieldWork,
      )
      const expected = await DexelGrid.create(
        this.after,
        this.job.direction,
        48,
        layout,
        0,
        {
          ...sampling,
          projection: this.sources.after,
          faces: afterFaces,
        },
        this.yieldWork,
      )
      const volume = grid.volume(),
        scratch = new Float32Array(16)
      for (let cell = 0; cell < grid.state.counts.length; cell++) {
        for (let span = 0; span < expected.state.counts[cell]!; span++) {
          grid.subtract(
            cell,
            intervalDepth(expected.state, cell, span, 0),
            intervalDepth(expected.state, cell, span, 1),
            scratch,
          )
        }
      }
      const removed = grid.volume()
      this.endpointAddedVolume += Math.max(0, expected.volume() - (volume - removed))
      if (removed > 0) {
        this.tiles.set(
          key,
          new DexelSimulation(
            this.job,
            grid,
            {
              moves,
              projected: this.sources.moves,
              cutter: this.sources.cutter,
            },
            this.sweepTolerance,
          ),
        )
        this.initialRemovedVolume += removed
        this.initialStateBudget += stateBytes(grid) * (2 + DEXEL_LIMITS.checkpoints)
        this.checkBudget(true)
        counter.capacity = this.surfaceQuads
        gridSurface(grid, counter)
        if (counter.quads > this.surfaceQuads) {
          throw new RemovalBudgetError(
            'Anchored initial surface exceeds its aggregate overlap capacity.',
          )
        }
      }
      if (yieldDue(this.yieldWork, yieldedAt, 2)) {
        await this.yieldWork()
        yieldedAt = performance.now()
      }
    }
    this.checkBudget()
    this.timings.tilesMs = performance.now() - tileStart
    if (!prepareOnly) {
      this.buffer = surfaceBuffer(this.surfaceQuads)
    }
    this.initialized = true
    this.initMs = performance.now() - start
    this.checkBudget()
  }

  get preparationBytes() {
    return this.preparationResidentBytes
  }
  reserveShared(bytes: () => number) {
    this.sharedReservation = bytes
  }
  reserveEndpoint(bytes: number, yieldWork = this.yieldWork) {
    this.extraBytes = bytes
    this.preparationLimit = Infinity
    this.yieldWork = yieldWork
    this.checkBudget()
  }

  stats(): AnchoredStats {
    let maximumRemainingThickness = 0,
      remainingVolume = 0
    for (const [id, tile] of this.tiles) {
      const cached = this.tileStats.get(id)
      if (cached?.version === tile.grid.version) {
        remainingVolume += cached.volume
        maximumRemainingThickness = Math.max(maximumRemainingThickness, cached.thickness)
        continue
      }
      let thickness = 0
      for (let cell = 0; cell < tile.grid.state.counts.length; cell++) {
        for (let span = 0; span < tile.grid.state.counts[cell]!; span++) {
          thickness = Math.max(
            thickness,
            intervalDepth(tile.grid.state, cell, span, 1) -
              intervalDepth(tile.grid.state, cell, span, 0),
          )
        }
      }
      const volume = tile.grid.volume()
      this.tileStats.set(id, { version: tile.grid.version, volume, thickness })
      remainingVolume += volume
      maximumRemainingThickness = Math.max(maximumRemainingThickness, thickness)
    }
    return {
      surfaceQuads: this.surfaceQuads,
      pitch: this.pitch,
      sweepTolerance: this.sweepTolerance,
      tiles: this.tiles.size,
      cells: this.tiles.size * TILE * TILE,
      initialRemovedVolume: this.initialRemovedVolume,
      remainingVolume,
      maximumRemainingThickness,
      endpointAddedVolume: this.endpointAddedVolume,
      bufferBudgetBytes: this.budgetBytes,
      initMs: this.initMs,
      preparation: this.timings,
    }
  }

  async target(
    seconds: number,
    acknowledgedVersion: number,
    cancelled: () => boolean = () => false,
  ) {
    if (!Number.isFinite(seconds)) {
      throw new Error('Invalid anchored target time.')
    }
    await this.initialize()
    this.buffer ??= surfaceBuffer(this.surfaceQuads)
    const versions: Array<number> = []
    let yieldedAt = performance.now()
    const check = () => {
      if (cancelled()) {
        throw new RemovalInterrupted('Superseded removal seek.')
      }
    }
    check()
    for (const simulation of this.tiles.values()) {
      while (!simulation.advance(seconds, 6)) {
        await this.yieldWork()
        check()
        yieldedAt = performance.now()
      }
      versions.push(simulation.grid.version)
      if (performance.now() - yieldedAt >= 6) {
        await this.yieldWork()
        check()
        yieldedAt = performance.now()
      }
    }
    this.checkBudget()
    const changed =
      versions.length !== this.builtVersions.length ||
      versions.some((v, i) => v !== this.builtVersions[i])
    let tiles: Array<TileSurface> | undefined
    const reset = acknowledgedVersion !== this.version
    if (changed || reset) {
      tiles = []
      const quads = this.tileQuads.slice()
      let index = 0
      for (const [id, simulation] of this.tiles) {
        if (reset || versions[index] !== this.builtVersions[index]) {
          this.buffer.quads = 0
          gridSurface(simulation.grid, this.buffer)
          quads[index] = this.buffer.quads
          tiles.push({ id, mesh: finishSurface(this.buffer) })
        }
        index++
        if (performance.now() - yieldedAt >= 6) {
          await this.yieldWork()
          check()
          yieldedAt = performance.now()
        }
      }
      if (quads.reduce((sum, count) => sum + count, 0) > this.surfaceQuads) {
        throw new RemovalBudgetError(
          'Anchored tiled surface exceeds its aggregate overlap capacity.',
        )
      }
      this.tileQuads = quads
    }
    if (tiles) {
      this.version++
      this.builtVersions = versions
    }
    return {
      tiles,
      reset,
      meshVersion: this.version,
      seconds: Math.max(0, Math.min(seconds, this.job.timeline.total)),
      stats: this.stats(),
    }
  }
}
