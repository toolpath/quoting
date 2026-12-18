import type { ActionToolpath } from '../api'
import type { PlanSetup } from '../estimate/adapter'
import type { ResolvedLine } from '../estimate/types'

/**
 * Playing an action's toolpath back: the speeds, the clock's face, the order actions play in, what
 * each press on the bar does, and how far each frame moves the clock.
 *
 * Pure, so the rules can be tested as rules. `use-playback` holds the state and applies them, the
 * canvas advances the clock by them, and the bar reads it.
 */

/** The speeds the speed picker offers, slowest first. */
export const PLAYBACK_SPEEDS = [1, 2, 5, 10, 25] as const
export type PlaybackSpeed = (typeof PLAYBACK_SPEEDS)[number]

/**
 * `0:05`, `10:31`, `1:02:03`.
 *
 * Rounded to the second as `formatDuration` rounds, so the bar's total reads the same as the
 * machining time in the details panel beside it.
 */
export const formatClock = (seconds: number): string => {
  const whole = Number.isFinite(seconds) && seconds > 0 ? Math.round(seconds) : 0
  const hours = Math.floor(whole / 3600)
  const minutes = Math.floor((whole % 3600) / 60)
  const rest = String(whole % 60).padStart(2, '0')
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, '0')}:${rest}` : `${minutes}:${rest}`
}

/** The playable action before or after `actionId` in machining order, or null at either end. */
export const adjacentAction = (
  order: ReadonlyArray<string>,
  actionId: string,
  step: 1 | -1,
): string | null => {
  const at = order.indexOf(actionId)
  return at === -1 ? null : (order[at + step] ?? null)
}

/** At most two next actions, nearest first, including the next setup. */
export const playbackLookahead = (
  order: ReadonlyArray<string>,
  actionId: string | null,
): Array<string> => {
  const at = actionId === null ? -1 : order.indexOf(actionId)
  return at < 0 ? [] : order.slice(at + 1, at + 3)
}

/** An action in the plan, the row it is in, and the machining time its clock runs to. */
export interface OrderedAction {
  actionId: string
  sourceKey: string
  /** The kernel's machining time, seconds, or null where the runner refused the action. */
  total: number | null
  /** Program can inspect an operation left out of the estimate. */
  enabled?: boolean
}

/**
 * Tool orientation comes from the calculated plan, even if the pricing table re-parents its row:
 * the action's own direction — in a 3+2 setup, its tilt — else, on a baseline cached before
 * actions carried one, its setup's.
 */
export const actionDirection = (setups: ReadonlyArray<PlanSetup>, actionId: string | null) => {
  for (const setup of setups) {
    const action = setup.actions.find((each) => each.actionId === actionId)
    if (action) {
      return action.direction ?? setup.direction ?? null
    }
  }
  return null
}

/**
 * The plan's actions in the order the machine runs them: setup by setup, action by action.
 *
 * Not the table's order. A person can move a line under another group and the table shows it
 * there; the machine cannot. Each action is matched to its row by the Engine id the row carries
 * (`metadata.actionId`), which no edit touches, so a re-parented row still plays in its place.
 */
export const machiningOrder = (
  setups: ReadonlyArray<PlanSetup>,
  lines: ReadonlyArray<Pick<ResolvedLine, 'type' | 'sourceKey' | 'metadata'>>,
): ReadonlyArray<OrderedAction> => {
  const rowOf = new Map<string, string>()
  for (const line of lines) {
    const actionId = line.metadata?.actionId
    if (line.type === 'action' && typeof actionId === 'string') {
      rowOf.set(actionId, line.sourceKey)
    }
  }
  const order: Array<OrderedAction> = []
  for (const setup of setups) {
    for (const action of setup.actions) {
      const sourceKey = rowOf.get(action.actionId)
      if (sourceKey === undefined) {
        continue
      }
      const total =
        typeof action.machiningTime === 'number' && Number.isFinite(action.machiningTime)
          ? action.machiningTime
          : null
      order.push({ actionId: action.actionId, sourceKey, total })
    }
  }
  return order
}

/**
 * The actions playback can step between, in machining order.
 *
 * A refused action has no toolpath and no time, and one whose toolpath came back empty has nothing
 * to draw, so both are passed over. The action on the bar stays whatever it is, because it is the
 * place a step is taken from.
 */
export const reachableOrder = (
  order: ReadonlyArray<OrderedAction>,
  current: string | null,
  /**
   * Whether an action's toolpath is known to be empty. Not yet known is not empty, and neither is a
   * toolpath that failed to load: that action has a path, only not here, and passing over it would
   * leave it out of the part without a word.
   */
  isEmpty: (actionId: string) => boolean,
): ReadonlyArray<string> =>
  order
    .filter(
      ({ actionId, total, enabled }) =>
        actionId === current || (enabled !== false && total !== null && !isEmpty(actionId)),
    )
    .map(({ actionId }) => actionId)

/**
 * Where Play starts: the first action the selection covers that can be played, in machining order,
 * or the plan's first while the selection covers no action at all. Null where there is nothing to
 * play — a selection of refused or empty actions plays nothing, rather than somewhere else.
 */
export const startAction = (
  order: ReadonlyArray<OrderedAction>,
  /** The selection's actions, by Engine id: a selected setup's, or each selected action. */
  selection: ReadonlyArray<string>,
  isEmpty: (actionId: string) => boolean,
): OrderedAction | null => {
  const playable = new Set(reachableOrder(order, null, isEmpty))
  const within = selection.length > 0 ? new Set(selection) : null
  return (
    order.find(({ actionId }) => playable.has(actionId) && (!within || within.has(actionId))) ??
    null
  )
}

/** Where playback stands. */
export interface PlaybackState {
  /** Whether the bar is up, in place of the viewer's tools. */
  open: boolean
  playing: boolean
  speed: PlaybackSpeed
  /** Whether running out of an action carries on into the next one, rather than stopping there. */
  autoplay: boolean
  /** The action on the bar: the one action row selected, or null while the selection is not one. */
  actionId: string | null
  /** Seconds into that action. */
  seconds: number
  /** Its machining time: where the clock stops. */
  total: number
}

export const INITIAL_PLAYBACK: PlaybackState = {
  open: false,
  playing: false,
  speed: 1,
  autoplay: true,
  actionId: null,
  seconds: 0,
  total: 0,
}

export type PlaybackEvent =
  | { type: 'open' }
  | { type: 'close' }
  | { type: 'play' }
  | { type: 'pause' }
  | { type: 'seek'; seconds: number }
  | { type: 'speed'; speed: PlaybackSpeed }
  | { type: 'autoplay' }
  /** A person selected another row: another action, or none at all. */
  | { type: 'select'; actionId: string | null; total: number }
  /**
   * The action ran out while playing. `next` is the one after it in machining order that can be
   * played, with its machining time, or null when this was the last. Heard only while playing.
   */
  | { type: 'end'; next: { actionId: string; total: number } | null }

/**
 * What an event does to playback:
 *
 *  - Opening playback or changing action starts at the beginning, paused.
 *  - Pressing play at the end starts again from the beginning.
 *  - Seeking pauses: whoever dragged the thumb wants to look at where they put it.
 *
 * And one of this app's: with autoplay on, running out of an action carries on into the next one,
 * from its start and still playing. With it off, playback stops where it ran out, paused, as the
 * legacy player always did. The switch is read only at that moment, so flipping it never moves the
 * clock: flipped mid-action it decides how this action ends, and flipped at the end it waits for
 * the next play.
 */
export const updatePlayback = (state: PlaybackState, event: PlaybackEvent): PlaybackState => {
  switch (event.type) {
    case 'open':
      return { ...state, open: true, playing: false, seconds: 0 }
    case 'close':
      return { ...state, open: false, playing: false }
    case 'play':
      return { ...state, playing: true, seconds: state.seconds >= state.total ? 0 : state.seconds }
    case 'pause':
      return { ...state, playing: false }
    case 'seek':
      return {
        ...state,
        playing: false,
        seconds: Number.isFinite(event.seconds)
          ? Math.min(Math.max(event.seconds, 0), state.total)
          : state.seconds,
      }
    case 'speed':
      // Straight to the speed picked, down as readily as up, and nothing else: no pause, no seek.
      return { ...state, speed: event.speed }
    case 'autoplay':
      return { ...state, autoplay: !state.autoplay }
    case 'select':
      if (event.actionId === null) {
        // Nothing single to play any more: the bar goes, and the toolbar comes back.
        return { ...state, open: false, playing: false, actionId: null, seconds: 0, total: 0 }
      }
      if (event.actionId === state.actionId) {
        // The same action, re-timed by a fresh analysis: stay put, within its new length. A clock
        // at the end stays at the end, so a path shown whole is still whole when the action grows.
        return {
          ...state,
          total: event.total,
          seconds:
            state.total > 0 && state.seconds >= state.total
              ? event.total
              : Math.min(state.seconds, event.total),
        }
      }
      return {
        ...state,
        actionId: event.actionId,
        total: event.total,
        seconds: 0,
        playing: false,
      }
    case 'end':
      // Only while playing. The canvas reports an end only then, so one heard after a pause is
      // stale — sent by a render that had not yet seen a person choose another row — and carrying
      // on from it would move the selection off the row they chose.
      if (!state.playing) {
        return state
      }
      return state.autoplay && event.next
        ? { ...state, actionId: event.next.actionId, total: event.next.total, seconds: 0 }
        : { ...state, playing: false, seconds: state.total }
  }
}

/**
 * What playback does about an action with no path to play on the bar, if anything.
 *
 * Only while the clock is playing that very action. An action whose toolpath came back empty —
 * autoplay reached it before its path did — `end`s at once, and the rules above decide whether
 * playback carries on past it. One whose toolpath failed to load `pause`s on it instead: it has a
 * path, only not here, and carrying on past it would leave it out without a word. It is asked for
 * again the next time it is wanted.
 *
 * The clock is the judge rather than the render asking, because the render can be behind it. A
 * person's click on a row with no path pauses the clock before paint, and the effects of the render
 * that still saw playback playing run after that: an end reported then would carry the selection
 * off the row they chose.
 */
export const nothingToPlay = (
  clock: Pick<PlaybackState, 'playing' | 'actionId'>,
  actionId: string | null,
  /** The action's toolpath: undefined until it arrives, null when it has none. */
  toolpath: ActionToolpath | null | undefined,
  /** Whether asking for it failed, rather than its not having arrived yet. */
  failed: boolean,
): 'end' | 'pause' | null => {
  if (!clock.playing || actionId === null || clock.actionId !== actionId) {
    return null
  }
  if (toolpath === null) {
    return 'end'
  }
  return toolpath === undefined && failed ? 'pause' : null
}

/**
 * The longest step the first frame after a rest may take: about a frame at 30fps.
 *
 * The canvas draws only when asked, so the frame that wakes it — a play pressed, the next action's
 * path arriving — reports the whole rest as its step. Taken whole, that would jump the tool on by
 * however long the page sat still; clamped, the first step is an ordinary frame's.
 */
export const FIRST_FRAME_SECONDS = 1 / 30

/**
 * The longest step a frame that carries on from a playing one may take.
 *
 * Such a frame steps its real time, so a canvas drawing twenty frames a second still plays 1× at a
 * second a second. Capped all the same, at a quarter of a second, so a tab left in the background
 * or a long pause for garbage collection moves the tool on a little rather than a long way.
 */
export const MAX_FRAME_SECONDS = 0.25

/** What one frame of playback leaves the next. */
export interface FrameCarry {
  /** It was playing and asked for the next frame, so the next carries straight on from it. */
  running: boolean
  /** The action had run out while playing and said so, so it is said once. */
  reported: boolean
}

/**
 * Where the canvas starts each action: no frame before it, and nothing said. A short action whose
 * first frame carries it to the end still says so.
 */
export const AT_REST: FrameCarry = { running: false, reported: false }

/** What a frame does: where the clock goes, whether to say the action ran out, whether to go on. */
export interface FrameStep {
  seconds: number
  /** The action ran out while playing and nobody has been told: tell them now. */
  report: boolean
  /** Still playing: ask for the next frame. */
  again: boolean
  /** For the next frame. */
  carry: FrameCarry
}

/**
 * One frame of playback: the clock moved on by the time since the last frame, times the speed.
 *
 * Two bounds on the step, because this canvas draws only when asked. The first frame after a rest
 * reports the whole rest, so it steps at most {@link FIRST_FRAME_SECONDS}. A frame that carries on
 * from a playing one steps its real time, so a slow machine plays at the speed picked rather than
 * slower, up to {@link MAX_FRAME_SECONDS} against a stall.
 *
 * Running out while playing is reported once, and asks for no more frames: what follows is the
 * page's to decide. A pause, or any frame short of the end, clears that, so a run to the end after
 * it is reported in its turn.
 */
export const advancePlayback = (
  clock: Pick<PlaybackState, 'seconds' | 'playing' | 'speed'>,
  /** Where the clock stops: the action's length, seconds. */
  total: number,
  /** Seconds since the frame before, as the canvas reports them. */
  delta: number,
  carry: FrameCarry,
): FrameStep => {
  const { playing, speed } = clock
  let { seconds } = clock
  if (playing && seconds < total) {
    const longest = carry.running ? MAX_FRAME_SECONDS : FIRST_FRAME_SECONDS
    const step = delta > 0 ? Math.min(delta, longest) : 0
    seconds = Math.min(total, seconds + step * speed)
  }
  if (!playing || seconds < total) {
    return { seconds, report: false, again: playing, carry: { running: playing, reported: false } }
  }
  return {
    seconds,
    report: !carry.reported,
    again: false,
    carry: { running: false, reported: true },
  }
}

/** The most often the DOM hears the time while it runs: ten times a second. */
export const CLOCK_PUBLISH_MS = 100

/** What the bar shows: where the clock is, out of how long. */
export interface ClockReading {
  readonly seconds: number
  readonly total: number
}

/**
 * Playback's state as one mutable object, shared by the page, the bar and the canvas.
 *
 * The canvas advances `seconds` every frame, and reads `playing` and `speed` here rather than from
 * its props: props reach the canvas's own renderer a beat after the page renders, and a pause that
 * waited for them would let the tool run on past where it was stopped. Everything else is written
 * by the page, through {@link updatePlayback}.
 *
 * Only the time is published, through `subscribe` and `read` for `useSyncExternalStore`. A frame
 * reports it with `tick`, which passes it on at most every {@link CLOCK_PUBLISH_MS} — so the bar
 * redraws ten times a second rather than sixty, and nothing else redraws at all.
 */
export interface PlaybackClock extends PlaybackState {
  /** The last time published: the same object until it changes, as `useSyncExternalStore` needs. */
  read: () => ClockReading
  subscribe: (listener: () => void) => () => void
  /** Tell every listener now: a seek, a stop, a new action. */
  publish: () => void
  /** Tell them if they have not heard for {@link CLOCK_PUBLISH_MS} — the call a frame makes. */
  tick: () => void
}

export const createPlaybackClock = (now: () => number = () => performance.now()): PlaybackClock => {
  const listeners = new Set<() => void>()
  let reading: ClockReading = { seconds: 0, total: 0 }
  let publishedAt = Number.NEGATIVE_INFINITY

  const clock: PlaybackClock = {
    ...INITIAL_PLAYBACK,
    read: () => reading,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    publish: () => {
      publishedAt = now()
      if (reading.seconds !== clock.seconds || reading.total !== clock.total) {
        reading = { seconds: clock.seconds, total: clock.total }
      }
      // Every listener, even when the time has not moved: a play is news to the canvas, which has
      // to wake up and start drawing. The bar hears the same object back and does not redraw.
      for (const listener of listeners) {
        listener()
      }
    },
    tick: () => {
      if (now() - publishedAt >= CLOCK_PUBLISH_MS) {
        clock.publish()
      }
    },
  }
  return clock
}

/** The state part of a clock, apart from its methods — what {@link updatePlayback} reads. */
export const playbackStateOf = (clock: PlaybackClock): PlaybackState => ({
  open: clock.open,
  playing: clock.playing,
  speed: clock.speed,
  autoplay: clock.autoplay,
  actionId: clock.actionId,
  seconds: clock.seconds,
  total: clock.total,
})
