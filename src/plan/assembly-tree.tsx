import {
  CheckCircleIcon,
  CircleNotchIcon,
  CubeIcon,
  StackIcon,
  WarningIcon,
} from '@phosphor-icons/react'
import { Button, Checkbox, cn, Tooltip } from '@toolpath/ui'
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FC,
  type ReactNode,
  type RefCallback,
} from 'react'
import { DndContext } from '@dnd-kit/core'
import { partMade, partMarked, planDetailOf, type PartStage } from '@toolpath/quoting'
import type { PartSummary } from '../api'
import { Loading } from '../common/loading'
import { PlanChangedDot } from '../common/plan-changed-dot'
import { ResizablePanel } from '../common/resizable-panel'
import { NO_PART_MARKED, NOT_QUOTED_TIP, viewOf } from '../quotes/part-state-view'
import { countLabel } from '../viewer/assembly-items'
import { GLASS } from './folder-details'
import { useDraftStore, useHostsHeld } from './part-drafts'
import { hasPlanEdits } from './plan-edits-storage'
import { LOCKED, NESTED, ROW, ROW_ACTIVE, ROW_IDLE, Summary } from './plan-tree'
import {
  bodiesNotQuoted,
  MARK_IN_PLAN,
  NOT_MADE_AT_TOOLPATH,
  refusalFor,
  shapeOfPart,
  useShapeMarks,
  type BodyNotQuoted,
  type MarkRefusal,
  type MarkTarget,
} from './shape-marks'
import {
  BodyGrip,
  CarriedBodyGhost,
  PartPlace,
  useStockBodyDrag,
  type StockBodyDrag,
} from './stock-body-drag'
import type { TreeMarking } from './tree-slots'
import { useAskUnsend } from './update-plan'
import { useAssemblyBodies } from './use-assembly-bodies'

/*
  A split assembly's tree, the Plan page's left column in both its modes: the assembly at the root,
  then a row per part marked (copies never listed apart), each with its count and where Toolpath is
  with it, and the file's bodies not quoted, each marked a part from here. In part mode the part
  open is its own tree — the page's folders or setups — in its place.
*/

/** Where Toolpath is with a part, as its row in the tree shows it; null for nothing to show. */
export interface PartPipeline {
  mark: 'waiting' | 'warning' | 'changed' | 'ready' | 'unmade'
  label: string
  /** Said on hover, where the label does not say it all. */
  tip: string | null
}

/**
 * A part's pipeline on the Plan page (`planDetailOf`), in the words its status says elsewhere
 * (`viewOf`): a part not marked is not quoted, and a part counted 0 not made; nothing is sent for
 * either.
 */
export const pipelineOf = (part: PartSummary): PartPipeline | null => {
  if (!partMarked(part)) {
    return { mark: 'unmade', label: 'not quoted', tip: NOT_QUOTED_TIP }
  }
  if (!partMade(part)) {
    return { mark: 'unmade', label: 'not made', tip: 'Counted 0: not made, priced or planned' }
  }
  const { status } = viewOf(part.state, part.planned)
  switch (planDetailOf(part)) {
    case 'reading':
    case 'calculating':
      return { mark: 'waiting', label: status.label ?? 'Working…', tip: status.tip }
    case 'failed':
      return { mark: 'warning', label: status.label ?? 'Failed', tip: status.tip }
    case 'changed':
      return { mark: 'changed', label: 'Not planned as it stands', tip: null }
    case 'ready':
      return { mark: 'ready', label: 'Planned', tip: null }
    case null:
      return null
  }
}

const MARK = 'size-3.5 shrink-0'

/** A part's count and pipeline, at the end of its row: ×N for copies, then its mark. */
export const PartMarks: FC<{ part: PartSummary }> = ({ part }) => {
  const count = countLabel(part.count)
  const pipeline = pipelineOf(part)
  const mark = pipeline ? <PipelineMark pipeline={pipeline} /> : null
  return (
    <>
      {count ? (
        <span
          aria-label={`${part.count} in the assembly`}
          className="shrink-0 rounded bg-gray-50 px-1 text-2xs font-semibold tabular-nums text-gray dark:bg-zinc-800 dark:text-zinc-200"
        >
          {count}
        </span>
      ) : null}
      {mark && pipeline?.tip ? <Tooltip tip={pipeline.tip}>{mark}</Tooltip> : mark}
    </>
  )
}

