import { CaretDownIcon, CaretRightIcon, CheckCircleIcon, WrenchIcon } from '@phosphor-icons/react'
import { cn, EmptyState } from '@toolpath/ui'
import {
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type FC,
  type KeyboardEvent,
  type ReactNode,
} from 'react'
import type { FaceGroup } from '@toolpath/plan'
import { countedName } from '../common/hole-names'
import type { NotMachinedGroup, NotMachinedGroupLine } from '../estimate/dfm/not-machined'
import { FeatureView } from './feature-view'
import { type NotMachinedReason, REASON_TITLE } from './plan-words'
import { cssColor } from './plan-tree'
import { RuleMark } from '../common/rule-mark'
import { colorValue, NOT_MACHINED_COLOR } from '@toolpath/rules'

/** What a row's feature is called, and its direction's colour. */
export interface RowLook {
  label: string
  color: number
  /** A hole: alike ones are counted as a group of holes is ("4× Blind hole Ø5 mm"). */
  hole?: boolean
}

/** The list's groups: each line's items are indices into its rows. */
export type RowGroup = NotMachinedGroup<number>

/** A row's name: its feature's label, or its first face's where no feature includes it. */
export const rowName = (label: string | undefined, region: number): string =>
  label ?? `Face ${region}`

/** A reason's heading over what it leaves: its stop sign, its title and how many; a fold, given one. */
export const ReasonHead: FC<{
  reason: NotMachinedReason
  count?: number
  open?: boolean
  onToggle?: () => void
}> = ({ reason, count, open, onToggle }) => {
  const Caret = open ? CaretDownIcon : CaretRightIcon
  const inner = (
    <>
      {onToggle ? (
        <Caret weight="bold" aria-hidden className="size-3 shrink-0 text-gray-300" />
      ) : null}
      <RuleMark
        color={reason === 'notFinished' ? colorValue('orange') : NOT_MACHINED_COLOR}
        className="size-3.5"
      />
      <span className="min-w-0 flex-1 truncate">{REASON_TITLE[reason]}</span>
      {count === undefined ? null : (
        <span className="shrink-0 text-xs tabular-nums text-gray dark:text-zinc-400">{count}</span>
      )}
    </>
  )
  const look =
    'flex w-full items-center gap-1.5 rounded-md px-2 py-1 text-left text-sm font-semibold text-gray-600 dark:text-zinc-100'
  const label = count === undefined ? REASON_TITLE[reason] : `${REASON_TITLE[reason]}, ${count}`
  return (
    <h4 aria-label={label}>
      {onToggle ? (
        <button
          type="button"
          aria-label={label}
          aria-expanded={open}
          onClick={onToggle}
          className={cn(
            look,
            'hover:bg-gray-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info/75 dark:hover:bg-zinc-800',
          )}
        >
          {inner}
        </button>
      ) : (
        <span className={look}>{inner}</span>
      )}
    </h4>
  )
}

/**
 * How to get what a reason leaves machined, by a wrench: said once over a group where it is one
 * for all, else under a line opened. Then anything given to say after.
 */
export const ReasonFix: FC<{ advice: string | null; children?: ReactNode }> = ({
  advice,
  children,
}) =>
  advice || Boolean(children) ? (
    <p
      role="group"
      aria-label="How to fix"
      className="mb-1 ml-6 mr-1 mt-0.5 flex items-start gap-1.5 text-xs text-gray-600 dark:text-zinc-200"
    >
      <WrenchIcon className="mt-0.5 size-3 shrink-0 text-gray-300 dark:text-zinc-400" aria-hidden />
      <span>
        {advice}
        {advice && Boolean(children) ? ' ' : null}
        {children}
      </span>
    </p>
  ) : null

/** `folded` with `reason`'s group open. */
const unfolded = (
  folded: ReadonlySet<NotMachinedReason>,
  reason: NotMachinedReason,
): ReadonlySet<NotMachinedReason> => {
  const next = new Set(folded)
  next.delete(reason)
  return next
}

/**
 * What nothing machines, and what is roughed but not finished: a group per reason, each saying once
 * how to get what it holds machined where that is one for all, then a line per feature — largest
 * first, then the faces no feature includes — alike features with nothing of their own read as
 * one. A line is one line: its name, and the limit it met, if any; Zoom to and Isolate show on the
 * line under the pointer, focused or open. A worklist to read through, in Review Plan. A line
 * pressed selects what it is of — the Feature section shows it — and reads pressed while that is
 * selected; pressed again, it is put down. Open, a line says its own fix, where its group doesn't.
 * Each group folds; one whose feature is selected, or the tree asked to see (`reveal`), opens.
 * ↑ / ↓ / Home / End move between the lines shown.
 */
