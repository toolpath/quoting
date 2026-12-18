import {
  ArrowsClockwiseIcon,
  CheckCircleIcon,
  CircleDashedIcon,
  CircleHalfIcon,
  CircleIcon,
  DotsThreeIcon,
  FlagIcon,
  ProhibitIcon,
  WarningIcon,
} from '@phosphor-icons/react'
import { IconButton, Menu, Tooltip } from '@toolpath/ui'
import type { FC, ReactElement } from 'react'
import type { PartSummary } from '../api'
import { Analyzing } from '../common/analyzing'
import { PlanChangedDot } from '../common/plan-changed-dot'
import {
  isForward,
  isSignedOff,
  moveFor,
  onPlanPage,
  PART_STAGES,
  type PartStage,
  type StageMove,
} from '@toolpath/quoting'
import { statusOf, TRY_AGAIN_TIP, viewOf } from './part-state-view'
import { PART_STAGE_LABELS } from './quote-status'

/**
 * What a move is called wherever it is offered: a menu, a lane a card is over. Forward is "Move
 * to", back is "Back to"; in Quote already, the approval alone. A refused one says why, as its
 * `note`; a move that costs something says what before it is made — a signed-off part's approval
 * taken back, times set aside, an estimate left from an earlier plan. Nothing else is said under a
 * choice, since its name is what it does.
 */
export const moveWords = (
  move: StageMove,
  { stage: from, state }: Pick<PartSummary, 'stage' | 'state'>,
  to: PartStage,
): { label: string; note?: string } => {
  const label = `${isForward(from, to) ? 'Move' : 'Back'} to ${PART_STAGE_LABELS[to]}`
  switch (move.kind) {
    case 'move':
      if (from === 'quote' && isSignedOff(state)) {
        return { label, note: 'Takes its approval back, off the quote' }
      }
      if (to === 'estimate' && state.kind === 'priced' && state.edited) {
        return { label, note: 'Its estimate is of the earlier plan' }
      }
      return { label }
    case 'withoutTimes':
      return { label: 'Estimate without times', note: 'Times that arrive later are set aside' }
    case 'approve':
      return { label: from === 'quote' ? 'Approve estimate' : label }
    case 'refused':
      return { label, note: move.reason }
  }
}

/**
 * The moves on offer from where a part is: one for each other stage, refused ones with why — and,
 * in Quote with its estimate landed since it moved there, the approval alone.
 */
export const movesOf = (
  part: Pick<PartSummary, 'stage' | 'state' | 'estimate'>,
): Array<{ to: PartStage; move: StageMove }> =>
  PART_STAGES.flatMap((to) => {
    const move = moveFor(part, to)
    return move ? [{ to, move }] : []
  })

/**
 * A part's status on the quote, as one control: it shows where the part stands — waiting on
 * Toolpath, refused, its stage, flagged, or left off — and opens the list of what can be done about
 * it, its moves between stages among them (`moveFor`). It is how a part is moved from the keyboard;
 * dragging its card between the lanes does the same. A split assembly shows its own standing here
 * (`assemblyStanding`) with its own moves (`assemblyMoves`); each part beneath it, its pipeline
 * alone, with no moves and no No quote, which are the assembly's.
 *
 * Pressing it never changes anything by itself. Every move is a choice in the list, so a stray
 * click on a busy parts list cannot approve (or un-approve) a part. The parts list and the lanes
 * share it, so the two always offer the same choices.
 */
