import type { FC } from 'react'
import { AnimatedLogo } from './animated-logo'

/** How much room the wait has: the whole window, a panel somebody sized, or a list's worth. */
type Extent = 'page' | 'panel' | 'inline'

const CONTAINER: Record<Extent, string> = {
  page: 'grid min-h-screen place-items-center bg-gray-50 dark:bg-zinc-950',
  panel: 'grid h-full place-items-center',
  inline: 'grid place-items-center py-10',
}

const SIZE: Record<Extent, string> = {
  page: 'size-32 md:size-40',
  panel: 'size-20',
  inline: 'size-12',
}

/**
 * The one way this app says it is working: the Toolpath mark, tracing itself.
 *
 * It used to be a line of grey text in some places and the mark in others, and the text — "Loading
 * quote..." — read as a page that had failed to finish rather than one on its way. The mark says
 * the same thing without asking anybody to read it, and the same mark everywhere is what makes a
 * wait recognizable as a wait. The colours are the quiet ones the sign-in uses: the shape is drawn
 * in the surface's own tones so it sits in the page rather than on it.
 */
export const Loading: FC<{
  extent?: Extent
  className?: string
  /**
   * What is being waited on, under the mark — `Calculating plan…` — where the wait is long enough
   * that what it is for needs saying. It names the status too.
   */
  label?: string
}> = ({ extent = 'inline', className = '', label }) => (
  <div
    className={`${CONTAINER[extent]} ${className}`}
    role="status"
    aria-label={label ?? 'Loading'}
  >
    <div className="flex flex-col items-center gap-2">
      <AnimatedLogo
        fill="text-gray-100 dark:text-zinc-800"
        path="text-white dark:text-zinc-950"
        stroke="stroke-white dark:stroke-zinc-950"
        className={SIZE[extent]}
      />
      {label ? <p className="text-xs text-gray-300 dark:text-zinc-400">{label}</p> : null}
    </div>
  </div>
)
