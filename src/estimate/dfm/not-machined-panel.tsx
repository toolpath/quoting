import { cn } from '@toolpath/ui'
import type { FC } from 'react'
import { Link } from 'react-router'
import { formatArea } from '@toolpath/quoting/units'
import { countedName } from '../../common/hole-names'
import { DocsLink } from '../../docs/docs-link'
import { useUnits } from '../../common/units-context'
import { FeatureView } from '../../plan/feature-view'
import { ReasonFix, ReasonHead } from '../../plan/not-machined-list'
import { REASON_TITLE } from '../../plan/plan-words'
import type { NotMachinedLine, NotMachinedSection } from './not-machined'

/**
 * What the priced plan leaves uncut, in one place (DFM messaging DM-90): every feature nothing
 * machines — as plan mode's Not machined list reads it — and every feature a pass roughs but none
 * finishes (DM-7), a group per reason, each saying once how to fix what it holds, then its features
 * with how much and Zoom to / Isolate. In red, and never faded with the table: the work left is in
 * neither price.
 *
 * It is always open: wherever it sits (the Estimate's Not machined flyout, Program's list) something
 * there already names it and folds it.
 */
export const NotMachinedPanel: FC<{
  sections: ReadonlyArray<NotMachinedSection>
  /** The line picked out on the part, by key, or null. */
  selected: string | null
  onSelect: (line: NotMachinedLine | null) => void
  onZoom: (line: NotMachinedLine) => void
  /** Whether the selected line is isolated on the part. */
  isolated: boolean
  onIsolate: (line: NotMachinedLine) => void
  /** The part's Plan page, where a line picked can be fixed. */
  planHref?: string
}> = ({ sections, ...rows }) => {
  const { units } = useUnits()
  if (sections.length === 0) {
    return null
  }
  const countOf = (finished: boolean) =>
    sections
      .filter((section) => (section.reason === 'notFinished') !== finished)
      .reduce((sum, section) => sum + section.count, 0)
  const count = countOf(true)
  const uncut = sections
    .filter((section) => section.reason !== 'notFinished')
    .flatMap((section) => section.lines)
  const faces = uncut.reduce((sum, line) => sum + line.regions.length, 0)
  const area = uncut.reduce((sum, line) => sum + line.area, 0)
  return (
    <section
      aria-label="Not machined"
      className="rounded-lg border border-not-machined/40 bg-white dark:bg-zinc-900"
    >
      <>
        <p className="rounded-t-lg bg-not-machined/10 px-3 py-1.5 text-xs font-medium text-not-machined">
          {count > 0
            ? `${faces} face${faces === 1 ? '' : 's'} · ${formatArea(area, units)} left out of the time and price`
            : 'Left out of the time and price'}{' '}
          <DocsLink place="troubleshooting#price-low" />
        </p>
        <div className="flex flex-col gap-2 px-1 py-2">
          {sections.map((section) => (
            <section key={section.reason} aria-label={REASON_TITLE[section.reason]}>
              <ReasonHead reason={section.reason} count={section.count} />
              <ReasonFix advice={section.advice} />
              <Lines lines={section.lines} {...rows} />
            </section>
          ))}
        </div>
      </>
    </section>
  )
}

const Lines: FC<{
  lines: ReadonlyArray<NotMachinedLine>
  selected: string | null
  onSelect: (line: NotMachinedLine | null) => void
  onZoom: (line: NotMachinedLine) => void
  isolated: boolean
  onIsolate: (line: NotMachinedLine) => void
  planHref?: string
}> = ({ lines, selected, onSelect, onZoom, isolated, onIsolate, planHref }) => (
  <ul className="ml-4 flex flex-col gap-0.5">
    {lines.map((line) => {
      const picked = selected === line.key
      const name = countedName(line.name, line.features.length, line.hole)
      return (
        <li key={line.key} className={cn('rounded-md', picked && 'bg-not-machined/5')}>
          <div className="group/line flex items-center gap-1">
            <button
              type="button"
              aria-pressed={picked}
              onClick={() => onSelect(picked ? null : line)}
              className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1 text-left text-sm hover:bg-gray-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info/75 dark:hover:bg-zinc-800"
            >
              <span className="min-w-0 truncate font-medium text-gray-600 dark:text-zinc-100">
                {name}
              </span>
              {line.detail ? (
                <span className="ml-auto min-w-0 max-w-[55%] shrink-0 truncate text-xs text-gray dark:text-zinc-400">
                  {line.detail}
                </span>
              ) : null}
            </button>
            {/* Out of the way until the line is pointed at, focused or picked. */}
            <span
              className={cn(
                'shrink-0 items-center',
                picked ? 'flex' : 'hidden group-focus-within/line:flex group-hover/line:flex',
              )}
            >
              <FeatureView
                label={name}
                onZoomTo={() => onZoom(line)}
                isolated={picked && isolated}
                {...(line.tags.length > 0 ? { onIsolate: () => onIsolate(line) } : {})}
              />
            </span>
          </div>
          {/* Picked, how to get it machined where the group doesn't say: made on the Plan page. */}
          {picked && (line.advice || planHref) ? (
            <ReasonFix advice={line.advice}>
              {planHref ? (
                <Link
                  to={planHref}
                  className="font-medium text-gray-600 underline underline-offset-2 hover:text-gray focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info/75 dark:text-zinc-100"
                >
                  Open the plan
                </Link>
              ) : null}
            </ReasonFix>
          ) : null}
        </li>
      )
    })}
  </ul>
)