const PipelineMark: FC<{ pipeline: PartPipeline }> = ({ pipeline: { mark, label } }) => {
  if (mark === 'unmade') {
    return <span className="shrink-0 text-2xs text-gray-300 dark:text-zinc-500">{label}</span>
  }
  if (mark === 'changed') {
    return <PlanChangedDot className={MARK} label={label} />
  }
  return (
    <span role="img" aria-label={label} className="inline-flex shrink-0">
      {mark === 'waiting' ? (
        <CircleNotchIcon
          weight="bold"
          className={cn(MARK, 'animate-spin text-gray-300 dark:text-zinc-400')}
          aria-hidden
        />
      ) : mark === 'warning' ? (
        <WarningIcon weight="fill" className={cn(MARK, 'text-warning-darken')} aria-hidden />
      ) : (
        <CheckCircleIcon weight="fill" className={cn(MARK, 'text-success')} aria-hidden />
      )}
    </span>
  )
}

/** Said of a part with plan edits held, not yet applied. */
export const EDITS_HELD = 'Changes not applied'

/**
 * Which of `parts` hold plan edits not yet applied — a stock body among them — kept in the browser
 * (`hasPlanEdits`). Read once the page has drawn, so a part just left — whose page writes its edits as it goes — counts, and
 * again whenever the parts are read again (an Apply lets them go).
 */
export const useKeptEdits = (
  parts: ReadonlyArray<Pick<PartSummary, 'id'>>,
): ReadonlySet<string> => {
  const [kept, setKept] = useState('')
  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- reads browser storage once drawn: a part just left writes its edits as it unmounts, after any render could read them
    setKept(
      parts
        .filter((part) => hasPlanEdits(part.id))
        .map((part) => part.id)
        .join('\n'),
    )
  }, [parts])
  return useMemo(() => new Set(kept ? kept.split('\n') : []), [kept])
}

const NO_PARTS: ReadonlyArray<Pick<PartSummary, 'id'>> = []

/**
 * Which of `parts` hold plan edits not yet applied: as their drafts have them, where the assembly's
 * drafts are kept live (`PlanShell`'s hosts, `useHostsHeld`); else as kept in the browser.
 */
export const useHeldEdits = (
  parts: ReadonlyArray<Pick<PartSummary, 'id'>>,
): ReadonlySet<string> => {
  const store = useDraftStore()
  const kept = useKeptEdits(store ? NO_PARTS : parts)
  const live = useHostsHeld(store, parts)
  return store ? live : kept
}

const NAME =
  'min-w-0 flex-1 truncate rounded text-left text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info/75'

/** The marks after a part's name in the assembly's tree: edits held, an Apply refused, its count and pipeline. */
export const PartRowMarks: FC<{
  part: PartSummary
  /** It holds plan edits not yet applied. */
  held?: boolean | undefined
  /** Why an Apply was refused for it, if one was. */
  refused?: string | null | undefined
}> = ({ part, held = false, refused = null }) => (
  <>
    {held ? <PlanChangedDot className={MARK} label={EDITS_HELD} /> : null}
    {refused ? (
      <Tooltip tip={refused}>
        <span role="img" aria-label={refused} className="inline-flex shrink-0">
          <WarningIcon weight="fill" className={cn(MARK, 'text-warning-darken')} aria-hidden />
        </span>
      </Tooltip>
    ) : null}
    <PartMarks part={part} />
  </>
)

/** A part's row in the assembly's tree, where its own tree is not drawn: its name and marks. */
export const PartRow: FC<{
  part: PartSummary
  selected: boolean
  onOpen: () => void
  held?: boolean | undefined
  refused?: string | null | undefined
}> = ({ part, selected, onOpen, held, refused }) => (
  <div className={cn(ROW, selected ? ROW_ACTIVE : ROW_IDLE)}>
    <CubeIcon
      weight="duotone"
      className={cn(
        'ml-1 size-4 shrink-0 text-gray dark:text-zinc-300',
        !partMade(part) && 'opacity-40',
      )}
      aria-hidden
    />
    <button
      type="button"
      data-tree-row
      onClick={onOpen}
      aria-pressed={selected}
      className={cn(
        NAME,
        partMade(part) ? 'text-gray-600 dark:text-zinc-100' : 'text-gray-300 dark:text-zinc-500',
      )}
    >
      {part.name}
    </button>
    {part.material ? <Summary text={part.material} /> : null}
    <PartRowMarks part={part} held={held} refused={refused} />
  </div>
)

