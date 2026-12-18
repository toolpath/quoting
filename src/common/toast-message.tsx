import { CheckCircleIcon, WarningIcon } from '@phosphor-icons/react'
import type { FC, ReactNode } from 'react'

/** What a toast says, in the two parts `@toolpath/ui`'s toast draws, and the button it offers. */
interface ToastContent {
  type: 'success' | 'error'
  title: ReactNode
  description?: ReactNode
  actionProps?: { children: string; onClick: () => void }
  /** 0 keeps it until it is closed. */
  timeout?: number
}

/** The one thing a toast offers to do about what it says: "Open plan". */
interface ToastAction {
  label: string
  onClick: () => void
}

const offering = (action: ToastAction) => ({
  actionProps: { children: action.label, onClick: action.onClick },
})

/**
 * The detail line, quieter than the headline above it.
 *
 * `@toolpath/ui` gives the description the same colour as the title and only drops the weight,
 * which reads as two headlines rather than as a fact and its particulars. Passed as a node —
 * which the description accepts — so the toning down happens here rather than by reaching into
 * the package's own markup.
 */
const Detail: FC<{ children: ReactNode }> = ({ children }) => (
  <span className="text-gray-300 dark:text-zinc-400">{children}</span>
)

/**
 * A toast: what happened, then what it happened to.
 *
 * The title is the same few words every time — `Part deleted`, `Profile saved` — so it can be read
 * at a glance and recognized without reading. The description names which one and states what
 * happened to it, plainly: a bare name under a headline reads as a label with nothing to say.
 *
 * The mark goes in the title because `@toolpath/ui`'s toast has no variants — its list only
 * special-cases a loading spinner — and the title takes a node rather than a string. Both are the
 * marks used elsewhere for the same thing: the filled check the parts list and the timeline show
 * for something finished, and the warning the status page shows when something has gone wrong.
 *
 * It carries the whole difference between the two. `Part deleted` and `Part not deleted` are one
 * word apart and land in the same corner of the screen, so a toast has to say which it is before
 * it is read rather than after.
 */

/** The title, with the mark that says how it went. */
const Marked: FC<{ children: ReactNode; failure?: boolean }> = ({ children, failure = false }) => (
  <span className="flex items-center gap-2">
    {failure ? (
      <WarningIcon weight="fill" className="size-4 shrink-0 text-danger" aria-hidden />
    ) : (
      <CheckCircleIcon weight="fill" className="size-4 shrink-0 text-success" aria-hidden />
    )}
    <span className="min-w-0">{children}</span>
  </span>
)
export const succeeded = (
  title: string,
  description?: string,
  action?: ToastAction,
): ToastContent => ({
  type: 'success',
  title: <Marked>{title}</Marked>,
  description: description ? <Detail>{description}</Detail> : undefined,
  ...(action && offering(action)),
})

/**
 * A failure. It stays until it is closed or done: a toast is for what the person was not watching,
 * so one that goes by itself is one they miss.
 */
export const failed = (title: string, description: string, action?: ToastAction): ToastContent => ({
  type: 'error',
  title: <Marked failure>{title}</Marked>,
  description: <Detail>{description}</Detail>,
  timeout: 0,
  ...(action && offering(action)),
})

/** A server message where there is one, and a plain sentence where the failure had none. */
export const reason = (err: unknown, fallback: string): string =>
  err instanceof Error ? err.message : fallback
