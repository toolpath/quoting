import { CubeIcon } from '@phosphor-icons/react'
import { Button, cn, Tooltip } from '@toolpath/ui'
import { useState, type FC, type KeyboardEvent, type ReactNode } from 'react'
import type { ArtifactState } from '@toolpath/quoting'
import {
  type DraftSetup,
  type PlanDetailsResults,
  type PlanSetupView,
  type ResultsFeatureRow,
  type ResultsSetupView,
  type ResultsTreeView,
  type UnmachinedMark,
  holeRows,
} from '@toolpath/plan'
import { allViews } from '@toolpath/plan/parts'
import { workholdingLabel } from '../profiles/workholding'
import { countedName } from '../common/hole-names'
import { DfmBadge } from '../estimate/dfm/dfm-badge'
import type { DfmReason } from '../estimate/dfm/dfm-explain'
import { FeatureIcon } from './feature-icons'
import {
  CaretButton,
  cssColor,
  focusPressedRow,
  LEVEL_ICONS,
  NESTED,
  PART_TRAY,
  PartGroupBlock,
  ROW,
  ROW_ACTIVE,
  ROW_IDLE,
  stepToRow,
  type PartGroupView,
  type PartTray,
  Summary,
  useUnfoldForList,
} from './plan-tree'
import { PROCESS_WORDS, REASON_TITLE } from './plan-words'
import { plural } from './region-session'
import { DocsLink } from '../docs/docs-link'
import { ORDER, type SlotItem } from '../common/message-slot'
import { RuleMark } from '../common/rule-mark'
import { TRY_AGAIN_TIP } from '../quotes/part-state-view'
import { NOT_MACHINED_COLOR } from '@toolpath/rules'

/** The row the pointer is on: a setup's, by the place of Toolpath's setup, or a frame's, by its id. */
export type HoveredResultsRow = { kind: 'setup'; idx: number } | { kind: 'frame'; id: string }

/**
 * Toolpath's plan as a tree, read-only, laid out as the constraints tree is: the part, its own
 * lists on their tray, then its setups and a 3+2 setup's frames — each with the features its
 * setup machines in it, each with its tool and a red mark where no pass cuts it or finishes it
 * (MP-22) — each setup Toolpath added placed after them. A 3 axis setup lists its one frame's
 * features itself. A setup or frame
 * Toolpath planned nothing from is marked left out.
 * Opening a row (its name, Enter on it, or ↑ and ↓ arriving at it) opens its setup, which the
 * rest of the page follows. A feature row, pressed, selects its setup and the feature
 * (`onFeature`), which the Feature section shows, the keys staying on the row; a row offers no Pin.
 */
