import { CaretUpDownIcon, WarningIcon } from '@phosphor-icons/react'
import {
  catalogThread,
  catalogThreadOf,
  closestThreads,
  defaultPercentage,
  statedThreadOf,
  tapDrill,
  THREAD_CATALOG,
  holeFitOf,
  type HoleFit,
  type CatalogThread,
  type HoleThreadSize,
  type StatedThread,
  type ThreadProcess,
} from '@toolpath/plan'
import type { Units } from '@toolpath/quoting/units'
import { cn, Combobox, Input, Switch, Tooltip } from '@toolpath/ui'
import { useId, useMemo, useState, type FC } from 'react'
import { holeLength, threadLabel } from '../common/hole-names'

/*
  A hole's thread as Plan Part edits it (D-10, D-18): the thread — none, the closest to the hole,
  or any of the catalog — and, for a thread stated, how it is cut, how much of it is formed and
  which way it turns, beside the steps those make of the hole: "1 Drill ⌀5.026 mm · predrill",
  "2 Cut tap M6×1 · 75 %, right-hand". Read only in Review Plan (D-7).
*/

/** A hole's thread, as its feature box and the Holes box show it. */
export interface ThreadView {
  /** The hole's bore as drawn, mm. */
  holeDiameter: number
  /** What is stated on it: a thread, null for a plain hole, undefined for none stated. */
  stated: StatedThread | null | undefined
  /** The thread the model draws; null for a plain hole. */
  modeled: HoleThreadSize | null
  /** Why it can't be changed here — a locked plan, Review Plan, no analysis — or null. */
  locked: string | null
  /** A thread stated on an earlier analysis of the part: its faces are numbered otherwise now. */
  stale: boolean
}

/** What the thread fields do: state a thread on every hole they stand for, or make them plain. */
export interface ThreadActions {
  onSet: (threading: StatedThread | null) => void
}

/** How each way of cutting a thread reads in the Method list, and in the steps. */
const METHODS: ReadonlyArray<{ process: ThreadProcess | null; label: string; step: string }> = [
  { process: null, label: 'Toolpath decides', step: 'Tap or thread mill' },
  { process: 'cutTap', label: 'Cut tap', step: 'Cut tap' },
  { process: 'formTap', label: 'Form tap', step: 'Form tap' },
  { process: 'threadMill', label: 'Thread mill', step: 'Thread mill' },
]

/** How `process` reads in the Method list: every process has its entry. */
const methodOf = (process: ThreadProcess | null): (typeof METHODS)[number] =>
  METHODS.find((method) => method.process === process) ?? METHODS[0]!

/** One entry of the thread picker. */
interface ThreadChoice {
  id: string
  label: string
  thread: CatalogThread | null
  /** Among the closest to the hole by tap drill. */
  closest: boolean
  /** Why the hole can't take it, greyed out in the list; null where it fits. */
  fit: HoleFit
}

const PLAIN: ThreadChoice = {
  id: 'plain',
  label: 'No thread (plain hole)',
  thread: null,
  closest: false,
  fit: null,
}

/** What a thread the hole can't take says beside it in the list. */
const FIT_NOTE: Record<NonNullable<HoleFit>, string> = {
  tooWide: 'hole too wide',
  tooNarrow: 'hole too small',
}

/**
 * The picker's list: no thread, the closest to the hole, then every thread the hole takes, then
 * those it can't, greyed out (the Engine refuses them) — each in catalog order.
 */
const choicesFor = (holeDiameter: number): Array<ThreadChoice> => {
  const every = THREAD_CATALOG.map((thread) => ({
    id: thread.name,
    label: thread.label,
    thread,
    closest: false,
    fit: holeFitOf(holeDiameter, thread.dimensions),
  }))
  return [
    PLAIN,
    ...closestThreads(holeDiameter).map((thread) => ({
      id: `closest:${thread.name}`,
      label: thread.label,
      thread,
      closest: true,
      fit: null,
    })),
    ...every.filter((choice) => choice.fit === null),
    ...every.filter((choice) => choice.fit !== null),
  ]
}

