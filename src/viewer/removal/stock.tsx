import {
  useCallback,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import type { Group } from 'three'
import type { ActionToolpath } from '../../api'
import type { SyntheticTool } from '../../estimate/adapter'
import type { PlaybackClock } from '../playback'
import { RemovalClient, type RemovalWorker } from './client'
import { RemovalWorkerPool } from './pool'
import { RemovalStockRenderer } from './renderer'
import { RemovalSeekStatus } from './seek-status'
import {
  REMOVAL_BUSY,
  REMOVAL_FAILED,
  subscribeRemovalSeeks,
  type RemovalBridge,
  type RemovalStatus,
  type StockCheckpoints,
} from './types'
import { showFinishedCad } from './appearance'

/** Said on the Material Removal button where the operation has nothing removal could sweep. */
const NO_TOOLPATH: RemovalStatus = { kind: 'unavailable', reason: 'No toolpath to preview' }
const UNSUPPORTED_TOOL: RemovalStatus = {
  kind: 'unavailable',
  reason: 'Needs a supported tool cutting along one fixed axis',
}

/** Keep CAD mounted for stable framing/resources, but let opaque stock be the primary object. */
export const RemovalPart = ({
  bridge,
  stockVisible,
  children,
}: {
  bridge?: RemovalBridge
  stockVisible: boolean
  children: ReactNode
}) => {
  const group = useRef<Group>(null)
  const invalidate = useThree((state) => state.invalidate)
  const apply = useCallback(() => {
    if (group.current) {
      group.current.visible = showFinishedCad(
        Boolean(bridge?.enabled),
        Boolean(bridge?.stockShown),
        stockVisible,
      )
    }
  }, [bridge, stockVisible])
  useLayoutEffect(() => {
    apply()
    invalidate()
  }, [apply, invalidate])
  useFrame(apply)
  return <group ref={group}>{children}</group>
}

export interface RemovalUpcoming {
  checkpoints: StockCheckpoints
  toolpath: ActionToolpath | null | undefined
  tool: SyntheticTool | null
  direction: [number, number, number] | null
  total: number
}
const sameUpcoming = (a: RemovalUpcoming | undefined, b: RemovalUpcoming) =>
  a?.checkpoints === b.checkpoints &&
  a.toolpath === b.toolpath &&
  a.tool === b.tool &&
  a.total === b.total &&
  JSON.stringify(a.direction) === JSON.stringify(b.direction)

/** Imperative, bounded geometry replacement inside the same part-coordinate fixture as the tool. */
export const RemovalStock = ({
  checkpoints,
  toolpath,
  tool,
  direction,
  total,
  clock,
  bridge,
  onStatus,
  children,
  upcoming,
}: {
  checkpoints: StockCheckpoints
  toolpath: ActionToolpath | null | undefined
  tool: SyntheticTool | null
  direction: [number, number, number] | null
  total: number
  clock: PlaybackClock
  bridge: RemovalBridge
  onStatus: (status: RemovalStatus | null) => void
  children: (showEdges: boolean) => ReactNode
  upcoming?: ReadonlyArray<RemovalUpcoming>
}) => {
  const root = useRef<Group>(null),
    fallback = useRef<Group>(null)
  const generation = useRef(0)
  const workerRef = useRef<{ scope: string; worker: RemovalWorker } | null>(null)
  const clientRef = useRef<RemovalClient | null>(null)
  const pendingAttachment = useRef<(() => void) | null>(null)
  const [failedCheckpoints, setFailedCheckpoints] = useState<StockCheckpoints | null>(null)
  useLayoutEffect(() => subscribeRemovalSeeks(clock, bridge), [clock, bridge])
  useFrame((_state, delta) => {
    const commit = pendingAttachment.current
    pendingAttachment.current = null
    commit?.()
    const lag =
      clock.actionId === bridge.actionId && Number.isFinite(bridge.acknowledgedSeconds)
        ? (Math.max(0, clock.seconds - bridge.acknowledgedSeconds) / clock.speed) * 1000
        : 0
    const worker = workerRef.current?.worker
    if (worker instanceof RemovalWorkerPool) {
      worker.reportFrame(delta * 1000, lag, clock.playing && bridge.phase === 'ready')
    }
  }, -1)
  const upcomingRef = useRef(upcoming)
  const preparedRef = useRef<Array<{ client: RemovalClient; input: RemovalUpcoming }>>([])
  // Reads the latest bridge and clock from inside effects and the callbacks they create.
  const prepareUpcoming = useEffectEvent(() => {
    const client = clientRef.current
    preparedRef.current.length = Math.min(
      preparedRef.current.length,
      upcomingRef.current?.length ?? 0,
    )
    client?.lookahead(
      (upcomingRef.current ?? []).flatMap((input) =>
        input.checkpoints.scope === workerRef.current?.scope && input.checkpoints.actionId
          ? [input.checkpoints.actionId]
          : [],
      ),
    )
    if (
      !client?.idle ||
      bridge.phase !== 'ready' ||
      bridge.acknowledgedEpoch !== bridge.seekEpoch ||
      (!clock.playing && Math.abs(bridge.acknowledgedSeconds - clock.seconds) >= 1e-8)
    ) {
      return
    }
    for (const [priority, input] of (upcomingRef.current ?? []).slice(0, 2).entries()) {
      if (
        !input.toolpath ||
        !input.tool ||
        !input.direction ||
        !input.checkpoints.before ||
        !input.checkpoints.after ||
        !input.checkpoints.actionId ||
        input.checkpoints.scope !== workerRef.current?.scope
      ) {
        continue
      }
      const previous = preparedRef.current[priority]
      if (previous?.client === client && sameUpcoming(previous.input, input)) {
        continue
      }
      // Invalid optional input is attempted once per identity too, not rebuilt every worker ack.
      preparedRef.current[priority] = { client, input }
      try {
        client.prepareAction(
          input.checkpoints.actionId,
          {
            toolpath: input.toolpath,
            tool: input.tool,
            direction: input.direction,
            total: input.total,
          },
          input.checkpoints.before,
          input.checkpoints.after,
          priority,
        )
      } catch (_error) {
        /* Invalid upcoming input is handled normally if/when that action is selected. */
      }
    }
  })
  useLayoutEffect(() => {
    upcomingRef.current = upcoming
    prepareUpcoming()
  }, [upcoming])
  useLayoutEffect(
    () =>
      clock.subscribe(() => {
        clientRef.current?.activity(clock.playing)
        prepareUpcoming()
      }),
    [clock],
  )
  const held = useRef<{
    scope: string
    renderer: RemovalStockRenderer
  } | null>(null)
  const invalidate = useThree((state) => state.invalidate)
  // The run restarts when the axis's values change, not when an equal array is passed again.
  const directionX = direction?.[0],
    directionY = direction?.[1],
    directionZ = direction?.[2]
  useLayoutEffect(() => {
    const { scope, actionId } = checkpoints
    const axis: [number, number, number] | null =
      directionX === undefined || directionY === undefined || directionZ === undefined
        ? null
        : [directionX, directionY, directionZ]
    bridge.enabled = true
    bridge.actionId = actionId
    bridge.phase = 'loading'
    bridge.acknowledgedEpoch = -1
    bridge.acknowledgedSeconds = NaN
    bridge.completedActionId = null
    bridge.pump = null
    let live = true
    let client: RemovalClient | null = null
    const seekStatus = new RemovalSeekStatus((seeking) => onStatus(seeking ? REMOVAL_BUSY : null))
    const clear = () => {
      held.current?.renderer.dispose()
      held.current = null
      bridge.stockShown = false
      if (fallback.current) {
        fallback.current.visible = true
      }
      invalidate()
    }
    if (held.current?.scope !== scope) {
      clear()
    }
    // Completed-cut Stock supplies framing and explicit failure fallback, never a new action's
    // misleading already-cut loading display. Keep the preceding simulated result instead.
    if (fallback.current) {
      fallback.current.visible = false
    }
    if (workerRef.current?.scope !== scope) {
      workerRef.current?.worker.terminate()
      workerRef.current = null
    }
    // The worker's own words stay out of the page: the button says only that it failed.
    const fail = (status: RemovalStatus = REMOVAL_FAILED) => {
      if (!live) {
        return
      }
      bridge.phase = 'fallback'
      bridge.pump = null
      seekStatus.dispose()
      client?.dispose()
      workerRef.current?.worker.terminate()
      workerRef.current = null
      clear()
      setFailedCheckpoints(checkpoints)
      onStatus(status)
      live = false
    }
    onStatus(REMOVAL_BUSY)
    if (checkpoints.status === 'unavailable') {
      fail(
        checkpoints.message === null
          ? REMOVAL_FAILED
          : { kind: 'unavailable', reason: checkpoints.message },
      )
    } else if (checkpoints.status === 'ready' && actionId && toolpath !== undefined) {
      /** Why removal cannot start, where it is the operation's rather than a failure. */
      let refused: RemovalStatus = REMOVAL_FAILED
      try {
        if (!toolpath || !tool || !axis || !checkpoints.before || !checkpoints.after) {
          refused = !toolpath ? NO_TOOLPATH : !tool || !axis ? UNSUPPORTED_TOOL : refused
          throw new Error('a supported tool, fixed axis and toolpath are required.')
        }
        workerRef.current ??= {
          scope,
          worker: new RemovalWorkerPool(
            () => new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' }),
          ),
        }
        let renderer: RemovalStockRenderer | null = null
        let simulated = 0
        const show = (seconds: number) => {
          if (!renderer) {
            return
          }
          const complete = seconds >= total && simulated >= total
          const completedActionId = complete ? actionId : null
          const changed = bridge.completedActionId !== completedActionId
          bridge.completedActionId = completedActionId
          if (changed) {
            invalidate()
          }
        }
        client = new RemovalClient(
          workerRef.current.worker,
          { partRun: scope, actionId, generation: ++generation.current },
          {
            ready: (reply) => {
              if (!live) {
                return
              }
              clear()
              try {
                renderer = new RemovalStockRenderer(
                  reply.endpoint,
                  reply.edges,
                  reply.stats.surfaceQuads,
                )
                held.current = {
                  scope,
                  renderer,
                }
                renderer.update(reply.tiles, true, reply.stats.surfaceQuads)
                root.current?.add(renderer.object)
              } catch (_error) {
                fail()
                return
              }
              if (fallback.current) {
                fallback.current.visible = false
              }
              bridge.phase = 'ready'
              bridge.stockShown = true
              prepareUpcoming()
              onStatus(null)
              show(clock.actionId === actionId ? clock.seconds : 0)
              invalidate()
            },
            tiles: (tiles, reset, _seconds, stats) => {
              if (live) {
                try {
                  renderer?.update(tiles, reset, stats.surfaceQuads)
                  invalidate()
                } catch (_error) {
                  fail()
                }
              }
            },
            update: (seconds) => {
              if (!live) {
                return
              }
              simulated = seconds
              show(clock.actionId === actionId ? clock.seconds : 0)
            },
            failure: () => fail(),
            acknowledged: (seconds, epoch) => {
              if (
                live &&
                bridge.phase === 'ready' &&
                (bridge.acknowledgedSeconds !== seconds || bridge.acknowledgedEpoch !== epoch)
              ) {
                bridge.acknowledgedSeconds = seconds
                bridge.acknowledgedEpoch = epoch
                if (epoch === bridge.seekEpoch && Math.abs(seconds - clock.seconds) < 1e-8) {
                  seekStatus.settle()
                }
                invalidate()
                prepareUpcoming()
              }
            },
          },
          undefined,
          (commit) => {
            pendingAttachment.current = commit
            invalidate()
          },
          1000 / 30,
        )
        clientRef.current = client
        bridge.pump = (id, seconds) => {
          if (id !== actionId || !live) {
            return
          }
          show(seconds)
          if (
            bridge.phase === 'ready' &&
            !clock.playing &&
            (bridge.acknowledgedEpoch !== bridge.seekEpoch ||
              Math.abs(bridge.acknowledgedSeconds - seconds) >= 1e-8)
          ) {
            seekStatus.begin()
          }
          client?.activity(clock.playing)
          client?.targetTime(seconds, bridge.seekEpoch)
        }
        client.initializeAction(
          { toolpath, tool, direction: axis, total },
          checkpoints.before,
          checkpoints.after,
          clock.playing,
        )
        if (clock.actionId === actionId) {
          bridge.pump(actionId, clock.seconds)
        }
      } catch (_error) {
        fail(refused)
      }
    }
    return () => {
      live = false
      // A failure belongs to its run: the next run (or none) starts without it.
      setFailedCheckpoints(null)
      seekStatus.dispose()
      pendingAttachment.current = null
      // Autoplay hands off an acknowledged/idle worker. A manual action change during replay
      // cancels it instead of overlapping old computation with another action's input copies.
      if (client && !client.idle) {
        client.dispose()
        workerRef.current = null
      } else {
        client?.dispose(false)
      }
      if (clientRef.current === client) {
        clientRef.current = null
      }
      bridge.pump = null
    }
  }, [
    checkpoints,
    toolpath,
    tool,
    directionX,
    directionY,
    directionZ,
    total,
    clock,
    bridge,
    invalidate,
    onStatus,
  ])
  useLayoutEffect(
    () => () => {
      held.current?.renderer.dispose()
      workerRef.current?.worker.terminate()
      workerRef.current = null
      held.current = null
      bridge.enabled = false
      bridge.stockShown = false
      bridge.phase = 'fallback'
      bridge.pump = null
      invalidate()
    },
    [bridge, invalidate],
  )
  return (
    <group ref={root}>
      <group ref={fallback}>{children(failedCheckpoints === checkpoints)}</group>
    </group>
  )
}
