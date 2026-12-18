import type { FC } from 'react'
import { TOOLPATH_COLORS, TOOLPATH_LEGEND } from './toolpath-colors'

/**
 * What the toolpath's colours mean, beside the part they are drawn on. Shown only while an operation
 * is selected — the moment there is a path on the model to read. The caller places it.
 */
export const ToolpathLegend: FC = () => (
  <div className="flex w-full shrink-0 flex-wrap items-center justify-between gap-x-2 gap-y-1 rounded-lg border border-gray-100 bg-white/90 px-3 py-1.5 text-xs text-gray shadow-sm backdrop-blur dark:border-zinc-800 dark:bg-zinc-900/90 dark:text-zinc-300">
    {TOOLPATH_LEGEND.map(({ key, label }) => (
      <span key={key} className="flex items-center gap-1.5 whitespace-nowrap">
        <span
          className="inline-block h-0.5 w-4 shrink-0 rounded-full"
          style={{ background: TOOLPATH_COLORS[key] }}
          aria-hidden
        />
        {label}
      </span>
    ))}
  </div>
)
