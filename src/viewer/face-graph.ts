import { keyFor } from '@toolpath/viewer'
import type { FaceGraph } from '../plan/face-path'

/*
  The part's face graph for drawing a feature (`facePath` in `src/plan/face-path.ts`): which faces
  share an edge, and the angle between them across it. Walks the mesh the viewer draws, keying
  corners with the viewer's own `keyFor`, so it agrees with `regionAdjacency` and the sharp-corner
  walk on which corners are one vertex. Behind the lazy canvas boundary: it imports the viewer.

  The angle is between the two triangles' winding normals, so it needs every face wound the same
  way. Engine meshes are: every shared edge of the CAD Viewer's sample (54 122 triangles) is walked
  in opposite directions by its two triangles.
*/

/** A mesh's positions, as three's `BufferAttribute` reads them: non-indexed, triangle t is 3t…3t+2. */
export interface MeshPositions {
  count: number
  getX: (index: number) => number
  getY: (index: number) => number
  getZ: (index: number) => number
}

/** The regions' triangle ranges, as the viewer's `PartModel` gives them. */
export type RegionRanges = ReadonlyArray<{ idx: number; triangles: { start: number; end: number } }>

/**
 * The faces that share an edge, and the angle between them across it: the mean, by length, over
 * their shared edges, of the angle between the two triangles' normals there. Degenerate triangles
 * are passed.
 */
export const faceGraph = (regions: RegionRanges, position: MeshPositions): FaceGraph => {
  const triangles = Math.floor(position.count / 3)
  const owner = new Int32Array(triangles).fill(-1)
  for (const region of regions) {
    for (let at = Math.max(0, region.triangles.start); at < region.triangles.end; at++) {
      if (at < triangles) {
        owner[at] = region.idx
      }
    }
  }
  /** The first triangle seen on each edge: its region and unit normal. */
  const edges = new Map<string, { region: number; n: [number, number, number] }>()
  /** For each pair of faces, their shared length and the angle summed over it, by length. */
  const sums = new Map<number, Map<number, { turned: number; length: number }>>()
  const add = (a: number, b: number, degrees: number, length: number) => {
    const mine = sums.get(a) ?? new Map<number, { turned: number; length: number }>()
    sums.set(a, mine)
    const was = mine.get(b) ?? { turned: 0, length: 0 }
    mine.set(b, { turned: was.turned + degrees * length, length: was.length + length })
  }

  for (let triangle = 0; triangle < triangles; triangle++) {
    const region = owner[triangle]!
    if (region === -1) {
      continue
    }
    const corner = (i: number): [number, number, number] => {
      const at = triangle * 3 + i
      return [position.getX(at), position.getY(at), position.getZ(at)]
    }
    const [a, b, c] = [corner(0), corner(1), corner(2)]
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]]
    const v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]]
    const cross: [number, number, number] = [
      u[1]! * v[2]! - u[2]! * v[1]!,
      u[2]! * v[0]! - u[0]! * v[2]!,
      u[0]! * v[1]! - u[1]! * v[0]!,
    ]
    const length = Math.hypot(...cross)
    if (length === 0) {
      continue
    }
    const n: [number, number, number] = [cross[0] / length, cross[1] / length, cross[2] / length]
    const corners = [a, b, c]
    const keys = corners.map((at) => keyFor(...at))
    for (let i = 0; i < 3; i++) {
      const from = keys[i]!
      const to = keys[(i + 1) % 3]!
      const edge = from < to ? `${from}|${to}` : `${to}|${from}`
      const seen = edges.get(edge)
      if (!seen) {
        edges.set(edge, { region, n })
      } else if (seen.region !== region) {
        const dot = seen.n[0] * n[0] + seen.n[1] * n[1] + seen.n[2] * n[2]
        const degrees = (Math.acos(Math.min(1, Math.max(-1, dot))) * 180) / Math.PI
        const p = corners[i]!
        const q = corners[(i + 1) % 3]!
        const length = Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2])
        add(seen.region, region, degrees, length)
        add(region, seen.region, degrees, length)
      }
    }
  }

  const graph = new Map<number, Map<number, number>>()
  for (const [face, neighbours] of sums) {
    const angles = new Map<number, number>()
    for (const [other, sum] of neighbours) {
      // Edges of no length (ends matched within a micron) say nothing of the angle.
      if (sum.length > 0) {
        angles.set(other, sum.turned / sum.length)
      }
    }
    graph.set(face, angles)
  }
  return graph
}

/** Each mesh's graph, for its region table: worked out once, however often drawing starts again. */
const made = new WeakMap<object, { regions: RegionRanges; graph: FaceGraph }>()

/**
 * The graph of `mesh` (a geometry the viewer holds) and `regions`, from the cache where it was
 * worked out for them before. Held weakly by the mesh: it goes when the viewer lets the mesh go.
 */
export const faceGraphOf = (
  mesh: object,
  regions: RegionRanges,
  position: MeshPositions,
): FaceGraph => {
  const kept = made.get(mesh)
  if (kept?.regions === regions) {
    return kept.graph
  }
  const graph = faceGraph(regions, position)
  made.set(mesh, { regions, graph })
  return graph
}
