import { CaretDownIcon, CaretRightIcon, DotsSixVerticalIcon, PlusIcon } from '@phosphor-icons/react'
import {
  DndContext,
  DragOverlay,
  MouseSensor,
  pointerWithin,
  TouchSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type Announcements,
  type DragEndEvent,
  type DragMoveEvent,
  type UniqueIdentifier,
} from '@dnd-kit/core'
import {
  Checkbox,
  EditableCell,
  EmptyState,
  IconButton,
  Tooltip,
  cn,
  useEditableGrid,
} from '@toolpath/ui'
import {
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type FC,
  type KeyboardEvent,
  type ReactNode,
} from 'react'
import { useAnnounce } from '../common/announcer'
import { onListKeyDown, SELECTING_ROW } from '../common/list-nav'
import { formatDimensions, type Units } from '@toolpath/quoting/units'
import { ruleName } from '../common/dfm-flags'
import { adjustmentLabel, adjustmentOf, describeTime } from '../common/dfm-time'
import { toolLabel } from './tool-format'
import { useUnits } from '../common/units-context'
import {
  displayUnit,
  money,
  displayValue,
  editValue,
  EDIT_FIELDS,
  FIELDS,
  isCellEditable,
  parseCell,
  patchFieldFor,
  isEditField,
  type EditField,
} from './cell'
import {
  asStockSize,
  MACHINING_KEY,
  MATERIAL_STOCK_KEY,
  MATERIALS_KEY,
  SETUP_CHARGES_KEY,
} from './adapter'
import { checkboxStates, enabledToggleKeys } from './domain'
import { canMoveUnder, isConvertible, isTopLevelGroup, USER_KEY_PREFIX } from './line-patch'
import { RowActionsMenu } from './row-actions-menu'
import { INDENT_PX, landingOf, type Landing } from './row-drop'
import { isCollapsed, rowKeyAction, startsCollapsed } from './row-keys'
import { expandedTo } from './selection'
import type { LinePatch, ResolvedEstimate, ResolvedLine } from './types'
import { InlineNumber } from './program/inline-number'
import { parseToolPrice } from './program/catalog'
import { DfmBadge } from './dfm/dfm-badge'
import { reasonsUnder, rowReasons, type DfmEntry } from './dfm/dfm-explain'

interface Props {
  estimate: ResolvedEstimate
  readOnly: boolean
  /** The rows a person has selected, which is what the model highlights. */
  selected: ReadonlySet<string>
  onSelect: (sourceKeys: ReadonlySet<string>) => void
  /**
   * A row to bring into view — the groups it is folded under opened, and the table scrolled to it
   * — each time a new one is passed. For a selection playback made: a person's own click is on a
   * row they can already see, and asks for neither.
   */
  reveal?: { sourceKey: string } | null
  onPatchLine: (
    sourceKey: string,
    field: keyof LinePatch,
    value: LinePatch[keyof LinePatch],
  ) => void
  /** The same edit on several lines as one change, which is what a setup's checkbox makes. */
  onPatchLines: (
    sourceKeys: ReadonlyArray<string>,
    field: keyof LinePatch,
    value: LinePatch[keyof LinePatch],
  ) => void
  onAddLine: (parentSourceKey: string) => void
  onRemoveUserLine: (id: string) => void
  onDuplicateLine: (sourceKey: string) => void
  onConvertLine: (sourceKey: string) => void
  /** Move a row under another (null for the top level), before a line there or last. */
  onMoveLine: (
    sourceKey: string,
    parentSourceKey: string | null,
    beforeSourceKey: string | null,
  ) => void
  /**
   * What rows are DFM-flagged for, by source key: an operation for its tool and the features it
   * cuts, a setup for what it leaves unmachined. A badge by the row's name; the reasons on hover.
   */
  dfmEntries?: ReadonlyMap<string, ReadonlyArray<DfmEntry>>
  /** Show features on the part — what a click on a row's DFM badge does. */
  onShowFeatures?: (tags: Array<string>) => void
  /**
   * The machining time and setup charges are the current plan's: one typed over at the top
   * replaces them, and its cell says so on hover.
   */
  plannedTimes?: boolean
  folderDepth?: boolean
  folderNote?: (line: ResolvedLine) => ReactNode
  folderLink?: (line: ResolvedLine) => ReactNode
}

/** On a machining time or setup charge typed over the plan's. */
const HAND_ENTERED = 'Entered by hand: replaces the plan’s times'

