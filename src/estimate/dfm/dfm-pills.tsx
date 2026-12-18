import { colorValue, NOT_MACHINED_COLOR } from '@toolpath/rules'
import { Tooltip } from '@toolpath/ui'
import type { FC } from 'react'
import { dfmBadge, type DfmSummary } from '../../common/dfm-flags'
import { useUnits } from '../../common/units-context'
import { DfmTip } from './dfm-badge'
import { RuleMark } from '../../common/rule-mark'

/** A count's ground: its colour faint, so the count reads in either theme. */
const ground = (color: string): string => `color-mix(in srgb, ${color} 18%, transparent)`

/**
 * What a part's DFM flags come to, in a list row: one badge under "DFM flags" with what nothing
 * machines counted first, by its octagon, then a dot and count per rule colour, worst first. No
 * colour is named: a screen reader hears each rule's words and count. On hover, each rule the part
 * breaks, worst first, with how many of its features (or tools, or operations) break it, each with
 * a dot in its colour. The why for each feature is on the part's page. What it says is `dfmBadge`'s.
 */
export const DfmPills: FC<{ summary: DfmSummary | null }> = ({ summary }) => {
  const { units } = useUnits()
  const badge = dfmBadge(summary, units)
  if (!badge) {
    return null
  }
  return (
    <Tooltip
      tip={
        <DfmTip
          heading="Rules"
          rows={badge.lines.map((line) => ({
            key: line.key,
            color: line.color,
            text: (
              <>
                {line.rule} — <span className="tabular-nums">{line.count}</span>
              </>
            ),
          }))}
        >
          {badge.stale ? <p className="opacity-70">The rules changed since the check</p> : null}
        </DfmTip>
      }
    >
      <span
        role="img"
        aria-label={badge.label}
        className="pointer-events-auto relative z-10 inline-flex shrink-0 items-center overflow-hidden rounded text-2xs font-semibold leading-4 tabular-nums"
      >
        {badge.unmachined > 0 ? (
          <span
            data-color="unmachined"
            className="flex items-center gap-0.5 px-1 text-gray-600 dark:text-zinc-100"
            style={{ backgroundColor: ground(NOT_MACHINED_COLOR) }}
          >
            {/* The colour on the stop sign only: the count reads in either theme. */}
            <RuleMark color={NOT_MACHINED_COLOR} className="size-3" />
            {badge.unmachined}
          </span>
        ) : null}
        {badge.colors.map(({ color, count }) => (
          <span
            key={color}
            data-color={color}
            className="flex items-center gap-0.5 px-1 text-gray-600 dark:text-zinc-100"
            style={{ backgroundColor: ground(colorValue(color)) }}
          >
            <span
              aria-hidden
              className="size-2 shrink-0 rounded-full"
              style={{ backgroundColor: colorValue(color) }}
            />
            {count}
          </span>
        ))}
      </span>
    </Tooltip>
  )
}
