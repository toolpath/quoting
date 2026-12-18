import type { FC, ReactNode } from 'react'

/**
 * The columns of the tables under the parts — order charges and lead time — so their money lines
 * up down the page.
 */
export const CHARGE_GRID = 'grid grid-cols-[minmax(0,2fr)_8rem_6rem_8rem] gap-4'

/**
 * A quiet, icon-and-words button for the shop's own edits on the document. It never prints.
 *
 * Padded for its hover, and pulled out by that padding on the side it is set against, so its
 * words line up with the edge of what it sits over — a table's, or a line's — and only the hover
 * reaches past it.
 */
export const DocumentTextButton: FC<{
  icon: ReactNode
  /** The edge it is set against: a row's start, or its end. */
  edge: 'start' | 'end'
  onClick: () => void
  children: ReactNode
}> = ({ icon, edge, onClick, children }) => (
  <button
    type="button"
    onClick={onClick}
    className={`${edge === 'start' ? '-ml-2' : '-mr-2'} flex items-center gap-1 rounded px-2 py-1 text-sm text-gray-300 hover:bg-gray-50 hover:text-gray focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info/75 print:hidden dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100`}
  >
    {icon}
    {children}
  </button>
)
