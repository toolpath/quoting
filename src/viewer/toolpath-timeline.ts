import type { ActionToolpath } from '../api'
import type { Vec3 } from '../estimate/frame'
import { kindBucket } from '../estimate/toolpath-lines'
import { finishWork, runWork } from './removal/work'

/**
 * An action's toolpath as something to play back: every move in machining order, what kind it is,
 * and when it ends.
 *
 * The static overlay (`toolpath-lines`) sorts moves into three buckets, which is all a picture of
 * the whole path needs, and loses their order doing it. Playback needs the order back and a time on
 * every move, so this walks the same points, placed the same way, in sequence. Arithmetic like its
 * sibling: no three.js, no DOM, testable on its own.
 */

/** What {@link ToolpathTimeline.kinds} indexes: the static overlay's buckets, and its colours. */
export const MOVE_KINDS = ['cut', 'lead', 'rapid'] as const

export interface ToolpathTimeline {
  /** Each move's two ends on the part, in machining order: `[x0, y0, z0, x1, y1, z1, …]`, mm. */
  moves: Float32Array
  /** Each move's kind: 0 cut, 1 lead, 2 rapid — the static overlay's buckets and colours. */
  kinds: Uint8Array
  /** Seconds from the action's start at which each move ends; ascending, the last is `total`. */
  ends: Float64Array
  /** The clock's full length: the action's machining time, seconds. */
  total: number
}

/** A path's moves, in order: where each starts (it ends at the next point), and its section. */
interface MoveList {
  from: Uint32Array
  section: Uint32Array
  /** Each move's length, mm. */
  lengths: Float64Array
}

/**
 * Every move, as the kernel's `Toolpath::moves()` walks them: consecutive points inside one
 * section's range.
 *
 * The step from one section to the next is not a move. The kernel starts each section after the
 * first on a copy of the point before it, so that step has no length. Lengths are read off
 * the raw points, since a length is the same in any frame. Timing uses the action's total only.
 */
const listMoveWork = function* (toolpath: ActionToolpath): Generator<void, MoveList> {
  const { points, sections } = toolpath
  const count = Math.floor(points.length / 3)
  const rangeOf = ({ start, end }: { start: number; end: number }) =>
    [Math.max(0, start), Math.min(count, end)] as const

  let size = 0
  for (const [index, section] of sections.entries()) {
    const [start, end] = rangeOf(section)
    size += Math.max(0, end - start - 1)
    if (index % 1024 === 0) {
      yield
    }
  }

  const moves: MoveList = {
    from: new Uint32Array(size),
    section: new Uint32Array(size),
    lengths: new Float64Array(size),
  }
  let m = 0
  for (const [index, section] of sections.entries()) {
    if (index % 1024 === 0) {
      yield
    }
    const [start, end] = rangeOf(section)
    for (let p = start; p + 1 < end; p += 1) {
      moves.from[m] = p
      moves.section[m] = index
      moves.lengths[m] = Math.hypot(
        points[(p + 1) * 3]! - points[p * 3]!,
        points[(p + 1) * 3 + 1]! - points[p * 3 + 1]!,
        points[(p + 1) * 3 + 2]! - points[p * 3 + 2]!,
      )
      m += 1
      if (m % 1024 === 0) {
        yield
      }
    }
  }
  return moves
}

/**
 * Each move's share of `total` by length: the tool at one constant speed, rapids and cuts alike.
 * A path that goes nowhere still takes its time, spread evenly — the kernel's own rule in
 * `move_seconds` for a path of no length.
 */
const constantSpeedWork = function* (
  lengths: Float64Array,
  total: number,
): Generator<void, Float64Array> {
  let length = 0
  for (let i = 0; i < lengths.length; i++) {
    length += lengths[i]!
    if (i % 1024 === 0) {
      yield
    }
  }
  const durations = new Float64Array(lengths.length)
  for (let i = 0; i < lengths.length; i++) {
    durations[i] = length > 0 ? (total * lengths[i]!) / length : total / Math.max(1, lengths.length)
    if (i % 1024 === 0) {
      yield
    }
  }
  return durations
}