/** Said of a part's checkbox: it is marked, and quoted. */
const MARKED_TIP = 'Marked as a part, and quoted. Clear to leave it a body, not quoted.'

/** Said of a body's checkbox: it is not quoted until marked. */
const UNMARKED_TIP = 'Not quoted. Mark it as a part to plan and price it.'

/**
 * Whether a shape is marked a part, as its row's checkbox: checked for a part, clear for a body not
 * quoted; toggled by a press or the space bar. Disabled, saying why, where marks can't change now.
 * A press or focus on it is no press in its part's subtree (`data-mark-box`): it never makes the
 * part active, nor opens it.
 */
export const MarkBox: FC<{
  /** The shape's name, for the box's accessible name. */
  name: string
  marked: boolean
  lockedTip: string | null
  onChange: (marked: boolean) => void
}> = ({ name, marked, lockedTip, onChange }) => (
  <Tooltip tip={lockedTip ?? (marked ? MARKED_TIP : UNMARKED_TIP)}>
    <span data-mark-box className="inline-flex shrink-0">
      <Checkbox
        name="shape-marked"
        aria-label={`Quote ${name} as a part`}
        checked={marked}
        disabled={lockedTip !== null}
        onChange={(checked) => onChange(checked)}
        size="sm"
      />
    </span>
  </Tooltip>
)

/** A refused mark or drop, under the row it was asked from. */
const RowAlert: FC<{ children: ReactNode }> = ({ children }) => (
  <p role="alert" className="px-2 pb-1 text-xs text-danger">
    {children}
  </p>
)

/** A group's name in the assembly's tree: its parts, or its bodies not quoted. */
const GROUP =
  'px-2 pb-0.5 pt-1.5 text-2xs font-semibold uppercase tracking-wide text-gray-300 dark:text-zinc-500'

/** The assembly's tree's marks: its bodies not quoted and how a shape is marked or unmarked. */
export interface AssemblyMarks {
  /** The file's shapes not quoted (`bodiesNotQuoted`), or null while the file's bodies are read. */
  bodies: ReadonlyArray<BodyNotQuoted> | null
  /** Why the file's bodies could not be read, or null. */
  error: string | null
  /** The shape part `partId` is made of, or null where the bodies don't say. */
  shapeOf: (partId: string) => number | null
  /** Why a mark can't change now, or null. */
  lockedTip: string | null
  refusal: MarkRefusal | null
  change: (target: MarkTarget, marked: boolean) => void
  /**
   * The body picked on the model, by its shape, while its row is lit, and the pick's number: each
   * pick brings its row into view and focuses its checkbox again. Null for none.
   */
  revealed?: { shapeIndex: number; pick: number } | null
}

/**
 * A body not quoted, in the assembly's tree: its name, its copies ×N, and its checkbox, which
 * marks it a part — disabled, saying why, for a shape Toolpath made no part of. Carried by its grip
 * onto a part, as that part's stock, where it can be. Picked on the model (`revealed`), it is
 * brought into view, lit a moment, and its checkbox focused: a pick selects, never marks.
 */
const BodyRow: FC<{
  body: BodyNotQuoted
  marks: AssemblyMarks
  drag: StockBodyDrag | undefined
}> = ({ body, marks, drag }) => {
  const refused = refusalFor(marks.refusal, body.shapeIndex, true)
  const key = `shape:${body.shapeIndex}`
  const pick = marks.revealed?.shapeIndex === body.shapeIndex ? marks.revealed.pick : null
  const place = useRef<HTMLLIElement>(null)
  useEffect(() => {
    if (pick !== null) {
      place.current?.scrollIntoView({ block: 'nearest' })
      place.current?.querySelector<HTMLElement>('[role="checkbox"]')?.focus()
    }
  }, [pick])
  return (
    <li
      ref={place}
      data-body-shape={body.shapeIndex}
      {...(pick !== null ? { 'data-revealed': true } : {})}
      className="group/place relative rounded"
    >
      {drag?.canCarry ? (
        <BodyGrip
          carried={{ key, bodyIndex: body.bodyIndex, label: body.name }}
          lifted={drag.carried?.key === key}
        />
      ) : null}
      <div className={cn(ROW, pick !== null ? ROW_ACTIVE : ROW_IDLE)}>
        <CubeIcon
          weight="duotone"
          className="ml-1 size-4 shrink-0 text-gray-300 dark:text-zinc-500"
          aria-hidden
        />
        <span className={cn(NAME, 'text-gray-300 dark:text-zinc-400')}>{body.name}</span>
        {body.copies > 1 ? (
          <span
            aria-label={`${body.copies} in the file`}
            className="shrink-0 rounded bg-gray-50 px-1 text-2xs font-semibold tabular-nums text-gray-300 dark:bg-zinc-800 dark:text-zinc-400"
          >
            {`×${body.copies}`}
          </span>
        ) : null}
        <MarkBox
          name={body.name}
          marked={false}
          lockedTip={body.made ? marks.lockedTip : NOT_MADE_AT_TOOLPATH}
          onChange={(marked) => marks.change(body.shapeIndex, marked)}
        />
      </div>
      {refused ? <RowAlert>{refused}</RowAlert> : null}
    </li>
  )
}