/** The thread a hole has now, as the picker shows it: stated, else modeled, else none. */
const shownThread = (view: ThreadView): CatalogThread | 'plain' | 'unlisted' =>
  view.stated !== undefined
    ? view.stated
      ? (catalogThread(view.stated.name) ?? 'unlisted')
      : 'plain'
    : view.modeled
      ? (catalogThreadOf(view.modeled.basicDiameter, view.modeled.threadPitch) ?? 'unlisted')
      : 'plain'

/** The thread a hole's fields start from: stated, else the modeled one as the catalog has it. */
const startingThread = (view: ThreadView): StatedThread | null => {
  if (view.stated !== undefined) {
    return view.stated
  }
  const modeled = view.modeled
  const thread = modeled ? catalogThreadOf(modeled.basicDiameter, modeled.threadPitch) : undefined
  return thread && modeled ? { ...statedThreadOf(thread), leftHand: modeled.leftHand } : null
}

/** A hole's steps under its thread: the drill it is opened to, then how the thread is cut. */
export const threadSteps = (
  threading: StatedThread,
  units: Units,
): [drill: string, thread: string] => {
  const label = catalogThread(threading.name)?.label ?? threading.name
  const { step } = methodOf(threading.process)
  return [
    `Drill ⌀${holeLength(tapDrill(threading.dimensions, threading.percentage, threading.process), units)} · predrill`,
    `${step} ${label} · ${threading.percentage} %, ${threading.leftHand ? 'left-hand' : 'right-hand'}${
      threading.process === null ? ' · Toolpath decides' : ''
    }`,
  ]
}

const LABEL = 'text-gray-400'
/**
 * A list opened from a narrow cell: as wide as its longest entry — never narrower than its trigger,
 * nor wider than the column — so every name reads whole.
 */
export const WIDE_LIST =
  'w-max min-w-[var(--anchor-width)] max-w-72 whitespace-nowrap rounded data-[side=bottom]:rounded data-[side=top]:rounded'

/** A trigger's height and text: the feature box's, or the Holes table's, a row's height. */
const TRIGGER_SIZE = { md: 'h-7 px-2 text-sm', sm: 'h-6 px-1.5 text-xs' }
const TRIGGER_LOOK =
  'flex w-full min-w-0 items-center gap-1 rounded border border-gray-200 bg-white text-left text-gray-600 outline-none focus-visible:border-info focus-visible:ring-1 focus-visible:ring-info/75 disabled:cursor-not-allowed disabled:bg-gray-50 disabled:text-gray-300 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-100 dark:disabled:bg-zinc-800 dark:disabled:text-zinc-400'
const TRIGGER = cn(TRIGGER_LOOK, TRIGGER_SIZE.md)

