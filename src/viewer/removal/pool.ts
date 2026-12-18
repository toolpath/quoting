import type { RemovalWorker } from './client'
import type { RemovalReply, RemovalRequest, RemovalScope } from './protocol'
import { REMOVAL_LIMITS } from './limits'
const OVERLAP_BYTES = REMOVAL_LIMITS.overlapBytes
// Standby grids use an enforced smaller crossing-scratch cap, never a smaller sampling pitch.
const SCRATCH_BYTES = REMOVAL_LIMITS.standbyScratchBytes

interface Lane {
  worker: RemovalWorker
  scope: RemovalScope | null
  reservation: number
  releasing: Promise<void> | null
  releaseSequence: number | null
}
/** Two physical lanes, one shared memory gate. Handoff promotes the prepared worker itself. */
export class RemovalWorkerPool implements RemovalWorker {
  onmessage: RemovalWorker['onmessage'] = null
  onerror: RemovalWorker['onerror'] = null
  private lanes: Array<Lane> = []
  private active: Lane
  private scope: RemovalScope | null = null
  private activeBytes = Infinity
  private readonly cached = new Map<string, { lane: Lane; bytes: number; priority: number }>()
  private pending: {
    lane: Lane
    actionId: string
    sequence: number
    generation: number
    priority: number
  } | null = null
  private readonly releases = new Map<number, () => void>()
  private readonly reservations = new Map<
    number,
    { lane: Lane; resolve: (admitted: boolean) => void }
  >()
  private control = -1_000_000
  private disposed = false
  private playing = false
  private wanted = new Set<string>()
  private lastHealth = -Infinity
  private frames = new Float64Array(48)
  private orderedFrames = new Float64Array(48)
  private frameCount = 0
  private frameCursor = 0
  private baselineFrameMs = 16.7
  private coolingUntil = 0
  private allowance = 1
  private pausedTarget: number | null = null
  private readonly create: () => RemovalWorker
  constructor(create: () => RemovalWorker) {
    this.create = create
    this.active = this.lane()
  }
  private lane() {
    const lane: Lane = {
      worker: this.create(),
      scope: null,
      reservation: 0,
      releasing: null,
      releaseSequence: null,
    }
    lane.worker.onmessage = (event) => this.receive(lane, event.data)
    lane.worker.onerror = (event) => this.failure(lane, event)
    this.lanes.push(lane)
    return lane
  }
  private failure(lane: Lane, event: ErrorEvent) {
    if (this.disposed || !this.lanes.includes(lane)) {
      return
    }
    if (lane === this.active) {
      this.onerror?.(event)
      return
    }
    // Optional preparation must not take down the foreground. Termination releases the dead
    // lane's reservation, including a release that can no longer receive an acknowledgment.
    const pending = this.pending?.lane === lane ? this.pending : null
    if (pending) {
      this.pending = null
    }
    for (const [id, entry] of this.cached) {
      if (entry.lane === lane) {
        this.cached.delete(id)
      }
    }
    lane.worker.onmessage = null
    lane.worker.onerror = null
    lane.worker.terminate()
    this.lanes = this.lanes.filter((candidate) => candidate !== lane)
    lane.reservation = 0
    for (const [sequence, reservation] of this.reservations) {
      if (reservation.lane === lane) {
        this.reservations.delete(sequence)
        reservation.resolve(false)
      }
    }
    if (lane.releaseSequence !== null) {
      const done = this.releases.get(lane.releaseSequence)
      this.releases.delete(lane.releaseSequence)
      done?.()
    }
    this.syncRoom()
    this.emit({
      ...this.identity(),
      actionId: pending?.actionId ?? this.identity().actionId,
      generation: pending?.generation ?? this.identity().generation,
      sequence: pending?.sequence ?? 0,
      type: 'preparation',
      cached: false,
      bytes: 0,
    })
  }
  private identity(): RemovalScope {
    return this.scope ?? { partRun: '', actionId: '', generation: 0 }
  }
  private emit(reply: RemovalReply) {
    if (reply.type === 'preparation') {
      reply = {
        ...reply,
        entries: Array.from(this.cached, ([actionId, entry]) => ({
          actionId,
          bytes: entry.bytes,
          priority: entry.priority,
        })),
      }
    }
    this.onmessage?.(new MessageEvent('message', { data: reply }))
  }
  private otherBytes() {
    return this.lanes
      .filter((lane) => lane !== this.active)
      .reduce((sum, lane) => sum + lane.reservation, 0)
  }
  private cacheBytes(lane: Lane) {
    return Array.from(this.cached.values())
      .filter((entry) => entry.lane === lane)
      .reduce((sum, entry) => sum + entry.bytes, 0)
  }
  private syncRoom() {
    if (this.disposed || !this.scope) {
      return
    }
    this.active.worker.postMessage(
      { ...this.scope, sequence: 0, type: 'room', bytes: this.otherBytes() },
      [],
    )
  }
  private reserveRoom() {
    const sequence = --this.control
    return new Promise<boolean>((resolve) => {
      this.reservations.set(sequence, { lane: this.active, resolve })
      this.active.worker.postMessage(
        { ...this.identity(), sequence, type: 'room', bytes: this.otherBytes() },
        [],
      )
    })
  }
  private release(lane: Lane): Promise<void> {
    if (lane.releasing) {
      return lane.releasing
    }
    for (const [id, entry] of this.cached) {
      if (entry.lane === lane) {
        this.cached.delete(id)
      }
    }
    if (this.pending?.lane === lane) {
      this.pending = null
    }
    const sequence = --this.control
    lane.releaseSequence = sequence
    lane.releasing = new Promise<void>((resolve) => {
      this.releases.set(sequence, () => {
        lane.reservation = 0
        lane.scope = null
        lane.releasing = null
        lane.releaseSequence = null
        this.syncRoom()
        resolve()
      })
      lane.worker.postMessage({ ...this.identity(), sequence, type: 'release' }, [])
    })
    return lane.releasing
  }
  postMessage(request: RemovalRequest, transfer: Array<Transferable>) {
    if (this.disposed) {
      return
    }
    if (request.type === 'initialize') {
      void this.activate(request, transfer).catch((error: unknown) =>
        this.emit({ ...request, type: 'failure', error: String(error) }),
      )
      return
    }
    if (request.type === 'activity') {
      this.playing = request.playing
      for (const lane of this.lanes) {
        if (lane.scope) {
          lane.worker.postMessage(
            { ...lane.scope, sequence: 0, type: 'activity', playing: this.playing },
            [],
          )
        }
      }
      return
    }
    if (request.type === 'lookahead') {
      this.wanted = new Set(request.actionIds)
      for (const [id, entry] of this.cached) {
        if (this.wanted.has(id)) {
          entry.priority = request.actionIds.indexOf(id)
        }
      }
      for (const lane of this.lanes) {
        if (lane.scope) {
          lane.worker.postMessage(
            { ...lane.scope, sequence: 0, type: 'lookahead', actionIds: request.actionIds },
            [],
          )
        }
      }
      this.syncRoom()
      return
    }
    if (request.type === 'prepare') {
      void this.prepare(request, transfer).catch(() =>
        this.emit({ ...request, type: 'preparation', cached: false, bytes: 0 }),
      )
      return
    }
    if (request.type === 'target') {
      const held = this.pausedTarget !== null
      this.pausedTarget = this.playing ? null : request.sequence
      // Demand-rendered paused seeks may have no subsequent frames until their result arrives.
      // Stop optional CPU work immediately, not on a future frame-health report.
      if (this.pausedTarget !== null || held) {
        this.permitStandby(this.pausedTarget !== null ? 0 : this.allowance)
      }
    }
    this.active.worker.postMessage(request, transfer)
  }
  private async activate(
    request: Extract<RemovalRequest, { type: 'initialize' | 'prepare' }>,
    transfer: Array<Transferable>,
  ) {
    const previousScope = this.scope
    const retained =
      previousScope?.partRun === request.partRun
        ? (this.cached.get(request.actionId)?.lane ??
          (this.pending?.actionId === request.actionId ? this.pending.lane : null))
        : null
    const previous = this.active
    this.scope = {
      partRun: request.partRun,
      actionId: request.actionId,
      generation: request.generation,
    }
    this.playing = Boolean(request.playing)
    this.pausedTarget = null
    this.activeBytes = Infinity
    if (retained && retained !== previous) {
      this.active = retained
      await this.release(previous)
    } else if (!retained) {
      await Promise.all(
        this.lanes.filter((lane) => lane !== previous).map((lane) => this.release(lane)),
      )
      this.cached.clear()
    }
    if (
      this.disposed ||
      this.scope.generation !== request.generation ||
      this.scope.actionId !== request.actionId
    ) {
      return
    }
    this.cached.delete(request.actionId)
    this.active.reservation = 0
    this.active.scope = this.scope
    this.syncRoom()
    this.active.worker.postMessage(request, transfer)
  }
  private async prepare(
    request: Extract<RemovalRequest, { type: 'initialize' | 'prepare' }>,
    transfer: Array<Transferable>,
  ) {
    if (!this.scope || !Number.isFinite(this.activeBytes)) {
      this.emit({ ...request, type: 'preparation', cached: false, bytes: 0 })
      return
    }
    const hit = this.cached.get(request.actionId)
    if (hit?.lane === this.active) {
      this.active.worker.postMessage({ ...request, cacheOnly: true }, transfer)
      return
    }
    const lane = this.lanes.find((candidate) => candidate !== this.active) ?? this.lane()
    if (lane.releasing) {
      await lane.releasing
    }
    if (
      this.disposed ||
      !this.lanes.includes(lane) ||
      request.partRun !== this.scope.partRun ||
      request.generation !== this.scope.generation ||
      !this.wanted.has(request.actionId)
    ) {
      if (!this.disposed) {
        this.emit({ ...request, type: 'preparation', cached: false, bytes: 0 })
      }
      return
    }
    const priority = request.priority ?? 0
    // Nearer work may reclaim farther preparation. Its reservation remains charged until the
    // standby worker processes lookahead/replacement in source-message order.
    const keptBytes = Array.from(this.cached.entries()).reduce(
      (bytes, [id, entry]) =>
        bytes +
        (entry.lane === lane && id !== request.actionId && entry.priority !== priority
          ? entry.bytes
          : 0),
      0,
    )
    const room = Math.min(
      REMOVAL_LIMITS.cpuBytes,
      OVERLAP_BYTES - this.activeBytes - this.cacheBytes(this.active) - keptBytes - SCRATCH_BYTES,
    )
    if (room <= 0) {
      this.emit({ ...request, type: 'preparation', cached: false, bytes: 0 })
      return
    }
    lane.scope = { ...this.scope }
    lane.reservation = keptBytes + room + SCRATCH_BYTES
    const pending = {
      lane,
      actionId: request.actionId,
      sequence: request.sequence,
      generation: request.generation,
      priority,
    }
    this.pending = pending
    const admitted = await this.reserveRoom()
    if (
      !admitted ||
      !this.lanes.includes(lane) ||
      this.pending !== pending ||
      lane.releasing ||
      this.isDisposed() ||
      request.generation !== this.scope.generation ||
      !this.wanted.has(request.actionId)
    ) {
      if (this.pending === pending) {
        this.pending = null
      }
      if (!lane.releasing) {
        lane.reservation = this.cacheBytes(lane)
        this.syncRoom()
      }
      if (!this.isDisposed()) {
        this.emit({ ...request, type: 'preparation', cached: false, bytes: 0 })
      }
      return
    }
    lane.worker.postMessage(
      {
        ...this.scope,
        sequence: 0,
        type: 'permit',
        milliseconds: this.pausedTarget !== null ? 0 : this.allowance,
      },
      [],
    )
    lane.worker.postMessage(
      {
        ...request,
        room,
        scratchBytes: SCRATCH_BYTES,
        parentActionId: this.scope.actionId,
        playing: this.playing,
      },
      transfer,
    )
  }
  /** Read after an await: `terminate` can run while a method waits, which a narrowed field hides. */
  private isDisposed() {
    return this.disposed
  }
  private receive(lane: Lane, reply: RemovalReply) {
    if (this.disposed) {
      return
    }
    if (reply.type === 'released') {
      const done = this.releases.get(reply.sequence)
      this.releases.delete(reply.sequence)
      done?.()
      return
    }
    if (reply.type === 'reservation') {
      const done = this.reservations.get(reply.sequence)
      this.reservations.delete(reply.sequence)
      done?.resolve(reply.admitted)
      return
    }
    if (reply.partRun !== this.scope?.partRun) {
      return
    }
    if (
      lane === this.active &&
      reply.generation === this.scope.generation &&
      reply.actionId === this.scope.actionId &&
      reply.sequence === this.pausedTarget &&
      (reply.type === 'geometry' || reply.type === 'failure')
    ) {
      this.pausedTarget = null
      if (!this.playing) {
        this.allowance = 2
      }
      this.permitStandby(this.allowance)
    }
    if (reply.type === 'pressure') {
      if (
        lane !== this.active ||
        reply.generation !== this.scope.generation ||
        reply.actionId !== this.scope.actionId
      ) {
        return
      }
      for (const [id, entry] of this.cached) {
        if (entry.lane === lane) {
          this.cached.delete(id)
        }
      }
      void Promise.all(
        this.lanes
          .filter((candidate) => candidate !== lane)
          .map((candidate) => this.release(candidate)),
      ).then(() => this.syncRoom())
      return
    }
    if (reply.type === 'preparation') {
      if (lane.releasing) {
        if (reply.partRun === this.scope.partRun && reply.generation === this.scope.generation) {
          this.emit({ ...reply, cached: false, bytes: 0, entries: [] })
        }
        return
      }
      const pending = this.pending
      if (reply.entries) {
        for (const [id, entry] of this.cached) {
          if (entry.lane === lane) {
            this.cached.delete(id)
          }
        }
        for (const entry of reply.entries) {
          this.cached.set(entry.actionId, { lane, ...entry })
        }
      } else if (reply.cached) {
        this.cached.set(reply.actionId, {
          lane,
          bytes: reply.bytes,
          priority:
            pending?.actionId === reply.actionId
              ? pending.priority
              : this.wanted.has(reply.actionId)
                ? Array.from(this.wanted).indexOf(reply.actionId)
                : 1,
        })
      } else {
        this.cached.delete(reply.actionId)
      }
      if (
        pending?.lane === lane &&
        pending.sequence === reply.sequence &&
        pending.generation === reply.generation
      ) {
        this.pending = null
      }
      if (this.pending?.lane !== lane) {
        lane.reservation = this.cacheBytes(lane)
      }
      this.syncRoom()
    } else if (
      lane === this.active &&
      reply.generation === this.scope.generation &&
      reply.actionId === this.scope.actionId &&
      (reply.type === 'ready' || reply.type === 'geometry')
    ) {
      this.activeBytes = reply.stats.bufferBudgetBytes
      if (reply.type === 'ready') {
        this.cached.delete(reply.actionId)
        lane.reservation = 0
      }
    }
    if (reply.partRun === this.scope.partRun && reply.generation === this.scope.generation) {
      this.emit(reply)
    }
  }
  /** Feedback is bounded metadata, sampled outside worker-message callbacks. */
  reportFrame(frameMs: number, lagMs: number, playing: boolean, now = performance.now()) {
    this.playing = playing
    if (Number.isFinite(frameMs) && frameMs > 0) {
      this.frames[this.frameCursor] = frameMs
      this.frameCursor = (this.frameCursor + 1) % this.frames.length
      this.frameCount = Math.min(this.frameCount + 1, this.frames.length)
    }
    const baseline = this.baselineFrameMs
    if (
      playing &&
      (frameMs > Math.max(24, baseline * 1.35) || lagMs > Math.max(120, baseline * 3.5))
    ) {
      this.coolingUntil = now + 100
    }
    if (now - this.lastHealth < 50) {
      return
    }
    this.lastHealth = now
    this.orderedFrames.fill(Infinity)
    for (let i = 0; i < this.frameCount; i++) {
      this.orderedFrames[i] = this.frames[i]!
    }
    this.orderedFrames.sort()
    this.baselineFrameMs =
      this.frameCount !== 0 ? this.orderedFrames[Math.floor(this.frameCount * 0.2)]! : 16.7
    this.allowance = this.pausedTarget !== null ? 0 : !playing ? 2 : now < this.coolingUntil ? 0 : 1
    this.permitStandby(this.allowance)
  }
  private permitStandby(milliseconds: number) {
    for (const lane of this.lanes) {
      if (lane !== this.active && lane.scope) {
        lane.worker.postMessage({ ...lane.scope, sequence: 0, type: 'permit', milliseconds }, [])
      }
    }
  }
  terminate() {
    this.disposed = true
    for (const lane of this.lanes) {
      lane.worker.terminate()
      lane.worker.onmessage = null
      lane.worker.onerror = null
    }
    for (const resolve of this.releases.values()) {
      resolve()
    }
    this.releases.clear()
    for (const reservation of this.reservations.values()) {
      reservation.resolve(false)
    }
    this.reservations.clear()
    this.cached.clear()
    this.pending = null
    this.onmessage = null
    this.onerror = null
  }
}
