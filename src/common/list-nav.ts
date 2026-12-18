import type { KeyboardEvent } from 'react'

/**
 * Arrow keys through a list, from whichever row has focus.
 *
 * Every list in the app does it the same way: the list takes `onKeyDown={onListKeyDown}`, and the
 * one element in each row that opens or selects it takes a row marker. Up and Down move focus to
 * the row before or after, Home and End to the first and last.
 *
 * What arriving on a row does depends on what a click on it does:
 *
 * - {@link LIST_ROW}: focus only. For rows whose click goes somewhere — a page, a dialog, a pick
 *   that closes the list — so running down the list never opens ten things on the way.
 * - {@link SELECTING_ROW}: the row is selected as well, the same as clicking it. For rows whose click
 *   is a selection shown somewhere else — an operation's details, a feature lit on the model — which
 *   is the point of stepping through them. A row already selected is left alone, since clicking it
 *   again would let it go.
 *
 * Rows are found in document order when the key is pressed, so a tree works as one list (a folder,
 * then what is in it, then the next folder) and a collapsed folder's rows, which are not rendered,
 * are passed over without anything having to know it is collapsed.
 */
export const LIST_ROW = { 'data-list-row': '' } as const

export const SELECTING_ROW = { 'data-list-row': '', 'data-list-select': '' } as const

/** Whether a selecting row is already selected, by the pressed state it reports. */
const isSelected = (row: HTMLElement) => row.getAttribute('aria-pressed') === 'true'

const ROW = '[data-list-row]'

/**
 * Controls that already mean something by an arrow key, and keep it: a text field moves its caret,
 * a toggle or menu moves between its options. Pressed inside a row, the key is theirs, not the list's.
 */
const OWNS_ARROWS =
  'input, textarea, select, [contenteditable="true"], [role="radiogroup"], [role="radio"], [role="menu"], [role="menuitem"], [role="listbox"], [role="slider"], [role="tablist"]'

export type ListKey = 'ArrowUp' | 'ArrowDown' | 'Home' | 'End'

const isListKey = (key: string): key is ListKey =>
  key === 'ArrowUp' || key === 'ArrowDown' || key === 'Home' || key === 'End'

/** Where a key moves from row `current` of `count`. Stops at either end rather than wrapping. */
export const nextRowIndex = (current: number, count: number, key: ListKey): number => {
  if (count === 0) {
    return -1
  }
  switch (key) {
    case 'Home':
      return 0
    case 'End':
      return count - 1
    case 'ArrowUp':
      return Math.max(0, current - 1)
    case 'ArrowDown':
      return Math.min(count - 1, current + 1)
  }
}

export const onListKeyDown = (event: KeyboardEvent<HTMLElement>) => {
  // A list inside a list has already moved; the outer one leaves it be.
  if (
    event.defaultPrevented ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    !isListKey(event.key)
  ) {
    return
  }
  const target = event.target
  if (!(target instanceof Element)) {
    return
  }
  const row = target.closest<HTMLElement>(ROW)
  if (!row || !event.currentTarget.contains(row) || target.closest(OWNS_ARROWS)) {
    return
  }
  const rows = Array.from(event.currentTarget.querySelectorAll<HTMLElement>(ROW)).filter(
    // A disabled row cannot take focus, and a row inside a hidden one is not on screen.
    (candidate) => !candidate.matches(':disabled') && candidate.getClientRects().length > 0,
  )
  const next = rows[nextRowIndex(rows.indexOf(row), rows.length, event.key)]
  // The key is the list's either way, even at the end: otherwise it scrolls the page from under it.
  event.preventDefault()
  if (next && next !== row) {
    next.focus()
    next.scrollIntoView({ block: 'nearest' })
    if (next.hasAttribute('data-list-select') && !isSelected(next)) {
      next.click()
    }
  }
}
