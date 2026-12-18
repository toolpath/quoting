import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import type { ActionToolpath } from '../api'
import { useSameList } from '../common/use-same-list'
import {
  adjacentAction,
  createPlaybackClock,
  nothingToPlay,
  playbackStateOf,
  playbackLookahead,
  reachableOrder,
  startAction,
  updatePlayback,
  type ClockReading,
  type OrderedAction,
  type PlaybackClock,
  type PlaybackEvent,
  type PlaybackSpeed,
} from './playback'

/** What the toolbar, the bar and the canvas need from playback. */
export interface Playback {
  /** Whether the bar is up, in place of the viewer's tools. */
  open: boolean
  playing: boolean
  speed: PlaybackSpeed
  /** Whether running out of an action carries on into the next one in machining order. */
  autoplay: boolean
  /** The running time: the canvas moves it and the bar reads it. The page never redraws on it. */
  clock: PlaybackClock
  /** The action on the bar, or null while the selection is not one action row. */
  actionId: string | null
  /** Its toolpath: undefined until it arrives, null when it has none (refused or empty). */
  toolpath: ActionToolpath | null | undefined
  /**
   * Whether asking for its toolpath failed. The path stays undefined, since nothing says it has
   * none, and it is asked for again the next time the action is wanted.
   */
  failed: boolean
  /** Its machining time, seconds: what the clock runs to. */
  total: number
  /** Whether the toolbar's play button has somewhere to start (`startAction`), or is greyed. */
  playable: boolean
  canStepBack: boolean
  canStepForward: boolean
  onOpen: () => void
  onClose: () => void
  onPlayPause: () => void
  onSeek: (seconds: number) => void
  onSpeed: (speed: PlaybackSpeed) => void
  onAutoplay: () => void
  /** The action before or after this one, in machining order. */
  onStep: (step: 1 | -1) => void
  /** The canvas ran to the end of the action while playing. */
  onEnded: () => void
}

/** The time on the clock, for the one component that shows it — at most ten times a second. */
export const useClockReading = (clock: PlaybackClock): ClockReading =>
  useSyncExternalStore(clock.subscribe, clock.read)

/** One list for "nothing to fetch ahead", so the effect asking for it does not run again. */
const NO_ACTIONS: Array<string> = []

/**
 * Playing the selected action's toolpath back, and on through the part.
 *
 * The selection is what plays. The bar follows the one action row selected, and it moves to
 * another action — previous, next, or on at the end — by selecting that row, so the table, the
 * details panel and the model all say which action is playing without being told. Autoplay moves
 * the clock on first and selects the row after, so its change arrives here as no change at all —
 * which is how the legacy rule that changing action stops playback applies only to a person's.
 *
 * Play opens on the selection: the one action selected, or else the first the selection covers in
 * machining order — a setup's first, the earliest of several — or the plan's first while it covers
 * none. That row is selected as the bar opens, and plays from there.
 *
 * The state lives in the clock (`playback.ts`), because the canvas reads it every frame; what the
 * page renders from is mirrored here, and only changes when a press on the bar changes it.
 */
