/**
 * What a key does to the estimate row that has focus, apart from Up, Down, Home and End, which move
 * between rows and belong to the table (`onListKeyDown`).
 *
 *  - **Space** ticks or clears the row's checkbox, as a checklist does.
 *  - **Enter** opens or closes a row with lines under it, and selects or lets go of any other row,
 *    as a click does.
 *  - **Right** opens a closed row, and **Left** closes an open one, as a tree's folder does.
 *
 * Space and Enter count only on the row itself. Pressed on a button inside it — expand, add,
 * remove — the key presses that button.
 */
export type RowKeyAction = 'toggleOpen' | 'toggleEnabled' | 'toggleSelected'

export interface FocusedRow {
  /** Whether the key was pressed on the row itself, rather than on a button inside it. */
  onRow: boolean
  hasChildren: boolean
  expanded: boolean
}

export const rowKeyAction = (key: string, row: FocusedRow): RowKeyAction | null => {
  if (key === ' ') {
    return row.onRow ? 'toggleEnabled' : null
  }
  if (key === 'Enter') {
    if (!row.onRow) {
      return null
    }
    return row.hasChildren ? 'toggleOpen' : 'toggleSelected'
  }
  if (!row.hasChildren) {
    return null
  }
  if ((key === 'ArrowRight' && !row.expanded) || (key === 'ArrowLeft' && row.expanded)) {
    return 'toggleOpen'
  }
  return null
}

/**
 * Whether a row with lines under it starts closed: a machining folder — a setup, or a 3+2 hold of
 * its tilts, under Machining Time — does, so the estimate opens on its totals rather than every
 * pass; the top-level groups, Setup Charges among them, stay open. A row a person has opened or closed is theirs from then on (`isCollapsed`).
 */
export const startsCollapsed = (
  line: { type: string; parentSourceKey?: string | null },
  hasChildren: boolean,
): boolean =>
  // Under a group: Setup Charges is a top-level row of the setup kind, and stays open.
  hasChildren && line.type === 'setup' && Boolean(line.parentSourceKey)

/** Whether a row is closed now: as it starts, unless the person has turned it the other way. */
export const isCollapsed = (startsClosed: boolean, turned: boolean): boolean =>
  startsClosed !== turned
