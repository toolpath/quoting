import { PencilSimpleIcon } from '@phosphor-icons/react'
import { IconButton, Tooltip } from '@toolpath/ui'
import type { FC } from 'react'

/**
 * The way into a row with more to it than the row shows — a tool library's editor, a customer's
 * address — as a pencil big enough to be the obvious thing to press. Its menu, beside it, is for
 * the rarer Duplicate and Delete.
 */
export const EditRowButton: FC<{
  /** What it opens, said in the tooltip: "Edit", "Edit details". */
  tip: string
  /** Who for, said to a screen reader: "Edit Shop tools". */
  label: string
  disabled?: boolean
  onClick: () => void
}> = ({ tip, label, disabled = false, onClick }) => (
  <Tooltip tip={tip}>
    <IconButton
      variant="secondary"
      size="lg"
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
    >
      <PencilSimpleIcon weight="bold" />
    </IconButton>
  </Tooltip>
)