/**
 * The estimate, as the rows a person edits.
 *
 * The grid behaviour is `@toolpath/ui`'s `useEditableGrid` and `EditableCell`, which is the same
 * code the Toolpath frontend's estimate tab runs on — so selecting a range, editing several cells
 * at once, and moving between them with the keyboard work here exactly as they do there, rather
 * than approximately.
 *
 * Three things carry over because each is load bearing rather than decoration:
 *
 *  - **The checkbox excludes, it does not delete.** Unchecking a setup takes it out of the price
 *    and leaves it on screen, because a quote is argued over and the operation may come back.
 *    It clears the boxes on every action under it too, and ticking it again ticks them: the
 *    price already treats a disabled setup's actions as excluded, and the boxes have to say so.
 *    Ticking an action under a cleared setup ticks the setup back on for the same reason. A
 *    setup with some of its actions off shows a dash rather than a tick, as the tree table in
 *    `@toolpath/ui` does, and clicking the dash ticks everything under it.
 *  - **A parent is driven by its children until it is overridden.** Editing an action's time moves
 *    the setup above it; typing over the setup pins it and stops the summing. Both are the domain's
 *    doing — this renders what `resolveEstimate` returns.
 *  - **An edited number is blue.** An override is a claim a person made against what the analysis
 *    said, and they have to be able to see which numbers are theirs.
 *
 * A line somebody added by hand is the one row whose *name* is a cell too. The analysis names its
 * own lines; an added one arrives called "New item", and a placeholder nobody can type over is
 * not a line anybody can put on a quote.
 *
 * Each row has a menu at the end of the row — duplicate it, add a line under it, switch it
 * between `$/hr` and `$/qty`, move it up or down, and delete it if it was added by hand — and a
 * handle to drag it by, as far as `canMoveUnder` lets it go: an analysis row among its siblings, a
 * hand-added one under any row. The four groups have neither: they never move, a copy of one
 * would be a fifth group, and their `+` already adds a line. Nor does a locked revision.
 */