export const usePlayback = ({
  actionId,
  selection,
  order,
  toolpathOf,
  failedOf,
  select,
  prefetch,
  scope = '',
  visit = scope,
  inspection = false,
  canPlay = true,
  skipCurrent = false,
  beforeSeek,
}: {
  /** The one action row selected, by its Engine id — null while the selection is anything else. */
  actionId: string | null
  /** The actions the selection covers, by Engine id: where Play starts when no one action is. */
  selection: ReadonlyArray<string>
  /** Every action in the plan, in machining order. */
  order: ReadonlyArray<OrderedAction>
  toolpathOf: (actionId: string) => ActionToolpath | null | undefined
  /** Whether asking for an action's toolpath failed, rather than its not having arrived yet. */
  failedOf: (actionId: string) => boolean
  /** Select an action's row: how playback moves from one action to another. */
  select: (sourceKey: string) => void
  /** Ask for the next two toolpaths in machining order. */
  prefetch: (actionIds: Array<string>) => void
  scope?: string
  /**
   * Which visit to the player this is: another starts Autoplay on again, where another `scope` (a
   * new calculation, say) closes the player but leaves the choice made during the visit.
   */
  visit?: string
  inspection?: boolean
  canPlay?: boolean
  skipCurrent?: boolean
  beforeSeek?: () => void
}): Playback => {
  const [clock] = useState(() => createPlaybackClock())
  /*
    What the page shows of the clock, read from it each time it publishes. The same object when
    nothing the page shows has changed, so a drag along the slider — a seek per step — redraws the
    bar and not the page.
  */
  const [readView] = useState(() => {
    let shown = {
      open: clock.open,
      playing: clock.playing,
      speed: clock.speed,
      autoplay: clock.autoplay,
    }
    return () => {
      if (
        shown.open !== clock.open ||
        shown.playing !== clock.playing ||
        shown.speed !== clock.speed ||
        shown.autoplay !== clock.autoplay
      ) {
        shown = {
          open: clock.open,
          playing: clock.playing,
          speed: clock.speed,
          autoplay: clock.autoplay,
        }
      }
      return shown
    }
  })
  const view = useSyncExternalStore(clock.subscribe, readView)

  const dispatch = useCallback(
    (event: PlaybackEvent) => {
      const next = updatePlayback(playbackStateOf(clock), event)
      Object.assign(clock, next)
      // The page hears it too: `view` reads the clock as it publishes.
      clock.publish()
    },
    [clock],
  )

  const entry = actionId === null ? undefined : order.find((each) => each.actionId === actionId)
  const total = entry?.total ?? 0
  // A refused action has no toolpath to wait for.
  const toolpath = entry && entry.total !== null ? toolpathOf(entry.actionId) : null
  const failed = entry !== undefined && toolpath === undefined && failedOf(entry.actionId)
  // Only a known-empty path is passed over: one that failed to load is still undefined here.
  const reachable = reachableOrder(order, actionId, (id) => toolpathOf(id) === null)
  const back = actionId === null ? null : adjacentAction(reachable, actionId, -1)
  const forward =
    actionId === null
      ? inspection
        ? (reachable[0] ?? null)
        : null
      : adjacentAction(reachable, actionId, 1)
  const first = startAction(order, selection, (id) => toolpathOf(id) === null)
  const start =
    !inspection || actionId === null
      ? first
      : entry && entry.enabled !== false && entry.total !== null && toolpath !== null
        ? entry
        : skipCurrent
          ? (order.find((each) => each.actionId === forward) ?? null)
          : null

  /** This render's view of the plan, for handlers the canvas calls between renders. */
  const latest = useRef({ back, forward, start, actionId, order, select, prefetch, beforeSeek })
  const previousScope = useRef(scope)
  useLayoutEffect(() => {
    if (scope !== previousScope.current) {
      previousScope.current = scope
      dispatch({ type: 'close' })
      dispatch({ type: 'select', actionId: null, total: 0 })
    }
  }, [scope, dispatch])
  const previousVisit = useRef(visit)
  useLayoutEffect(() => {
    if (visit !== previousVisit.current) {
      previousVisit.current = visit
      if (inspection && !clock.autoplay) {
        dispatch({ type: 'autoplay' })
      }
    }
  }, [visit, dispatch, inspection, clock])
  useLayoutEffect(() => {
    latest.current = { back, forward, start, actionId, order, select, prefetch, beforeSeek }
  })

  /*
    A person chose a new action. Before paint, so neither the bar nor the canvas draws the new
    action at the old one's time. An action autoplay carried on to is already the clock's by the
    time its row is selected, so it passes straight through.
  */
  useLayoutEffect(() => {
    if (actionId === clock.actionId && total === clock.total) {
      return
    }
    dispatch({ type: 'select', actionId, total })
    if (inspection && actionId !== null && canPlay) {
      latest.current.beforeSeek?.()
      dispatch({ type: 'open' })
      dispatch({ type: 'seek', seconds: total })
    }
  }, [actionId, total, clock, dispatch, scope, inspection, canPlay])

  useLayoutEffect(() => {
    if (inspection && !canPlay) {
      dispatch({ type: 'close' })
    }
  }, [inspection, canPlay, dispatch])

  /*
    The end of the action, reached while playing. The rules decide whether playback carries on into
    the next action or stops here; when it carries on, the next row is selected after it, so the
    table, the details panel and the part follow it there.

    Nothing unless the clock is playing: the clock, not whichever render asks, is where playback
    stands, and an end reported after a pause is a stale one.
  */
  const onEnded = useCallback(() => {
    if (
      !clock.playing ||
      clock.actionId !== actionId ||
      (inspection && toolpath !== null && clock.seconds < clock.total)
    ) {
      return
    }
    const { forward, order, select } = latest.current
    const next = order.find((each) => each.actionId === forward)
    dispatch({
      type: 'end',
      next: next && next.total !== null ? { actionId: next.actionId, total: next.total } : null,
    })
    if (next && clock.actionId === next.actionId) {
      select(next.sourceKey)
    }
  }, [actionId, clock, dispatch, inspection, toolpath])

  /*
    An action with nothing to play, reached while playing. One whose toolpath came back empty —
    autoplay reached it before its path did — ends at once: autoplay carries on to the one after,
    and without autoplay playback stops on it. One whose toolpath failed to load pauses on it, and
    the bar says so. Stepping onto either by hand leaves it paused, and this does nothing.

    Asked of the clock, not of this render (`nothingToPlay` says why), so it runs again whenever
    playback starts or stops as well as when the action or its path changes.
  */
  useEffect(() => {
    const outcome = nothingToPlay(clock, actionId, toolpath, failed)
    if (outcome === 'end') {
      onEnded()
    } else if (outcome === 'pause') {
      dispatch({ type: 'pause' })
    }
  }, [clock, actionId, toolpath, failed, view.playing, onEnded, dispatch])

  // Fetch up to two actions while the bar is open, including while paused so expensive
  // speculative preparation has an idle opportunity before playback starts.
  const upcoming = useSameList(
    view.open && view.autoplay && canPlay ? playbackLookahead(reachable, actionId) : NO_ACTIONS,
  )
  useEffect(() => {
    latest.current.prefetch([...upcoming])
  }, [upcoming])

  // Opened on another row than the one selected, it is selected as the bar opens: the bar shows
  // once the selection is that one action.
  const onOpen = useCallback(() => {
    const { start, actionId, select } = latest.current
    if (start && start.actionId !== actionId) {
      select(start.sourceKey)
    }
    dispatch({ type: 'open' })
  }, [dispatch])
  const onClose = useCallback(() => dispatch({ type: 'close' }), [dispatch])
  const onPlayPause = useCallback(() => {
    if (clock.playing) {
      dispatch({ type: 'pause' })
      return
    }
    if (inspection) {
      const { start, select, beforeSeek } = latest.current
      if (!canPlay || !start || start.total === null) {
        return
      }
      beforeSeek?.()
      if (!clock.open || clock.actionId !== start.actionId) {
        dispatch({ type: 'select', actionId: start.actionId, total: start.total })
        dispatch({ type: 'open' })
        select(start.sourceKey)
      }
    }
    dispatch({ type: 'play' })
  }, [clock, dispatch, inspection, canPlay])
  const onSeek = useCallback(
    (seconds: number) => {
      if (inspection) {
        latest.current.beforeSeek?.()
      }
      dispatch({ type: 'seek', seconds })
    },
    [dispatch, inspection],
  )
  const onSpeed = useCallback(
    (speed: PlaybackSpeed) => dispatch({ type: 'speed', speed }),
    [dispatch],
  )
  const onAutoplay = useCallback(() => dispatch({ type: 'autoplay' }), [dispatch])
  // A step by hand is a person's change of action, so it lands paused at the beginning.
  const onStep = useCallback((step: 1 | -1) => {
    const { back, forward, order, select } = latest.current
    const target = order.find((each) => each.actionId === (step === 1 ? forward : back))
    if (target) {
      select(target.sourceKey)
    }
  }, [])

  // One object for as long as nothing in it changes, so the viewer can tell a press on the bar from
  // a render of the page around it.
  const open = view.open && actionId !== null
  const canStepBack = back !== null
  const canStepForward = forward !== null
  const playable = canPlay && start !== null
  return useMemo(
    () => ({
      open,
      playing: view.playing,
      speed: view.speed,
      autoplay: view.autoplay,
      clock,
      actionId,
      toolpath,
      failed,
      total,
      playable,
      canStepBack,
      canStepForward,
      onOpen,
      onClose,
      onPlayPause,
      onSeek,
      onSpeed,
      onAutoplay,
      onStep,
      onEnded,
    }),
    [
      open,
      view.playing,
      view.speed,
      view.autoplay,
      clock,
      actionId,
      toolpath,
      failed,
      total,
      playable,
      canStepBack,
      canStepForward,
      onOpen,
      onClose,
      onPlayPause,
      onSeek,
      onSpeed,
      onAutoplay,
      onStep,
      onEnded,
    ],
  )
}