/**
 * The assembly at the root and its parts beneath, in list order. Pressing the root opens assembly
 * mode; pressing a part opens it (part mode). With `slotOf`, each part's place is left for its page
 * to draw its own subtree into (`TreeSlots`). Else the part open is `children` in its place — its
 * own tree, whose root row is the part — or, without them, a row like the rest, pressed, with
 * `placeholder` beneath it.
 *
 * Only parts marked are listed as parts. With `marks`, the file's bodies not quoted follow them in
 * a group of their own, each with a checkbox to mark it, and Mark all on the root while any can be
 * marked; an assembly with no part marked says so under its name.
 */
export const AssemblyTree: FC<{
  name: string
  parts: ReadonlyArray<PartSummary>
  /** The part open, or null: the assembly selected. */
  selectedPartId: string | null
  /**
   * The assembly row pressed while its part's tree stays drawn: a part alone, whose assembly's
   * Defaults are shown beside it. Default: the assembly is selected where no part is.
   */
  assemblyActive?: boolean
  onOpenAssembly: () => void
  onOpenPart?: (part: PartSummary) => void
  /** The parts holding plan edits not yet applied: each marked. */
  held?: ReadonlySet<string>
  /** The part an Apply was refused for, if any: its row marked with why. */
  refused?: { partId: string; reason: string } | null
  children?: ReactNode
  /** Beneath the part open's row while it has no `children`: its tree's loading or failing. */
  placeholder?: ReactNode
  /** Each part's place, for its page to draw its subtree into: every part's tree shown at once. */
  slotOf?: (partId: string) => RefCallback<HTMLDivElement>
  /** A body dragged onto a part, as its stock: none without. */
  stockDrag?: StockBodyDrag
  /** The file's bodies not quoted, and marking: none without. */
  marks?: AssemblyMarks
}> = ({
  name,
  parts,
  selectedPartId,
  assemblyActive,
  onOpenAssembly,
  onOpenPart,
  held,
  refused,
  children,
  placeholder,
  slotOf,
  stockDrag,
  marks,
}) => {
  const assemblySelected = assemblyActive ?? selectedPartId === null
  const hasChildren = Boolean(children)
  const groupId = useId()
  const marked = parts.filter(partMarked)
  const bodies = marks?.bodies ?? []
  // Grouped only where there are bodies not quoted, or may be: else the parts, as they always were.
  const grouped = marks !== undefined && (bodies.length > 0 || marked.length === 0)
  const allRefused = refusalFor(marks?.refusal ?? null, 'all', true)
  /*
    The body drag's own context, round the parts' places. A part's subtree has its own for its
    folders and pins, nearer, so theirs never register here; and in the shell its subtree is drawn
    in from its page (`TreeSlots`), so its presses never reach a grip here, nor a grip's its folders.
  */
  const partPlaces = marked.map((part) => {
    const selected = part.id === selectedPartId
    const refusedHere = refused?.partId === part.id ? refused.reason : null
    const shape = marks?.shapeOf(part.id) ?? null
    const markRefused = shape === null ? null : refusalFor(marks?.refusal ?? null, shape, false)
    return (
      <li
        key={part.id}
        data-part-id={part.id}
        {...(refusedHere ? { 'data-refused': true } : {})}
        className={cn(refusedHere && 'rounded ring-1 ring-warning-darken')}
      >
        <PartPlace partId={part.id} drag={stockDrag}>
          {slotOf ? (
            <div ref={slotOf(part.id)} className="contents" />
          ) : selected && hasChildren ? (
            children
          ) : (
            <PartRow
              part={part}
              selected={selected}
              onOpen={() => onOpenPart?.(part)}
              held={held?.has(part.id)}
              refused={refusedHere}
            />
          )}
          {selected && !hasChildren && !slotOf ? placeholder : null}
          {markRefused ? <RowAlert>{markRefused}</RowAlert> : null}
        </PartPlace>
      </li>
    )
  })
  return (
    <DndContext {...stockDrag?.context}>
      <ul data-assembly-tree className="flex flex-col gap-0.5">
        <li>
          <div className={cn(ROW, assemblySelected ? ROW_ACTIVE : ROW_IDLE)}>
            <StackIcon
              weight="duotone"
              className="ml-1 size-4 shrink-0 text-gray dark:text-zinc-300"
              aria-hidden
            />
            <button
              type="button"
              data-tree-row
              data-assembly-row
              onClick={onOpenAssembly}
              aria-pressed={assemblySelected}
              className={cn(NAME, 'font-semibold text-gray-600 dark:text-zinc-100')}
            >
              {name}
            </button>
            <Summary text={`${marked.length} ${marked.length === 1 ? 'part' : 'parts'}`} />
            {marks && bodies.some((body) => body.made) ? (
              <Tooltip tip={marks.lockedTip ?? 'Mark every body as a part, to plan and price it'}>
                <Button
                  variant="secondary"
                  size="sm"
                  className="shrink-0"
                  disabled={marks.lockedTip !== null}
                  onClick={() => marks.change('all', true)}
                >
                  Mark all
                </Button>
              </Tooltip>
            ) : null}
          </div>
          {marks && marked.length === 0 ? (
            <p data-no-part-marked className="px-2 pb-1 text-xs text-gray-300 dark:text-zinc-400">
              {NO_PART_MARKED}
            </p>
          ) : null}
          {allRefused ? <RowAlert>{allRefused}</RowAlert> : null}
          {grouped ? (
            <ul className={NESTED}>
              {marked.length > 0 ? (
                <li>
                  <p id={`${groupId}-parts`} className={GROUP}>
                    Parts
                  </p>
                  <ul aria-labelledby={`${groupId}-parts`} className="flex flex-col gap-0.5">
                    {partPlaces}
                  </ul>
                </li>
              ) : null}
              <li>
                <p id={`${groupId}-bodies`} className={GROUP}>
                  Bodies not quoted
                </p>
                {marks.error ? (
                  <RowAlert>{marks.error}</RowAlert>
                ) : marks.bodies === null ? (
                  <Loading className="!py-2" />
                ) : (
                  <ul aria-labelledby={`${groupId}-bodies`} className="flex flex-col gap-0.5">
                    {bodies.map((body) => (
                      <BodyRow key={body.shapeIndex} body={body} marks={marks} drag={stockDrag} />
                    ))}
                  </ul>
                )}
              </li>
            </ul>
          ) : (
            <ul className={NESTED}>{partPlaces}</ul>
          )}
        </li>
      </ul>
      <CarriedBodyGhost drag={stockDrag} />
    </DndContext>
  )
}

