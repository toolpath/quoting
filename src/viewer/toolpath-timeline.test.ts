import { describe, expect, it } from 'vitest'
import type { ActionToolpath } from '../api'
import { toolpathLengths } from '../estimate/toolpath-lines'
import { MOVE_KINDS, sampleTimeline, toolpathTimeline } from './toolpath-timeline'

/** Points on the x axis at these positions: `[x0, 0, 0, x1, 0, 0, …]`. */
const onX = (...xs: Array<number>): Array<number> => xs.flatMap((x) => [x, 0, 0])

const path = (points: Array<number>, sections: ActionToolpath['sections']): ActionToolpath => ({
  points,
  sections,
})

const sum = (values: ArrayLike<number>): number => Array.from(values).reduce((a, b) => a + b, 0)

/** Assert duration policy through the production timeline, not a test-only runtime entry point. */
const durationsOf = (toolpath: ActionToolpath, total: number) => {
  const { ends } = toolpathTimeline(toolpath, total)
  return ends.map((end, i) => end - (i !== 0 ? ends[i - 1]! : 0))
}

/**
 * A finishing pass from the kernel's mount sample (kernel build `683c70ed`), rounded to the micron:
 * two runs down, a lead in, one cut across, a lead out and two runs up. Every section boundary is a
 * duplicated point, which is the shape the kernel writes. 1.97 s of machining.
 */
const REAL_FINISH: ActionToolpath = {
  points: [
    45.586, -56.041, 19.877, 45.586, -56.041, 18.655, 45.586, -56.041, 18.655, 45.586, -56.041,
    18.147, 45.586, -56.041, 18.147, 45.575, -56.041, 17.938, 45.524, -56.041, 17.665, 45.434,
    -56.041, 17.401, 45.307, -56.041, 17.154, 45.145, -56.041, 16.928, 44.952, -56.041, 16.728,
    44.732, -56.042, 16.558, 44.49, -56.042, 16.422, 44.23, -56.042, 16.323, 43.958, -56.042,
    16.262, 43.681, -56.042, 16.242, 43.681, -56.042, 16.242, -43.681, -56.079, 16.242, -43.681,
    -56.079, 16.242, -43.958, -56.079, 16.262, -44.23, -56.079, 16.323, -44.49, -56.079, 16.422,
    -44.732, -56.079, 16.558, -44.952, -56.079, 16.728, -45.145, -56.079, 16.928, -45.307, -56.079,
    17.154, -45.434, -56.08, 17.401, -45.524, -56.08, 17.665, -45.575, -56.08, 17.938, -45.586,
    -56.08, 18.147, -45.586, -56.08, 18.147, -45.586, -56.08, 18.655, -45.586, -56.08, 18.655,
    -45.586, -56.08, 19.877,
  ],
  sections: [
    { start: 0, end: 2, kind: 'RapidMove' },
    { start: 2, end: 4, kind: 'RapidMove' },
    { start: 4, end: 16, kind: 'LeadIn' },
    { start: 16, end: 18, kind: 'Cutting' },
    { start: 18, end: 30, kind: 'LeadOut' },
    { start: 30, end: 32, kind: 'RapidMove' },
    { start: 32, end: 34, kind: 'RapidMove' },
  ],
}
const REAL_FINISH_SECONDS = 1.9694997807071537

describe('constant-speed timeline durations', () => {
  it('shares the time by length at constant speed', () => {
    // Two moves, 1 mm and 3 mm, over 8 s: a quarter and three quarters.
    const durations = durationsOf(path(onX(0, 1, 4), [{ start: 0, end: 3, kind: 'Cutting' }]), 8)
    expect(Array.from(durations)).toEqual([2, 6])
  })

  it('sums to the total on a real toolpath', () => {
    const durations = durationsOf(REAL_FINISH, REAL_FINISH_SECONDS)
    expect(sum(durations)).toBeCloseTo(REAL_FINISH_SECONDS, 12)
    expect(Array.from(durations).every((each) => each >= 0)).toBe(true)
  })

  it('takes no time over a junction duplicated between sections', () => {
    // p1 and p2 are the same point: the second section starts where the first ended. The step
    // between them is not a move, so there are two moves, not three.
    const durations = durationsOf(
      path(onX(0, 1, 1, 3), [
        { start: 0, end: 2, kind: 'RapidMove' },
        { start: 2, end: 4, kind: 'Cutting' },
      ]),
      3,
    )
    expect(Array.from(durations)).toEqual([1, 2])
  })

  it('gives a zero-length move inside a section no time', () => {
    const durations = durationsOf(path(onX(0, 2, 2, 4), [{ start: 0, end: 4, kind: 'Cutting' }]), 4)
    expect(Array.from(durations)).toEqual([2, 0, 2])
  })

  it('spreads the time evenly over a path that goes nowhere', () => {
    const durations = durationsOf(path(onX(5, 5, 5, 5), [{ start: 0, end: 4, kind: 'Cutting' }]), 6)
    expect(Array.from(durations)).toEqual([2, 2, 2])
  })

  it('allows a zero total', () => {
    const durations = durationsOf(path(onX(0, 1, 2), [{ start: 0, end: 3, kind: 'Cutting' }]), 0)
    expect(Array.from(durations)).toEqual([0, 0])
  })
})

