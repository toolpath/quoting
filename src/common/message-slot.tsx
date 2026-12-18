import { Alert, Button, cn, type AlertVariant } from '@toolpath/ui'
import { useCallback, useLayoutEffect, useRef, useState, type FC, type ReactNode } from 'react'
import { DocsLink } from '../docs/docs-link'
import type { DocsPlace } from '../docs/docs-links'

/** One message in a page's slot. */
export interface SlotItem {
  id: string
  variant: AlertVariant
  /** Its place among messages of the same severity: one of `ORDER`. */
  order: number
  text: ReactNode
  /** Where the documentation says more, linked as Learn more after the text. */
  docs?: DocsPlace
  /** The one thing to do about it. */
  action?: ReactNode
  title?: ReactNode
  /**
   * How it is announced. A page condition (`ORDER.locked` to `ORDER.notMade`) is a `status` by
   * default, as it is there each time the page is; anything else, its variant's (`Alert`).
   */
  role?: 'alert' | 'status'
}

/** The order messages of one severity are shown in, the same on every page. */
export const ORDER = {
  actionError: 0,
  partialSuccess: 1,
  locked: 2,
  stale: 3,
  withoutTimes: 4,
  stockSize: 5,
  notMade: 6,
  other: 7,
} as const

const SEVERITY: Record<AlertVariant, number> = { danger: 0, warning: 1, info: 2, success: 3 }

/** How many show before the rest fold away. */
const SHOWN = 2

/**
 * A condition of the page, there each time it is shown: `ORDER.locked` to `ORDER.notMade`. Not
 * `ORDER.other`, which holds failures too.
 */
const condition = (item: SlotItem): boolean =>
  item.order >= ORDER.locked && item.order <= ORDER.notMade

/** Action errors first, whatever their variant: the one the person just tried never folds away. */
const leading = (item: SlotItem): number => (item.order === ORDER.actionError ? 0 : 1)

/**
 * A page's one place for messages about the page: action errors, partial successes and page
 * conditions, as alerts, action errors first, then most severe first and then in `ORDER`. Two
 * show; the rest fold behind "N more". Nothing at all when there is nothing to say.
 *
 * It shows what it is given: which messages apply, and which one silences another, is the page's
 * to decide.
 */
export const MessageSlot: FC<{
  items: ReadonlyArray<SlotItem>
  id?: string
  className?: string
}> = ({ items, id, className }) => {
  const [expanded, setExpanded] = useState(false)
  const folded = items.length - SHOWN
  // Nothing folded, nothing to unfold: more messages later come folded again.
  if (folded <= 0 && expanded) {
    setExpanded(false)
  }
  const slot = useRef<HTMLDivElement>(null)
  // Whether the toggle had focus as it went: read as React takes it off the page, before focus
  // falls to the body, and given to the slot once it has.
  const refocus = useRef(false)
  const toggle = useCallback((button: HTMLButtonElement | HTMLAnchorElement | null) => {
    if (!button) {
      return
    }
    return () => {
      refocus.current = button.ownerDocument.activeElement === button
    }
  }, [])
  useLayoutEffect(() => {
    if (refocus.current) {
      refocus.current = false
      slot.current?.focus()
    }
  })
  if (items.length === 0) {
    return null
  }
  const sorted = [...items].sort((a, b) => {
    const byLeading = leading(a) - leading(b)
    if (byLeading !== 0) {
      return byLeading
    }
    const bySeverity = SEVERITY[a.variant] - SEVERITY[b.variant]
    return bySeverity !== 0 ? bySeverity : a.order - b.order
  })
  return (
    <div
      ref={slot}
      id={id}
      tabIndex={-1}
      className={cn('flex flex-col gap-2 outline-none', className)}
    >
      {(expanded ? sorted : sorted.slice(0, SHOWN)).map((item) => {
        const role = item.role ?? (condition(item) ? 'status' : undefined)
        return (
          <Alert
            key={item.id}
            variant={item.variant}
            title={item.title}
            action={item.action}
            // Only when set: the Alert takes an undefined role as none.
            {...(role ? { role } : {})}
          >
            {item.text}
            {item.docs ? (
              <>
                {' '}
                <DocsLink place={item.docs} />
              </>
            ) : null}
          </Alert>
        )
      })}
      {folded > 0 ? (
        // In a row of its own, so the button is as wide as its words rather than the slot.
        <div className="flex">
          <Button
            ref={toggle}
            variant="muted"
            aria-expanded={expanded}
            onClick={() => setExpanded(!expanded)}
          >
            {expanded ? 'Show fewer' : `${folded} more`}
          </Button>
        </div>
      ) : null}
    </div>
  )
}
