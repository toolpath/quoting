import { REMOVAL_LIMITS as LIMITS } from './limits'
import type { RemovalReply, RemovalRequest, RemovalScope } from './protocol'
import type { AnchoredStats, TileSurface } from './anchored'
import { copyBufferAsync, yieldBrowser, yieldTask, budgetedYield } from './work'
import { packAction, type RemovalAction, actionBytes, preparationActionBytes } from './action'

export interface RemovalWorker {
  postMessage: (message: RemovalRequest, transfer: Array<Transferable>) => void
  terminate: () => void
  onmessage: ((event: MessageEvent<RemovalReply>) => void) | null
  onerror: ((event: ErrorEvent) => void) | null
}
export interface RemovalCallbacks {
  ready: (reply: Extract<RemovalReply, { type: 'ready' }>) => void
  tiles?: (tiles: Array<TileSurface>, reset: boolean, seconds: number, stats: AnchoredStats) => void
  update?: (seconds: number, stats: AnchoredStats) => void
  acknowledged?: (seconds: number, epoch: number) => void
  failure: (error: string) => void
}
/** The lookahead key is `JSON.stringify` of the action ids `lookahead` was given. */
const lookaheadIncludes = (key: string, actionId: string) => {
  const ids: unknown = JSON.parse(key)
  return Array.isArray(ids) && ids.includes(actionId)
}
/** Clock-independent, one-request client. One live instance belongs to exactly one action/run. */
export class RemovalClient {
  private sequence = 0
  private busy = false
  private initialized = false
  private disposed = false
  private version = -1
  private simulated = 0
  private target = 0
  private epoch = 0
  private inputEpoch = 0
  private sentEpoch = 0
  private sentInputEpoch = 0
  private sentAt = -Infinity
  private computing = false
  private budgetBytes = Infinity
  private playing = false
  private lookaheadKey = ''
  private preparationSequence = 0
  private preparing: { actionId: string; sequence: number; priority: number } | null = null
  private readonly preparedBytes = new Map<string, { bytes: number; priority: number }>()
  private preparationQueue: Array<{
    actionId: string
    before: ArrayBuffer
    after: ArrayBuffer
    priority: number
    action: RemovalAction
  }> = []
  private timeout: ReturnType<typeof setTimeout> | null = null
  private wake: ReturnType<typeof setTimeout> | null = null
  private readonly worker: RemovalWorker
  private readonly scope: RemovalScope
  private readonly callbacks: RemovalCallbacks
  private readonly now: () => number
  private readonly attach: (commit: () => void) => void
  private readonly interval: number
  constructor(
    worker: RemovalWorker,
    scope: RemovalScope,
    callbacks: RemovalCallbacks,
    now: () => number = () => performance.now(),
    attach: (commit: () => void) => void = (commit) => commit(),
    interval = 50,
  ) {
    this.worker = worker
    this.scope = scope
    this.callbacks = callbacks
    this.now = now
    this.attach = attach
    this.interval = interval
    worker.onmessage = (event) => this.receive(event.data)
    worker.onerror = (event) => this.fail(event.message || 'Removal worker failed.')
  }
  initializeAction(
    action: RemovalAction,
    before: ArrayBuffer,
    after: ArrayBuffer,
    playing = false,
  ) {
    this.playing = playing
    if (before.byteLength + after.byteLength > LIMITS.inputBytes) {
      this.fail(`Stock checkpoints exceed the ${LIMITS.inputBytes / 1024 ** 2} MiB removal limit.`)
      return
    }
    void (async () => {
      try {
        const yieldCopy = budgetedYield(async () => {
          // Selected-action work is foreground; keep short turns without waiting for idle time.
          await yieldTask()
          if (this.disposed) {
            throw new Error('Removal disposed.')
          }
        }, 0.5)
        const packed = await packAction(action, yieldCopy),
          beforeCopy = await copyBufferAsync(before, yieldCopy),
          afterCopy = await copyBufferAsync(after, yieldCopy)
        if (this.disposed) {
          return
        }
        this.send({
          ...this.scope,
          type: 'initialize',
          sequence: ++this.sequence,
          action: packed,
          before: beforeCopy,
          after: afterCopy,
          playing: this.playing,
        })
      } catch (error) {
        if (!this.disposed) {
          this.fail(String(error))
        }
      }
    })()
  }
  private send(message: RemovalRequest) {
    if (this.disposed) {
      return
    }
    this.busy = true
    this.computing = message.type === 'target'
    this.sentEpoch = this.epoch
    this.sentInputEpoch = this.inputEpoch
    this.sentAt = this.now()
    this.timeout = setTimeout(
      () => this.fail('Removal worker exceeded its 30-second watchdog.'),
      30000,
    )
    try {
      this.worker.postMessage(
        message,
        message.type === 'initialize' || message.type === 'prepare'
          ? [
              message.before,
              message.after,
              message.action.points.buffer,
              message.action.sections.buffer,
              message.action.kinds.buffer,
            ]
          : [],
      )
    } catch (error) {
      this.fail(error instanceof Error ? error.message : String(error))
    }
  }
  prepareAction(
    actionId: string,
    action: RemovalAction,
    before: ArrayBuffer,
    after: ArrayBuffer,
    priority = 0,
  ) {
    if (this.disposed || actionId === this.scope.actionId || priority < 0 || priority > 1) {
      return
    }
    this.preparationQueue = this.preparationQueue.filter(
      (input) => input.actionId !== actionId && input.priority !== priority,
    )
    this.preparationQueue.push({ actionId, before, after, priority, action })
    this.preparationQueue.sort((a, b) => a.priority - b.priority)
    this.flushPreparation()
  }
  /** Tell the worker when speculative slices need foreground priority. */
  activity(playing: boolean) {
    if (this.disposed || this.playing === playing) {
      return
    }
    this.playing = playing
    this.worker.postMessage({ ...this.scope, sequence: 0, type: 'activity', playing }, [])
    if (!playing) {
      this.flushPreparation()
    }
  }
  lookahead(actionIds: Array<string>) {
    if (this.disposed) {
      return
    }
    const key = JSON.stringify(actionIds.slice(0, 2))
    if (key === this.lookaheadKey) {
      return
    }
    this.lookaheadKey = key
    this.preparationQueue = this.preparationQueue.filter((input) =>
      actionIds.includes(input.actionId),
    )
    for (const id of this.preparedBytes.keys()) {
      if (!actionIds.includes(id)) {
        this.preparedBytes.delete(id)
      }
    }
    this.worker.postMessage(
      { ...this.scope, sequence: 0, type: 'lookahead', actionIds: actionIds.slice(0, 2) },
      [],
    )
  }
  private flushPreparation() {
    if (this.disposed || !this.initialized || this.preparing || this.busy) {
      return
    }
    const input = this.preparationQueue.shift()
    if (!input) {
      return
    }
    const { actionId, before, after, priority, action } = input
    const inputBytes = before.byteLength + after.byteLength
    let timelineBytes = action.toolpath.points.length * 8 + action.toolpath.sections.length * 17
    const withinRoom = () =>
      !(
        this.disposed ||
        !this.initialized ||
        !Number.isFinite(this.budgetBytes) ||
        actionId === this.scope.actionId ||
        inputBytes > LIMITS.inputBytes ||
        inputBytes * 10 + timelineBytes * 2 >
          Math.min(
            LIMITS.cpuBytes,
            LIMITS.overlapBytes -
              this.budgetBytes -
              [...this.preparedBytes.values()].reduce(
                (bytes, entry) => bytes + (entry.priority < priority ? entry.bytes : 0),
                0,
              ),
          )
      )
    if (!withinRoom()) {
      this.flushPreparation()
      return
    }
    const sequence = --this.preparationSequence
    this.preparing = { actionId, sequence, priority }
    const send = (
      beforeCopy: ArrayBuffer,
      afterCopy: ArrayBuffer,
      packed: Awaited<ReturnType<typeof packAction>>,
    ) => {
      if (this.disposed || (this.lookaheadKey && !lookaheadIncludes(this.lookaheadKey, actionId))) {
        this.preparing = null
        this.flushPreparation()
        return
      }
      this.worker.postMessage(
        {
          ...this.scope,
          actionId,
          type: 'prepare',
          sequence,
          priority,
          action: packed,
          before: beforeCopy,
          after: afterCopy,
        },
        [beforeCopy, afterCopy, packed.points.buffer, packed.sections.buffer, packed.kinds.buffer],
      )
    }
    void (async () => {
      const yieldCopy = budgetedYield(async () => {
        await yieldBrowser()
        if (this.disposed) {
          throw new Error('Removal disposed.')
        }
      }, 0.5)
      try {
        timelineBytes = await preparationActionBytes(action, yieldCopy)
        if (!withinRoom()) {
          throw new Error('Upcoming path exceeds shared preparation room.')
        }
        const beforeCopy = await copyBufferAsync(before, yieldCopy),
          afterCopy = await copyBufferAsync(after, yieldCopy)
        const packed = await packAction(action, yieldCopy)
        if (actionBytes(packed) > LIMITS.pathBuildBytes) {
          throw new Error('Oversized removal action.')
        }
        send(beforeCopy, afterCopy, packed)
      } catch (_error) {
        this.preparing = null
        if (!this.disposed) {
          this.flushPreparation()
        }
      }
    })()
  }
  targetTime(seconds: number, epoch: number, force = false) {
    if (this.disposed || !Number.isFinite(seconds)) {
      return
    }
    if (seconds < this.target - 1e-8 || epoch !== this.inputEpoch) {
      this.epoch++
      if (this.busy && this.computing) {
        try {
          this.worker.postMessage({ ...this.scope, type: 'interrupt', sequence: this.sequence }, [])
        } catch (error) {
          this.fail(error instanceof Error ? error.message : String(error))
          return
        }
      }
    }
    this.inputEpoch = epoch
    this.target = seconds
    if (!this.initialized || this.busy) {
      return
    }
    if (Math.abs(this.target - this.simulated) < 1e-8) {
      this.callbacks.acknowledged?.(this.simulated, this.inputEpoch)
      return
    }
    const wait = this.interval - (this.now() - this.sentAt)
    if (!force && wait > 0) {
      this.wake ??= setTimeout(() => {
        this.wake = null
        this.targetTime(this.target, this.inputEpoch, true)
      }, wait)
      return
    }
    if (this.wake) {
      clearTimeout(this.wake)
      this.wake = null
    }
    this.send({
      ...this.scope,
      type: 'target',
      sequence: ++this.sequence,
      seconds: this.target,
      meshVersion: this.version,
    })
  }
  private receive(reply: RemovalReply) {
    if (
      !this.disposed &&
      reply.type === 'preparation' &&
      reply.partRun === this.scope.partRun &&
      reply.generation === this.scope.generation &&
      reply.entries
    ) {
      this.preparedBytes.clear()
      for (const entry of reply.entries) {
        this.preparedBytes.set(entry.actionId, entry)
      }
    }
    if (
      !this.disposed &&
      reply.type === 'preparation' &&
      reply.partRun === this.scope.partRun &&
      reply.generation === this.scope.generation &&
      reply.actionId === this.preparing?.actionId &&
      reply.sequence === this.preparing.sequence
    ) {
      if (reply.cached) {
        this.preparedBytes.set(reply.actionId, {
          bytes: reply.bytes,
          priority: this.preparing.priority,
        })
      } else {
        this.preparedBytes.delete(reply.actionId)
      }
      this.preparing = null
      this.flushPreparation()
      return
    }
    if (
      this.disposed ||
      reply.type === 'preparation' ||
      reply.type === 'released' ||
      reply.type === 'reservation' ||
      reply.type === 'pressure' ||
      reply.partRun !== this.scope.partRun ||
      reply.actionId !== this.scope.actionId ||
      reply.generation !== this.scope.generation ||
      reply.sequence !== this.sequence
    ) {
      return
    }
    if (this.timeout) {
      clearTimeout(this.timeout)
      this.timeout = null
    }
    if (reply.type === 'interrupted') {
      this.busy = false
      this.computing = false
      this.simulated = NaN
      this.targetTime(this.target, this.inputEpoch, true)
      return
    }
    if (reply.type === 'failure') {
      this.fail(reply.error)
      return
    }
    this.computing = false
    const sentEpoch = this.sentEpoch,
      sentInputEpoch = this.sentInputEpoch
    this.attach(() => {
      if (this.disposed) {
        return
      }
      this.busy = false
      this.computing = false
      this.budgetBytes = reply.stats.bufferBudgetBytes
      if (reply.type === 'ready') {
        this.initialized = true
        this.callbacks.ready(reply)
      }
      if (reply.type === 'ready' || sentEpoch === this.epoch || reply.seconds === this.target) {
        this.simulated = reply.seconds
        this.version = reply.meshVersion
        if (reply.type === 'geometry' && reply.tiles) {
          this.callbacks.tiles?.(reply.tiles, Boolean(reply.reset), reply.seconds, reply.stats)
        }
        this.callbacks.update?.(reply.seconds, reply.stats)
        this.callbacks.acknowledged?.(
          reply.seconds,
          reply.seconds === this.target ? this.inputEpoch : sentInputEpoch,
        )
      } else {
        // Worker state moved, but that geometry was deliberately not attached. A later seek to
        // this time must request unacknowledged geometry, not mistake worker time for display time.
        this.simulated = NaN
      }
      this.targetTime(this.target, this.inputEpoch)
      this.flushPreparation()
    })
  }
  private fail(message: string) {
    if (this.disposed) {
      return
    }
    this.dispose()
    this.callbacks.failure(message)
  }
  get idle() {
    return this.initialized && !this.busy && !this.disposed
  }
  dispose(terminate = true) {
    if (this.disposed) {
      return
    }
    this.disposed = true
    this.preparationQueue = []
    this.preparedBytes.clear()
    this.preparing = null
    if (this.timeout) {
      clearTimeout(this.timeout)
    }
    if (this.wake) {
      clearTimeout(this.wake)
    }
    this.worker.onmessage = null
    this.worker.onerror = null
    if (terminate) {
      this.worker.terminate()
    }
  }
}