export const EstimateTable: FC<Props> = ({
  estimate,
  readOnly,
  selected,
  onSelect,
  reveal = null,
  onPatchLine,
  onPatchLines,
  onAddLine,
  onRemoveUserLine,
  onDuplicateLine,
  onConvertLine,
  onMoveLine,
  dfmEntries,
  onShowFeatures,
  plannedTimes = false,
  folderDepth = false,
  folderNote,
  folderLink,
}) => {
  const { lines, settings } = estimate
  const { units } = useUnits()
  /** Rows turned from how they start (`startsCollapsed`): opened folders, closed groups. */
  const [turned, setTurned] = useState<ReadonlySet<string>>(new Set())

  /*
    A row playback moved the selection to, brought into view.

    Its groups are opened as the new request renders, rather than in an effect after it — React's
    way of adjusting state to a prop — so the row is on the page in the same commit, and the effect
    below finds it there to scroll to. `block: 'nearest'` scrolls only as far as it takes: a row
    already in view stays put, and the table does not jump about under an action playing through.

    A request the table mounted with is taken as seen, so a table remounted by a reload does not
    go back to a row playback left long ago.
  */
  const table = useRef<HTMLDivElement>(null)
  const scrolledTo = useRef(folderDepth ? null : reveal)
  useLayoutEffect(() => {
    if (!reveal || reveal === scrolledTo.current) {
      return
    }
    scrolledTo.current = reveal
    table.current
      ?.querySelector(`[data-source-key="${CSS.escape(reveal.sourceKey)}"]`)
      ?.scrollIntoView({ block: 'nearest' })
  }, [reveal])

  const childrenByParent = useMemo(() => {
    const byParent = new Map<string, Array<ResolvedLine>>()
    for (const line of lines) {
      if (!line.parentSourceKey) {
        continue
      }
      byParent.set(line.parentSourceKey, [...(byParent.get(line.parentSourceKey) ?? []), line])
    }
    return byParent
  }, [lines])

  /** Whether a row's lines are hidden: machining folders start closed, until somebody opens one. */
  const collapsed = useMemo(
    () =>
      new Set(
        lines
          .filter((line) =>
            isCollapsed(
              folderDepth
                ? !line.parentSourceKey &&
                    line.sourceKey !== MACHINING_KEY &&
                    childrenByParent.has(line.sourceKey)
                : startsCollapsed(line, childrenByParent.has(line.sourceKey)),
              turned.has(line.sourceKey),
            ),
          )
          .map((line) => line.sourceKey),
      ),
    [lines, childrenByParent, turned, folderDepth],
  )

  const [revealing, setRevealing] = useState(folderDepth ? null : reveal)
  if (reveal !== revealing) {
    setRevealing(reveal)
    const opened = reveal ? expandedTo(lines, collapsed, reveal.sourceKey) : collapsed
    if (opened !== collapsed) {
      const next = new Set(turned)
      for (const key of collapsed) {
        if (!opened.has(key)) {
          if (next.has(key)) {
            next.delete(key)
          } else {
            next.add(key)
          }
        }
      }
      setTurned(next)
    }
  }

  /** Depth-first in sort order, skipping anything under a collapsed row; each with its siblings. */
  const rows = useMemo(() => {
    const visible: Array<{
      line: ResolvedLine
      depth: number
      siblings: ReadonlyArray<ResolvedLine>
    }> = []
    const walk = (line: ResolvedLine, depth: number, siblings: ReadonlyArray<ResolvedLine>) => {
      if (
        folderDepth &&
        (line.type === 'action' ||
          (/^setup:\d+$/.test(line.sourceKey) && line.parentSourceKey?.startsWith('hold:')))
      ) {
        return
      }
      visible.push({ line, depth, siblings })
      if (collapsed.has(line.sourceKey)) {
        return
      }
      const children = childrenByParent.get(line.sourceKey) ?? []
      for (const child of children) {
        walk(child, depth + 1, children)
      }
    }
    const topLevel = lines.filter((candidate) => !candidate.parentSourceKey)
    for (const line of topLevel) {
      walk(line, 0, topLevel)
    }
    return visible
  }, [lines, childrenByParent, collapsed, folderDepth])

  const byId = useMemo(() => new Map(rows.map(({ line }) => [line.sourceKey, line])), [rows])

  const setupCharges = lines.filter((line) => line.parentSourceKey === SETUP_CHARGES_KEY)
  const enabledCharges = setupCharges.filter((line) => line.enabled)
  const setupPrices = new Set(
    (enabledCharges.length > 0 ? enabledCharges : setupCharges).map((line) => line.unitPrice),
  )
  const mixedSetup = setupPrices.size > 1
  const setupRate = [...setupPrices][0] ?? settings.setupChargePerSetup
  const stock = lines.find((line) => line.sourceKey === MATERIAL_STOCK_KEY)
  const stockTotal = stock?.overriddenFields.includes('total') ?? false
  const displayColumns = folderDepth ? FOLDER_COLUMNS : ROW_COLUMNS
  const checkboxes = useMemo(() => checkboxStates(lines), [lines])

  const isEditable = (line: ResolvedLine, field: EditField): boolean =>
    isCellEditable(line, field, readOnly)

  /** One cell's worth of edit, shared by the single and the batch path. */
  const applyEdit = (sourceKey: string, field: string, raw: string): void => {
    const line = byId.get(sourceKey)
    if (!line || !isEditField(field) || !isEditable(line, field)) {
      return
    }
    if (field === 'name') {
      // A blank means *put it back* everywhere else, and a hand-added line has nothing to put
      // back — so an empty box leaves the name it had rather than clearing the row's only label.
      const name = raw.trim()
      if (name !== '' && name !== line.name) {
        onPatchLine(line.sourceKey, 'name', name)
      }
      return
    }
    const patchField = patchFieldFor(line, field)
    const value = parseCell(line, field, raw, units)
    if (value === undefined) {
      return
    }
    // Blank puts the field back to the baseline: `undefined` removes the override rather than
    // storing a zero, which is what makes clearing a cell undo the edit.
    onPatchLine(line.sourceKey, patchField, value ?? undefined)
  }

  const grid = useEditableGrid<{ id: string; line: ResolvedLine }>({
    data: rows.map(({ line }) => ({ id: line.sourceKey, line })),
    fields: EDIT_FIELDS,
    getId: (row) => row.id,
    isFieldEditable: (row, field) => isEditField(field) && isEditable(row.line, field),
    onCommit: (rowId, field, rawValue) => applyEdit(String(rowId), field, rawValue),
    // Typing one value into a selected range writes it to every cell in that range.
    onBatchCommit: (cells, rawValue) => {
      for (const cell of cells) {
        applyEdit(String(cell.rowId), cell.field, rawValue)
      }
    },
  })

  /*
    What every cell needs from the grid, apart from the one prop that differs. `onStartEdit` is
    left out on purpose: it is both the handler and the switch — a cell handed none renders as
    text, which is how a locked quote and an analysis-given name stay uneditable.
  */
  const cellHandlers = {
    editingCell: grid.editingCell,
    additionalCells: grid.additionalCells,
    modifierHeld: grid.modifierHeld,
    onToggleAdditional: grid.handleToggleAdditional,
    onSelectThrough: grid.handleSelectThrough,
    onExtendSelection: grid.handleExtendSelection,
    onCommit: grid.handleCommit,
    onNavigate: grid.handleNavigate,
    onCancel: grid.handleCancel,
  }

  const toggleCollapsed = (sourceKey: string) =>
    setTurned((current) => {
      const next = new Set(current)
      if (next.has(sourceKey)) {
        next.delete(sourceKey)
      } else {
        next.add(sourceKey)
      }
      return next
    })

  /** Ticking or clearing a row, which ticks or clears every line under it as well. */
  const setEnabled = (line: ResolvedLine, checked: boolean) =>
    onPatchLines(enabledToggleKeys(lines, line.sourceKey, checked), 'enabled', checked)

  /** The keys a row answers itself — see `rowKeyAction`. */
  const onRowKeyDown = (event: KeyboardEvent<HTMLElement>, line: ResolvedLine) => {
    // A held key repeats, and a checkbox or selection that flips on every repeat ends wherever
    // the key lets go.
    if (event.altKey || event.ctrlKey || event.metaKey || event.repeat) {
      return
    }
    const action = rowKeyAction(event.key, {
      onRow: event.target === event.currentTarget,
      hasChildren: childrenByParent.has(line.sourceKey),
      expanded: !collapsed.has(line.sourceKey),
    })
    if (!action) {
      return
    }
    event.preventDefault()
    if (action === 'toggleOpen') {
      toggleCollapsed(line.sourceKey)
    } else if (action === 'toggleSelected') {
      toggleSelected(line.sourceKey, event.shiftKey)
    } else if (!readOnly) {
      // A dash ticks everything under it, the same as clicking it.
      setEnabled(line, checkboxes.get(line.sourceKey) !== 'checked')
    }
  }

  /**
   * Selecting a row, which is what lights its features up on the model.
   *
   * Plain click replaces the selection, meta or shift adds to it. Clicking the selected row again
   * clears it, so there is always a way back to the whole part without hunting for empty space.
   */
  const toggleSelected = (sourceKey: string, additive: boolean) => {
    const next = new Set(additive ? selected : [])
    if (selected.has(sourceKey) && (additive || selected.size === 1)) {
      next.delete(sourceKey)
    } else {
      next.add(sourceKey)
    }
    onSelect(next)
  }

  /** Open a closed row, so a line put under it is on screen. */
  const open = (sourceKey: string) => {
    if (collapsed.has(sourceKey)) {
      toggleCollapsed(sourceKey)
    }
  }

  /*
    A row is picked up by its handle once a mouse moves a few pixels, or a touch is held a moment
    so a swipe still scrolls, as the quote's lanes do. It lands where `landingOf` says, from the
    row under the pointer and how far right it has been dragged.
  */
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: SLOP_PX } }),
    useSensor(TouchSensor, { activationConstraint: { delay: HOLD_MS, tolerance: SLOP_PX } }),
  )
  const [drag, setDrag] = useState<{
    carried: ResolvedLine
    over: string | null
    landing: Landing | null
  } | null>(null)
  const landingAt = ({ active, over, delta }: Pick<DragMoveEvent, 'active' | 'over' | 'delta'>) =>
    over
      ? landingOf(
          rows.map(({ line, depth }) => ({
            sourceKey: line.sourceKey,
            parentSourceKey: line.parentSourceKey,
            depth,
            firstChild: childrenByParent.get(line.sourceKey)?.[0]?.sourceKey ?? null,
          })),
          lines,
          String(active.id),
          String(over.id),
          delta.x,
        )
      : null
  /*
    Run on every move and every change of row: dnd-kit finds the row under the pointer after a
    move, so a move event carries the row before it and only the over event carries the new one.
  */
  const follow = (event: DragMoveEvent) => {
    const over = event.over ? String(event.over.id) : null
    const landing = landingAt(event)
    // Over the same row, the landing changes only by going inside it or not: anything else
    // re-renders nothing.
    setDrag((current) =>
      current === null || (current.over === over && current.landing?.inside === landing?.inside)
        ? current
        : { ...current, over, landing },
    )
  }
  const onDragEnd = (event: DragEndEvent) => {
    setDrag(null)
    const landing = landingAt(event)
    if (!event.over || !landing) {
      return
    }
    if (landing.inside) {
      open(String(event.over.id))
    }
    onMoveLine(String(event.active.id), landing.parentSourceKey, landing.beforeSourceKey)
  }

  /*
    What a screen reader hears, by the rows' names rather than their ids: where a row landed, said
    through the app's one live region rather than dnd-kit's own, which is handed nothing. Not the
    pick-up or each row passed over, which is the pointer's own doing as it happens. dnd-kit hands
    these no delta, so how far right the row has been dragged is read off its rects instead.
  */
  const announce = useAnnounce()
  const named = (id: UniqueIdentifier) => byId.get(String(id))?.name ?? ''
  const where = ({ active, over }: Pick<DragMoveEvent, 'active' | 'over'>) => {
    const { initial, translated } = active.rect.current
    if (!over || !initial || !translated) {
      return null
    }
    const landing = landingAt({ active, over, delta: { x: translated.left - initial.left, y: 0 } })
    return landing && `${landing.inside ? 'inside' : 'after'} ${named(over.id)}`
  }
  const announcements: Announcements = {
    onDragStart: () => undefined,
    onDragOver: () => undefined,
    onDragEnd: (event) => {
      const to = where(event)
      announce(`${named(event.active.id)} ${to ? `dropped ${to}` : 'put back'}.`)
      return undefined
    },
    onDragCancel: ({ active }) => {
      announce(`${named(active.id)} put back.`)
      return undefined
    },
  }

  return (
    <div
      ref={table}
      role="presentation"
      onKeyDown={onListKeyDown}
      className="overflow-hidden rounded-xl border border-gray-100 bg-white dark:border-zinc-800 dark:bg-zinc-900"
    >
      <DndContext
        sensors={sensors}
        collisionDetection={pointerWithin}
        accessibility={{ announcements }}
        onDragStart={({ active }) => {
          const carried = byId.get(String(active.id))
          if (carried) {
            setDrag({ carried, over: null, landing: null })
          }
        }}
        onDragMove={follow}
        onDragOver={follow}
        onDragEnd={onDragEnd}
        onDragCancel={() => setDrag(null)}
      >
        <div
          className={cn(
            'grid items-center border-b border-gray-100 bg-gray-50 py-2 pl-3 pr-4 text-sm font-semibold text-gray dark:border-zinc-800 dark:bg-zinc-800/50 dark:text-zinc-300',
            folderDepth ? 'gap-1.5' : 'gap-2',
            displayColumns,
          )}
        >
          <div />
          <div>Name</div>
          {folderDepth ? null : <div>Tool</div>}
          <div>Quantity</div>
          <div>Price</div>
          <div>Total</div>
          <div />
        </div>

        {rows.map(({ line, depth, siblings }) => {
          const children = (childrenByParent.get(line.sourceKey) ?? []).filter(
            (child) =>
              !folderDepth || (child.type !== 'action' && !line.sourceKey.startsWith('hold:')),
          )
          const isGroup = depth === 0
          const folderRow =
            folderDepth && line.type === 'setup' && /^(setup|hold):/.test(line.sourceKey)
          const isSelected = selected.has(line.sourceKey)
          const stockSize = asStockSize(line.metadata?.stockSize)
          const place = siblings.indexOf(line)
          const landing = drag?.over === line.sourceKey ? drag.landing : null
          const reorders = canMoveUnder(lines, line.sourceKey, line.parentSourceKey)

          return (
            <DroppableRow
              key={line.sourceKey}
              aria-selected={isSelected}
              sourceKey={line.sourceKey}
              // The Estimate page's tour points at the first group: Machining Time.
              data-tour={isGroup && !readOnly ? 'estimate-group' : undefined}
              className={cn(
                'group relative grid items-center border-b border-gray-100 py-1 pl-3 pr-4 text-sm last:border-0 dark:border-zinc-800',
                folderDepth ? 'gap-1.5' : 'gap-2',
                displayColumns,
                // The whole row lights up under the pointer, not the one word being pointed at.
                // Selection wins over hover, or the row a person picked would grey out under them.
                //
                // In the dark it is the hover tone rather than the accent: a teal wash that reads
                // as a highlight on white is a coloured stripe on a dark table, and the row is
                // already saying what it has to say by being lighter than the ones around it.
                isSelected
                  ? 'bg-info/10 dark:bg-zinc-800/50'
                  : 'bg-white hover:bg-gray-50 dark:bg-zinc-900 dark:hover:bg-zinc-800/50',
                !line.enabled && 'opacity-50',
                // A carried row would land inside it: lit, as the plan tree lights a folder.
                landing?.inside &&
                  'bg-info/10 hover:bg-info/10 dark:bg-info/10 dark:hover:bg-info/10',
                drag?.carried.sourceKey === line.sourceKey && 'opacity-40',
              )}
            >
              {landing && !landing.inside ? (
                /* A carried row would land after it: a line at the row's depth. */
                <span
                  aria-hidden
                  className="pointer-events-none absolute -bottom-px right-0 z-10 h-0.5 rounded bg-info"
                  style={{ left: `calc(${NAME_COLUMN_LEFT} + ${depth * INDENT_PX}px)` }}
                />
              ) : null}
              <div className="flex items-center justify-center gap-0.5">
                {readOnly ? null : isTopLevelGroup(line) ? (
                  /* In the handle's place, so the boxes line up with the rows that have one. */
                  <span aria-hidden className="size-4 shrink-0" />
                ) : (
                  <DragHandle line={line} />
                )}
                <Checkbox
                  name={`enabled-${line.sourceKey}`}
                  checked={checkboxes.get(line.sourceKey) === 'checked'}
                  indeterminate={checkboxes.get(line.sourceKey) === 'indeterminate'}
                  disabled={readOnly}
                  onChange={(checked) => setEnabled(line, checked)}
                  /*
                    The package paints the box `zinc-900` in the dark, which is exactly the row
                    behind it — so the box was a border round nothing. A shade under it instead, the
                    same recess the wells use. `cn` is tailwind-merge, so this replaces the
                    package's own dark background rather than racing it in the cascade.

                    The border is drawn back on for every state. A ticked box is `border-none` in
                    the package, which is right on a filled teal square and wrong on a dark one —
                    the tick was left floating over the row with no box around it. `border-solid` is
                    needed as well as a width, because `border-none` sets the style variable that
                    `border` then reads.
                  */
                  className="dark:border dark:border-solid dark:border-zinc-700 dark:bg-zinc-950"
                />
              </div>

              {/*
                The name column is one click target across its whole width, so selecting a row does
                not mean hitting the few characters of its name. The expand and add controls sit on
                top of it and stop the click going through, since they mean something else.
              */}
              <div
                role="button"
                tabIndex={0}
                {...SELECTING_ROW}
                onClick={(event) => {
                  if (folderDepth && isGroup) {
                    onSelect(new Set())
                    return
                  }
                  // A closed folder opens to the passes it holds, as well as being selected.
                  if (collapsed.has(line.sourceKey)) {
                    toggleCollapsed(line.sourceKey)
                  }
                  toggleSelected(line.sourceKey, event.metaKey || event.shiftKey)
                }}
                onKeyDown={(event) => onRowKeyDown(event, line)}
                aria-pressed={isSelected}
                className="@container/name flex h-full min-w-0 cursor-pointer items-center gap-1 rounded py-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info/75"
                style={{ paddingLeft: depth * INDENT_PX }}
              >
                {children.length > 0 ? (
                  <button
                    type="button"
                    onClick={(event) => {
                      event.stopPropagation()
                      toggleCollapsed(line.sourceKey)
                    }}
                    aria-label={
                      collapsed.has(line.sourceKey)
                        ? `Expand ${line.name}`
                        : `Collapse ${line.name}`
                    }
                    aria-expanded={!collapsed.has(line.sourceKey)}
                    className="rounded p-0.5 text-gray-300 hover:bg-gray-100 hover:text-gray dark:hover:text-zinc-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info/75 dark:text-zinc-400 dark:hover:bg-zinc-800"
                  >
                    {collapsed.has(line.sourceKey) ? (
                      <CaretRightIcon className="size-3.5" aria-hidden />
                    ) : (
                      <CaretDownIcon className="size-3.5" aria-hidden />
                    )}
                  </button>
                ) : (
                  <span className={folderRow ? 'w-2' : 'w-[1.375rem]'} aria-hidden />
                )}
                {isEditable(line, 'name') ? (
                  /* A hand-added line's name is a cell like its numbers. The row selects itself
                     on click and on Enter or Space, none of which is what those mean while
                     somebody is typing a name into it — so the cell keeps both to itself. */
                  <div
                    role="presentation"
                    className="min-w-0 flex-1"
                    onClick={(event) => event.stopPropagation()}
                    onKeyDown={(event) => event.stopPropagation()}
                  >
                    <EditableCell
                      rowId={line.sourceKey}
                      field="name"
                      value={line.name}
                      type="text"
                      onStartEdit={grid.handleStartEdit}
                      {...cellHandlers}
                    >
                      <span className="block truncate text-gray dark:text-zinc-300">
                        {line.name}
                      </span>
                    </EditableCell>
                  </div>
                ) : (
                  /* The name is the selection handle: clicking it lights the line's features on
                     the model, which is what a row is *for* on a page with the part next to it.
                     It is text, not a button of its own, so a click leaves focus on the row,
                     where Space ticks the checkbox rather than pressing a button inside it. */
                  <span
                    className={cn(
                      'min-w-0 truncate rounded px-1 hover:bg-gray-50 dark:hover:bg-zinc-800',
                      // A group or a folder keeps its name when the row is tight: the note beside
                      // it is what gives way.
                      folderDepth && (isGroup || line.type === 'setup') && 'shrink-0',
                      isGroup
                        ? 'font-medium text-gray-600 dark:text-zinc-100'
                        : 'text-gray dark:text-zinc-300',
                    )}
                  >
                    {line.name}
                  </span>
                )}
                {folderRow ? (
                  <span className="truncate text-xs text-gray-400">{folderNote?.(line)}</span>
                ) : null}
                {folderDepth && line.sourceKey === MATERIALS_KEY && stock ? (
                  // oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions -- only keeps a press on the toggle from reaching the row; the toggle's own buttons are the controls
                  <div
                    className="flex shrink-0 items-center gap-1 rounded bg-gray-50 px-1 text-xs dark:bg-zinc-800"
                    onClick={(event) => event.stopPropagation()}
                  >
                    <span className="hidden @[18rem]/name:inline">Priced by</span>
                    <button
                      type="button"
                      aria-pressed={!stockTotal}
                      disabled={readOnly}
                      className="rounded p-1 aria-pressed:font-bold"
                      onClick={() => onPatchLine(stock.sourceKey, 'total', undefined)}
                    >
                      Weight
                    </button>
                    <button
                      type="button"
                      aria-pressed={stockTotal}
                      disabled={readOnly}
                      className="rounded p-1 aria-pressed:font-bold"
                      onClick={() => onPatchLine(stock.sourceKey, 'total', stock.total)}
                    >
                      Total
                    </button>
                  </div>
                ) : null}
                <DfmTimeChip line={line} units={units} />
                {/* A collapsed row speaks for the rows it hides. */}
                <DfmBadge
                  reasons={
                    dfmEntries && collapsed.has(line.sourceKey)
                      ? reasonsUnder(
                          line.sourceKey,
                          (key) => childrenByParent.get(key) ?? [],
                          dfmEntries,
                          units,
                        )
                      : rowReasons(dfmEntries?.get(line.sourceKey) ?? [], units)
                  }
                  onShow={onShowFeatures}
                />
                {/* What the material line was weighed from, said quietly: it is a note about the
                    line rather than part of what the line is called. Formatted here so it turns
                    with the units toggle like every other dimension. */}
                {stockSize ? (
                  <span className="shrink-0 text-xs text-gray-300 dark:text-zinc-400">
                    {formatDimensions(
                      stockSize,
                      units,
                      line.metadata?.stockShape === 'cylinder' ? 'cylinder' : 'box',
                    )}
                  </span>
                ) : null}
                {isGroup && !readOnly ? (
                  /* The label names the operation it adds to, which a tooltip pinned to a 12px
                     icon has no room for; the tip says the short version out loud. */
                  <Tooltip tip="Add item">
                    <button
                      type="button"
                      onClick={(event) => {
                        event.stopPropagation()
                        onAddLine(line.sourceKey)
                      }}
                      aria-label={`Add a line to ${line.name}`}
                      data-tour="estimate-add"
                      className="rounded p-0.5 text-gray-300 hover:bg-gray-100 hover:text-gray dark:hover:text-zinc-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info/75 dark:text-zinc-400 dark:hover:bg-zinc-800"
                    >
                      <PlusIcon className="size-3" aria-hidden />
                    </button>
                  </Tooltip>
                ) : null}
                {line.metadata?.mixedRate === true ? (
                  <span className="shrink-0 text-xs text-gray-300 dark:text-zinc-400">
                    mixed rate
                  </span>
                ) : null}
              </div>

              {/* The tool the action runs — its number, type and diameter — named quietly. The
                  operation's full detail opens in the panel over the model when its row is
                  selected. Only action rows carry a tool; setups, materials, and charges leave the
                  cell empty. */}
              {folderDepth ? null : line.type === 'action' && toolLabel(line.metadata, units) ? (
                <Tooltip tip={toolLabel(line.metadata, units) ?? ''}>
                  <span className="min-w-0 truncate px-1 text-gray dark:text-zinc-300">
                    {toolLabel(line.metadata, units)}
                  </span>
                </Tooltip>
              ) : (
                <span />
              )}

              {FIELDS.map((field) => {
                if (folderDepth && field === 'rate' && line.sourceKey === SETUP_CHARGES_KEY) {
                  return (
                    <InlineNumber
                      key={field}
                      cell
                      label="Price per setup"
                      value={mixedSetup ? 'Mixed' : money(setupRate, settings.currency)}
                      parsed={mixedSetup ? '' : String(setupRate)}
                      readOnly={readOnly}
                      edited={setupCharges.some((row) =>
                        row.overriddenFields.includes('unitPrice'),
                      )}
                      parse={parseToolPrice}
                      commit={(value) =>
                        onPatchLines(
                          setupCharges.map((row) => row.sourceKey),
                          'unitPrice',
                          value,
                        )
                      }
                    />
                  )
                }
                if (folderDepth && field === 'rate' && line.sourceKey === MACHINING_KEY) {
                  const rate = line.ratePerHour
                  return (
                    <InlineNumber
                      key={field}
                      cell
                      label="Shop rate"
                      value={rate === null ? 'Mixed' : money(rate, settings.currency)}
                      unit={rate === null ? null : '/hr'}
                      parsed={rate === null ? '' : String(rate)}
                      readOnly={readOnly}
                      edited={line.overriddenFields.includes('ratePerHour')}
                      parse={parseToolPrice}
                      commit={(value) => onPatchLine(line.sourceKey, 'ratePerHour', value)}
                    />
                  )
                }
                if (folderDepth && field === 'rate' && line.sourceKey === MATERIALS_KEY && stock) {
                  const partField = stockTotal ? 'total' : 'rate'
                  return (
                    <InlineNumber
                      key={field}
                      cell
                      label={stockTotal ? 'Material total' : 'Material price by weight'}
                      value={displayValue(stock, partField, settings.currency, units)}
                      unit={displayUnit(stock, partField, units)}
                      parsed={editValue(stock, partField, units)}
                      readOnly={readOnly}
                      edited={stock.overriddenFields.includes(stockTotal ? 'total' : 'unitPrice')}
                      parse={(text) => parseCell(stock, partField, text, units) ?? null}
                      commit={(value) =>
                        onPatchLine(stock.sourceKey, stockTotal ? 'total' : 'unitPrice', value)
                      }
                    />
                  )
                }
                // A time the shop's DFM rules changed is not Toolpath's either: blue, as an
                // edit is.
                const typed = line.overriddenFields.includes(patchFieldFor(line, field))
                const overridden =
                  typed ||
                  (field === 'value' &&
                    line.valueMode === 'duration' &&
                    adjustmentOf(line.metadata) !== null)
                // A machining time or setup charge typed at the top outlives the plan after it.
                const handEntered =
                  plannedTimes &&
                  typed &&
                  (line.sourceKey === MACHINING_KEY || line.sourceKey === SETUP_CHARGES_KEY)
                const shown = (
                  <span
                    className={cn(
                      'tabular-nums',
                      // Blue and bold: a number somebody stood behind, against one the analysis
                      // produced. The same signal the frontend's estimate tab uses.
                      overridden
                        ? 'font-semibold text-blue-500 dark:text-blue-300'
                        : isGroup && field === 'total'
                          ? 'font-medium text-gray-600 dark:text-zinc-100'
                          : 'text-gray dark:text-zinc-300',
                    )}
                  >
                    {displayValue(line, field, settings.currency, units)}
                    {displayUnit(line, field, units) ? (
                      <span className="ml-0.5 text-gray-300 dark:text-zinc-500">
                        {displayUnit(line, field, units)}
                      </span>
                    ) : null}
                  </span>
                )
                return (
                  <EditableCell
                    key={field}
                    rowId={line.sourceKey}
                    field={field}
                    value={editValue(line, field, units)}
                    type="text"
                    {...(isEditable(line, field) ? { onStartEdit: grid.handleStartEdit } : {})}
                    {...cellHandlers}
                  >
                    {folderDepth &&
                    field === 'value' &&
                    (line.sourceKey.startsWith('hold:') || /^setup:\d+$/.test(line.sourceKey)) ? (
                      // Quiet until the row is hovered or holds focus; always there on touch.
                      <span className="inline-flex opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100">
                        {folderLink?.(line)}
                      </span>
                    ) : null}
                    {handEntered ? <Tooltip tip={HAND_ENTERED}>{shown}</Tooltip> : shown}
                  </EditableCell>
                )
              })}
              {readOnly || isTopLevelGroup(line) ? null : (
                <RowActionsMenu
                  name={line.name}
                  convertTo={
                    isConvertible(line, children.length > 0)
                      ? line.valueMode === 'duration'
                        ? '$/qty'
                        : '$/hr'
                      : null
                  }
                  onDuplicate={() => onDuplicateLine(line.sourceKey)}
                  onAddChild={() => {
                    open(line.sourceKey)
                    onAddLine(line.sourceKey)
                  }}
                  onConvert={() => onConvertLine(line.sourceKey)}
                  onMoveUp={
                    reorders && place > 0
                      ? () =>
                          onMoveLine(
                            line.sourceKey,
                            line.parentSourceKey,
                            siblings[place - 1]!.sourceKey,
                          )
                      : null
                  }
                  onMoveDown={
                    reorders && place < siblings.length - 1
                      ? () =>
                          onMoveLine(
                            line.sourceKey,
                            line.parentSourceKey,
                            siblings[place + 2]?.sourceKey ?? null,
                          )
                      : null
                  }
                  onDelete={
                    line.isUserCreated
                      ? () => onRemoveUserLine(line.sourceKey.slice(USER_KEY_PREFIX.length))
                      : null
                  }
                />
              )}
            </DroppableRow>
          )
        })}

        {folderDepth ? (
          <div
            className={cn(
              'grid gap-1.5 bg-gray-50 py-2 pl-3 pr-4 text-sm font-semibold dark:bg-zinc-800',
              displayColumns,
            )}
          >
            <span />
            <span>Total</span>
            <span />
            <span />
            <span>{money(estimate.totals.extended, settings.currency)}</span>
          </div>
        ) : null}
        {lines.length === 0 ? <EmptyState size="compact" title="Nothing to estimate yet" /> : null}
        {/* Under the pointer, the carried row's name, as the plan tree carries a feature's. */}
        <DragOverlay dropAnimation={null}>
          {drag ? (
            <div
              aria-hidden
              className="w-fit max-w-64 cursor-grabbing select-none truncate rounded-md bg-gray-600 px-2 py-0.5 text-xs font-medium text-white shadow-md dark:bg-zinc-100 dark:text-zinc-900"
            >
              {drag.carried.name}
            </div>
          ) : null}
        </DragOverlay>
      </DndContext>
    </div>
  )
}