export const PartStatusMenu: FC<{
  part: PartSummary
  flagged: boolean
  /** A change to this part is being saved. */
  busy: boolean
  /** A locked revision's standing is a record: shown, not changed. */
  locked: boolean
  /** The moves offered in place of the part's own (`movesOf`): an assembly's, or none. */
  moves?: Array<{ to: PartStage; move: StageMove }>
  onMove: (to: PartStage) => void
  /** Send a plan Toolpath refused again (billed); not offered without it. */
  onRetry?: () => void
  /** Raise the flag (true) or clear it (false); not offered without it. */
  onFlag?: (raise: boolean) => void
  /** Leave it off the quote, or put it back; not offered without it. */
  onNoQuote?: (noQuote: boolean) => void
  /** `row` for the parts list's compact cell, `icon` for a lane card's menu button. */
  variant: 'row' | 'icon'
  /** The lane card is selected, on its own grey: the icon button hovers a shade darker on it. */
  selected?: boolean
}> = ({
  part,
  flagged,
  busy,
  locked,
  moves: offered,
  onMove,
  onRetry,
  onFlag,
  onNoQuote,
  variant,
  selected = false,
}) => {
  const view = viewOf(part.state, part.planned)
  // A part left off the quote has nowhere to move, and a flag is settled before moving it.
  const moves = part.noQuote || flagged ? [] : (offered ?? movesOf(part))
  const edited = part.state.kind === 'priced' && part.state.edited
  const tip = locked
    ? 'Read-only revision'
    : part.noQuote
      ? 'Left off the quote — not priced, and not on the document'
      : flagged
        ? 'Flagged — clear the flag to move the part on'
        : statusOf(part).tip

  const trigger =
    variant === 'icon' ? (
      <IconButton
        variant="muted"
        aria-label={`Actions for ${part.name}`}
        disabled={locked || busy}
        // On a selected card's grey the kit's hover barely shows, so there it hovers a shade darker,
        // as the card's × does. Not while disabled, which has no hover.
        className={`relative z-10 ${
          selected && !locked && !busy
            ? 'hover:bg-gray-200 active:bg-gray-200 dark:hover:bg-zinc-700 dark:active:bg-zinc-700'
            : ''
        }`}
      >
        <DotsThreeIcon weight="bold" aria-hidden />
      </IconButton>
    ) : (
      <button
        type="button"
        aria-label={`Status of ${part.name}`}
        disabled={locked || busy}
        className="pointer-events-auto relative z-10 -my-0.5 -ml-1 flex min-w-0 items-center gap-1.5 rounded px-1 py-0.5 text-sm hover:bg-gray-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info/75 disabled:cursor-not-allowed disabled:hover:bg-transparent dark:hover:bg-zinc-700"
      >
        <Standing part={part} flagged={flagged} busy={busy} withMark={false} />
      </button>
    )

  const menu = (
    <Menu>
      <Tooltip tip={tip}>
        <Menu.Trigger nativeButton disabled={locked || busy} render={trigger} />
      </Tooltip>
      <Menu.Popover className="max-w-60">
        {/* Toolpath refused the part: sending it again is the way on. */}
        {onRetry && view.retry && !part.noQuote && !flagged ? (
          <Menu.Item
            onClick={onRetry}
            icon={<ArrowsClockwiseIcon weight="bold" className="size-3.5" aria-hidden />}
            description={TRY_AGAIN_TIP}
          >
            Try again
          </Menu.Item>
        ) : null}
        {moves.map(({ to, move }) => {
          const words = moveWords(move, part, to)
          const refused = move.kind === 'refused'
          return (
            <Menu.Item
              key={to}
              disabled={refused}
              onClick={() => onMove(to)}
              description={words.note}
              icon={
                move.kind === 'move' && to === 'estimate' && edited ? (
                  <PlanChangedDot className="size-3.5" label="Plan changed" />
                ) : (
                  <StageIcon stage={to} className="size-3.5" />
                )
              }
            >
              {words.label}
            </Menu.Item>
          )
        })}
        {/* A part left off the quote has nothing to come back to, so it is not offered a flag. */}
        {part.noQuote || !onFlag ? null : (
          <Menu.Item
            onClick={() => onFlag(!flagged)}
            icon={<FlagIcon weight="fill" className="size-3.5 text-orange-500" aria-hidden />}
          >
            {flagged ? 'Clear flag' : 'Flag'}
          </Menu.Item>
        )}
        {onNoQuote ? (
          <Menu.Item
            onClick={() => onNoQuote(!part.noQuote)}
            icon={<ProhibitIcon weight="bold" className="size-3.5" aria-hidden />}
          >
            {part.noQuote ? 'Put back on the quote' : 'No quote'}
          </Menu.Item>
        ) : null}
      </Menu.Popover>
    </Menu>
  )
  // In a row the mark stands apart from the words, which wrap beside it: the circle keeps its
  // place however many lines the status takes.
  const mark = variant === 'row' ? markOf(part, flagged, busy, 'size-3.5') : null
  return mark ? (
    <span className="flex min-w-0 items-center gap-1.5">
      {mark}
      {menu}
    </span>
  ) : (
    menu
  )
}