/** The Plan page's left column, over the model: what is over the tree, the tree, what is under it. */
export const PlanListPanel: FC<{ head?: ReactNode; foot?: ReactNode; children: ReactNode }> = ({
  head,
  foot,
  children,
}) => (
  <div
    data-panel-room
    className="pointer-events-none absolute bottom-14 left-6 top-24 z-10 flex items-start"
  >
    <ResizablePanel id="plan-list" side="left" defaultWidth={384} minWidth={300} maxWidth={720}>
      <div className={GLASS}>
        {head}
        <div className="min-h-0 flex-1 overflow-y-auto p-2">{children}</div>
        {foot}
      </div>
    </ResizablePanel>
  </div>
)

/** How long a body picked on the model has its row lit. */
const REVEALED_MS = 1500

/** Where a part's place in the tree is: its element, or null as it goes. */
export type OnSlot = (partId: string, element: HTMLElement | null) => void

/**
 * Why marks can't change now, or null: the revision closed, the assembly out of Plan Part, or a
 * mark already on its way.
 */
export const markLockedTip = (locked: boolean, stage: PartStage | undefined, busy: boolean) =>
  locked ? LOCKED : stage !== 'setup' ? MARK_IN_PLAN : busy ? 'Saving…' : null

/**
 * The left column of a split assembly's Plan page, kept by its shell (`PlanShell`) in both modes and
 * across part switches: the assembly's tree, a place in it for each part's subtree (`slotOf`), and
 * a head and foot for the active part's coverage bar and folder buttons. A body is dragged onto a
 * part here, held as its stock (`useStockBodyDrag`), and the file's shapes are marked parts or unmarked
 * (`useShapeMarks`): the parts' pages are handed how (`onMarking`), for their rows' checkboxes and
 * menus.
 */