/** How long a touch is held, or how far a mouse moves, before it is a drag rather than a click. */
const HOLD_MS = 150
const SLOP_PX = 6

/** The columns of the header and every row; the last is the menu, as wide as its trigger. */
const FOLDER_COLUMNS =
  'grid-cols-[2.5rem_minmax(0,1fr)_minmax(4.5rem,6rem)_minmax(5.5rem,6rem)_minmax(4.25rem,5rem)_1.25rem]'
const ROW_COLUMNS = 'grid-cols-[2.5rem_minmax(0,1fr)_13rem_10rem_9rem_9rem_1.25rem]'

/** Where the name column starts in a row: its left padding, the checkbox column and the gap. */
const NAME_COLUMN_LEFT = '3.75rem'

/** A row, as a place a carried row can be dropped. */
const DroppableRow: FC<ComponentProps<'div'> & { sourceKey: string }> = ({
  sourceKey,
  ...props
}) => {
  const { setNodeRef } = useDroppable({ id: sourceKey })
  return <div ref={setNodeRef} data-source-key={sourceKey} {...props} />
}

/**
 * What a row is dragged by. Pointer only, so it is left out of the tab order: from the keyboard a
 * row moves with its menu's Move up and Move down. Not the draggable's attributes either, which
 * would make it a focusable button promising a keyboard drag that is not there.
 */
