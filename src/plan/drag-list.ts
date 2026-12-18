import type { FlatRow } from '@toolpath/plan'

/*
  The tree's rows as one list, the way dnd-kit's tree example flattens a tree: every setup and
  frame shown, in tree order, each at its depth. A carried row lands in the gap between two rows
  that the pointer is in, and how far it is dragged sideways is how deep it goes. Where it can land
  is the plan's to say (`projectRow`); the rows and the pixels are the page's.
*/

/** A row as the tree holds it: enough to list it. */
interface RowLike {
  id: string
  parentId: string | null
  depth: number
  frames: ReadonlyArray<RowLike>
}

const heightOf = (row: RowLike): number =>
  row.frames.length === 0 ? 0 : 1 + Math.max(...row.frames.map(heightOf))

/**
 * The rows shown, in tree order: a row's own inside it only while it is open. The carried row's are
 * left out — they travel with it — so the list is what it can be dropped among.
 */
export const flattenFolders = (
  rows: ReadonlyArray<RowLike>,
  isOpen: (id: string) => boolean,
  carriedId: string | null = null,
): Array<FlatRow> => {
  const walk = (row: RowLike): Array<FlatRow> => [
    { id: row.id, parentId: row.parentId, depth: row.depth, height: heightOf(row) },
    ...(row.id !== carriedId && isOpen(row.id) ? row.frames.flatMap(walk) : []),
  ]
  return rows.flatMap(walk)
}

/** The gap a point is in: how many of the rows, without the carried one, it is below. */
export const gapAt = (
  centres: ReadonlyArray<{ id: string; centreY: number }>,
  carriedId: string,
  y: number,
): number => centres.filter((row) => row.id !== carriedId && row.centreY < y).length

/**
 * The depth a carried row is dragged to: its own, plus a level for every `indent` dragged right
 * (less for left).
 */
export const depthDraggedTo = (
  items: ReadonlyArray<FlatRow>,
  carriedId: string,
  offsetX: number,
  indent: number,
): number => {
  const ownDepth = items.find((item) => item.id === carriedId)?.depth ?? 0
  return ownDepth + Math.round(offsetX / indent)
}
