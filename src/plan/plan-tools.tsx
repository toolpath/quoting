import { WarningIcon, XIcon } from '@phosphor-icons/react'
import { cn, IconButton } from '@toolpath/ui'
import { useId, type FC, type ReactNode, type Ref } from 'react'
import { GLASS } from './folder-details'

/** A pressable choice on a plan panel, pressed while it is chosen. */
export const toggleClass = (pressed: boolean, on = 'border-info/60 bg-info/15'): string =>
  cn(
    'flex min-w-0 items-center justify-center gap-1.5 rounded-lg border px-2 py-0.5 text-sm font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info/75 disabled:cursor-not-allowed disabled:opacity-50',
    pressed
      ? cn(on, 'text-gray-600 dark:text-zinc-50')
      : 'border-gray-100 text-gray hover:bg-gray-50 hover:text-gray-600 dark:border-zinc-800 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-200',
  )

/**
 * A tool's right-hand panel: its icon and title, a way out where it has one, and what it shows
 * below. Each action in it is a plan edit at once, which Undo takes back: no Save or Cancel.
 */
export const ToolPanel: FC<{
  icon: ReactNode
  title: string
  /** Absent, the panel stays: nothing to close. */
  onClose?: (() => void) | undefined
  /** The heading, for focus to go to as the panel's own controls close what it shows. */
  headingRef?: Ref<HTMLHeadingElement> | undefined
  children: ReactNode
}> = ({ icon, title, onClose, headingRef, children }) => {
  const headingId = useId()
  return (
    <section aria-labelledby={headingId} className={GLASS}>
      <header className="flex items-center gap-2 border-b border-gray-100 py-2 pl-3 pr-2 dark:border-zinc-800">
        {icon}
        <h3
          ref={headingRef}
          id={headingId}
          tabIndex={-1}
          className="flex-1 rounded-sm text-sm font-semibold text-gray-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info/75 dark:text-zinc-100"
        >
          {title}
        </h3>
        {onClose ? (
          <IconButton aria-label={`Close ${title}`} variant="muted" size="lg" onClick={onClose}>
            <XIcon weight="bold" />
          </IconButton>
        ) : null}
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto p-3">{children}</div>
    </section>
  )
}

/**
 * The Not machined list's panel: its count of features nothing machines, then of those roughed but
 * not finished where there are any, and a way out. A worklist to read: it changes nothing.
 */
export const NotMachinedPanel: FC<{
  features: number
  /** Features the plan roughs but never finishes, listed too. */
  unfinished?: number
  onClose: () => void
  children: ReactNode
}> = ({ features, unfinished = 0, onClose, children }) => (
  <ToolPanel
    icon={<WarningIcon className="size-4 shrink-0 text-gray dark:text-zinc-300" aria-hidden />}
    title={`Not machined · ${features}${unfinished > 0 ? ` · Not finished · ${unfinished}` : ''}`}
    onClose={onClose}
  >
    {children}
  </ToolPanel>
)
