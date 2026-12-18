import { type FaceGroup, tagKey } from '@toolpath/plan'
import { tagSet } from '@toolpath/plan/parts'
import { cn, Tooltip } from '@toolpath/ui'
import type { FC } from 'react'
import type { PartDfmView } from '../api'
import { dfmSummary, targetCount } from '../common/dfm-flags'
import { DfmPills } from '../estimate/dfm/dfm-pills'
import { RuleMark } from '../common/rule-mark'
import { NOT_MACHINED_COLOR } from '@toolpath/rules'

/**
 * What Review Plan found wrong with the part, in the top box's header so it shows however the box
 * is folded: the features Toolpath's plan leaves, as the tree's Not machined row marks them, and the
 * DFM flags, as the parts list's badge says them. A feature in the count is left out of the badge,
 * whatever its flags say, and so is a tool's flag on nothing else, so it is not counted twice. The
 * rows read the plan in hand, and the flags the plan last priced, which can differ while a new plan
 * waits for its times. Until a plan is read (`notMachined` null) the flags say what is not machined.
 * Nothing at all for nothing flagged.
 */
export const PartFlags: FC<{
  dfm: PartDfmView | null
  notMachined: ReadonlyArray<Pick<FaceGroup, 'tag'>> | null
  /** How many each reason leaves (`reasonCounts`), for the count's tooltip. */
  reasons?: string | null
  /** Open the Not machined list, from the count. */
  onOpen?: (() => void) | undefined
}> = ({ dfm, notMachined, reasons, onOpen }) => {
  const rows =
    notMachined ??
    (dfm?.flags ?? []).filter((flag) => flag.unmachined).map((flag) => ({ tag: flag.tag ?? null }))
  const counted = tagSet(rows.flatMap((row) => row.tag ?? []))
  const summary = dfm
    ? {
        ...dfmSummary(
          {
            ...dfm,
            // Tags narrowed, not only flags dropped, so a tool still folds into what is left.
            flags: dfm.flags.flatMap((flag) => {
              const tags = flag.tags.filter((tag) => !counted.has(tagKey(tag)))
              return tags.length === 0 && flag.tags.length > 0 ? [] : [{ ...flag, tags }]
            }),
          },
          dfm.rulesKey,
        ),
        stale: dfm.stale,
      }
    : null
  const count = rows.length
  const label = `${targetCount('feature', count)} not machined by Toolpath`
  const pill =
    'flex shrink-0 items-center gap-0.5 rounded bg-not-machined/15 px-1 text-2xs font-semibold leading-4 tabular-nums text-gray-600 dark:text-zinc-100'
  const inner = (
    <>
      {/* Red on the mark only: the count reads in either theme. */}
      <RuleMark color={NOT_MACHINED_COLOR} className="size-3" />
      {count}
    </>
  )
  return (
    <>
      {count > 0 ? (
        <Tooltip tip={reasons ? `${label}: ${reasons}` : label}>
          {onOpen ? (
            <button
              type="button"
              aria-label={`${label}. Show the Not machined list`}
              onClick={onOpen}
              className={cn(
                pill,
                'hover:bg-not-machined/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info/75',
              )}
            >
              {inner}
            </button>
          ) : (
            <span role="img" aria-label={label} className={pill}>
              {inner}
            </span>
          )}
        </Tooltip>
      ) : null}
      <DfmPills summary={summary} />
    </>
  )
}