export const AssemblyTreePanel: FC<{
  name: string
  parts: ReadonlyArray<PartSummary>
  /** The part active, or null: assembly mode. */
  activeId: string | null
  onOpenAssembly: () => void
  refused: { partId: string; reason: string } | null
  onSlot: OnSlot
  onHead: RefCallback<HTMLDivElement>
  onFoot: RefCallback<HTMLDivElement>
  /** How a part's row marks or unmarks its shape: null until the file's bodies are read. */
  onMarking: (marking: TreeMarking | null) => void
  /** The revision is closed: no stock body or mark is changed. */
  locked: boolean
  /** Re-read the quote: a mark moved the parts and their counts. */
  onChanged: () => void
}> = ({
  name,
  parts,
  activeId,
  onOpenAssembly,
  refused,
  onSlot,
  onHead,
  onFoot,
  onMarking,
  locked,
  onChanged,
}) => {
  const askUnsendAbout = useAskUnsend('edit')
  // The approval a mark takes back is the assembly's.
  const askUnsend = () => askUnsendAbout('assembly')
  const stockDrag = useStockBodyDrag({ parts, locked })
  const assemblyId = parts[0]?.assemblyId ?? null
  const { bodies, error, reload } = useAssemblyBodies(assemblyId)
  // A stock body applied moves whose stock each body is, and the counts: the bodies read again.
  const savedStocks = parts.map((part) => `${part.id}:${part.stockBodyIndex ?? ''}`).join('\n')
  const readStocks = useRef(savedStocks)
  useEffect(() => {
    if (readStocks.current !== savedStocks) {
      readStocks.current = savedStocks
      reload()
    }
  }, [savedStocks, reload])
  const { busy, refusal, change } = useShapeMarks({
    assemblyId,
    bodies,
    askUnsend,
    reload,
    onChanged,
  })
  const lockedTip = markLockedTip(locked, parts[0]?.stage, busy)
  const shapeOf = useCallback((partId: string) => shapeOfPart(bodies, partId), [bodies])
  const notQuoted = useMemo(() => (bodies ? bodiesNotQuoted(bodies) : null), [bodies])
  // A body picked on the model: its row lit a moment.
  const [revealed, setRevealed] = useState<{ shapeIndex: number; pick: number } | null>(null)
  const reveal = useCallback(
    (shapeIndex: number) => setRevealed((was) => ({ shapeIndex, pick: (was?.pick ?? 0) + 1 })),
    [],
  )
  useEffect(() => {
    if (revealed) {
      const timer = setTimeout(() => setRevealed(null), REVEALED_MS)
      return () => clearTimeout(timer)
    }
    return undefined
  }, [revealed])
  const marking = useMemo(
    (): TreeMarking | null => (bodies ? { shapeOf, lockedTip, change, reveal } : null),
    [bodies, shapeOf, lockedTip, change, reveal],
  )
  useEffect(() => {
    onMarking(marking)
  }, [onMarking, marking])
  useEffect(() => () => onMarking(null), [onMarking])
  // One ref per part for the panel's life, so a draw hands the tree the same places.
  const refs = useRef(new Map<string, RefCallback<HTMLDivElement>>())
  const slotOf = useCallback(
    (partId: string) => {
      let ref = refs.current.get(partId)
      if (!ref) {
        ref = (element) => onSlot(partId, element)
        refs.current.set(partId, ref)
      }
      return ref
    },
    [onSlot],
  )
  return (
    <PlanListPanel
      head={<div ref={onHead} className="contents" />}
      foot={<div ref={onFoot} className="contents" />}
    >
      <AssemblyTree
        name={name}
        parts={parts}
        selectedPartId={activeId}
        onOpenAssembly={onOpenAssembly}
        refused={refused}
        slotOf={slotOf}
        stockDrag={stockDrag}
        marks={{ bodies: notQuoted, error, shapeOf, lockedTip, refusal, change, revealed }}
      />
    </PlanListPanel>
  )
}
