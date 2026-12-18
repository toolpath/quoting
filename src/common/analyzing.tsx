import { CircleNotchIcon } from '@phosphor-icons/react'
import type { FC } from 'react'

/**
 * A part still waiting on its machining times.
 *
 * Two animations rather than one, because they say different things. The spinner says work is
 * happening somewhere else; the pulse on the label says this row is not the finished article and
 * the number beside it is not yet a number. Together they read as "not yet" rather than "broken",
 * which is what a part five seconds after upload actually is.
 */
export const Analyzing: FC<{ label?: string; detail?: string }> = ({
  label = 'Analyzing',
  detail = 'machining times are still being calculated',
}) => (
  <span className="flex items-center gap-1.5 text-sm text-gray-300 dark:text-zinc-400 animate-pulse">
    <CircleNotchIcon weight="bold" className="size-4 shrink-0 animate-spin" aria-hidden />
    <span>{label}</span>
    <span className="sr-only">— {detail}</span>
  </span>
)