/** The thread picker: no thread, the closest to the hole by tap drill, then every thread, searched. */
export const ThreadPicker: FC<{
  view: ThreadView
  actions: ThreadActions
  /** What names it to a screen reader: the hole it is for. */
  label: string
  /** `sm` for a table's row. */
  size?: 'sm' | 'md'
}> = ({ view, actions, label, size = 'md' }) => {
  // Made again only for another hole size: the list walks the whole catalog.
  const choices = useMemo(() => choicesFor(view.holeDiameter), [view.holeDiameter])
  const shown = shownThread(view)
  const value =
    shown === 'plain'
      ? PLAIN
      : shown === 'unlisted'
        ? null
        : (choices.find((each) => !each.closest && each.thread?.name === shown.name) ?? null)
  // What the trigger says: the thread's label, "None" for a plain hole — short, for a narrow cell.
  const said =
    value === PLAIN
      ? 'None'
      : (value?.label ??
        (view.stated ? view.stated.name : view.modeled ? threadLabel(view.modeled) : 'None'))
  return (
    // In a table's narrow cell, the whole name on hover.
    <Tooltip tip={view.locked ?? (size === 'sm' ? said : null)}>
      <span className="block min-w-0">
        <Combobox<ThreadChoice>
          items={choices}
          value={value}
          onValueChange={(choice) => {
            if (!choice) {
              return
            }
            // A thread chosen keeps how the hole's thread was cut, where one is stated.
            const was = startingThread(view)
            actions.onSet(
              choice.thread
                ? {
                    ...statedThreadOf(choice.thread),
                    ...(was
                      ? { process: was.process, percentage: was.percentage, leftHand: was.leftHand }
                      : {}),
                  }
                : null,
            )
          }}
          itemToStringLabel={(choice) => choice.label}
          itemToStringValue={(choice) => choice.id}
          isItemEqualToValue={(a, b) => a.id === b.id}
          disabled={view.locked !== null}
          size="md"
          variant="secondary"
        >
          <Combobox.Trigger
            nativeButton
            aria-label={`Thread of ${label}`}
            // Its search box takes its place while the list is open.
            className={cn(TRIGGER_LOOK, TRIGGER_SIZE[size], 'data-[popup-open]:hidden')}
          >
            <span className="min-w-0 truncate">{said}</span>
            {/* A table's cell gives the name the room its caret would take. */}
            {size === 'md' ? (
              <Combobox.Icon className="ml-auto shrink-0">
                <CaretUpDownIcon weight="bold" className="size-3.5 text-gray-300" aria-hidden />
              </Combobox.Icon>
            ) : null}
          </Combobox.Trigger>
          <Combobox.Input aria-label="Search threads" placeholder="Search threads…" />
          <Combobox.Popover className={WIDE_LIST}>
            <Combobox.List>
              {(choice: ThreadChoice) => (
                <Combobox.Item key={choice.id} value={choice} disabled={choice.fit !== null}>
                  <span className="flex w-full items-center gap-2">
                    {choice.label}
                    {choice.closest || choice.fit ? (
                      <span className="ml-auto text-xs text-gray-400">
                        {choice.fit ? FIT_NOTE[choice.fit] : 'closest: tap drill'}
                      </span>
                    ) : null}
                  </span>
                </Combobox.Item>
              )}
            </Combobox.List>
            <Combobox.Empty>No threads found.</Combobox.Empty>
          </Combobox.Popover>
        </Combobox>
      </span>
    </Tooltip>
  )
}

/** The Thread % a person may type: below half a thread's depth, a tap holds too little. */
const PERCENTAGE = { min: 50, max: 100 }

/**
 * A typed Thread %, to a whole %, held to `PERCENTAGE`; null for nothing a number. Whole, as a
 * shop states it: 66.6666667 % would be a group of its own, named as 67 % is.
 */
const typedPercentage = (text: string): number | null => {
  const typed = Number(text)
  if (text.trim() === '' || !Number.isFinite(typed)) {
    return null
  }
  return Math.min(PERCENTAGE.max, Math.max(PERCENTAGE.min, Math.round(typed)))
}

/**
 * The Thread % field: what is typed is kept as text, and taken on leaving the field or Enter as one
 * undo step, to a whole % held to `PERCENTAGE`. Left empty or not a number, or on Escape, it goes
 * back to the % it had.
 */
const PercentageInput: FC<{
  id: string
  percentage: number
  disabled: boolean
  onCommit: (percentage: number) => void
}> = ({ id, percentage, disabled, onCommit }) => {
  // Null while not typing: the field shows the % as stated, through Undo too.
  const [typed, setTyped] = useState<string | null>(null)
  // Locked while typing, the field takes no blur: what was typed goes, and is not kept for later.
  if (disabled && typed !== null) {
    setTyped(null)
  }
  const commit = () => {
    if (typed === null) {
      return
    }
    setTyped(null)
    const next = typedPercentage(typed)
    if (next !== null && next !== percentage) {
      onCommit(next)
    }
  }
  return (
    <Input
      id={id}
      name="threadPercentage"
      type="number"
      variant="secondary"
      size="md"
      min={PERCENTAGE.min}
      max={PERCENTAGE.max}
      step={1}
      disabled={disabled}
      value={typed ?? String(percentage)}
      onChange={(event) => setTyped(event.currentTarget.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === 'Enter') {
          commit()
        } else if (event.key === 'Escape') {
          setTyped(null)
        }
      }}
    />
  )
}

/**
 * A stated thread's settings beside the steps they make of the hole (D-18): Method, Thread %,
 * Left-hand, then "1 Drill ⌀… · predrill", "2 Cut tap M6×1 · 75 %, right-hand". Nothing for a plain
 * hole.
 */
