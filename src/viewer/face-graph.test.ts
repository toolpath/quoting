import { describe, expect, it } from 'vitest'
import { facePath } from '../plan/face-path'
import { faceGraph, faceGraphOf, type MeshPositions } from './face-graph'

/** Non-indexed positions, three corners a triangle. */
const mesh = (triangles: Array<Array<[number, number, number]>>): MeshPositions => {
  const flat = triangles.flat()
  return {
    count: flat.length,
    getX: (i) => flat[i]![0],
    getY: (i) => flat[i]![1],
    getZ: (i) => flat[i]![2],
  }
}

describe('faceGraph', () => {
  it('joins faces sharing an edge, at the angle between them there', () => {
    // Face 0 flat on z = 0, face 1 standing up from its edge x = 1, face 2 flat beside 0 past y = 1.
    const positions = mesh([
      [
        [0, 0, 0],
        [1, 0, 0],
        [1, 1, 0],
      ],
      [
        [1, 0, 0],
        [1, 0, 1],
        [1, 1, 0],
      ],
      [
        [0, 0, 0],
        [1, 1, 0],
        [0, 1, 0],
      ],
    ])
    const regions = [0, 1, 2].map((idx) => ({ idx, triangles: { start: idx, end: idx + 1 } }))
    const joined = faceGraph(regions, positions)
    expect(joined.get(0)?.get(1)).toBeCloseTo(90)
    expect(joined.get(1)?.get(0)).toBeCloseTo(90)
    expect(joined.get(0)?.get(2)).toBeCloseTo(0)
    expect(joined.get(1)?.has(2)).toBe(false)
  })

  it('matches corners within a micron, and passes degenerate triangles', () => {
    const positions = mesh([
      [
        [0, 0, 0],
        [1, 0, 0],
        [0, 1, 0],
      ],
      [
        [1.00000001, 0, 0],
        [1, 1, 0],
        [0, 1.00000001, 0],
      ],
      [
        [0, 0, 0],
        [0, 0, 0],
        [0, 1, 0],
      ],
    ])
    const regions = [0, 1, 2].map((idx) => ({ idx, triangles: { start: idx, end: idx + 1 } }))
    const joined = faceGraph(regions, positions)
    expect(joined.get(0)?.get(1)).toBeCloseTo(0)
    expect(joined.has(2)).toBe(false)
  })

  it('a run of walls bent 45° apart goes over the top they meet, unless the top is out of reach', () => {
    // A zigzag of 1 mm walls, 5 mm tall, turning ±45° at each seam, regions 0…9; the top face
    // (region 99) runs along all their upper edges.
    const points: Array<[number, number]> = [[0, 0]]
    for (let k = 0; k < 10; k++) {
      const heading = k % 2 === 0 ? 0 : Math.PI / 4
      const [x, y] = points[k]!
      points.push([x + Math.cos(heading), y + Math.sin(heading)])
    }
    const triangles: Array<Array<[number, number, number]>> = []
    for (let k = 0; k < 10; k++) {
      const [x0, y0] = points[k]!
      const [x1, y1] = points[k + 1]!
      triangles.push(
        [
          [x0, y0, 0],
          [x1, y1, 0],
          [x1, y1, 5],
        ],
        [
          [x0, y0, 0],
          [x1, y1, 5],
          [x0, y0, 5],
        ],
      )
    }
    for (let k = 0; k < 10; k++) {
      const [x0, y0] = points[k]!
      const [x1, y1] = points[k + 1]!
      // Outward, away from the walls: square to the segment.
      const [nx, ny] = [-(y1 - y0) * 2, (x1 - x0) * 2]
      triangles.push(
        [
          [x0, y0, 5],
          [x1, y1, 5],
          [x1 + nx, y1 + ny, 5],
        ],
        [
          [x0, y0, 5],
          [x1 + nx, y1 + ny, 5],
          [x0 + nx, y0 + ny, 5],
        ],
      )
    }
    const regions = [
      ...Array.from({ length: 10 }, (_, idx) => ({
        idx,
        triangles: { start: idx * 2, end: idx * 2 + 2 },
      })),
      { idx: 99, triangles: { start: 20, end: 40 } },
    ]
    const joined = faceGraph(regions, mesh(triangles))
    expect(joined.get(0)?.get(1)).toBeCloseTo(45)
    expect(joined.get(0)?.get(99)).toBeCloseTo(90)
    // Nine 45° bends cost more than two square corners…
    expect(facePath(joined, [0], 9)).toEqual([99, 9])
    // …but not once the top is a face the direction can't reach.
    const walls = new Set([0, 1, 2, 3, 4, 5, 6, 7, 8, 9])
    expect(facePath(joined, [0], 9, walls)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9])
  })

  it('is worked out once per mesh and region table', () => {
    const positions = mesh([
      [
        [0, 0, 0],
        [1, 0, 0],
        [0, 1, 0],
      ],
    ])
    const regions = [{ idx: 0, triangles: { start: 0, end: 1 } }]
    const geometry = {}
    const first = faceGraphOf(geometry, regions, positions)
    expect(faceGraphOf(geometry, regions, positions)).toBe(first)
    expect(faceGraphOf(geometry, [...regions], positions)).not.toBe(first)
    expect(faceGraphOf({}, regions, positions)).not.toBe(first)
  })
})