export const ResultsTree: FC<{
  partName: string
  /** Marks after the part's name: in an assembly's tree, its count and pipeline. */
  partNote?: ReactNode | undefined
  /** The part's own lists, first under it and set apart from the setups. */
  groups?: ReadonlyArray<PartGroupView> | undefined
  tray?: PartTray | undefined
  /** The tree, and how each planned setup held the part and on what machine, by its place. */
  results: Pick<PlanDetailsResults, 'tree'> & {
    setups: ReadonlyArray<Pick<ResultsSetupView, 'workholding' | 'machineName'>>
  }
  /** The open setup's `idx`, or null: the part active. */
  openSetup: number | null
  onOpenSetup: (idx: number | null) => void
  /** A row's colour: a 3+2 setup's, for it and each of its frames, else its direction's. */
  colorOf: (view: PlanSetupView) => number | null
  /** A feature row pressed: its setup and the feature are selected. */
  onFeature?: ((idx: number, tag: string) => void) | undefined
  /** The feature selected, by tag in any case: its row reads pressed. */
  selectedTag?: string | null | undefined
  /**
   * Features a Show lit together — a checklist line's, a tool's flag's — by tag in any case: their
   * rows read pressed too, and the folders holding them open, though folded by hand.
   */
  shownTags?: ReadonlyArray<string> | null | undefined
  /** Why a feature is DFM-flagged, by its tag: a badge on its row. */
  dfmReasonsOf?: (tag: string) => ReadonlyArray<DfmReason> | undefined
  /** The setup or frame whose row the pointer is on, or null as it leaves: its arrow bounces. */
  onHoverRow?: ((row: HoveredResultsRow | null) => void) | undefined
  /**
   * The part is the one active: its open setup and selection read as such. Another part of an
   * assembly keeps its own, shown plain until it is active again.
   */
  current?: boolean | undefined
  /** The setups the plan is of, as saved: their machines. */
  setups?: ReadonlyArray<DraftSetup> | undefined
  /** A machine's name, by its id; null for one the workspace no longer has. */
  machineName?: ((machineProfileId: string) => string | null) | undefined
  /** The setup or frame row last pressed, by id, where the page keeps it; else the tree does. */
  pressed?: string | null | undefined
  onPress?: ((id: string) => void) | undefined
}> = ({
  partName,
  partNote,
  groups = [],
  tray = {},
  results,
  openSetup,
  onOpenSetup,
  colorOf,
  onFeature,
  selectedTag = null,
  shownTags = null,
  dfmReasonsOf,
  onHoverRow,
  current = true,
  setups = [],
  machineName,
  pressed: pressedHere,
  onPress,
}) => {
  // A frame and the folders following it share its setup: the one pressed is the one active, and
  // with none of them pressed — the setup opened from elsewhere — its frames are.
  const [pressedOwn, setPressedOwn] = useState<string | null>(null)
  const pressed = pressedHere === undefined ? pressedOwn : pressedHere
  const setPressed = onPress ?? setPressedOwn
  const shownTree = results.tree
  const ofOpen = allViews(shownTree).filter(
    (group) => group.idx !== null && group.idx === openSetup,
  )
  // With none pressed, the rows that list features: a 3 axis setup, or a 3+2 setup's frames.
  const active = new Set(
    (ofOpen.some((group) => group.id === pressed)
      ? ofOpen.filter((group) => group.id === pressed)
      : ofOpen.filter((group) => group.frames.length === 0)
    ).map((group) => group.id),
  )
  const holdsActive = (group: ResultsTreeView): boolean =>
    active.has(group.id) || group.frames.some(holdsActive)
  const shown = new Set((current ? (shownTags ?? []) : []).map((tag) => tag.toLowerCase()))
  const holdsShown = (group: ResultsTreeView): boolean =>
    group.rows.some((row) => shown.has(row.tag.toLowerCase())) || group.frames.some(holdsShown)
  // Folders start folded and open themselves, and those they are in, for the one being looked at,
  // unless folded by hand.
  const [folded, setFolded] = useState<ReadonlyMap<string, boolean>>(new Map())
  useUnfoldForList(groups, 'part', setFolded)
  // A setup holding frames starts open, as one is looked at or holds what is shown.
  const unfolded = new Set(
    allViews(shownTree)
      .filter((group) => group.frames.length > 0 || holdsActive(group) || holdsShown(group))
      .map((group) => `setup:${group.id}`),
  )
  // A Show unfolds what it lights, a folder folded by hand among them: each Show (a new
  // `shownTags`) again. Unfolded while rendering, as the Show, the tree or `current` changes.
  const [showFor, setShowFor] = useState<{
    shownTags: typeof shownTags
    current: boolean
    tree: typeof results.tree
  } | null>(null)
  if (
    showFor?.shownTags !== shownTags ||
    showFor.current !== current ||
    showFor.tree !== results.tree
  ) {
    setShowFor({ shownTags, current, tree: results.tree })
    if (current && shownTags && shownTags.length > 0) {
      const keys = new Set(shownTags.map((tag) => tag.toLowerCase()))
      const holds = (group: ResultsTreeView): boolean =>
        group.rows.some((row) => keys.has(row.tag.toLowerCase())) || group.frames.some(holds)
      const opened = allViews(shownTree)
        .filter(holds)
        .map((group) => `setup:${group.id}`)
      if (opened.some((key) => folded.has(key))) {
        setFolded(new Map([...folded].filter(([key]) => !opened.includes(key))))
      }
    }
  }
  const isOpen = (key: string) => folded.get(key) ?? (key === 'part' || unfolded.has(key))
  const toggle = (key: string) => setFolded((was) => new Map(was).set(key, !isOpen(key)))
  const partActive = current && openSetup === null
  const tree: ResultsRows = {
    isOpen,
    toggle,
    active: current ? active : new Set<string>(),
    onOpen: (group, idx) => {
      setPressed(group.id)
      onOpenSetup(idx)
    },
    colorOf,
    onFeature: onFeature
      ? (group, idx, tag) => {
          setPressed(group.id)
          onFeature(idx, tag)
        }
      : undefined,
    selectedTag: current ? selectedTag : null,
    shown,
    dfmReasonsOf,
    onHoverRow,
    workholdingOf: (idx) => results.setups[idx]?.workholding,
  }
  /**
   * A setup's machine, by name: a saved setup's own, else the one Toolpath planned it on, where the
   * plan says.
   */
  const machineOf = (group: ResultsTreeView): string | undefined => {
    const own = setups.find((setup) => setup.id === group.id)
    const named =
      own === undefined || own.machineProfileId === ''
        ? null
        : (machineName?.(own.machineProfileId) ?? null)
    const planned = own
      ? named
      : group.idx === null
        ? undefined
        : results.setups[group.idx]?.machineName
    return planned === undefined
      ? undefined
      : planned === null || planned === ''
        ? 'No machine'
        : planned
  }

  /**
   * ↑ and ↓ between the rows, Home and End to the ends, each row arrived at pressed as a click
   * presses it: a feature's selected, a setup's opened. Enter is a row's own click.
   */
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) {
      return
    }
    const rows = [...event.currentTarget.querySelectorAll<HTMLElement>('[data-tree-row]')]
    const at = rows.findIndex((row) => row === document.activeElement)
    if (at < 0) {
      return
    }
    event.preventDefault()
    stepToRow(rows, at, event.key)
  }

  return (
    // The rows' keys and the pointer leaving the tree, caught round the list, which keeps its role.
    <div
      role="presentation"
      onKeyDown={onKeyDown}
      onClick={focusPressedRow}
      // Out of the tree, no setup is pointed at — even one whose row went while the pointer was on it.
      onPointerLeave={() => onHoverRow?.(null)}
    >
      <ul data-results-tree className="flex flex-col gap-0.5">
        <li>
          <div className={cn(ROW, partActive ? ROW_ACTIVE : ROW_IDLE)}>
            <CaretButton open={isOpen('part')} label={partName} onToggle={() => toggle('part')} />
            <CubeIcon
              weight="duotone"
              className="size-4 shrink-0 text-gray dark:text-zinc-300"
              aria-hidden
            />
            <button
              type="button"
              data-tree-row
              onClick={() => onOpenSetup(null)}
              aria-pressed={partActive}
              className="min-w-0 flex-1 truncate rounded text-left text-sm font-semibold text-gray-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info/75 dark:text-zinc-100"
            >
              {partName}
            </button>
            {partNote}
          </div>
          {/* The part folded folds all under it: its own lists with its setups. */}
          {isOpen('part') ? (
            <ul className={NESTED}>
              {groups.length > 0 ? (
                <li>
                  <ul className={PART_TRAY}>
                    {groups.map((group) => (
                      <PartGroupBlock
                        key={group.kind}
                        group={group}
                        tray={tray}
                        open={isOpen(`group:${group.kind}`)}
                        onToggle={() => toggle(`group:${group.kind}`)}
                      />
                    ))}
                  </ul>
                </li>
              ) : null}
              {shownTree.map((group) => (
                <GroupBlock key={group.id} group={group} tree={tree} machine={machineOf(group)} />
              ))}
            </ul>
          ) : null}
        </li>
      </ul>
    </div>
  )
}

