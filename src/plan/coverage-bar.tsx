import { Tooltip, cn } from '@toolpath/ui'
import type { FC } from 'react'
import { areaOf, type Coverage, COVERAGE_KINDS, type CoverageKind } from '@toolpath/plan'
import { COVERAGE_LABELS } from './plan-words'

/** Each coverage kind's colour, as a class: the bar's, and any dot that stands for one. */
export const SWATCHES: Record<CoverageKind, string> = {
  assigned: 'bg-info',
  // `AT_SHAPE_COLOR`'s sky: the stock body leaves these faces finished.
  atShape: 'bg-sky-300 dark:bg-sky-700',
  done: 'bg-gray-200 dark:bg-zinc-700',
  // Toolpath's, either way: a neutral grey, no folder's colour.
  open: 'bg-gray-300 dark:bg-zinc-500',
  machined: 'bg-gray-300 dark:bg-zinc-500',
  notMachined: 'bg-not-machined',
}

/**
 * A share of the surface as a percent. A sliver reads "<1%", never 0%, so a few uncut faces never
 * read as none; and nearly all of it ">99%", so a sliver left over is never rounded away.
 */
export const percentOf = (area: number, total: number): string => {
  const value = total > 0 ? (area / total) * 100 : 0
  if (value > 0 && value < 0.5) {
    return '<1%'
  }
  if (value < 100 && value >= 99.5) {
    return '>99%'
  }
  return `${Math.round(value)}%`
}

/**
 * The part's surface split by who machines it. Each kind with any surface is on the bar, at least a
 * sliver wide, and in the key, counted in features — Ignored and At shape in stock in regions, which
 * is what they are.
 * Toolpath Decides (open) is what is left to Toolpath. Clicked, the bar opens or closes the Not
 * machined list.
 *
 * Only a results coverage — one Toolpath's plan machines, or leaves — is a meter of the surface
 * machined; a constraints coverage (Pinned / Ignored / Toolpath Decides) machines nothing yet, so
 * it says only its counts.
 */
export const CoverageBar: FC<{
  coverage: Coverage | null
  /** Each kind's surface, as the features it makes up; `done` and `atShape` as regions. */
  counts: Partial<Record<CoverageKind, number>>
  open: boolean
  onToggle: () => void
}> = ({ coverage, counts, open, onToggle }) => {
  if (!coverage) {
    return <p className="text-xs text-gray dark:text-zinc-400">Checking coverage…</p>
  }
  const { total, faces } = coverage
  const entries = COVERAGE_KINDS.map((kind) => ({
    kind,
    label: COVERAGE_LABELS[kind],
    swatch: SWATCHES[kind],
    area: areaOf(faces[kind]),
  }))
    .filter((entry) => entry.area > 0)
    .map((entry) => ({
      ...entry,
      text:
        entry.kind === 'done'
          ? `${counts.done ?? 0} region${counts.done === 1 ? '' : 's'} ignored`
          : entry.kind === 'atShape'
            ? `${counts.atShape ?? 0} region${counts.atShape === 1 ? '' : 's'} at shape in stock`
            : entry.kind === 'open'
              ? `${counts.open ?? 0} left to Toolpath`
              : `${counts[entry.kind] ?? 0} ${entry.label.charAt(0).toLowerCase()}${entry.label.slice(1)}`,
      share: percentOf(entry.area, total),
    }))
  const results = faces.machined.length > 0 || faces.notMachined.length > 0
  const machined = total - areaOf(faces.notMachined)
  const uncut = faces.notMachined.length > 0 ? (counts.notMachined ?? 0) : 0
  return (
    <button
      type="button"
      aria-pressed={open}
      aria-label={`${open ? 'Close' : 'Show'} the Not machined list`}
      onClick={onToggle}
      className="-mx-1 flex w-[calc(100%+0.5rem)] min-w-0 flex-col gap-1 rounded px-1 py-0.5 text-left transition hover:bg-gray-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info/75 dark:hover:bg-zinc-800"
    >
      <span
        data-coverage-stripe
        {...(results
          ? {
              role: 'meter',
              'aria-label': 'Surface machined in the plan as it stands',
              'aria-valuenow': total > 0 ? Math.round((machined / total) * 100) : 100,
              'aria-valuemin': 0,
              'aria-valuemax': 100,
              'aria-valuetext': entries.map((entry) => entry.text).join(', '),
            }
          : {})}
        className="grid h-2 w-full min-w-0 overflow-hidden rounded-full bg-gray-100 dark:bg-zinc-800"
        // The tooltip wraps each segment in its own span, so the track sizes that span, not the
        // segment: a sliver still gets 0.25rem.
        style={{
          gridTemplateColumns: entries
            .map((entry) => `minmax(0.25rem, ${(entry.area / total) * 100}fr)`)
            .join(' '),
        }}
      >
        {entries.map((entry) => (
          <Tooltip key={entry.kind} tip={`${entry.label}: ${entry.share}`}>
            <span className={cn('block size-full', entry.swatch)} />
          </Tooltip>
        ))}
      </span>
      {/* The key, not the stripe, says what a click does: each segment has its own tooltip. It
          says so only where the plan leaves something unmachined: with nothing to list, it would
          offer an empty list. */}
      <Tooltip
        tip={
          open
            ? 'Hide the Not machined list'
            : uncut > 0
              ? `Show the ${uncut} feature${uncut === 1 ? '' : 's'} not machined`
              : null
        }
      >
        <span className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs tabular-nums text-gray dark:text-zinc-400">
          {entries.map((entry) => (
            <span key={entry.kind} className="inline-flex items-center gap-1">
              <span className={cn('size-2 shrink-0 rounded-sm', entry.swatch)} aria-hidden />
              {entry.text}
            </span>
          ))}
        </span>
      </Tooltip>
    </button>
  )
}
