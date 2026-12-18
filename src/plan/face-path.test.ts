import { describe, expect, it } from 'vitest'
import { crossingCost, facePath, type FaceGraph } from './face-path'

/** Faces joined across the edges given, each both ways, at the angle given (degrees, 0 smooth). */
const graph = (edges: Array<[number, number, number?]>): FaceGraph => {
  const out = new Map<number, Map<number, number>>()
  for (const [a, b, degrees = 0] of edges) {
    out.set(a, (out.get(a) ?? new Map<number, number>()).set(b, degrees))
    out.set(b, (out.get(b) ?? new Map<number, number>()).set(a, degrees))
  }
  return out
}

describe('facePath', () => {
  it('takes the faces between a selected face and the one clicked, in order from it', () => {
    const line = graph([
      [0, 1],
      [1, 2],
      [2, 3],
      [3, 4],
    ])
    expect(facePath(line, [0], 4)).toEqual([1, 2, 3, 4])
    expect(facePath(line, [4], 0)).toEqual([3, 2, 1, 0])
    expect(facePath(line, [0], 1)).toEqual([1])
  })

  it('follows walls round rather than up over the face they all meet and back down', () => {
    // Walls 1…12 in a run, each a few degrees from the next; all meet the top face (99) square.
    const walls = Array.from({ length: 12 }, (_, i) => i + 1)
    const run = graph([
      ...walls.slice(1).map((wall): [number, number, number] => [wall - 1, wall, 12]),
      ...walls.map((wall): [number, number, number] => [wall, 99, 90]),
    ])
    expect(facePath(run, [1], 12)).toEqual(walls.slice(1))
  })

  it('keeps the walls when the direction reaches neither end, or nothing at all', () => {
    // The 12-wall run again, drawn in a folder whose direction reads the top (99) but not the walls,
    // or reads nothing: every face between is out of reach alike, so reach decides nothing.
    const walls = Array.from({ length: 12 }, (_, i) => i + 1)
    const run = graph([
      ...walls.slice(1).map((wall): [number, number, number] => [wall - 1, wall, 12]),
      ...walls.map((wall): [number, number, number] => [wall, 99, 90]),
    ])
    expect(facePath(run, [1], 12, new Set([99]))).toEqual(walls.slice(1))
    expect(facePath(run, [1], 12, new Set())).toEqual(walls.slice(1))
    expect(facePath(run, [1], 12, new Set(walls))).toEqual(walls.slice(1))
  })

  it('follows a stepped hole down rather than round faces its direction can’t reach', () => {
    // From the face round the mouth (0): down the counterbore wall (1), its floor (2), the hole
    // (3) to the bottom bore (4), every step square; or round the side (10) and underneath (11),
    // fewer corners, but neither is reached from the hole's direction.
    const part = graph([
      [0, 1, 90],
      [1, 2, 90],
      [2, 3, 90],
      [3, 4, 90],
      [0, 10, 90],
      [10, 11, 90],
      [11, 4, 90],
    ])
    expect(facePath(part, [0], 4)).toEqual([10, 11, 4])
    expect(facePath(part, [0], 4, new Set([0, 1, 2, 3, 4]))).toEqual([1, 2, 3, 4])
  })

  it('counts reach where only one end is reached: the hole read, the face round its mouth not', () => {
    const part = graph([
      [0, 1, 90],
      [1, 2, 90],
      [2, 3, 90],
      [3, 4, 90],
      [0, 10, 90],
      [10, 11, 90],
      [11, 4, 90],
    ])
    expect(facePath(part, [0], 4, new Set([1, 2, 3, 4]))).toEqual([1, 2, 3, 4])
  })

  it('crosses only the faces it may, with the part isolated; the face clicked always', () => {
    const part = graph([
      [0, 1, 90],
      [1, 2, 90],
      [2, 3, 90],
      [3, 4, 90],
      [0, 10, 90],
      [10, 11, 90],
      [11, 4, 90],
    ])
    expect(facePath(part, [0], 4, null, new Set([0, 1, 2, 3]))).toEqual([1, 2, 3, 4])
    expect(facePath(part, [0], 4, null, new Set([0]))).toBeNull()
  })

  it('among smooth ways, crosses the fewest faces, from the selected face nearest', () => {
    const ring = graph([
      [0, 1],
      [1, 2],
      [2, 3],
      [3, 4],
      [4, 5],
      [0, 6],
      [6, 5],
      [5, 7],
    ])
    expect(facePath(ring, [0], 5)).toEqual([6, 5])
    expect(facePath(ring, [0, 7], 4)).toEqual([5, 4])
  })

  it('takes the lowest-numbered way among ways that cost the same', () => {
    const square = graph([
      [0, 2],
      [0, 1],
      [2, 3],
      [1, 3],
    ])
    expect(facePath(square, [0], 3)).toEqual([1, 3])
  })

  it('is null where the face is selected, nothing is, or no way joins them', () => {
    const apart = graph([
      [0, 1],
      [2, 3],
    ])
    expect(facePath(apart, [0], 0)).toBeNull()
    expect(facePath(apart, [], 1)).toBeNull()
    expect(facePath(apart, [0], 3)).toBeNull()
    expect(facePath(apart, [0], 99)).toBeNull()
  })

  it('costs a corner more than many smooth crossings', () => {
    expect(2 * crossingCost(90)).toBeGreaterThan(20 * crossingCost(15))
  })
})