/** What every folder of the tree reads and does. */
interface ResultsRows {
  isOpen: (key: string) => boolean
  toggle: (key: string) => void
  /** The folders that read active, by id. */
  active: ReadonlySet<string>
  onOpen: (group: ResultsTreeView, idx: number) => void
  colorOf: (view: PlanSetupView) => number | null
  onFeature?: ((group: ResultsTreeView, idx: number, tag: string) => void) | undefined
  selectedTag: string | null
  /** Features a Show lit, by lower-case tag. */
  shown: ReadonlySet<string>
  dfmReasonsOf?: ((tag: string) => ReadonlyArray<DfmReason> | undefined) | undefined
  onHoverRow?: ((row: HoveredResultsRow | null) => void) | undefined
  workholdingOf: (idx: number) => ResultsSetupView['workholding']
}

/**
 * A setup — of the plan's, or one Toolpath added — or a frame: its row, and — open — its frames,
 * else the features its setup machines in it. A setup with frames lists its features in them
 * only, though its row counts them all. One Toolpath left out reads so, and holds only its frames.
 */
const GroupBlock: FC<{
  group: ResultsTreeView
  tree: ResultsRows
  /** A setup's machine, by name, where it is known: its summary leads with it. */
  machine?: string | undefined
}> = ({ group, tree, machine }) => {
  const key = `setup:${group.id}`
  const open = tree.isOpen(key)
  const inside = open
    ? group.frames.map((child) => <GroupBlock key={child.id} group={child} tree={tree} />)
    : []
  const { idx } = group
  const Glyph = LEVEL_ICONS[group.parentId ? 'frame' : 'setup']
  if (idx === null) {
    return (
      <li data-left-out={group.id}>
        <div className={cn(ROW, ROW_IDLE, 'text-gray-300 dark:text-zinc-500')}>
          {group.frames.length > 0 ? (
            <CaretButton open={open} label={group.name} onToggle={() => tree.toggle(key)} />
          ) : (
            <span className="size-4 shrink-0" aria-hidden />
          )}
          <Glyph className="size-4 shrink-0" aria-hidden />
          <span className="min-w-0 flex-1 truncate text-sm">{group.name}</span>
          <Tooltip tip="Nothing to machine from here: Toolpath left it out of its plan.">
            <span className="shrink-0 rounded bg-gray-50 px-1 text-2xs font-semibold dark:bg-zinc-800">
              left out
            </span>
          </Tooltip>
        </div>
        {inside.length > 0 ? <ul className={NESTED}>{inside}</ul> : null}
      </li>
    )
  }
  const active = tree.active.has(group.id)
  const color = tree.colorOf(group)
  const notMachined = group.rows.filter((row) => row.mark === 'notMachined').length
  const notFinished = group.rows.filter((row) => row.mark === 'notFinished').length
  const uncut = notMachined + notFinished
  // A 3+2 setup's features are listed in its frames.
  const listed = group.frames.length > 0 ? [] : group.rows
  const holding = group.parentId ? undefined : tree.workholdingOf(idx)
  /** As the plan tree summarises a row: a setup's machine, hold and way, a frame's features. */
  const summary = group.parentId
    ? plural(group.rows.length, 'feature')
    : [
        machine,
        holding ? workholdingLabel(holding) : null,
        group.frames.length > 0 || group.orientations.length > 1
          ? PROCESS_WORDS[group.process]
          : null,
      ]
        .filter(Boolean)
        .join(' · ')
  return (
    <li data-setup-row={group.id}>
      <div
        className={cn(ROW, active ? ROW_ACTIVE : ROW_IDLE)}
        onPointerEnter={() =>
          tree.onHoverRow?.(
            group.parentId ? { kind: 'frame', id: group.id } : { kind: 'setup', idx },
          )
        }
        onPointerLeave={() => tree.onHoverRow?.(null)}
      >
        <CaretButton open={open} label={group.name} onToggle={() => tree.toggle(key)} />
        <Glyph
          className="size-4 shrink-0"
          style={color !== null ? { color: cssColor(color) } : undefined}
          aria-hidden
        />
        <button
          type="button"
          data-tree-row
          onClick={() => tree.onOpen(group, idx)}
          aria-pressed={active}
          className={cn(
            'min-w-0 flex-1 truncate rounded text-left text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info/75',
            active ? 'text-gray-600 dark:text-zinc-50' : 'text-gray dark:text-zinc-200',
          )}
        >
          {group.name}
        </button>
        {group.added ? (
          <Tooltip tip="Added by Toolpath after your setups">
            <span
              data-added-folder
              className="shrink-0 whitespace-nowrap rounded bg-info/10 px-1 text-2xs font-semibold text-info"
            >
              added
            </span>
          </Tooltip>
        ) : null}
        {summary ? <Summary text={summary} /> : null}
        {uncut > 0 ? (
          <Tooltip
            tip={`${uncut} feature${uncut === 1 ? '' : 's'} not machined or not finished here`}
          >
            <RuleMark
              color={NOT_MACHINED_COLOR}
              className="size-3.5"
              aria-label={`${notMachined} not machined, ${notFinished} not finished`}
            />
          </Tooltip>
        ) : null}
      </div>
      {open ? (
        <ul className={NESTED}>
          {group.rows.length === 0 && group.frames.length === 0 ? (
            <li className="px-2 py-1.5 text-xs text-gray-300 dark:text-zinc-500">
              Nothing planned here.
            </li>
          ) : null}
          {/* Identical holes cut alike — one tool, one mark — are one row, named for the group. */}
          {holeRows(listed, (row) => `${row.tool ?? ''}|${String(row.mark)}`).map(
            ({ row, tags }) => (
              <FeatureRow
                key={row.tag}
                row={{ ...row, label: countedName(row.label, tags.length, true) }}
                selected={tags.some(
                  (tag) =>
                    tree.shown.has(tag.toLowerCase()) ||
                    (tree.selectedTag !== null &&
                      tree.selectedTag.toLowerCase() === tag.toLowerCase()),
                )}
                onPress={tree.onFeature ? () => tree.onFeature?.(group, idx, row.tag) : undefined}
                dfmReasons={tree.dfmReasonsOf?.(row.tag)}
              />
            ),
          )}
          {inside}
        </ul>
      ) : null}
    </li>
  )
}