const DragHandle: FC<{ line: ResolvedLine }> = ({ line }) => {
  const { setNodeRef, listeners } = useDraggable({ id: line.sourceKey })
  return (
    <IconButton
      ref={setNodeRef}
      size="sm"
      variant="muted"
      tabIndex={-1}
      aria-label={`Drag ${line.name}`}
      {...listeners}
      // Hover variants never apply on a touch screen, so there it is always shown.
      className="cursor-grab touch-manipulation opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100"
    >
      <DotsSixVerticalIcon weight="bold" aria-hidden />
    </IconButton>
  )
}

/**
 * The time the shop's DFM rules put on a pass, beside its name: already in its time, and on hover,
 * which rules did it and how. Typing over the time replaces it, and the chip is struck through.
 */
const DfmTimeChip: FC<{ line: ResolvedLine; units: Units }> = ({ line, units }) => {
  const adjustment = adjustmentOf(line.metadata)
  if (!adjustment) {
    return null
  }
  const typedOver = line.overriddenFields.includes('durationSeconds')
  return (
    <Tooltip
      tip={
        <div className="max-w-sm space-y-1 text-left">
          <p className="font-semibold">Time adjusted by rules</p>
          <ul className="space-y-0.5">
            {adjustment.rules.map((rule) => (
              <li key={`${rule.setId}:${rule.id}`}>
                {ruleName({ rule, metric: rule.metric }, units)} →{' '}
                {rule.time ? describeTime(rule.time) : ''}
              </li>
            ))}
          </ul>
          {typedOver ? <p>The time typed here replaces it.</p> : null}
        </div>
      }
    >
      <span
        className={cn(
          'shrink-0 rounded px-1 text-2xs font-semibold tabular-nums',
          typedOver
            ? 'bg-gray-50 text-gray-300 line-through dark:bg-zinc-800'
            : 'bg-info/15 text-info',
        )}
      >
        {adjustmentLabel(adjustment)}
      </span>
    </Tooltip>
  )
}