export const NotMachinedList: FC<{
  rows: ReadonlyArray<FaceGroup>
  groups: ReadonlyArray<RowGroup>
  openIndex: number | null
  /** A line pressed: its rows, or null to put it down. */
  onOpen: (items: ReadonlyArray<number> | null) => void
  /** A group the tree asked to see, anew each time it asks. */
  reveal?: { reason: NotMachinedReason; at: number } | null
  /** The faces under the pointer, or null as it leaves. */
  onHover: (regions: ReadonlyArray<number> | null) => void
  /** A row's feature, as it is named and coloured; undefined for a tag the part does not have. */
  lookOf: (tag: string) => RowLook | undefined
  onZoom: (regions: ReadonlyArray<number>, tag: string | null) => void
  /** The feature drawn alone, or null. */
  isolated: string | null
  onIsolate: (tag: string, index: number) => void
  /** Why Isolate can't draw a row's feature alone, or null. */
  isolateBlocked?: (tag: string) => string | null
}> = (props) => {
  const { rows, groups, openIndex, onOpen, onHover, reveal } = props
  // Each group opens unfolded; one folded by hand stays so, until a feature of it is selected.
  const [folded, setFolded] = useState<ReadonlySet<NotMachinedReason>>(new Set())
  const isOpen = (group: RowGroup) => !folded.has(group.reason)
  // A feature selected — by its line, or its face on the part — opens its group, once: folded
  // again by hand, it stays so.
  const holding = groups.find(
    (group) => openIndex !== null && group.lines.some((line) => line.items.includes(openIndex)),
  )?.reason
  // Opened as the selection changes, while rendering (no effect's second pass): the selection and
  // group it was last opened for are kept to tell a change.
  const [openedFor, setOpenedFor] = useState<{
    openIndex: number | null
    holding: NotMachinedReason | undefined
  } | null>(null)
  if (openedFor?.openIndex !== openIndex || openedFor.holding !== holding) {
    setOpenedFor({ openIndex, holding })
    if (holding !== undefined && folded.has(holding)) {
      setFolded(unfolded(folded, holding))
    }
  }
  const toggle = (reason: NotMachinedReason) =>
    setFolded((now) => {
      const next = new Set(now)
      if (!next.delete(reason)) {
        next.add(reason)
      }
      return next
    })
  const heads = useRef(new Map<NotMachinedReason, HTMLElement>())
  // Each ask is new, though of the group asked before: told apart by when it was asked. Its group
  // opens while rendering; it is scrolled to once drawn.
  const revealAt = reveal?.at
  const [revealedAt, setRevealedAt] = useState<number | undefined>(undefined)
  if (revealAt !== revealedAt) {
    setRevealedAt(revealAt)
    if (reveal) {
      setFolded(unfolded(folded, reveal.reason))
    }
  }
  const scrollToReveal = useEffectEvent(() => {
    if (reveal) {
      heads.current.get(reveal.reason)?.scrollIntoView({ block: 'start' })
    }
  })
  useEffect(() => {
    scrollToReveal()
  }, [revealAt])
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const openers = [...event.currentTarget.querySelectorAll<HTMLElement>('[data-row-opener]')]
    const last = openers.length - 1
    const pressed = (each: HTMLElement) => each.getAttribute('aria-pressed') === 'true'
    // From the line focused, else the one open.
    const focused = openers.findIndex((each) => each === document.activeElement)
    const at = focused >= 0 ? focused : openers.findIndex(pressed)
    const next =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? last
          : event.key === 'ArrowUp'
            ? Math.max(0, at - 1)
            : event.key === 'ArrowDown'
              ? Math.min(last, at + 1)
              : null
    if (next === null || last < 0) {
      return
    }
    event.preventDefault()
    openers[next]!.focus()
    // Moved to, a line opens; the one open already stays so.
    if (!pressed(openers[next]!)) {
      openers[next]!.click()
    }
  }
  if (rows.length === 0) {
    return (
      <EmptyState
        size="compact"
        headingLevel={3}
        title="Nothing left uncut"
        icon={<CheckCircleIcon weight="fill" className="text-success" />}
      />
    )
  }
  return (
    <div
      role="presentation"
      className="flex flex-col gap-1"
      onKeyDown={onKeyDown}
      onMouseLeave={() => onHover(null)}
    >
      {groups.map((group) => {
        const open = isOpen(group)
        return (
          <section
            key={group.reason}
            aria-label={REASON_TITLE[group.reason]}
            ref={(node) => {
              if (node) {
                heads.current.set(group.reason, node)
              } else {
                heads.current.delete(group.reason)
              }
            }}
          >
            <ReasonHead
              reason={group.reason}
              count={group.count}
              open={open}
              onToggle={() => toggle(group.reason)}
            />
            {open ? (
              <>
                <ReasonFix advice={group.advice} />
                <ol className="ml-4 flex flex-col gap-0.5">
                  {group.lines.map((line) => (
                    <Line
                      key={`${rows[line.items[0]!]!.tag ?? 'face'}:${line.items[0]!}`}
                      {...props}
                      line={line}
                      open={openIndex !== null && line.items.includes(openIndex)}
                      onOpen={onOpen}
                    />
                  ))}
                </ol>
              </>
            ) : null}
          </section>
        )
      })}
    </div>
  )
}

