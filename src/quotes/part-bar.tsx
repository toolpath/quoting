import { CaretLeftIcon, CaretRightIcon, LockSimpleIcon } from '@phosphor-icons/react'
import { HelpPopover, IconButton, Tooltip } from '@toolpath/ui'
import type { FC } from 'react'
import { useNavigate } from 'react-router'
import type { PartStage } from '@toolpath/quoting'
import type { PartSummary, QuoteFileSummary } from '../api'
import { DocsLink } from '../docs/docs-link'
import { markedParts } from './assembly-rows'
import { PartFiles } from './quote-files'
import { partStagePath } from './quote-route'
import { StageIcon } from './part-status-menu'
import { PART_STAGE_LABELS } from './quote-status'
import { withRevision } from './revision-link'

/** Why a closed revision is closed, said in the help beside the "Read-only" chip. */
const WHY_LOCKED: Record<string, string> = {
  paid: 'Paid, so it stays a record of the order. Create a new revision to make changes.',
  refunded: 'Refunded, but it stays a record of the order. Create a new revision to make changes.',
  confirmed:
    'Its purchase order is confirmed, so it stays a record. Create a new revision to make changes.',
  locked: 'A newer revision is open. Switch to it to make changes.',
}

/**
 * Across the top of a part: the stage it is in, and the way to the part before and after it, each
 * opened in its own stage's page.
 *
 * Working through every part is one arrow at a time rather than a trip to the list and back. The
 * part is moved between stages from the lanes beside it — its card, dragged or through its menu —
 * not from here. Over a split assembly with no part chosen (assembly mode), only its stage. The
 * arrows and the count step through the parts marked: a body not quoted has no page. A closed
 * revision says so here, once, in a chip with its reason (`lock`).
 */
export const PartBar: FC<{
  quoteId: string
  /** Every part on the revision, in list order: those marked are the order the arrows step through. */
  parts: ReadonlyArray<PartSummary>
  /** The part open; null for an assembly's own page, which has no arrows. */
  part: PartSummary | null
  stage: PartStage
  revision: number | null
  /** The quote's files: those linked to the part open are offered beside its stage. */
  files: ReadonlyArray<QuoteFileSummary>
  /** The revision shown is closed to editing: its number, and why (`lockReason`). */
  lock?: { number: number; reason: string } | null
}> = ({ quoteId, parts: all, part, stage, revision, files, lock = null }) => {
  const navigate = useNavigate()
  const parts = markedParts(all)
  const index = part ? parts.findIndex((candidate) => candidate.id === part.id) : -1
  const previous = index > 0 ? parts[index - 1] : null
  const next = index >= 0 && index < parts.length - 1 ? parts[index + 1] : null
  const to = (target: PartSummary) => withRevision(partStagePath(quoteId, target), revision)

  return (
    <div className="flex shrink-0 items-center gap-3 border-b border-gray-100 bg-white px-4 py-1.5 print:hidden dark:border-zinc-800 dark:bg-zinc-900">
      <span className="flex items-center gap-1.5 text-sm font-medium text-gray dark:text-zinc-300">
        <StageIcon stage={stage} className="size-4" />
        {PART_STAGE_LABELS[stage]}
      </span>
      {part ? <PartFiles quoteId={quoteId} partId={part.id} files={files} /> : null}
      {lock ? (
        <span className="flex items-center gap-1 text-xs text-gray-300 dark:text-zinc-400">
          <LockSimpleIcon weight="fill" className="size-3 shrink-0" aria-hidden />
          {/* "locked" is what read-only already says; paid, refunded and confirmed add why. */}
          {`Read-only · Revision ${lock.number}${lock.reason === 'locked' ? '' : ` ${lock.reason}`}`}
          <HelpPopover label="About Read-only">
            {WHY_LOCKED[lock.reason] ?? WHY_LOCKED.locked}{' '}
            <DocsLink place="troubleshooting#revision-locked" />
          </HelpPopover>
        </span>
      ) : null}
      {index >= 0 ? (
        <div className="ml-auto flex items-center gap-1 text-xs text-gray-300 dark:text-zinc-400">
          <Tooltip tip={previous ? `Previous: ${previous.name}` : null}>
            <IconButton
              variant="muted"
              aria-label="Previous part"
              disabled={!previous}
              onClick={() => previous && void navigate(to(previous))}
            >
              <CaretLeftIcon weight="bold" className="size-3.5" aria-hidden />
            </IconButton>
          </Tooltip>
          <span className="tabular-nums">{`Part ${index + 1} of ${parts.length}`}</span>
          <Tooltip tip={next ? `Next: ${next.name}` : null}>
            <IconButton
              variant="muted"
              aria-label="Next part"
              disabled={!next}
              onClick={() => next && void navigate(to(next))}
            >
              <CaretRightIcon weight="bold" className="size-3.5" aria-hidden />
            </IconButton>
          </Tooltip>
        </div>
      ) : null}
    </div>
  )
}