export const ThreadFields: FC<{
  view: ThreadView
  actions: ThreadActions
  units: Units
}> = ({ view, actions, units }) => {
  const id = useId()
  const threading = startingThread(view)
  if (!threading) {
    return null
  }
  const locked = view.locked !== null
  const set = (change: Partial<StatedThread>) => actions.onSet({ ...threading, ...change })
  const [drill, thread] = threadSteps(threading, units)
  const method = methodOf(threading.process)
  return (
    <div className="flex flex-col gap-2 text-sm">
      <div className="grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-1.5">
        <span id={`${id}-method`} className={LABEL}>
          Method
        </span>
        <Combobox<(typeof METHODS)[number]>
          items={METHODS}
          value={method}
          onValueChange={(next) => {
            if (next && next.process !== threading.process) {
              // A form tap forms less of the thread: its % starts at its own default.
              set({
                process: next.process,
                ...(threading.percentage === defaultPercentage(threading.process)
                  ? { percentage: defaultPercentage(next.process) }
                  : {}),
              })
            }
          }}
          itemToStringLabel={(each) => each.label}
          itemToStringValue={(each) => each.process ?? 'auto'}
          isItemEqualToValue={(a, b) => a.process === b.process}
          disabled={locked}
          size="md"
          variant="secondary"
        >
          <Combobox.Trigger nativeButton aria-labelledby={`${id}-method`} className={TRIGGER}>
            <span className="min-w-0 truncate">
              <Combobox.Value />
            </span>
            <Combobox.Icon className="ml-auto shrink-0">
              <CaretUpDownIcon weight="bold" className="size-3.5 text-gray-300" aria-hidden />
            </Combobox.Icon>
          </Combobox.Trigger>
          <Combobox.Popover>
            <Combobox.List>
              {(each: (typeof METHODS)[number]) => (
                <Combobox.Item key={each.label} value={each}>
                  {each.label}
                </Combobox.Item>
              )}
            </Combobox.List>
          </Combobox.Popover>
        </Combobox>
        <label htmlFor={`${id}-percentage`} className={LABEL}>
          Thread %
        </label>
        <PercentageInput
          id={`${id}-percentage`}
          percentage={threading.percentage}
          disabled={locked}
          onCommit={(percentage) => set({ percentage })}
        />
        <span id={`${id}-hand`} className={LABEL}>
          Left-hand
        </span>
        <span className="flex">
          <Switch
            checked={threading.leftHand}
            disabled={locked}
            aria-labelledby={`${id}-hand`}
            onCheckedChange={(leftHand) => set({ leftHand })}
          />
        </span>
      </div>
      <ol aria-label="Steps" className="flex flex-col gap-0.5 text-gray-600 dark:text-zinc-200">
        <li className="flex gap-2">
          <span className="tabular-nums text-gray-400">1</span>
          {drill}
        </li>
        <li className="flex gap-2">
          <span className="tabular-nums text-gray-400">2</span>
          {thread}
          <span className="sr-only">{method.label}</span>
        </li>
      </ol>
    </div>
  )
}

/**
 * A hole drawn where the thread stated on it can't be cut, which the Engine refuses: wider than the
 * thread's major, or narrower than its sharp crest. Null for none, and for a thread only the model
 * draws: the Engine sends no such thread it would refuse.
 */
const holeFitTip = (view: ThreadView): string | null => {
  const threading = view.stated
  if (!threading) {
    return null
  }
  const label = catalogThread(threading.name)?.label ?? threading.name
  const fit = holeFitOf(view.holeDiameter, threading.dimensions)
  return fit === 'tooWide'
    ? `Hole is wider than ${label}`
    : fit === 'tooNarrow'
      ? `Hole is too small for ${label}`
      : null
}

/** A thread's warning on a row: a hole drawn too wide or too small for it, or set on an earlier analysis. */
export const ThreadWarning: FC<{ view: ThreadView }> = ({ view }) => {
  const tip = view.stale
    ? 'Threads were set on an earlier analysis: set them again'
    : holeFitTip(view)
  return tip ? (
    <Tooltip tip={tip}>
      <span className="flex shrink-0 cursor-default text-warning-darken dark:text-warning">
        <WarningIcon weight="fill" className="size-3.5" aria-label={tip} />
      </span>
    </Tooltip>
  ) : null
}