const Line: FC<
  Omit<Parameters<typeof NotMachinedList>[0], 'openIndex' | 'groups' | 'reveal'> & {
    line: NotMachinedGroupLine<number>
    open: boolean
  }
> = ({
  rows,
  line,
  open,
  onOpen,
  onHover,
  lookOf,
  onZoom,
  isolated,
  onIsolate,
  isolateBlocked,
}) => {
  // Opened — from the list, or by clicking its face on the part — it is brought into view.
  const item = useRef<HTMLLIElement>(null)
  useEffect(() => {
    if (open) {
      item.current?.scrollIntoView({ block: 'nearest' })
    }
  }, [open])
  const first = line.items[0]!
  const row = rows[first]!
  const regions = line.items.flatMap((at) => rows[at]!.faces.map((face) => face.region))
  // Alike features read as one: Isolate draws one feature alone, so it is offered for one.
  const tag = line.items.length === 1 ? row.tag : null
  const isolatedHere = tag !== null && isolated === tag
  const lead = row.tag ? lookOf(row.tag) : undefined
  const name = countedName(
    rowName(lead?.label, row.faces[0]!.region),
    line.items.length,
    lead?.hole === true,
  )
  return (
    <li ref={item}>
      {/* The pointer on the line, or on its fix under it, lights its faces: hover only. */}
      <div onMouseEnter={() => onHover(regions)}>
        <div
          className={cn(
            'group/line flex items-center gap-1 rounded-md pr-1 transition hover:bg-gray-50 dark:hover:bg-zinc-800',
            open && 'bg-warning/10',
          )}
        >
          <button
            type="button"
            data-row-opener
            aria-pressed={open}
            onClick={() => onOpen(open ? null : line.items)}
            className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1 text-left text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info/75"
          >
            {lead ? (
              <span
                aria-hidden
                className="size-2.5 shrink-0 rounded-full"
                style={{ backgroundColor: cssColor(lead.color) }}
              />
            ) : null}
            <span className="min-w-0 truncate font-medium text-gray-600 dark:text-zinc-100">
              {name}
            </span>
            {line.detail ? (
              <span className="ml-auto min-w-0 max-w-[55%] shrink-0 truncate text-xs text-gray dark:text-zinc-400">
                {line.detail}
              </span>
            ) : null}
          </button>
          {/* Out of the way until the line is pointed at, focused or open: the name has the room. */}
          <span
            className={cn(
              'shrink-0 items-center',
              open || isolatedHere
                ? 'flex'
                : 'hidden group-focus-within/line:flex group-hover/line:flex',
            )}
          >
            <FeatureView
              label={name}
              onZoomTo={() => onZoom(regions, row.tag)}
              isolated={isolatedHere}
              {...(tag && lead
                ? {
                    onIsolate: () => onIsolate(tag, first),
                    isolateBlocked: isolateBlocked?.(tag) ?? null,
                  }
                : {})}
            />
          </span>
        </div>
        {open ? <ReasonFix advice={line.advice} /> : null}
      </div>
    </li>
  )
}