/** What a row's red mark says. */
const markTip = (mark: Exclude<UnmachinedMark, false>): string =>
  mark === 'notFinished' ? `${REASON_TITLE.notFinished} here` : `${REASON_TITLE.planned} here`

/**
 * A setup's row: a feature it takes, with its tool, and its mark if it is left short. Pressed, it
 * is selected; the one selected reads pressed, as the constraints tree's rows do.
 */
const FeatureRow: FC<{
  row: ResultsFeatureRow
  selected: boolean
  onPress?: (() => void) | undefined
  dfmReasons?: ReadonlyArray<DfmReason> | undefined
}> = ({ row, selected, onPress, dfmReasons }) => (
  <li
    className={cn(
      'group flex select-none items-center gap-1.5 rounded px-1.5 py-1',
      selected ? 'bg-info/10' : 'hover:bg-gray-50 dark:hover:bg-zinc-800/60',
    )}
  >
    <FeatureIcon type={row.type} className="size-3.5 text-gray-300 dark:text-zinc-400" />
    <button
      type="button"
      data-tree-row
      aria-label={row.label}
      aria-pressed={selected}
      onClick={onPress}
      className="flex min-w-0 flex-1 flex-col rounded text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info/75"
    >
      {/* What nothing machines reads in red, as the DFM view paints it. */}
      <span
        className={cn(
          'truncate text-sm',
          row.mark === false ? 'text-gray dark:text-zinc-200' : 'text-not-machined',
        )}
      >
        {row.label}
      </span>
      {row.tool ? (
        <span className="truncate text-2xs text-gray-300 dark:text-zinc-500">{row.tool}</span>
      ) : null}
    </button>
    <DfmBadge reasons={dfmReasons} />
    {row.mark !== false ? (
      <Tooltip tip={markTip(row.mark)}>
        <RuleMark
          color={NOT_MACHINED_COLOR}
          className="size-3.5"
          aria-label={row.mark === 'notFinished' ? 'Not finished' : 'Not machined'}
        />
      </Tooltip>
    ) : null}
  </li>
)