describe('toolpathTimeline', () => {
  it('keeps the moves in machining order, each move’s two ends side by side', () => {
    const timeline = toolpathTimeline(
      path(onX(0, 1, 1, 3), [
        { start: 0, end: 2, kind: 'RapidMove' },
        { start: 2, end: 4, kind: 'Cutting' },
      ]),
      3,
    )
    expect(Array.from(timeline.moves)).toEqual([0, 0, 0, 1, 0, 0, 1, 0, 0, 3, 0, 0])
  })

  it('keeps translated part-coordinate points in place without applying a second frame', () => {
    const timeline = toolpathTimeline(
      {
        points: [10, 0, 5, 11, 0, 5],
        sections: [{ start: 0, end: 2, kind: 'Cutting' }],
      },
      1,
    )
    expect(Array.from(timeline.moves)).toEqual([10, 0, 5, 11, 0, 5])
  })

  it('gives each move its section’s kind, in the static overlay’s buckets', () => {
    const timeline = toolpathTimeline(REAL_FINISH, REAL_FINISH_SECONDS)
    const kinds = Array.from(timeline.kinds, (kind) => MOVE_KINDS[kind])
    // 1 + 1 rapid moves down, 11 lead-in, 1 cut, 11 lead-out, 1 + 1 rapid moves up.
    expect(kinds).toEqual([
      'rapid',
      'rapid',
      ...Array<string>(11).fill('lead'),
      'cut',
      ...Array<string>(11).fill('lead'),
      'rapid',
      'rapid',
    ])
  })

  it('ends every move in ascending time, the last exactly at the total', () => {
    const timeline = toolpathTimeline(REAL_FINISH, REAL_FINISH_SECONDS)
    const ends = Array.from(timeline.ends)
    expect(ends.every((end, i) => i === 0 || end >= ends[i - 1]!)).toBe(true)
    expect(ends.at(-1)).toBe(REAL_FINISH_SECONDS)
    expect(timeline.total).toBe(REAL_FINISH_SECONDS)
  })

  it('measures the same path as the static overlay on a real toolpath', () => {
    // The overlay joins every consecutive point; the timeline walks moves inside sections. They
    // agree because every section boundary is a duplicated point, so the joins between sections
    // have no length.
    const timeline = toolpathTimeline(REAL_FINISH, REAL_FINISH_SECONDS)
    const { moves } = timeline
    let length = 0
    for (let i = 0; i < moves.length; i += 6) {
      length += Math.hypot(
        moves[i + 3]! - moves[i]!,
        moves[i + 4]! - moves[i + 1]!,
        moves[i + 5]! - moves[i + 2]!,
      )
    }
    const lengths = toolpathLengths(REAL_FINISH)
    expect(length).toBeCloseTo(lengths.cut + lengths.lead + lengths.rapid, 3)
    // And both are the kernel's own path length for the pass, to the rounding of the fixture.
    expect(length).toBeCloseTo(96.802, 2)
  })

  it('has no moves for a single point', () => {
    const timeline = toolpathTimeline(path([1, 2, 3], [{ start: 0, end: 1, kind: 'Cutting' }]), 5)
    expect(timeline.moves).toHaveLength(0)
    expect(timeline.ends).toHaveLength(0)
    expect(timeline.total).toBe(5)
  })

  it('reads a missing or negative time as none', () => {
    const points = onX(0, 1)
    const sections = [{ start: 0, end: 2, kind: 'Cutting' }]
    expect(toolpathTimeline(path(points, sections), -3).total).toBe(0)
    expect(toolpathTimeline(path(points, sections), Number.NaN).total).toBe(0)
  })
})

describe('sampleTimeline', () => {
  // Moves of 1 mm, 3 mm and 2 mm along x over 6 s: they end at 1 s, 4 s and 6 s.
  const timeline = toolpathTimeline(
    path(onX(0, 1, 4, 6), [{ start: 0, end: 4, kind: 'Cutting' }]),
    6,
  )

  it('lands on the end of a move', () => {
    // At 1 s the first move is done and the tool stands at the start of the second.
    expect(sampleTimeline(timeline, 1)).toEqual({ move: 1, along: 0, tip: [1, 0, 0] })
    expect(sampleTimeline(timeline, 4)).toEqual({ move: 2, along: 0, tip: [4, 0, 0] })
  })

  it('interpolates along a move', () => {
    const sample = sampleTimeline(timeline, 2.5)
    expect(sample.move).toBe(1)
    expect(sample.along).toBeCloseTo(0.5, 12)
    expect(sample.tip[0]).toBeCloseTo(2.5, 6)
  })

  it('holds a time before the start and after the end', () => {
    expect(sampleTimeline(timeline, -1)).toEqual({ move: 0, along: 0, tip: [0, 0, 0] })
    expect(sampleTimeline(timeline, 6)).toEqual({ move: 2, along: 1, tip: [6, 0, 0] })
    expect(sampleTimeline(timeline, 60)).toEqual({ move: 2, along: 1, tip: [6, 0, 0] })
  })

  it('steps over moves that take no time', () => {
    // The middle move has no length, so no time: at 1 s the tool is already on the third move.
    const paused = toolpathTimeline(
      path(onX(0, 1, 1, 2), [{ start: 0, end: 4, kind: 'Cutting' }]),
      2,
    )
    expect(sampleTimeline(paused, 1).move).toBe(2)
  })

  it('answers the whole path at the end of a zero-length clock', () => {
    const instant = toolpathTimeline(path(onX(0, 1, 2), [{ start: 0, end: 3, kind: 'Cutting' }]), 0)
    expect(sampleTimeline(instant, 0)).toEqual({ move: 1, along: 1, tip: [2, 0, 0] })
  })

  it('answers the origin for a path with no moves', () => {
    const empty = toolpathTimeline(path([], []), 3)
    expect(sampleTimeline(empty, 1)).toEqual({ move: 0, along: 0, tip: [0, 0, 0] })
  })
})
