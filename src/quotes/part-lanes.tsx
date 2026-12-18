import {
  CircleNotchIcon,
  CubeIcon,
  DotsSixVerticalIcon,
  FlagIcon,
  ProhibitIcon,
  WarningIcon,
  XIcon,
} from '@phosphor-icons/react'
import {
  DndContext,
  DragOverlay,
  MouseSensor,
  pointerWithin,
  TouchSensor,
  useDroppable,
  useSensor,
  useSensors,
  type Announcements,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
  type Over,
} from '@dnd-kit/core'
import { SortableContext, useSortable, type SortingStrategy } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { cn, Toast, Tooltip } from '@toolpath/ui'
import { useEffect, useRef, useState, type FC, type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router'
import { retryPart, setAssemblyNoQuote, type PartSummary } from '../api'
import {
  moveFor,
  PART_STAGES,
  partMarked,
  type PartStage,
  type PlanDetail,
  type StageMove,
  planDetailOf,
} from '@toolpath/quoting'
import {
  assemblyItems,
  assemblyMove,
  assemblyMoves,
  assemblyProgress,
  assemblyStanding,
  type AssemblyItem,
  itemCount,
  itemWord,
} from './assembly-rows'
import { useAnnounce } from '../common/announcer'
import { PlanChangedDot } from '../common/plan-changed-dot'
import type { Flash } from '../common/flash-chip'
import { failed, reason } from '../common/toast-message'
import { useStageOptions, type UnsendSubject } from '../plan/update-plan'
import { usePartFlags } from './part-flags'
import { NO_PART_MARKED, NO_PART_MARKED_TIP } from './part-state-view'
import { PartStatusMenu } from './part-status-menu'
import {
  blockedWords,
  moveAssembly,
  movePart,
  PART_STAGE_LABELS,
  PlanNotApplied,
  PlanPageHeld,
} from './quote-status'
import { itemStagePath, partStagePath, quotePath } from './quote-route'
import { withRevision } from './revision-link'
import { useFlash } from './use-flash'

/** What a card on the Plan page's stages says it is waiting on, or needs. */
const PLAN_DETAIL: Record<Exclude<PlanDetail, 'calculating'>, string> = {
  reading: 'Reading the model',
  failed: 'Toolpath could not calculate it',
  changed: 'Plan changed, requires recalculation',
  ready: 'Plan ready',
}

/** A card's words: calculating is planning until the plan lands, then its times. */
const planDetailWords = (detail: PlanDetail, planned: boolean): string =>
  detail !== 'calculating' ? PLAN_DETAIL[detail] : planned ? 'Calculating times' : 'Planning'

/** The stage a lane, or a card in one, stands for: each says so in its drag data. */
const stageOver = (over: Over | null): PartStage | null => {
  const stage: unknown = over?.data.current?.stage
  return PART_STAGES.find((each) => each === stage) ?? null
}

/*
  A lane's cards keep their places while one is carried. Where a part sits in its stage is the
  quote's order, not something a drop chooses, so nothing makes room as if it were.
*/
const inPlace: SortingStrategy = () => null

/** How long a touch is held, or how far a mouse moves, before it is a drag rather than a click. */
const HOLD_MS = 150
const SLOP_PX = 6

/** What a move did, said to the screen reader once it has. */
const announcement = (item: AssemblyItem, to: PartStage): string =>
  `${item.name} moved to ${PART_STAGE_LABELS[to]}.`

/**
 * Where the pointer is as a drag ends: where it went down, and how far it has been carried since.
 * Null where the drag began on something with no position.
 */
const pointerAt = ({
  activatorEvent,
  delta,
}: Pick<DragEndEvent, 'activatorEvent' | 'delta'>): Flash['at'] => {
  const point = pointOf(activatorEvent)
  return point ? { x: point.clientX + delta.x, y: point.clientY + delta.y } : null
}

/** Where an event went down: its first touch, or the mouse; null for a key. */
const pointOf = (event: Event): { clientX: number; clientY: number } | null => {
  // Not every browser has touch events (desktop Safari has no `TouchEvent`).
  if (typeof TouchEvent === 'function' && event instanceof TouchEvent) {
    return event.touches[0] ?? null
  }
  return event instanceof MouseEvent ? event : null
}

/**
 * What a list of things not done says in a toast's description: each with its reason, as many as
 * fit in `max` characters, then how many more.
 */
const listWithin = (entries: ReadonlyArray<string>, max: number): string => {
  let said = ''
  for (const [index, entry] of entries.entries()) {
    const rest = entries.length - index - 1
    const next = said ? `${said}; ${entry}` : entry
    const tail = rest > 0 ? ` and ${rest} more` : ''
    if (next.length + tail.length > max) {
      if (said === '') {
        return `${entry.slice(0, max - 1)}…`
      }
      return `${said} and ${entries.length - index} more`
    }
    said = next
  }
  return said
}

/** Whose approval a move's question is about: a part alone's, or its split assembly's. */
const subjectOf = (item: AssemblyItem): UnsendSubject => (item.single ? 'part' : 'assembly')

/** The parts a lane holds, made ones only: what its label counts. */
const partsIn = (items: ReadonlyArray<AssemblyItem>): number =>
  items.reduce((sum, item) => sum + item.parts.filter((part) => part.count > 0).length, 0)

/**
 * A quote's parts as a pipeline — Plan Part, Review Plan, Estimate, Quote — the stages of its timeline, a
 * card per assembly in each: a part alone ×1 is its part's card, as it always was; a split assembly
 * is one card in its stage, saying how many parts it has and how far they have got, moved as one
 * (`moveForAssembly`). A part is moved by dragging its card to another stage, or from its card's
 * menu, which is the way from the keyboard; both do what `moveFor` says, and a stage that would
 * refuse the card dims while it is carried. A card moves only when somebody moves it — times
 * landing never do — and moving one into Quote adds its estimate to the quote.
 *
 * The timeline draws the stages; this is what each needs to be one — a place to drop a card, the
 * cards in it, and what a drop there would do — plus what floats over them while a card is carried.
 * A card opens its part on the page its stage works on (`tabFor`). Parts left off the quote, or
 * flagged, stay where they are with a mark, and are not moved until that is settled.
 */
export const usePartLanes = ({
  quoteId,
  revisionId,
  revision,
  parts,
  selectedPartId,
  locked,
  onChanged,
}: {
  quoteId: string
  revisionId: string
  revision: number | null
  parts: ReadonlyArray<PartSummary>
  /** The part open on the right, marked as the one being worked on. */
  selectedPartId: string | null
  /** A locked revision's parts are a record: shown, never moved. */
  locked: boolean
  onChanged: () => void
}) => {
  const stageOptions = useStageOptions()
  /** The stage options of whichever of its parts has its Plan page open, else its lead's. */
  const options = (item: AssemblyItem) =>
    item.parts
      .map((part) => stageOptions(part.id, subjectOf(item)))
      .find((found) => found.planPage) ?? stageOptions(item.lead.id, subjectOf(item))
  const items = assemblyItems(parts)
  const toasts = Toast.useToastManager()
  const navigate = useNavigate()
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set())
  const announce = useAnnounce()
  const { chip, say } = useFlash()
  const [reload, setReload] = useState(0)
  const { flags, set: setFlag } = usePartFlags(quoteId, revisionId, reload)

  /**
   * One change to a part: marked busy meanwhile, said if it fails, and the quote read again. Its
   * plan edits refused on the way to Review Plan, the toast offers its Plan page, where they are.
   * Answers with what the change answered, or null where it failed.
   */
  const change = async <T,>(
    item: AssemblyItem,
    what: () => Promise<T>,
    failure: string,
  ): Promise<{ done: T } | null> => {
    setBusy((current) => new Set(current).add(item.id))
    // Held by the open Plan page, nothing was sent: the quote page would show the page afresh on a
    // re-read (`onChanged`), throwing away the very work the move waits for (D-34).
    let pageHeld = false
    try {
      return { done: await what() }
    } catch (err) {
      pageHeld = err instanceof PlanPageHeld
      toasts.add(
        failed(
          failure,
          reason(err, 'Could not save this part.'),
          err instanceof PlanNotApplied
            ? {
                label: 'Open plan',
                onClick: () =>
                  void navigate(withRevision(partStagePath(quoteId, item.lead), revision)),
              }
            : undefined,
        ),
      )
      return null
    } finally {
      setBusy((current) => {
        const next = new Set(current)
        next.delete(item.id)
        return next
      })
      setReload((count) => count + 1)
      if (!pageHeld) {
        onChanged()
      }
    }
  }

  /** The card being carried, and the stage it is over. */
  const [carried, setCarried] = useState<AssemblyItem | null>(null)
  const [over, setOver] = useState<PartStage | null>(null)
  /*
    Parts dropped on a stage, shown there while the move is saved and the quote read again — so a
    card lands where it was dropped rather than going back to wait. A failed move takes it back.
  */
  const [placed, setPlaced] = useState<ReadonlyMap<string, PartStage>>(new Map())
  const settled = useRef(new Set<string>())

  /* Once the quote is read again after a move, the part is wherever it says. */
  useEffect(() => {
    if (settled.current.size === 0) {
      return
    }
    const done = [...settled.current]
    settled.current.clear()
    setPlaced((current) => {
      const next = new Map(current)
      done.forEach((id) => next.delete(id))
      return next
    })
  }, [parts])

  const unplace = (item: AssemblyItem) =>
    setPlaced((current) => {
      const next = new Map(current)
      next.delete(item.id)
      return next
    })

  /** Not moved: what a failed move of the card is called. */
  const notMoved = (item: AssemblyItem) => (item.single ? 'Part not moved' : 'Assembly not moved')

  /**
   * Move a card. An assembly's Apply that went in while another part's state kept it in Plan Part
   * is said, and the card goes back: its edits applied, it has not moved.
   */
  const move = async (item: AssemblyItem, to: PartStage) => {
    const moved = await change(
      item,
      async () => {
        if (!item.single) {
          return moveAssembly(item, to, options(item))
        }
        await movePart(item.lead, to, options(item))
        return null
      },
      notMoved(item),
    )
    const blocked = moved?.done ?? null
    if (blocked) {
      toasts.add(failed(notMoved(item), blockedWords(blocked)))
    }
    if (moved && !blocked) {
      settled.current.add(item.id)
      announce(announcement(item, to))
    } else {
      unplace(item)
    }
  }

  /** What dropping a card on a stage would do — refused, or null for nothing; its own stage is nothing. */
  const actionFor = (item: AssemblyItem, stage: PartStage): StageMove | null =>
    stage === item.lead.stage
      ? null
      : item.single
        ? moveFor(item.lead, stage)
        : assemblyMove(item.parts, stage)
  const welcomes = (item: AssemblyItem, stage: PartStage) => {
    const action = actionFor(item, stage)
    return action !== null && action.kind !== 'refused'
  }

  const drop = (item: AssemblyItem, to: PartStage, at: Flash['at']) => {
    const action = actionFor(item, to)
    if (action?.kind === 'refused') {
      // Nothing to offer about it: said where the card was let go, and gone.
      say(action.reason, at)
      return
    }
    if (!action) {
      return
    }
    setPlaced((current) => new Map(current).set(item.id, to))
    void move(item, to)
  }

  /**
   * The cards Accept all moves on from a stage to the next: those that could be dragged there and
   * would simply go — never one priced without its times, which is a choice to make on its own.
   */
  const acceptable = (stage: PartStage): Array<AssemblyItem> => {
    const to = PART_STAGES[PART_STAGES.indexOf(stage) + 1]
    if (!to) {
      return []
    }
    return inStage(stage).filter((item) => {
      const action = movable(item) ? actionFor(item, to) : null
      return action?.kind === 'move' || action?.kind === 'approve'
    })
  }

  /** Why Accept all leaves a card where it is, in a few words. */
  const whyStays = (item: AssemblyItem, to: PartStage): string => {
    if (flagged(item)) {
      return 'flagged'
    }
    if (busy.has(item.id)) {
      return 'saving'
    }
    const action = actionFor(item, to)
    return action?.kind === 'refused' ? action.reason.replace(/\.$/, '') : 'waiting on times'
  }

  /** Accept all: every card in a stage moved on to the next, one after another, as each would be. */
  const acceptAll = async (stage: PartStage) => {
    const to = PART_STAGES[PART_STAGES.indexOf(stage) + 1]
    const going = acceptable(stage)
    if (!to || going.length === 0) {
      return
    }
    const staying = inStage(stage).filter((item) => !item.lead.noQuote && !going.includes(item))
    // A card is an assembly: said as parts while every one is a part alone ×1.
    const word = itemWord(parts)
    if (staying.length > 0) {
      toasts.add(
        failed(
          staying.length === 1
            ? `${word === 'part' ? 'Part' : 'Item'} not moved`
            : `${itemCount(staying.length, word)} not moved`,
          listWithin(
            staying.map((item) => `${item.name}: ${whyStays(item, to)}`),
            100,
          ),
        ),
      )
    }
    setPlaced((current) => {
      const next = new Map(current)
      going.forEach((item) => next.set(item.id, to))
      return next
    })
    for (const item of going) {
      await move(item, to)
    }
  }

  /*
    A mouse picks a card up once it moves a few pixels; a touch only once it is held, so a swipe
    still scrolls. The card's menu is the way from the keyboard, so there is no keyboard drag.
  */
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: SLOP_PX } }),
    useSensor(TouchSensor, { activationConstraint: { delay: HOLD_MS, tolerance: SLOP_PX } }),
  )

  const named = (id: string | number) => items.find((item) => item.id === id)?.name ?? 'The part'
  const announcements: Announcements = {
    onDragStart: ({ active }) => `Picked up ${named(active.id)}.`,
    onDragOver: ({ active, over: target }) => {
      const stage = stageOver(target)
      return stage
        ? `${named(active.id)} is over ${PART_STAGE_LABELS[stage]}.`
        : `${named(active.id)} is not over a stage.`
    },
    onDragEnd: ({ active, over: target }) => {
      const stage = stageOver(target)
      return stage
        ? `${named(active.id)} was dropped on ${PART_STAGE_LABELS[stage]}.`
        : `${named(active.id)} was put back.`
    },
    onDragCancel: ({ active }) => `${named(active.id)} was put back.`,
  }

  const onDragStart = ({ active }: DragStartEvent) => {
    setCarried(items.find((item) => item.id === active.id) ?? null)
    setOver(null)
  }
  const onDragOver = ({ over: target }: DragOverEvent) => setOver(stageOver(target))
  const onDragEnd = (event: DragEndEvent) => {
    const item = carried
    const to = stageOver(event.over)
    setCarried(null)
    setOver(null)
    if (item && to) {
      drop(item, to, pointerAt(event))
    }
  }
  const onDragCancel = () => {
    setCarried(null)
    setOver(null)
  }

  /** A split assembly is flagged while any of its parts is: settled before it moves. */
  const flagged = (item: AssemblyItem) => item.parts.some((part) => flags.has(part.id))
  const movable = (item: AssemblyItem) =>
    !locked && !item.lead.noQuote && !flagged(item) && !busy.has(item.id)
  /** Where a card is shown: where it was dropped, or the stage it is carried over and welcome in. */
  const shownIn = (item: AssemblyItem): PartStage =>
    carried?.id === item.id && over && welcomes(item, over)
      ? over
      : (placed.get(item.id) ?? item.lead.stage)
  const inStage = (stage: PartStage) => items.filter((item) => shownIn(item) === stage)
  /** While a card is carried: what dropping it on a stage would do — refused, or null for nothing. */
  const actionOn = (stage: PartStage) => (carried ? actionFor(carried, stage) : null)

  /** A stage as a place to drop a card: shaded when the card is over it and welcome, dim when not. */
  const lane = (stage: PartStage, children: ReactNode): ReactNode => {
    const action = actionOn(stage)
    const welcome = action !== null && action.kind !== 'refused'
    const count = partsIn(inStage(stage))
    return (
      <Lane
        stage={stage}
        label={`${PART_STAGE_LABELS[stage]}: ${count} ${count === 1 ? 'part' : 'parts'}`}
        className={`rounded-lg transition-colors ${
          over === stage && welcome ? 'bg-gray-50 dark:bg-zinc-800/60' : ''
        } ${carried && !welcome && over !== stage ? 'opacity-50' : ''}`}
      >
        {children}
      </Lane>
    )
  }

  /** The stage's cards; with none, the room a card would take, outlined while one is carried. */
  const cards = (stage: PartStage): ReactNode => {
    const here = inStage(stage)
    return (
      <SortableContext id={stage} items={here.map((item) => item.id)} strategy={inPlace}>
        {here.length === 0 ? (
          <div
            aria-hidden
            className={cn(
              'mt-1.5 h-8 rounded-md border border-transparent transition-colors',
              carried && 'border-dashed border-gray-200 dark:border-zinc-700',
              carried &&
                over === stage &&
                welcomes(carried, stage) &&
                'border-info dark:border-info',
            )}
          />
        ) : (
          <ul className="mt-1.5 flex flex-col gap-1 pb-1">
            {here.map((item) => {
              const { lead, single } = item
              // Flags and Try again are a part's: a split assembly's are its parts', on their pages.
              const own = single
                ? {
                    onRetry: () =>
                      void change(item, () => retryPart(lead.id), 'Plan not sent again'),
                    onFlag: (raise: boolean) =>
                      void change(
                        item,
                        () => setFlag(lead.id, raise ? '' : null),
                        raise ? 'Part not flagged' : 'Flag not cleared',
                      ),
                  }
                : { moves: assemblyMoves(item.parts) }
              return (
                <li key={item.id}>
                  <PartCard
                    id={item.id}
                    part={single ? lead : assemblyStanding(item)}
                    progress={single ? null : assemblyProgress(item)}
                    stage={stage}
                    href={withRevision(itemStagePath(quoteId, item), revision)}
                    closeHref={withRevision(quotePath(quoteId), revision)}
                    open={item.parts.some((part) => part.id === selectedPartId)}
                    flagged={flagged(item)}
                    busy={busy.has(item.id)}
                    locked={locked}
                    movable={movable(item)}
                    onMove={(to) => void move(item, to)}
                    onNoQuote={(leaveOff) =>
                      void change(
                        item,
                        async () => {
                          await setAssemblyNoQuote(lead.assemblyId, leaveOff)
                          // Left off, its parts have nothing left to come back to a flag for.
                          await Promise.all(
                            item.parts
                              .filter((part) => leaveOff && flags.has(part.id))
                              .map((part) => setFlag(part.id, null)),
                          )
                        },
                        `${single ? 'Part' : 'Assembly'} ${leaveOff ? 'not left off' : 'not put back'}`,
                      )
                    }
                    {...own}
                  />
                </li>
              )
            })}
          </ul>
        )}
      </SortableContext>
    )
  }

  /** The stages as one place to drag in, with the carried card's name floating under the pointer. */
  const board = (children: ReactNode): ReactNode => (
    <DndContext
      sensors={sensors}
      collisionDetection={pointerWithin}
      accessibility={{ announcements }}
      onDragStart={onDragStart}
      onDragOver={onDragOver}
      onDragEnd={onDragEnd}
      onDragCancel={onDragCancel}
    >
      {children}
      {chip}
      <DragOverlay>
        {carried ? (
          <div
            aria-hidden
            className="w-fit max-w-64 cursor-grabbing select-none truncate rounded-md border border-gray-100 bg-white px-2 py-1 text-sm shadow-lg dark:border-zinc-700 dark:bg-zinc-800"
          >
            {carried.name}
          </div>
        ) : null}
      </DragOverlay>
    </DndContext>
  )

  return {
    board,
    lane,
    cards,
    count: (stage: PartStage) => inStage(stage).length,
    /** Where a part stands — its assembly's card: where it was dropped or accepted, while that move is saved. */
    stageOf: (part: PartSummary): PartStage => placed.get(part.assemblyId) ?? part.stage,
    /** Whether Accept all has anything to move on from a stage. */
    canAccept: (stage: PartStage) => !locked && acceptable(stage).length > 0,
    acceptAll: (stage: PartStage) => void acceptAll(stage),
  }
}

