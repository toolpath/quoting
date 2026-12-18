import { cn } from '@toolpath/ui'
import type { FC, ReactNode } from 'react'

/** A button that stays pressed: lit when on. The kit's Toggle picks one of several; this is many. */
export const Chip: FC<{
  pressed: boolean
  disabled: boolean
  title?: string
  onClick: () => void
  children: ReactNode
}> = ({ pressed, disabled, title, onClick, children }) => (
  <button
    type="button"
    aria-pressed={pressed}
    disabled={disabled}
    title={title}
    onClick={onClick}
    className={cn(
      'h-7 rounded-full border px-3 text-xs font-semibold outline-none transition-colors focus-visible:ring-2 focus-visible:ring-info/75 disabled:cursor-not-allowed disabled:opacity-60',
      pressed
        ? 'border-info bg-info/10 text-info dark:bg-info/20'
        : 'border-gray-200 text-gray-400 hover:border-gray-300 hover:text-gray-600 dark:border-zinc-700 dark:text-zinc-300 dark:hover:border-zinc-500 dark:hover:text-zinc-100',
    )}
  >
    {children}
  </button>
)