/**
 * What the Plan page's messages say of the plan of the constraints as they stand, in Review Plan:
 * failed, why — the statements it refused, each a clause — with Try again; not asked for, Request
 * plan. Nothing while Toolpath plans, the tree's loader being the wait, nor for constraints applied
 * while it finishes a run of earlier ones: those are asked for as that run lands. Results of an
 * earlier version of the constraints say so.
 */
export const resultsBanner = ({
  plan,
  changed,
  refusal,
  waiting,
  onRetry,
  onRequest,
}: {
  plan: ArtifactState
  /** The results shown are of an earlier version of the constraints. */
  changed: boolean
  /** The statements Toolpath refused, one per clause, as the person said them; null for another failure. */
  refusal: ReadonlyArray<ReactNode> | null
  /** Toolpath is at work on the part: the plan of these constraints is asked for once it lands. */
  waiting: boolean
  /**
   * Absent where the plan can't be asked for: a closed revision, Toolpath at work on it, or a failure
   * no run gets past (`isPermanentPlanFailure`).
   */
  onRetry?: (() => void) | undefined
  onRequest?: (() => void) | undefined
}): Array<SlotItem> => [
  ...(plan === 'failed' ? [refusalItem(refusal, onRetry)] : []),
  ...(plan === 'not-requested' && !waiting
    ? [
        {
          id: 'plan-not-requested',
          variant: 'info' as const,
          order: ORDER.other,
          text: 'Not planned for these constraints yet.',
          action: onRequest ? (
            <Button variant="secondary" size="sm" onClick={onRequest}>
              Request plan
            </Button>
          ) : undefined,
        },
      ]
    : []),
  ...(changed
    ? [
        {
          id: 'plan-changed',
          variant: 'info' as const,
          order: ORDER.stale,
          text: 'From an earlier version of your constraints.',
        },
      ]
    : []),
]

