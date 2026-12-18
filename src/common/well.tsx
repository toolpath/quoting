import type { FC, ReactNode } from 'react'

interface WellProps {
  children: ReactNode
  className?: string
}

/**
 * A bordered box grouping fields that answer one question together.
 *
 * A form of loose fields reads as a list of unrelated things to fill in. Drawing a line round the
 * ones that belong together says they are one decision — in the new-quote modal, the toggle and
 * the fields beneath it are both "who is this for", and the border is what makes the toggle look
 * like it governs them rather than sitting beside them.
 *
 * It stacks its children with the same gap the modal uses between fields, so a well can be
 * dropped into a form without the spacing inside it going out of step with the spacing around it.
 *
 * Recessed in both themes, which is what makes it a well rather than a panel: a shade darker than
 * the surface it sits on, whichever way round the surfaces are. On a white modal that is grey; on
 * a `zinc-900` one it is `zinc-950`, the same tone the workspace uses behind its cards.
 */
export const Well: FC<WellProps> = ({ children, className = '' }) => (
  <div
    className={`flex flex-col gap-3 rounded-lg border border-gray-100 bg-gray-50 p-3 dark:border-zinc-800 dark:bg-zinc-950 ${className}`}
  >
    {children}
  </div>
)