/** The clock's length, as a number a clock can run to: the machining time, never negative. */
const clockLength = (total: number): number => (Number.isFinite(total) && total > 0 ? total : 0)

/**
 * The path, ordered and timed, on the part.
 *
 * Engine 1.18+ points are already in part coordinates, as are stock GLBs and the static overlay.
 */
export const toolpathTimeline = (toolpath: ActionToolpath, total: number): ToolpathTimeline =>
  finishWork(timelineWork(toolpath, total))
export const toolpathTimelineAsync = (
  toolpath: ActionToolpath,
  total: number,
  yieldWork: () => Promise<void>,
) => runWork(timelineWork(toolpath, total), yieldWork)
const timelineWork = function* (
  toolpath: ActionToolpath,
  total: number,
): Generator<void, ToolpathTimeline> {
  const clock = clockLength(total)
  const list = yield* listMoveWork(toolpath)
  const durations = yield* constantSpeedWork(list.lengths, clock)
  const { points } = toolpath
  const count = list.from.length

  const kindOf = new Uint8Array(toolpath.sections.length)
  for (let i = 0; i < kindOf.length; i++) {
    kindOf[i] = MOVE_KINDS.indexOf(kindBucket(toolpath.sections[i]!.kind))
    if (i % 1024 === 0) {
      yield
    }
  }
  const moves = new Float32Array(count * 6)
  const kinds = new Uint8Array(count)
  const ends = new Float64Array(count)

  // Inside a section each move starts where the last one ended, so that point is placed once.
  let placedAt = -1
  let placed: Vec3 = [0, 0, 0]
  const place = (p: number): Vec3 => {
    if (p !== placedAt) {
      placedAt = p
      placed = [points[p * 3]!, points[p * 3 + 1]!, points[p * 3 + 2]!]
    }
    return placed
  }

  let elapsed = 0
  for (let m = 0; m < count; m += 1) {
    if (m % 1024 === 0) {
      yield
    }
    moves.set(place(list.from[m]!), m * 6)
    moves.set(place(list.from[m]! + 1), m * 6 + 3)
    kinds[m] = kindOf[list.section[m]!]!
    elapsed += durations[m]!
    // Held at the end, so a sum that rounds a hair past it cannot make a later move end earlier.
    ends[m] = Math.min(elapsed, clock)
  }
  if (count > 0) {
    ends[count - 1] = clock
  }

  return { moves, kinds, ends, total: clock }
}

/**
 * The tool at `seconds`: the move it is on, how far along it (0–1), and its tip on the part.
 *
 * Moves before the one returned are done. A time before the start or after the end is held there,
 * and an empty timeline — a path with no moves — has no tool to place and answers the origin.
 */
export const sampleTimeline = (
  timeline: ToolpathTimeline,
  seconds: number,
): { move: number; along: number; tip: Vec3 } => {
  const { moves, ends, total } = timeline
  const count = ends.length
  if (count === 0) {
    return { move: 0, along: 0, tip: [0, 0, 0] }
  }
  const at = Number.isFinite(seconds) ? Math.min(Math.max(seconds, 0), total) : 0

  let move = count - 1
  let along = 1
  if (at < ends[count - 1]!) {
    // The first move still running at `at` — one that ends after it. Binary search: the largest
    // measured action is tens of thousands of moves, and this runs every frame.
    let low = 0
    let high = count - 1
    while (low < high) {
      const middle = (low + high) >> 1
      if (ends[middle]! > at) {
        high = middle
      } else {
        low = middle + 1
      }
    }
    move = low
    const start = move > 0 ? ends[move - 1]! : 0
    along = (at - start) / (ends[move]! - start)
  }

  const i = move * 6
  const tip: Vec3 = [
    moves[i]! + (moves[i + 3]! - moves[i]!) * along,
    moves[i + 1]! + (moves[i + 4]! - moves[i + 1]!) * along,
    moves[i + 2]! + (moves[i + 5]! - moves[i + 2]!) * along,
  ]
  return { move, along, tip }
}
