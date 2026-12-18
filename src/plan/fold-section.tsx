import { CaretDownIcon, CaretRightIcon } from '@phosphor-icons/react'
import { cn, type FoldStore } from '@toolpath/ui'
import { useEffect, useEffectEvent, useState, type FC, type ReactNode } from 'react'
import { storageOf } from '../common/storage'

const key = (id: string): string => `toolpath.fold.${id}`

/**
 * Whether a fold is open, and the toggle: remembered by `id` across visits, unless `remember` is
 * off. Storage that can't be read or written leaves it as `defaultOpen` says.
 */
export const useRememberedFold = (
  id: string,
  defaultOpen: boolean,
  remember = true,
): [boolean, () => void] => {
  const [open, setOpen] = useState(() => (remember ? (storedOpen(id) ?? defaultOpen) : defaultOpen))
  const toggle = () =>
    setOpen((was) => {
      if (remember) {
        writeOpen(id, !was)
      }
      return !was
    })
  return [open, toggle]
}

/** Whether a fold was left open; undefined for one never folded, or storage that can't be read. */
const storedOpen = (id: string): boolean | undefined => {
  try {
    const stored = storageOf()?.getItem(key(id))
    return stored === null || stored === undefined ? undefined : stored === 'open'
  } catch (_error) {
    return undefined
  }
}

const writeOpen = (id: string, open: boolean) => {
  try {
    storageOf()?.setItem(key(id), open ? 'open' : 'closed')
  } catch (_error) {
    // Storage unavailable: it still folds, it just is not remembered.
  }
}

/**
 * The page's folds as `@toolpath/ui`'s DFM panels keep theirs, under a prefix of their own: the same
 * storage, keys and values as every `FoldSection`.
 */
export const foldStore = (prefix: string): FoldStore => ({
  read: (id) => storedOpen(`${prefix}${id}`),
  write: (id, open) => writeOpen(`${prefix}${id}`, open),
})

/**
 * A titled block of a side panel that folds away, set the way the DFM app sets its feature details.
 *
 * Folded, it keeps its title and says in a line what is inside — the estimate profile's name, a switch that
 * is on — so a panel of folded sections still reads as a summary. Whether each is open is
 * remembered by `id` across folders and visits: which sections somebody reads is a habit of theirs,
 * not something that should reset every time another folder is opened.
 */
export const FoldSection: FC<{
  id: string
  title: string
  defaultOpen?: boolean
  /** What is inside, in a line, said while it is folded. */
  summary?: ReactNode
  /**
   * Whether it opens as it was last left. Off, it opens as `defaultOpen` says — for a section whose
   * fold follows what is selected rather than a habit, remounted (by `key`) when that changes.
   */
  remember?: boolean
  /**
   * Opened as this turns true, whatever it was left as: what it holds needs looking at — an Apply
   * refused for it. Folded again after, it stays folded.
   */
  openOn?: boolean
  className?: string
  /** Its name as a tour's anchor (`data-tour`), where the page's tour points at it. */
  tour?: string
  children: ReactNode
}> = ({
  id,
  title,
  defaultOpen = true,
  summary,
  remember = true,
  openOn = false,
  className,
  tour,
  children,
}) => {
  const [open, toggle] = useRememberedFold(id, defaultOpen, remember)
  // Read when `openOn` turns true, not a reason to run again: folding it again after is the person's.
  const openIfFolded = useEffectEvent(() => {
    if (!open) {
      toggle()
    }
  })
  useEffect(() => {
    if (openOn) {
      openIfFolded()
    }
  }, [openOn])
  const Caret = open ? CaretDownIcon : CaretRightIcon
  return (
    <section
      data-tour={tour}
      className={cn('border-t border-gray-100 dark:border-zinc-800', className)}
    >
      <h3>
        <button
          type="button"
          aria-expanded={open}
          onClick={toggle}
          className="flex w-full items-center gap-1.5 px-3 py-2.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-info/75"
        >
          <Caret className="size-3 shrink-0 text-gray-300 dark:text-zinc-500" aria-hidden />
          <span className="shrink-0 text-2xs font-bold uppercase tracking-wider text-gray-300 dark:text-zinc-400">
            {title}
          </span>
          {!open && Boolean(summary) ? (
            <span className="min-w-0 flex-1 truncate text-right text-xs text-gray dark:text-zinc-300">
              {summary}
            </span>
          ) : null}
        </button>
      </h3>
      {open ? <div className="px-3 pb-3">{children}</div> : null}
    </section>
  )
}
