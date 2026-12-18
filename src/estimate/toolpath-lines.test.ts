import { describe, expect, it } from 'vitest'
import type { ActionToolpath } from '../api'
import { toolpathLengths, toolpathLines } from './toolpath-lines'

/** Points laid along +x, one unit apart: p0=(0,0,0), p1=(1,0,0), … */
const along = (n: number): Array<number> => Array.from({ length: n }, (_, i) => [i, 0, 0]).flat()

const toolpath = (points: Array<number>, sections: ActionToolpath['sections']): ActionToolpath => ({
  points,
  sections,
})

describe('toolpathLines', () => {
  it('buckets moves by the kind of the point they arrive at', () => {
    // p0,p1 are a rapid run; p2,p3 a cut. The move p1→p2 arrives in the cut, so it is a cut.
    const lines = toolpathLines(
      toolpath(along(4), [
        { start: 0, end: 2, kind: 'RapidMove' },
        { start: 2, end: 4, kind: 'Cutting' },
      ]),
    )
    // rapid: only p0→p1. cut: p1→p2 and p2→p3. lead: none.
    expect(Array.from(lines.rapid)).toEqual([0, 0, 0, 1, 0, 0])
    expect(Array.from(lines.cut)).toEqual([1, 0, 0, 2, 0, 0, 2, 0, 0, 3, 0, 0])
    expect(lines.lead).toHaveLength(0)
  })

  it('sends lead-in and lead-out moves to the lead bucket', () => {
    const lines = toolpathLines(
      toolpath(along(3), [
        { start: 0, end: 2, kind: 'LeadIn' },
        { start: 2, end: 3, kind: 'LeadOut' },
      ]),
    )
    expect(lines.cut).toHaveLength(0)
    expect(lines.rapid).toHaveLength(0)
    // Two moves, both leads: 2 pairs × 6 numbers.
    expect(lines.lead).toHaveLength(12)
  })

  it('turns an N-point run into N−1 line-segment pairs', () => {
    const lines = toolpathLines(toolpath(along(5), [{ start: 0, end: 5, kind: 'Cutting' }]))
    expect(lines.cut).toHaveLength(4 * 6)
  })

  it('draws the points where they are: they are in part coordinates already', () => {
    const lines = toolpathLines(
      toolpath([10, -20, 5, 11, -19, 4.5], [{ start: 0, end: 2, kind: 'Cutting' }]),
    )
    expect(Array.from(lines.cut)).toEqual([10, -20, 5, 11, -19, 4.5])
  })

  it('is empty for a path with no moves', () => {
    const lines = toolpathLines(toolpath([0, 0, 0], [{ start: 0, end: 1, kind: 'Cutting' }]))
    expect(lines.cut).toHaveLength(0)
    expect(lines.lead).toHaveLength(0)
    expect(lines.rapid).toHaveLength(0)
  })
})

describe('toolpathLengths', () => {
  it('sums each move-kind’s length, coloured by where the move arrives', () => {
    // Points 1mm apart: p0,p1 rapid, p2,p3 cut. Moves 0→1 (rapid), 1→2 and 2→3 (cut).
    const lengths = toolpathLengths(
      toolpath(along(4), [
        { start: 0, end: 2, kind: 'RapidMove' },
        { start: 2, end: 4, kind: 'Cutting' },
      ]),
    )
    expect(lengths).toEqual({ cut: 2, lead: 0, rapid: 1 })
  })

  it('sends lead-in and lead-out lengths to the lead total', () => {
    const lengths = toolpathLengths(
      toolpath(along(3), [
        { start: 0, end: 2, kind: 'LeadIn' },
        { start: 2, end: 3, kind: 'LeadOut' },
      ]),
    )
    expect(lengths).toEqual({ cut: 0, lead: 2, rapid: 0 })
  })

  it('measures the real distance between points, not the count', () => {
    // Two points 3mm apart on x → one 3mm cutting move.
    const lengths = toolpathLengths(
      toolpath([0, 0, 0, 3, 0, 0], [{ start: 0, end: 2, kind: 'Cutting' }]),
    )
    expect(lengths.cut).toBeCloseTo(3, 6)
  })
})
