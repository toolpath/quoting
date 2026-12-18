import type { FC, ReactNode } from 'react'
import { cn } from '@toolpath/ui'

export const VIEWER_TRAY =
  'pointer-events-auto flex items-center gap-1.5 rounded bg-white/80 p-2 px-2.5 shadow-sm backdrop-blur-sm dark:border dark:border-zinc-800/80 dark:bg-zinc-900/85'
export const Tray: FC<{ children: ReactNode; className?: string }> = ({ children, className }) => (
  <div className={cn(VIEWER_TRAY, className)}>{children}</div>
)
