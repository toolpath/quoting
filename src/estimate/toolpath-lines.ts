import type { ActionToolpath } from '../api'

/**
 * Turning an action's toolpath into line geometry the viewer can draw.
 *
 * The Engine gives the path as a flat point array in part coordinates, plus sections that tile it
 * into runs of one move kind. A renderer wants three sets of line segments — the cut apart from the
 * leads and the rapids. This is that conversion, kept out of the viewer because it is arithmetic: no
 * three.js, no DOM, so it is testable on its own.
 *
 * Each of the three buckets is a flat `[x0, y0, z0, x1, y1, z1, …]` of consecutive vertex *pairs* —
 * one pair per move — ready to become a `BufferGeometry` position attribute for `THREE.LineSegments`.
 */
export interface ToolpathLines {
  /** Cutting moves. */
  cut: Float32Array
  /** Lead-in and lead-out moves. */
  lead: Float32Array
  /** Links, approaches and rapids — everything that is not cutting or a lead. */
  rapid: Float32Array
}

/** Which of the three buckets a move ending in a point of this kind belongs to. */
export const kindBucket = (kind: string | undefined): 'cut' | 'lead' | 'rapid' =>
  kind === 'Cutting'
    ? 'cut'
    : kind === 'LeadIn' || kind === 'LeadOut'
      ? 'lead'
      : // Approach, the connections, Retract, RapidMove and any later kind are links.
        'rapid'

/** The three buckets, numbered for a typed per-point map: 0 is rapid, so an unset point reads rapid. */
const BUCKETS = ['rapid', 'lead', 'cut'] as const

const bucketCode = (kind: string | undefined): number => BUCKETS.indexOf(kindBucket(kind))

/** The per-point bucket map: sections tile the points, a point with no run reads rapid. */
const bucketByPoint = (toolpath: ActionToolpath, count: number): Uint8Array => {
  const bucketOf = new Uint8Array(count)
  for (const { start, end, kind } of toolpath.sections) {
    const code = bucketCode(kind)
    for (let p = Math.max(0, start); p < Math.min(count, end); p += 1) {
      bucketOf[p] = code
    }
  }
  return bucketOf
}

/** Total path length per move kind, in mm — the cut, the leads, and the links & rapids. */
export interface ToolpathLengths {
  cut: number
  lead: number
  rapid: number
}

/*
  A toolpath arrives once and is never changed, so what is built from it is kept per toolpath
  object: choosing an action again, or rendering its details again, reads it from here.
*/
const lengthsByToolpath = new WeakMap<ActionToolpath, Readonly<ToolpathLengths>>()
const linesByToolpath = new WeakMap<ActionToolpath, ToolpathLines>()

/** How far the tool travels in each move kind, mm. */
export const toolpathLengths = (toolpath: ActionToolpath): Readonly<ToolpathLengths> => {
  const known = lengthsByToolpath.get(toolpath)
  if (known) {
    return known
  }
  const { points } = toolpath
  const count = Math.floor(points.length / 3)
  const bucketOf = bucketByPoint(toolpath, count)
  const totals: ToolpathLengths = { cut: 0, lead: 0, rapid: 0 }
  for (let i = 0; i + 1 < count; i += 1) {
    const dx = points[(i + 1) * 3]! - points[i * 3]!
    const dy = points[(i + 1) * 3 + 1]! - points[i * 3 + 1]!
    const dz = points[(i + 1) * 3 + 2]! - points[i * 3 + 2]!
    // The move is coloured by where it arrives, the same rule the drawing uses.
    totals[BUCKETS[bucketOf[i + 1]!]!] += Math.hypot(dx, dy, dz)
  }
  lengthsByToolpath.set(toolpath, totals)
  return totals
}

/**
 * The three buckets as line-segment pairs. Shared per toolpath: callers copy them into their own
 * buffers (`Float32BufferAttribute` does) and never write to them.
 */
export const toolpathLines = (toolpath: ActionToolpath): ToolpathLines => {
  const known = linesByToolpath.get(toolpath)
  if (known) {
    return known
  }
  const { points } = toolpath
  const count = Math.floor(points.length / 3)
  const bucketOf = bucketByPoint(toolpath, count)

  // One line segment per move, coloured by where the move is going: a lift-off from a cut reads as
  // the rapid it is, not a cut-coloured line into the air. Count each bucket's moves first, so each
  // buffer is sized once and filled in place.
  const moves = [0, 0, 0]
  for (let i = 1; i < count; i += 1) {
    moves[bucketOf[i]!]! += 1
  }
  const buffers = moves.map((each) => new Float32Array(each * 6))
  const filled = [0, 0, 0]
  for (let i = 0; i + 1 < count; i += 1) {
    const code = bucketOf[i + 1]!
    const into = buffers[code]!
    let write = filled[code]!
    // Point i then point i + 1: the six numbers from point i on.
    const at = i * 3
    into[write++] = points[at]!
    into[write++] = points[at + 1]!
    into[write++] = points[at + 2]!
    into[write++] = points[at + 3]!
    into[write++] = points[at + 4]!
    into[write++] = points[at + 5]!
    filled[code] = write
  }

  const lines: ToolpathLines = { rapid: buffers[0]!, lead: buffers[1]!, cut: buffers[2]! }
  linesByToolpath.set(toolpath, lines)
  return lines
}
