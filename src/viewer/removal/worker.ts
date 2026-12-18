import { prepareEndpoint, prepareEndpointAsync } from './endpoint'
import { AdaptiveAnchoredSession } from './adaptive-anchored'
import { stockTrianglesAsync } from './glb'
import type { RemovalJob, TriangleMesh } from './input'
import { REMOVAL_LIMITS as LIMITS } from './limits'
import { validateClosedStockAsync } from './dexels'
import type { RemovalReply, RemovalRequest, RemovalScope } from './protocol'
import { RemovalInterrupted } from './interrupted'
import { RemovalBudgetError } from './errors'
import { runWork, yieldTask, budgetedYield } from './work'
import { actionBytes, unpackActionJob, packedTimelineBytes } from './action'

type Initialization = Extract<RemovalRequest, { type: 'initialize' | 'prepare' }> & {
  job?: RemovalJob | undefined
}
let simulation: AdaptiveAnchoredSession | null = null
let scope: RemovalScope | null = null
let busy = false
let playing = false
let interrupted = false
let activeSequence = -1
let budgetBytes = Infinity
let preparationEpoch = 0
let preparing = false
let preparationRoom = 0
let preparingAction: string | null = null
let preparingRequest: Initialization | null = null
let adoptingPreparation: string | null = null
let pendingInitialize: Initialization | null = null
let decoded: { request: Initialization; before: TriangleMesh; after: TriangleMesh } | null = null
let lastForeground = -Infinity
let externalBytes = 0
let releaseExternal: (() => void) | null = null
let allowance = 1
let upcoming: Array<{
  request: Initialization
  simulation: AdaptiveAnchoredSession
  bytes: number
  before: TriangleMesh
  after: TriangleMesh
  endpoint: ReturnType<typeof prepareEndpoint>
}> = []
const cachedBytes = () => upcoming.reduce((bytes, entry) => bytes + entry.bytes, 0)
const pause = yieldTask
// Reuse only owned, immutable checkpoints after exact byte comparison; no extra cache outside
// the active/two prepared sessions and their existing reservations.
const findDecoded = (bytes: ArrayBuffer, partRun: string): TriangleMesh | undefined => {
  for (const entry of [...(decoded ? [decoded] : []), ...upcoming]) {
    if (entry.request.partRun !== partRun) {
      continue
    }
    for (const which of ['before', 'after'] as const) {
      if (sameArray(new Uint8Array(bytes), new Uint8Array(entry.request[which]))) {
        return entry[which]
      }
    }
  }
  return undefined
}
const decode = async (
  bytes: ArrayBuffer,
  partRun: string,
  yieldWork: () => Promise<void>,
  cooperative = false,
  decodedLimit = LIMITS.inputBytes,
) => {
  let cached: TriangleMesh | undefined
  if (cooperative) {
    for (const entry of [...(decoded ? [decoded] : []), ...upcoming]) {
      if (entry.request.partRun !== partRun) {
        continue
      }
      for (const which of ['before', 'after'] as const) {
        if (
          await runWork(
            sameArrayWork(new Uint8Array(bytes), new Uint8Array(entry.request[which])),
            yieldWork,
          )
        ) {
          cached = entry[which]
          break
        }
      }
      if (cached) {
        break
      }
    }
  } else {
    cached = findDecoded(bytes, partRun)
  }
  if (cached) {
    return cached
  }
  const mesh = await stockTrianglesAsync(bytes, yieldWork, decodedLimit)
  await validateClosedStockAsync(mesh, yieldWork, true, cooperative)
  return mesh
}
const sameArray = (a: ArrayLike<number>, b: ArrayLike<number>) => {
  if (a.length !== b.length) {
    return false
  }
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) {
      return false
    }
  }
  return true
}
const sameArrayWork = function* (
  a: ArrayLike<number>,
  b: ArrayLike<number>,
): Generator<void, boolean> {
  if (a.length !== b.length) {
    return false
  }
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) {
      return false
    }
    if (i % 2048 === 0) {
      yield
    }
  }
  return true
}
const sameInput = (a: Initialization, b: Initialization) =>
  JSON.stringify(a.action.tool) === JSON.stringify(b.action.tool) &&
  sameArray(a.action.direction, b.action.direction) &&
  a.action.total === b.action.total &&
  sameArray(a.action.points, b.action.points) &&
  a.action.sections.length === b.action.sections.length &&
  a.action.sections.every((v, i) => Object.is(v, b.action.sections[i])) &&
  sameArray(a.action.kinds, b.action.kinds)
