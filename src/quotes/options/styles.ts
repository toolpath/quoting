/**
 * The quote page's options table: the class names its bars, cells and chips share, so each column
 * lines up under its heading and every typed number looks the same.
 */

/**
 * Parts · Qty · Delivery · Price ea. · Total, shared by the header and every bar. On a narrow page
 * the four value columns give up width before the name does, so a name is never written over.
 */
export const BAR_GRID =
  'grid grid-cols-[minmax(140px,1fr)_minmax(72px,140px)_minmax(110px,170px)_minmax(110px,150px)_minmax(130px,170px)] items-center gap-x-2'

/** Every bar the same height: a part's, an assembly's, a part's inside its assembly. */
export const BAR = `${BAR_GRID} min-h-10`

/**
 * A bar's name cell. The fold button sits inside the kit tooltip's own span, which must be let
 * shrink too, or a long name is written over the Qty cell instead of being cut short.
 */
export const NAME_CELL =
  'flex min-w-0 items-center gap-2 [&>span:first-child]:min-w-0 [&>span:first-child>button]:max-w-full'

export const MUTED = 'text-gray-300 dark:text-zinc-400'

export const LABEL = 'text-xs font-semibold text-gray-500 dark:text-zinc-300'

/** A number that differs from what the page would fill in, like the estimate table's. */
export const EDITED = 'font-semibold text-blue-500 dark:text-blue-400'

/** A field with no box until hovered, its text on the column's edge. */
export const GHOST_FIELD =
  'h-6 rounded border border-transparent bg-transparent px-1 outline-none hover:border-gray-200 focus:border-gray-300 focus:bg-white focus-visible:ring-2 focus-visible:ring-info/75 dark:hover:border-zinc-600 dark:focus:border-zinc-500 dark:focus:bg-transparent'

/**
 * A bar's Qty or Delivery cell, edited in place: shaded at rest so it reads as editable, and only
 * as wide as its text. Its box starts 4px into the gap, so the text stays under the heading.
 */
export const BAR_CELL =
  '-mx-1 flex h-[26px] w-fit min-w-24 max-w-[calc(100%+8px)] items-center gap-1 rounded border border-transparent bg-gray-50 bg-clip-padding pl-[3px] pr-2.5 text-left tabular-nums hover:border-gray-300 hover:bg-white dark:bg-black/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info/75 aria-expanded:border-gray-300 aria-expanded:bg-white dark:hover:border-zinc-600 dark:hover:bg-zinc-900 dark:aria-expanded:border-zinc-500 dark:aria-expanded:bg-zinc-900'

/** The same cell where it can't be changed here: a part's inside its assembly, or a locked one. */
export const READ_CELL = `truncate tabular-nums ${MUTED}`

export const POPOVER =
  'absolute left-[-4px] top-7 z-20 flex min-w-52 flex-col rounded-md border border-gray-200 bg-white p-1 text-sm shadow-lg dark:border-zinc-700 dark:bg-zinc-900'

export const CHIP = {
  markup: 'bg-orange-100 text-orange-800 dark:bg-orange-500/15 dark:text-orange-300',
  reduction: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300',
  none: MUTED,
} as const

/** A number inside a chip: no box of its own, a ring in the chip's colour while typed in. */
export const IN_CHIP =
  'h-5 text-xs hover:border-transparent focus:border-transparent focus:bg-transparent focus:ring-1 focus:ring-current dark:hover:border-transparent dark:focus:border-transparent'

/** The open option's cell and its details panel: a soft blue, apart from the edited-value blue. */
export const SELECTED_CELL = 'rounded bg-sky-50 shadow-[inset_0_0_0_2px_#5b8bd9] dark:bg-zinc-800'
/** Its own contents never widen the matrix: it takes the width the columns already have. */
export const DETAILS_PANEL =
  '[contain:inline-size] col-span-full mb-2.5 mt-1.5 flex flex-col rounded-lg border border-[#5b8bd9] bg-sky-50/60 px-3 pb-2 pt-2.5 dark:bg-zinc-800'

export const ICON_BUTTON =
  'inline-flex size-5 shrink-0 items-center justify-center rounded-full text-gray-300 hover:bg-gray-100 hover:text-gray-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info/75 dark:text-zinc-400 dark:hover:bg-zinc-700 dark:hover:text-zinc-100'

export const ROW_LINE = 'border-b border-gray-100 dark:border-zinc-800'

/**
 * A ticked kit checkbox in dark mode: the kit's dark background wins over its ticked colour, and a
 * ticked box has no border, so the box would vanish and leave only the check.
 */
export const TICKED_BOX = 'dark:bg-info'
