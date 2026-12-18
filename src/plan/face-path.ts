/*
  The faces between a selection and a face clicked, for Create/Edit: a click on a face away from
  what's selected takes the faces that join them, so a run of faces is drawn by clicking its two
  ends. Faces join where they share an edge, and the way taken is the one of least resistance: a
  crossing costs little where the faces meet smoothly (a wall into the next round it) and much
  where they meet at a corner (the wall up onto the top face), and a face the folder's direction
  can't reach costs a corner more. So a run of walls is followed round rather than cut across a
  face they all meet, and a stepped hole is followed down rather than round the outside.

  The graph is the part's mesh, walked by `faceGraph` in `src/viewer/face-graph.ts`. The costs are
  tuned on the CAD Viewer's sample part, by a test that lives beside that sample rather than in
  this app (`face-graph.sample.test.ts`): it scores them, and is where to start retuning.
*/

/** Each face's neighbours, by region index, and the angle (degrees) the surface turns crossing to each. */
export type FaceGraph = ReadonlyMap<number, ReadonlyMap<number, number>>

/** What a crossing costs before it turns: low, so a long run of smooth faces is still followed. */
const STEP = 0.05
/** What entering a face the folder's direction can't reach adds: a square corner's worth. */
const AWAY = 1

/**
 * What crossing a shared edge costs. Squared, so one corner costs more than many faces meeting
 * smoothly (tessellated round, curved faces meet a few degrees apart): two right angles, up and
 * back down, cost 2.1; twenty faces each 15° apart, 1.6.
 */
export const crossingCost = (degrees: number): number => STEP + (degrees / 90) ** 2

/**
 * The faces from the selection up to `to` along the way of least resistance (`crossingCost`, and
 * `AWAY` more for each face between that isn't in `reachable`): `to` and every face between, in
 * order from the selected face it starts at, which is left out. Ways that cost the same are settled
 * by face number, so a click always takes the same faces. Null where `to` is selected, nothing is,
 * or no way joins them.
 *
 * `reachable` counts only where `to` or a selected face is in it. Drawing faces the direction
 * doesn't reach — what Create is most used for, grouping faces Toolpath didn't read that way — every
 * face between would be out of reach alike, and a flat cost on each crossing would only make the way
 * crossing fewest faces win, over the top rather than round the walls.
 *
 * `within`, where given, is the faces that can be crossed: the faces drawn, with the part isolated.
 */
export const facePath = (
  graph: FaceGraph,
  selected: ReadonlyArray<number>,
  to: number,
  /** The faces the folder's direction reaches: some feature read from it holds them. */
  reachable: ReadonlySet<number> | null = null,
  within: ReadonlySet<number> | null = null,
): Array<number> | null => {
  const from = new Set(selected)
  if (from.size === 0 || from.has(to)) {
    return null
  }
  const reach =
    reachable && (reachable.has(to) || [...from].some((face) => reachable.has(face)))
      ? reachable
      : null
  const cost = new Map<number, number>()
  const cameFrom = new Map<number, number | null>()
  const queue = minHeap()
  for (const face of from) {
    cost.set(face, 0)
    cameFrom.set(face, null)
    queue.push(0, face)
  }
  const done = new Set<number>()
  for (let next = queue.pop(); next; next = queue.pop()) {
    const [spent, face] = next
    if (done.has(face)) {
      continue
    }
    done.add(face)
    if (face === to) {
      return walkBack(cameFrom, to)
    }
    for (const [neighbour, degrees] of graph.get(face) ?? []) {
      if (within && neighbour !== to && !within.has(neighbour)) {
        continue
      }
      const away = reach && neighbour !== to && !reach.has(neighbour) ? AWAY : 0
      const total = spent + crossingCost(degrees) + away
      const known = cost.get(neighbour)
      if (known === undefined || total < known) {
        cost.set(neighbour, total)
        cameFrom.set(neighbour, face)
        queue.push(total, neighbour)
      }
    }
  }
  return null
}

/** From `to` back to the selected face it was reached from, that face left out; in order from it. */
const walkBack = (cameFrom: ReadonlyMap<number, number | null>, to: number): Array<number> => {
  const path: Array<number> = []
  for (let at: number | null = to; at !== null && cameFrom.get(at) !== null;) {
    path.push(at)
    at = cameFrom.get(at) ?? null
  }
  return path.reverse()
}

/** A binary min-heap of [cost, face], the lower face first among equal costs. */
const minHeap = () => {
  const items: Array<[number, number]> = []
  const before = (a: [number, number], b: [number, number]): boolean =>
    a[0] < b[0] || (a[0] === b[0] && a[1] < b[1])
  const swap = (a: number, b: number) => {
    ;[items[a], items[b]] = [items[b]!, items[a]!]
  }
  const push = (cost: number, face: number) => {
    items.push([cost, face])
    let at = items.length - 1
    while (at > 0 && before(items[at]!, items[(at - 1) >> 1]!)) {
      swap(at, (at - 1) >> 1)
      at = (at - 1) >> 1
    }
  }
  const pop = (): [number, number] | undefined => {
    const top = items[0]
    const last = items.pop()
    if (items.length === 0 || !last) {
      return top
    }
    items[0] = last
    let at = 0
    for (;;) {
      const left = at * 2 + 1
      const right = left + 1
      let least = at
      if (left < items.length && before(items[left]!, items[least]!)) {
        least = left
      }
      if (right < items.length && before(items[right]!, items[least]!)) {
        least = right
      }
      if (least === at) {
        return top
      }
      swap(at, least)
      at = least
    }
  }
  return { push, pop }
}