const sourceBytes = (request: Initialization) =>
  (request.before.byteLength + request.after.byteLength) * 2 +
  actionBytes(request.action) * 2 +
  (request.job
    ? (request.job.timeline.moves.byteLength +
        request.job.timeline.ends.byteLength +
        request.job.timeline.kinds.byteLength) *
      2
    : 0)
const preparationReply = (
  request: RemovalScope & { sequence: number },
  cached: boolean,
  bytes = 0,
) => {
  const { partRun, actionId, generation, sequence } = request
  self.postMessage({
    partRun,
    actionId,
    generation,
    sequence,
    type: 'preparation',
    cached,
    bytes,
    entries: upcoming.map((entry) => ({
      actionId: entry.request.actionId,
      bytes: entry.bytes,
      priority: entry.request.priority ?? 0,
    })),
  })
}

/** Two upcoming actions, nearest first, without surface builders; foreground always wins. */
const prepare = async (request: Initialization) => {
  if (
    preparing ||
    !scope ||
    request.partRun !== scope.partRun ||
    request.generation !== scope.generation ||
    request.actionId === scope.actionId
  ) {
    preparationReply(request, false)
    return
  }
  const priority = request.priority ?? 0
  if (priority < 0 || priority > 1) {
    preparationReply(request, false)
    return
  }
  const cached = upcoming.find(
    (entry) =>
      entry.request.actionId === request.actionId &&
      sameInput(entry.request, request) &&
      sameArray(new Uint8Array(entry.request.before), new Uint8Array(request.before)) &&
      sameArray(new Uint8Array(entry.request.after), new Uint8Array(request.after)),
  )
  if (cached) {
    cached.request.priority = priority
    upcoming = upcoming.filter(
      (entry) => entry === cached || (entry.request.priority ?? 0) !== priority,
    )
    preparationReply(request, true, cached.bytes)
    return
  }
  if (request.cacheOnly) {
    preparationReply(request, false)
    return
  }
  // Replace obsolete slots, preserving nearer preparation under pressure.
  upcoming = upcoming.filter(
    (entry) =>
      entry.request.actionId !== request.actionId && (entry.request.priority ?? 0) !== priority,
  )
  const epoch = ++preparationEpoch
  let room = Math.min(LIMITS.cpuBytes, LIMITS.overlapBytes - budgetBytes - cachedBytes())
  const evictFarther = () => {
    const oldBytes = cachedBytes(),
      oldRoom = room
    upcoming = upcoming.filter((entry) => (entry.request.priority ?? 0) < priority)
    room = Math.min(LIMITS.cpuBytes, room + oldBytes - cachedBytes())
    preparationRoom = room
    return room > oldRoom
  }
  // Bound decode/topology/projection overlap before constructing sources. Preparation is optional,
  // never an excuse to change the foreground/next action's normal sampling or fallback behavior.
  if ((request.before.byteLength + request.after.byteLength) * 8 + sourceBytes(request) > room) {
    evictFarther()
    if ((request.before.byteLength + request.after.byteLength) * 8 + sourceBytes(request) > room) {
      preparationReply(request, false)
      return
    }
  }
  preparing = true
  preparingAction = request.actionId
  preparingRequest = request
  preparationRoom = room
  const yieldPreparation = budgetedYield(
    async () => {
      if (playing && adoptingPreparation !== request.actionId) {
        // Deliberately pace speculative turns during motion. A prioritized scheduler continuation
        // or an unpaced message-channel loop can outrun incoming foreground target messages.
        await new Promise<void>((resolve) => setTimeout(resolve, 4))
      } else {
        await pause()
      }
      // Running playback gets the first turn and a cooling window after each foreground request.
      // All speculative stages now yield in ~2 ms slices, including decode and topology sorting.
      while (
        ((busy && adoptingPreparation !== request.actionId) ||
          (allowance <= 0 && adoptingPreparation !== request.actionId) ||
          (playing &&
            adoptingPreparation !== request.actionId &&
            performance.now() - lastForeground < 16)) &&
        epoch === preparationEpoch
      ) {
        await new Promise<void>((resolve) => setTimeout(resolve, 4))
      }
      if (epoch !== preparationEpoch) {
        throw new RemovalInterrupted('Upcoming preparation superseded.')
      }
    },
    () => (playing && adoptingPreparation !== request.actionId ? Math.max(0.5, allowance) : 2),
  )
  if (request.scratchBytes !== undefined) {
    yieldPreparation.scratchBytes = request.scratchBytes
  }
  try {
    await yieldPreparation()
    const timelineBytes = await packedTimelineBytes(request.action, yieldPreparation)
    if (
      (request.before.byteLength + request.after.byteLength) * 8 +
        sourceBytes(request) +
        timelineBytes * 2 >
      room
    ) {
      evictFarther()
      if (
        (request.before.byteLength + request.after.byteLength) * 8 +
          sourceBytes(request) +
          timelineBytes * 2 >
        room
      ) {
        preparationReply(request, false)
        return
      }
    }
    const job = await unpackActionJob(request.action, yieldPreparation)
    request.job = job
    let decodedBefore: TriangleMesh | undefined
    const decodeSources = async () => {
      decodedBefore ??= await decode(
        request.before,
        request.partRun,
        yieldPreparation,
        true,
        Math.floor((room - sourceBytes(request)) / 8),
      )
      const beforeBytes = decodedBefore.positions.byteLength + decodedBefore.indices.byteLength
      const after = await decode(
        request.after,
        request.partRun,
        yieldPreparation,
        true,
        Math.floor((room - sourceBytes(request)) / 8) - beforeBytes,
      )
      return { before: decodedBefore, after }
    }
    const inputs = await decodeSources().catch(async (error: unknown) => {
      if (
        !(error instanceof RemovalBudgetError) ||
        error.reason !== 'shared-room' ||
        !evictFarther()
      ) {
        throw error
      }
      await yieldPreparation()
      return decodeSources()
    })
    const { before, after } = inputs
    if (
      (before.positions.byteLength +
        before.indices.byteLength +
        after.positions.byteLength +
        after.indices.byteLength) *
        8 +
        sourceBytes(request) >
      room
    ) {
      evictFarther()
      if (
        (before.positions.byteLength +
          before.indices.byteLength +
          after.positions.byteLength +
          after.indices.byteLength) *
          8 +
          sourceBytes(request) >
        room
      ) {
        preparationReply(request, false)
        return
      }
    }
    const endpoint = await prepareEndpointAsync(request.after, yieldPreparation, after)
    const endpointBytes =
      endpoint.mesh.positions.byteLength +
      endpoint.mesh.normals.byteLength +
      endpoint.mesh.indices.byteLength +
      endpoint.edges.byteLength
    const createNext = () =>
      new AdaptiveAnchoredSession(
        job,
        before,
        after,
        sourceBytes(request) + endpointBytes * 2,
        undefined,
        yieldPreparation,
      )
    let next = createNext()
    let retained: number
    try {
      retained = await next.prepare(room)
    } catch (error) {
      // If a farther action arrived first, nearer work owns its room. Retry the same exact
      // inputs after evicting that optional cache, never coarsen just to retain speculation.
      if (
        !(error instanceof RemovalBudgetError) ||
        error.reason !== 'shared-room' ||
        !evictFarther()
      ) {
        throw error
      }
      await yieldPreparation()
      // Failed initialization can retain partial counters/tiles; never initialize it twice.
      next = createNext()
      retained = await next.prepare(room)
    }
    if (
      epoch === preparationEpoch &&
      retained + budgetBytes + cachedBytes() <= LIMITS.overlapBytes
    ) {
      upcoming.push({ request, simulation: next, bytes: retained, before, after, endpoint })
      preparationReply(request, true, retained)
    } else {
      preparationReply(request, false)
    }
  } catch (_error) {
    preparationReply(request, false)
    // This cache is only an optimization. The selected action still initializes normally from
    // its exact checkpoints, reports any real failure, and never silently loses removal.
  } finally {
    preparing = false
    preparingAction = null
    preparingRequest = null
    preparationRoom = 0
  }
}