/**
 * Why Toolpath refused the plan — the statements it refused, each a clause, or that it could not
 * plan the part — with Try again: among the Plan page's messages in Review Plan, and in Plan Part,
 * where the constraints it refused are put right, each marked on its row (D-26).
 */
export const refusalItem = (
  /** The statements Toolpath refused, one per clause, as the person said them; null for another failure. */
  refusal: ReadonlyArray<ReactNode> | null,
  /**
   * Absent where the plan can't be asked for: a closed revision, Toolpath at work on it, or a failure
   * no run gets past (`isPermanentPlanFailure`).
   */
  onRetry?: () => void,
): SlotItem => ({
  id: 'plan-refused',
  variant: 'warning',
  order: ORDER.other,
  title: refusal ? 'Toolpath could not plan the part this way:' : undefined,
  text: refusal ? (
    <>
      <ul className="mt-1 list-disc space-y-0.5 pl-4">
        {refusal.map((clause, index) => (
          <li key={index}>{clause}</li>
        ))}
      </ul>
      <DocsLink place="troubleshooting#plan-refused" />
    </>
  ) : (
    <>
      Toolpath could not plan the part. <DocsLink place="troubleshooting#plan-refused" />
    </>
  ),
  action: onRetry ? (
    <Tooltip tip={TRY_AGAIN_TIP}>
      <Button variant="secondary" size="sm" onClick={onRetry}>
        Try again
      </Button>
    </Tooltip>
  ) : undefined,
})