/**
 * One part in its stage, as a line of the timeline: its name, a link to it, and a mark for what it is
 * waiting on or needs. The part open on the right — or the one carried — is a chip, its grip to pick
 * it up by and an × to close it; any other shows its grip and menu while pointed at or focused.
 */
const PartCard: FC<{
  /** Its assembly's id, which it is carried by. */
  id: string
  /** The part, or a split assembly as a part (`assemblyStanding`). */
  part: PartSummary
  /** A split assembly's parts and how far they have got (`assemblyProgress`); null for a part. */
  progress: string | null
  href: string
  /** Where closing the open part goes: the quote's parts. */
  closeHref: string
  /** The stage it is shown in, which it says in its drag data. */
  stage: PartStage
  open: boolean
  flagged: boolean
  busy: boolean
  locked: boolean
  /** Whether it can be picked up now. */
  movable: boolean
  moves?: Array<{ to: PartStage; move: StageMove }>
  onMove: (to: PartStage) => void
  onRetry?: () => void
  onFlag?: (raise: boolean) => void
  onNoQuote: (noQuote: boolean) => void
}> = ({
  id,
  part,
  progress,
  href,
  closeHref,
  stage,
  open,
  flagged,
  busy,
  locked,
  movable,
  ...actions
}) => {
  const {
    setNodeRef,
    listeners,
    transform,
    transition,
    isDragging: carried,
  } = useSortable({ id, data: { stage }, disabled: !movable })
  const detail = planDetailOf(part)
  const chip = open || carried
  const reveal = chip
    ? ''
    : 'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 [@media(hover:none)]:opacity-100'
  // Review Plan's page says its wait itself, once: the open part's card adds no second spinner.
  const waitedOnPage =
    open && stage === 'review' && (detail === 'reading' || detail === 'calculating')
  const mark = busy ? (
    <CircleNotchIcon
      weight="bold"
      className="size-3.5 shrink-0 animate-spin text-gray-300 dark:text-zinc-400"
      aria-label="Saving"
    />
  ) : part.noQuote ? (
    <ProhibitIcon
      weight="bold"
      className="size-3.5 shrink-0 text-gray-300 dark:text-zinc-500"
      aria-label="No quote"
    />
  ) : flagged ? (
    <FlagIcon weight="fill" className="size-3.5 shrink-0 text-orange-500" aria-label="Flagged" />
  ) : !partMarked(part) ? (
    // An assembly with no part marked: its bodies to choose from, not its upload's hold.
    <Tooltip tip={NO_PART_MARKED_TIP}>
      <span role="img" aria-label={NO_PART_MARKED} className="flex shrink-0 cursor-default">
        <CubeIcon
          weight="duotone"
          className="size-3.5 text-gray-300 dark:text-zinc-500"
          aria-hidden
        />
      </span>
    </Tooltip>
  ) : waitedOnPage ? null : detail && detail !== 'ready' ? (
    /* Said on hover, and over the mark the pointer is an arrow: it is read, not pressed or carried. */
    <Tooltip tip={planDetailWords(detail, part.planned)}>
      <span
        role="img"
        aria-label={planDetailWords(detail, part.planned)}
        className="flex shrink-0 cursor-default"
      >
        {detail === 'reading' || detail === 'calculating' ? (
          <CircleNotchIcon
            weight="bold"
            className="size-3.5 animate-spin text-gray-300 dark:text-zinc-400"
            aria-hidden
          />
        ) : detail === 'changed' ? (
          <PlanChangedDot className="size-3.5" />
        ) : (
          <WarningIcon weight="fill" className="size-3.5 text-warning-darken" aria-hidden />
        )}
      </span>
    </Tooltip>
  ) : null
  return (
    <div
      ref={setNodeRef}
      data-tour={movable ? 'lane-card' : undefined}
      // Not the sortable's attributes: they would make the card a button around its own link and
      // menu. It is moved from the keyboard by its menu.
      {...(movable ? listeners : {})}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={`group relative flex items-center gap-1 rounded-md px-1 py-0.5 ${
        // The open part's shade is the open Quote heading's, so the timeline marks one thing open.
        chip ? 'bg-gray-50 dark:bg-zinc-800' : 'hover:bg-gray-50 dark:hover:bg-zinc-800/60'
      } ${carried ? 'opacity-60' : ''} ${movable ? 'cursor-grab touch-manipulation' : ''}`}
    >
      <DotsSixVerticalIcon
        weight="bold"
        className={`size-3.5 shrink-0 text-gray-300 dark:text-zinc-500 ${movable ? reveal : 'invisible'}`}
        aria-hidden
      />
      <Link
        to={href}
        // A link is the browser's to drag, which would end this card's drag before it began.
        draggable={false}
        aria-current={open ? 'page' : undefined}
        className={`flex min-w-0 flex-1 items-center gap-1.5 rounded py-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info/75 ${movable ? 'cursor-grab' : ''}`}
      >
        <span
          className={`truncate text-sm ${open ? 'font-medium text-gray-600 dark:text-zinc-100' : 'text-gray dark:text-zinc-300'}`}
        >
          {part.name}
        </span>
        {progress ? (
          <span className="shrink-0 whitespace-nowrap text-xs text-gray-300 dark:text-zinc-400">
            {progress}
          </span>
        ) : null}
        {mark}
      </Link>
      {/* The menu and × are for pressing: a press on them does not pick the card up. */}
      <span
        role="presentation"
        className={`flex items-center ${reveal}`}
        onMouseDown={(event) => event.stopPropagation()}
        onTouchStart={(event) => event.stopPropagation()}
      >
        <PartStatusMenu
          part={part}
          flagged={flagged}
          busy={busy}
          locked={locked}
          variant="icon"
          selected={chip}
          {...actions}
        />
      </span>
      {open ? (
        <Tooltip tip="Close part">
          <Link
            to={closeHref}
            draggable={false}
            onMouseDown={(event) => event.stopPropagation()}
            onTouchStart={(event) => event.stopPropagation()}
            aria-label={`Close ${part.name}`}
            className="flex items-center rounded p-0.5 text-gray-300 hover:bg-gray-200 hover:text-gray focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info/75 dark:text-zinc-400 dark:hover:bg-zinc-700 dark:hover:text-zinc-100"
          >
            <XIcon weight="bold" className="size-3" aria-hidden />
          </Link>
        </Tooltip>
      ) : null}
    </div>
  )
}

/** A stage's lane, as a place a carried card can be dropped. */
const Lane: FC<{ stage: PartStage; label: string; className: string; children: ReactNode }> = ({
  stage,
  label,
  className,
  children,
}) => {
  const { setNodeRef } = useDroppable({ id: `lane:${stage}`, data: { stage } })
  return (
    <section ref={setNodeRef} aria-label={label} className={className}>
      {children}
    </section>
  )
}