const handle = async (event: Pick<MessageEvent<RemovalRequest>, 'data'>) => {
  const request = event.data
  const identity = {
    partRun: request.partRun,
    actionId: request.actionId,
    generation: request.generation,
    sequence: request.sequence,
  }
  const post = (reply: RemovalReply, buffers: Array<ArrayBufferLike> = []) =>
    self.postMessage(reply, { transfer: buffers })
  if (request.type === 'release') {
    interrupted = true
    pendingInitialize = null
    preparationEpoch++
    // An outstanding foreground operation may be waiting for external room to be released.
    externalBytes = 0
    releaseExternal?.()
    releaseExternal = null
    while (preparing || busy) {
      await pause()
    }
    upcoming = []
    simulation = null
    decoded = null
    scope = null
    budgetBytes = Infinity
    externalBytes = 0
    post({ ...identity, type: 'released' })
    return
  }
  if (request.type === 'permit') {
    allowance = request.milliseconds
    return
  }
  if (request.type === 'room') {
    const admitted =
      request.bytes === 0 || budgetBytes + cachedBytes() + request.bytes <= LIMITS.overlapBytes
    if (admitted) {
      externalBytes = request.bytes
    }
    if (externalBytes === 0) {
      releaseExternal?.()
      releaseExternal = null
    }
    if (request.sequence < 0) {
      post({ ...identity, type: 'reservation', admitted })
    }
    return
  }
  if (request.type === 'activity') {
    if (
      scope?.partRun === request.partRun &&
      scope.generation === request.generation &&
      scope.actionId === request.actionId
    ) {
      playing = request.playing
    }
    return
  }
  if (request.type === 'lookahead') {
    if (
      scope?.partRun === request.partRun &&
      scope.generation === request.generation &&
      scope.actionId === request.actionId
    ) {
      upcoming = upcoming.filter((entry) => request.actionIds.includes(entry.request.actionId))
      for (const entry of upcoming) {
        entry.request.priority = request.actionIds.indexOf(entry.request.actionId)
      }
      if (preparingAction && !request.actionIds.includes(preparingAction)) {
        preparationEpoch++
      }
      preparationReply(identity, false)
    }
    return
  }
  if (request.type === 'prepare') {
    if (request.room !== undefined && request.parentActionId) {
      // A standby worker has no active grids/builders. It owns the prepared sessions and is
      // promoted intact at handoff; the pool reserves all of its room against the active worker.
      scope = {
        partRun: request.partRun,
        actionId: request.parentActionId,
        generation: request.generation,
      }
      const keptBytes = upcoming
        .filter(
          (entry) =>
            entry.request.actionId !== request.actionId &&
            (entry.request.priority ?? 0) !== (request.priority ?? 0),
        )
        .reduce((sum, entry) => sum + entry.bytes, 0)
      budgetBytes = LIMITS.overlapBytes - request.room - keptBytes
      playing = Boolean(request.playing)
    }
    void prepare(request)
    return
  }
  if (request.type === 'interrupt') {
    if (
      busy &&
      activeSequence === request.sequence &&
      scope?.partRun === request.partRun &&
      scope.actionId === request.actionId &&
      scope.generation === request.generation
    ) {
      interrupted = true
    }
    return
  }
  if (busy) {
    if (request.type === 'initialize') {
      interrupted = true
      preparationEpoch++
      pendingInitialize = request
    } else {
      post({ ...identity, type: 'failure', error: 'Concurrent removal requests are not allowed.' })
    }
    return
  }
  if (
    request.type !== 'initialize' &&
    (!scope ||
      scope.partRun !== request.partRun ||
      scope.actionId !== request.actionId ||
      scope.generation !== request.generation)
  ) {
    return
  }
  busy = true
  lastForeground = performance.now()
  interrupted = false
  activeSequence = request.sequence
  try {
    if (request.type === 'initialize') {
      const preparationStart = performance.now(),
        stages: Record<string, number> = {}
      playing = Boolean(request.playing)
      const pending = preparingRequest
      const compatible =
        pending &&
        pending.partRun === request.partRun &&
        pending.actionId === request.actionId &&
        sameInput(pending, request) &&
        sameArray(new Uint8Array(pending.before), new Uint8Array(request.before)) &&
        sameArray(new Uint8Array(pending.after), new Uint8Array(request.after))
      if (compatible) {
        adoptingPreparation = request.actionId
      } else {
        preparationEpoch++
      }
      const inheritedBefore = findDecoded(request.before, request.partRun),
        inheritedAfter = findDecoded(request.after, request.partRun)
      decoded = null
      simulation = null
      // Promote exact in-flight preparation at the boundary instead of restarting its sampling.
      const waitStart = performance.now()
      while (preparing) {
        await pause()
      }
      adoptingPreparation = null
      stages.preparationWaitMs = performance.now() - waitStart
      stages.inflightAdopted = compatible ? 1 : 0
      let cached =
        upcoming.find(
          (entry) =>
            entry.request.partRun === request.partRun &&
            entry.request.actionId === request.actionId,
        ) ?? null
      upcoming = upcoming.filter(
        (entry) => entry !== cached && entry.request.partRun === request.partRun,
      )
      budgetBytes = Infinity
      if (request.before.byteLength + request.after.byteLength > LIMITS.inputBytes) {
        throw new Error(
          `Stock checkpoints exceed the ${LIMITS.inputBytes / 1024 ** 2} MiB removal limit.`,
        )
      }
      const input = request as Initialization
      input.job =
        cached && sameInput(cached.request, request)
          ? cached.request.job
          : await unpackActionJob(request.action, pause)
      const reusable =
        cached !== null &&
        cached.request.partRun === request.partRun &&
        cached.request.actionId === request.actionId &&
        sameInput(cached.request, request) &&
        sameArray(new Uint8Array(cached.request.before), new Uint8Array(request.before)) &&
        sameArray(new Uint8Array(cached.request.after), new Uint8Array(request.after))
          ? cached
          : null
      if (!reusable) {
        cached = null
        // Cold foreground decode/topology needs its normal full reservation.
        upcoming = []
      } else {
        // Validation is complete: release the incoming duplicate copies before meshing. The
        // prepared source already owns identical bytes/timeline under the two-copy reservation.
        request.before = reusable.request.before
        request.after = reusable.request.after
        input.job = reusable.request.job
        request.action = reusable.request.action
      }
      const yieldForeground = async () => {
        await pause()
        if (interrupted) {
          throw new RemovalInterrupted('Removal initialization superseded.')
        }
      }
      const decodeStart = performance.now()
      const before =
        cached?.before ??
        inheritedBefore ??
        (await decode(request.before, request.partRun, yieldForeground))
      const after =
        cached?.after ??
        inheritedAfter ??
        (await decode(request.after, request.partRun, yieldForeground))
      decoded = { request, before, after }
      stages.decodeAndValidationMs = performance.now() - decodeStart
      const endpointStart = performance.now()
      const endpoint = cached?.endpoint ?? prepareEndpoint(request.after, after)
      stages.endpointMs = performance.now() - endpointStart
      const extraBytes =
        sourceBytes(request) +
        (endpoint.mesh.positions.byteLength +
          endpoint.mesh.normals.byteLength +
          endpoint.mesh.indices.byteLength +
          endpoint.edges.byteLength) *
          2
      if (reusable) {
        simulation = reusable.simulation
        simulation.reserveEndpoint(extraBytes)
      } else {
        const job = input.job
        if (!job) {
          throw new Error('The removal job is unpacked before its session starts.')
        }
        simulation = new AdaptiveAnchoredSession(
          job,
          before,
          after,
          extraBytes,
          undefined,
          yieldForeground,
        )
      }
      scope = identity
      simulation.reserveShared(
        () => cachedBytes() + (preparing ? preparationRoom : 0) + externalBytes,
        async () => {
          upcoming = []
          preparationEpoch++
          while (preparing) {
            await pause()
          }
          if (externalBytes !== 0) {
            await new Promise<void>((resolve) => {
              releaseExternal = resolve
              post({ ...identity, type: 'pressure' })
            })
          }
        },
      )
      const result = await simulation.target(0, -1)
      result.stats.preparation = {
        ...result.stats.preparation,
        ...stages,
        totalMs: performance.now() - preparationStart,
        prepared: reusable ? 1 : 0,
      }
      budgetBytes = result.stats.bufferBudgetBytes
      const tiles = result.tiles
      if (!tiles) {
        throw new Error('The first removal target returns its tiles.')
      }
      post(
        {
          ...identity,
          type: 'ready',
          prepared: Boolean(reusable),
          tiles,
          reset: true,
          endpoint: endpoint.mesh,
          edges: endpoint.edges,
          meshVersion: result.meshVersion,
          stats: result.stats,
          seconds: 0,
        },
        [
          ...tiles.flatMap(({ mesh }) => [
            mesh.positions.buffer,
            mesh.normals.buffer,
            mesh.indices.buffer,
          ]),
          endpoint.mesh.positions.buffer,
          endpoint.mesh.normals.buffer,
          endpoint.mesh.indices.buffer,
          endpoint.edges.buffer,
        ],
      )
    } else {
      if (!simulation) {
        throw new Error('Removal worker is not initialized.')
      }
      const { tiles, reset, meshVersion, seconds, stats } = await simulation.target(
        request.seconds,
        request.meshVersion,
        () => interrupted,
      )
      budgetBytes = stats.bufferBudgetBytes
      post(
        {
          ...identity,
          type: 'geometry',
          ...(tiles === undefined ? {} : { tiles }),
          reset,
          meshVersion,
          seconds,
          stats,
        },
        tiles
          ? tiles.flatMap(({ mesh }) => [
              mesh.positions.buffer,
              mesh.normals.buffer,
              mesh.indices.buffer,
            ])
          : [],
      )
    }
  } catch (error) {
    if (error instanceof RemovalInterrupted) {
      post({ ...identity, type: 'interrupted' })
      return
    }
    post({
      ...identity,
      type: 'failure',
      error: error instanceof Error ? error.message : String(error),
    })
  } finally {
    busy = false
    lastForeground = performance.now()
    if (pendingInitialize) {
      const next = pendingInitialize
      pendingInitialize = null
      void handle({ data: next })
    }
  }
}
self.onmessage = handle