/** The mark of a plan Toolpath refused or could not read (D32). */
const Warning: FC<{ className: string; label: string }> = ({ className, label }) => (
  <WarningIcon
    weight="fill"
    className={`${className} shrink-0 text-warning-darken`}
    aria-label={label}
  />
)

/**
 * A stage's mark, filling as the part moves on: an empty circle for Plan Part, a dashed one for
 * Review Plan, a half one for Estimate, a tick for Quote.
 */
export const StageIcon: FC<{ stage: PartStage; className: string }> = ({ stage, className }) =>
  stage === 'quote' ? (
    <CheckCircleIcon weight="fill" className={`${className} shrink-0 text-success`} aria-hidden />
  ) : stage === 'estimate' ? (
    <CircleHalfIcon weight="fill" className={`${className} shrink-0 text-success`} aria-hidden />
  ) : stage === 'review' ? (
    <CircleDashedIcon weight="bold" className={`${className} shrink-0 text-success`} aria-hidden />
  ) : (
    <CircleIcon
      weight="bold"
      className={`${className} shrink-0 text-gray-200 dark:text-zinc-600`}
      aria-hidden
    />
  )

/**
 * The mark a settled part's status leads with: a change to its plan not yet sent, what went wrong
 * with its plan, or its stage. Null where the status is its own mark: saving, no quote, a flag, or
 * waiting on Toolpath. What the plan leaves unmachined is a DFM flag, not machined, in the row's
 * DFM badge, not a status.
 */
const markOf = (
  part: PartSummary,
  flagged: boolean,
  busy: boolean,
  icon: string,
): ReactElement | null => {
  const status = statusOf(part)
  if (busy || part.noQuote || flagged || status.mark === 'waiting') {
    return null
  }
  if (status.mark === 'changed') {
    return <PlanChangedDot className={icon} label={status.warning ?? 'Plan edited'} />
  }
  if (status.warning) {
    return <Warning className={icon} label={status.warning} />
  }
  return <StageIcon stage={part.stage} className={icon} />
}

/** Where the part stands, as the control shows it — and, read-only, anywhere else. */
export const Standing: FC<{
  part: PartSummary
  flagged: boolean
  busy: boolean
  /** The bar's button: its own icon size. */
  compact?: boolean
  /** Lead with the mark; a row draws it apart, beside the control (see `markOf`). */
  withMark?: boolean
}> = ({ part, flagged, busy, compact = false, withMark = true }) => {
  const icon = compact ? 'size-3.5' : 'size-5'
  if (busy) {
    return <span>Saving…</span>
  }
  if (part.noQuote) {
    return (
      <span className="flex items-center gap-1.5 text-gray-300 dark:text-zinc-400">
        <ProhibitIcon weight="bold" className={`${icon} shrink-0`} aria-hidden />
        No quote
      </span>
    )
  }
  if (flagged) {
    return (
      <span className="flex items-center gap-1.5 text-gray dark:text-zinc-300">
        <FlagIcon weight="fill" className="size-3.5 shrink-0 text-orange-500" aria-hidden />
        Flagged
      </span>
    )
  }
  const status = statusOf(part)
  if (status.mark === 'waiting') {
    return <Analyzing {...(status.label === null ? {} : { label: status.label })} />
  }
  const { stage } = part
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      {withMark ? markOf(part, flagged, busy, icon) : null}
      <span
        className={`min-w-0 text-left ${!onPlanPage(stage) || compact ? 'text-gray dark:text-zinc-300' : 'text-gray-300 dark:text-zinc-400'}`}
      >
        {status.label ?? PART_STAGE_LABELS[stage]}
      </span>
    </span>
  )
}
