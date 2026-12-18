import {
  ArrowsClockwiseIcon,
  CaretDownIcon,
  CaretUpIcon,
  CompassIcon,
  DotsThreeVerticalIcon,
  FlagIcon,
  HashIcon,
  PencilSimpleIcon,
  StackIcon,
} from '@phosphor-icons/react'
import {
  Card,
  Dialog,
  EditableCell,
  IconButton,
  Menu,
  Toast,
  Tooltip,
  TreeGroup,
  TreeGuide,
  useEditableGrid,
} from '@toolpath/ui'
import {
  useMemo,
  useState,
  type ComponentProps,
  type FC,
  type ReactElement,
  type ReactNode,
} from 'react'
import { Link, useNavigate } from 'react-router'
import {
  deleteAssembly,
  deletePart,
  fetchPartEstimate,
  fetchPartSource,
  renameAssembly,
  renamePart,
  retryPart,
  savePartEstimate,
  setAssemblyNoQuote,
  setAssemblyQuantity,
  type EstimateStatePayload,
  type PartSummary,
} from '../api'
import { download } from '../common/download'
import { LIST_ROW } from '../common/list-nav'
import { PartThumbnail } from '../common/part-thumbnail'
import { unmadeLabel, viewOf } from './part-state-view'
import { isAnalyzed, MAX_ASSEMBLY_COUNT, partMade, piecesOf } from '@toolpath/quoting'
import { formatDimensions } from '@toolpath/quoting/units'
import { useAskUnsend, useStageOptions } from '../plan/update-plan'
import { withUnsendRetry } from '../common/with-confirm-retry'
import { EndMillIcon, MachinedPartIcon, SavingsIcon } from '../common/summary-icons'
import { failed, reason } from '../common/toast-message'
import { useUnits } from '../common/units-context'
import { csvFilename, downloadCsv, toCsv } from '../estimate/csv'
import { MACHINING_KEY, MATERIALS_KEY, SETUP_CHARGES_KEY } from '../estimate/adapter'
import { formatDuration, parseDuration } from '../estimate/duration'
import type { LinePatch } from '../estimate/types'
import { money } from '../common/currencies'
import { loadPartEstimate } from '../estimate/load-estimate'
import { DeleteAssemblyDialog, DeletePartDialog } from './delete-part-dialog'
import {
  assemblyItems,
  assemblyMoves,
  assemblyNote,
  assemblyStanding,
  bodiesNotQuotedNote,
  markedParts,
  type AssemblyItem,
} from './assembly-rows'
import { foldStore } from '../plan/fold-section'
import { PartProfilesCell } from './part-profiles-cell'
import type { PartTab } from './quote-route'
import { PartStatusMenu } from './part-status-menu'
import { EachLine, Figure, TotalFigure } from './part-figure-cells'
import { formatCostTotal, type PartFigures } from './part-figures'
import { blockedWords, moveAssembly, movePart, type PartStage } from './quote-status'
import { RenamePartModal } from './rename-part-modal'
import { measureOffered } from './stock-size'
import type { FiguresState } from './use-part-figures'
import type { PartFlag } from './part-flags'
import { DfmPills } from '../estimate/dfm/dfm-pills'
import { PART_FILTERS, type PartFilter, type PartSort, type SortKey } from './part-sort'

/**
 * The columns the header and every part row share.
 *
 * The list never scrolls sideways. It sizes itself to its own width (the list is a container):
 * every column has a floor its figures fit in, and when the card is too narrow for all ten —
 * under 56rem — Material cost and Setup cost step out, since the Total already holds them.
 * Header labels wrap between words, and machining's two times wrap under each other, rather than
 * either being cut off or overlapping the next column.
 *
 * The widths lean to what is read as words — the part's name and its two profiles — since a
 * figure takes the same few characters whatever it is; the figures are right-aligned (see
 * {@link FIGURE}), so their digits line up down the column.
 */
export const ROW_COLUMNS =
  'grid-cols-[auto_minmax(5.5rem,1.8fr)_minmax(6rem,1.4fr)_4rem_minmax(6.5rem,1fr)_minmax(5rem,0.8fr)_minmax(5.5rem,0.9fr)_1.5rem] gap-x-2 @4xl:grid-cols-[auto_minmax(7rem,2fr)_minmax(8rem,1.4fr)_4rem_minmax(6.5rem,0.95fr)_minmax(4.5rem,0.85fr)_minmax(4.5rem,0.85fr)_minmax(5rem,0.85fr)_minmax(5.5rem,0.9fr)_1.5rem] @4xl:gap-x-3 items-center'

/** Figures read right-aligned, header and cells alike, so their digits line up down a column. */
const FIGURE = 'text-right tabular-nums'

/** Room between the last figure and the status, so the two do not read as one. */
const STATUS_GAP = 'pl-6'

/**
 * Lifts a figure's cell onto the part name's line. The kit's editable cell holds its text in a box
 * an input tall (2rem), which sets it 8px lower than a line of text; the row is aligned by its
 * tops, so every column's first line reads across level with the name.
 */
const ON_NAME_LINE = '-mt-2'

/** A column only a wide list has room for: see {@link ROW_COLUMNS}. */
const WIDE_ONLY = 'hidden @4xl:flex'

/**
 * The header row's labels, in {@link ROW_COLUMNS} order, each one the sort for its column. Each
 * sits as its column's data does — words from the left, figures from the right.
 */
export const PartListHeader: FC<{
  sort: PartSort | null
  onSort: (sort: PartSort | null) => void
}> = ({ sort, onSort }) => {
  /*
    A press sorts by the column, a second reverses it, a third puts the list back in its own
    order: three states, so there is always a way back to the order the parts were uploaded in.
  */
  const press = (key: SortKey) =>
    onSort(
      sort?.key !== key
        ? { key, direction: 'asc' }
        : sort.direction === 'asc'
          ? { key, direction: 'desc' }
          : null,
    )
  const head = (key: SortKey, label: string, right = false, only = '') => {
    const on = sort?.key === key
    const Arrow = sort?.direction === 'desc' ? CaretDownIcon : CaretUpIcon
    return (
      <button
        type="button"
        onClick={() => press(key)}
        className={`${only || 'flex'} min-w-0 items-start gap-1 rounded leading-tight hover:text-gray-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info/75 dark:hover:text-zinc-100 ${
          right ? 'justify-end text-right' : 'text-left'
        } ${on ? 'text-gray-600 dark:text-zinc-100' : ''}`}
      >
        <span className="min-w-0">{label}</span>
        {/* `aria-sort` belongs to a column header, which this grid of divs has none of. */}
        {on ? (
          <span className="sr-only">
            {sort.direction === 'asc' ? ', sorted ascending' : ', sorted descending'}
          </span>
        ) : null}
        {on ? <Arrow weight="bold" className="mt-[3px] size-3 shrink-0" aria-hidden /> : null}
      </button>
    )
  }
  return (
    <div
      className={`grid ${ROW_COLUMNS} border-b border-gray-100 bg-gray-50 py-2.5 pl-4 pr-1 text-sm font-semibold text-gray dark:border-zinc-800 dark:bg-zinc-800/50 dark:text-zinc-300`}
    >
      {/* Reserves the thumbnail column's width only. Giving it a height too made this header a
          thumbnail tall rather than a line of text tall. */}
      <div className="w-11" />
      {head('name', 'Part')}
      {head('material', 'Profiles')}
      {head('quantity', 'Qty', true)}
      {head('machiningCost', 'Machining', true)}
      {head('materialCost', 'Material cost', true, WIDE_ONLY)}
      {head('setupCost', 'Setup cost', true, WIDE_ONLY)}
      {head('total', 'Total', true)}
      {head('status', 'Status', false, `flex ${STATUS_GAP}`)}
      {/* The menu's column. It has a fixed width in the track rather than an `auto` one, so this
          spacer cannot size the column differently from the menu in the rows. */}
      <div />
    </div>
  )
}

/**
 * The chips over the table that narrow it to one kind of part, each with how many there are.
 * On the quote's parts; a search narrows the list first, and the chips count what it left.
 */
export const PartFilters: FC<{
  counts: Record<PartFilter, number>
  filter: PartFilter
  onFilter: (filter: PartFilter) => void
}> = ({ counts, filter, onFilter }) => (
  <div
    role="radiogroup"
    aria-label="Show parts"
    className="mb-3 flex flex-wrap items-center gap-1.5"
  >
    {PART_FILTERS.map(({ key, label }) => {
      const on = key === filter
      return (
        <button
          key={key}
          type="button"
          role="radio"
          aria-checked={on}
          onClick={() => onFilter(key)}
          disabled={!on && key !== 'all' && counts[key] === 0}
          className={`flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info/75 disabled:opacity-40 ${
            on
              ? key === 'flagged'
                ? 'border-orange-500 bg-orange-500/15 text-orange-600 dark:text-orange-400'
                : 'border-gray-600 bg-gray-600 text-white dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-900'
              : 'border-gray-100 bg-white text-gray hover:bg-gray-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800'
          }`}
        >
          {key === 'flagged' ? <FlagIcon weight="fill" className="size-3" aria-hidden /> : null}
          {label}
          <span className="tabular-nums opacity-70">{counts[key]}</span>
        </button>
      )
    })}
  </div>
)

/**
 * What the parts on the page add up to, above the list: the run's machining time and its cost.
 * Beside the part count, in small print over the priced parts, the pieces to deliver and the
 * directions the parts are cut from — the # of the Qty column and the compass of the rows.
 *
 * Parts only — the order's own charges, shipping and the like, are the quote document's. Under a
 * search or filter it is handed the parts of the assemblies the list shows, each assembly whole,
 * so the total says it is theirs.
 */
export const PartsSummary: FC<{
  parts: ReadonlyArray<PartSummary>
  figures: ReadonlyMap<string, FiguresState>
  filtered: boolean
  /** The quote's status, and the dropdown that changes it. */
  status: ReactNode
}> = ({ parts, figures, filtered, status }) => {
  const priced = parts.flatMap((part) => {
    const state = figures.get(part.id)
    return state?.state === 'ready' && state.figures.priced ? [state.figures] : []
  })
  const pieces = priced.reduce((sum, part) => sum + part.quantity, 0)
  const directions = priced.reduce((sum, part) => sum + part.directions.length, 0)
  const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`
  const extras = [
    { Icon: HashIcon, text: String(pieces), said: `${plural(pieces, 'piece')} to deliver` },
    { Icon: CompassIcon, text: String(directions), said: plural(directions, 'direction') },
  ]
  return (
    <div className="mb-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
      <Stat label={filtered ? 'Parts shown' : 'Parts'} Icon={MachinedPartIcon}>
        <span className="flex items-baseline gap-3">
          <span className="tabular-nums text-gray-600 dark:text-zinc-100">{parts.length}</span>
          {priced.length > 0 ? (
            <ul
              aria-label="Pieces and directions"
              className="flex gap-x-2.5 whitespace-nowrap text-xs font-normal tabular-nums text-gray-300 dark:text-zinc-400"
            >
              {extras.map(({ Icon: ItemIcon, text, said }) => (
                <li key={said}>
                  <Tooltip tip={said}>
                    <span className="flex items-center gap-1">
                      <ItemIcon className="size-3 shrink-0" aria-hidden />
                      <span aria-hidden>{text}</span>
                      <span className="sr-only">{said}</span>
                    </span>
                  </Tooltip>
                </li>
              ))}
            </ul>
          ) : null}
        </span>
      </Stat>
      <Stat label="Total machining time" Icon={EndMillIcon}>
        <TotalFigure parts={parts} figures={figures}>
          {(total) => formatDuration(total.secondsTotal, { maxUnit: 'h', minUnit: 'm' })}
        </TotalFigure>
      </Stat>
      <Stat label="Total cost" Icon={SavingsIcon}>
        <TotalFigure parts={parts} figures={figures}>
          {(total) => formatCostTotal(total.costTotal)}
        </TotalFigure>
      </Stat>
      {/* Last, as on the dashboard: where the quote has got to, after what it comes to. */}
      <Stat label="Quote status">
        <div className="text-sm font-normal">{status}</div>
      </Stat>
    </div>
  )
}

/**
 * One figure of the strip, on its own card, with an icon beside it where it has one (see
 * `summary-icons`): a block for the parts, an end mill cutting stock for the machining time, and a
 * piggy bank for the cost.
 */
const Stat: FC<{ label: string; Icon?: FC<{ className?: string }>; children: ReactNode }> = ({
  label,
  Icon: StatIcon,
  children,
}) => (
  <Card className="flex min-w-0 items-center gap-3 px-4 py-3">
    {StatIcon ? (
      <span className="grid size-12 shrink-0 place-items-center text-gray-300/80 dark:text-zinc-400/80">
        <StatIcon className="size-11" />
      </span>
    ) : null}
    <div className="min-w-0">
      <div className="text-xs text-gray-300 dark:text-zinc-400">{label}</div>
      <div className="mt-1 text-lg font-semibold">{children}</div>
    </div>
  </Card>
)

/** The fields a row edits in place. */
const EDIT_FIELDS = [
  'name',
  'quantity',
  'machiningTime',
  'machiningCost',
  'materialCost',
  'setupCost',
  'flagNote',
] as const
type EditField = (typeof EDIT_FIELDS)[number]

const isEditField = (field: string): field is EditField =>
  EDIT_FIELDS.some((each) => each === field)

type EditingCell = { rowId: string | number; field: string }

/**
 * The cell being edited, or null for none. `@toolpath/ui` is built without `strictNullChecks`, so
 * its declarations leave out the null `useEditableGrid` starts at.
 */
const editingCellOf = (grid: { editingCell: EditingCell | null }): EditingCell | null =>
  grid.editingCell

/**
 * Where each figure is stored: the estimate group it overrides, and the field on it.
 *
 * Machining is stored for one piece, and material and setups for the run, which is how the part's
 * Estimate table has them. The row shows every figure for the run, so a machining figure typed
 * here is divided back to one piece before it is stored — see `applyEdit`.
 */
const FIGURE_PATCH: Record<
  Exclude<EditField, 'name' | 'quantity' | 'flagNote'>,
  { key: string; field: 'durationSeconds' | 'total'; perPiece: boolean }
> = {
  machiningTime: { key: MACHINING_KEY, field: 'durationSeconds', perPiece: true },
  machiningCost: { key: MACHINING_KEY, field: 'total', perPiece: true },
  materialCost: { key: MATERIALS_KEY, field: 'total', perPiece: false },
  setupCost: { key: SETUP_CHARGES_KEY, field: 'total', perPiece: false },
}

/** The overrides with one field set, or taken off when `value` is undefined. */
const withPatch = (
  patches: Record<string, LinePatch>,
  key: string,
  field: 'durationSeconds' | 'total',
  value: number | undefined,
): Record<string, LinePatch> => {
  const { [field]: _was, ...rest } = patches[key] ?? {}
  const patch: LinePatch = value === undefined ? rest : { ...rest, [field]: value }
  const { [key]: _old, ...others } = patches
  return Object.keys(patch).length === 0 ? others : { ...others, [key]: patch }
}

const roundMoney = (value: number): number => Math.round(value * 100) / 100

/** Why a row's menu item waits: the revision is a record, or an action is on its way. */
const READ_ONLY_REVISION = 'Read-only revision'
const WAIT_FOR_ACTION = 'Wait for the current action to finish'

/**
 * A split assembly's own row, as the grid knows it: apart from its parts' ids, since a migrated
 * assembly keeps its part's id.
 */
const assemblyRowId = (item: Pick<AssemblyItem, 'id'>): string => `assembly:${item.id}`

/** The grid's id for an item's own row, which a write to it is marked busy under. */
const rowIdOf = (item: AssemblyItem): string => (item.single ? item.lead.id : assemblyRowId(item))

/** Split assemblies' folds, kept as the page's other folds are (`foldStore`). */
const ASSEMBLY_FOLDS = foldStore('quote.assembly.')

/**
 * Which split assemblies have their parts folded away under their row, remembered per assembly
 * across visits. Every one starts expanded. Storage is read once for the list's assemblies, and
 * again only when they change.
 */
const useFoldedAssemblies = (
  items: ReadonlyArray<AssemblyItem>,
): {
  isFolded: (assemblyId: string) => boolean
  setFolded: (id: string, folded: boolean) => void
} => {
  const ids = items.flatMap((item) => (item.single ? [] : [item.id])).join('\n')
  const stored = useMemo(
    () => new Set(ids.split('\n').filter((id) => id !== '' && ASSEMBLY_FOLDS.read(id) === false)),
    [ids],
  )
  // Folded or unfolded here since, over what storage held.
  const [changed, setChanged] = useState<ReadonlyMap<string, boolean>>(new Map())
  return {
    isFolded: (assemblyId) => changed.get(assemblyId) ?? stored.has(assemblyId),
    setFolded: (assemblyId, folded) => {
      ASSEMBLY_FOLDS.write(assemblyId, !folded)
      setChanged((current) => new Map(current).set(assemblyId, folded))
    },
  }
}

/**
 * The parts of one revision, with what each comes to — and what can be changed about each, in
 * the row: its name and how many. What it is made of and on is read here, and changed on its plan.
 *
 * One row per assembly (`assemblyItems`). A part alone ×1 is its own row, as a part always was. A
 * split assembly is a group (`TreeGroup`): its row is the header, holding its name, quantity,
 * total and stage, approval and No quote — written to the assembly — and its caret folds away its
 * parts beneath, remembered per assembly. Each part shows its count and pieces, figures and
 * pipeline, a part counted 0 muted as not made.
 *
 * The figures come from the page, which totals them above the list too — see `usePartFigures`. A
 * write from a row answers with the part's estimate, which `update` re-prices that row from.
 */
export const PartList: FC<{
  parts: Array<PartSummary>
  /** Every part the page holds, so a list filtered or sorted still shows each assembly whole. */
  all?: ReadonlyArray<PartSummary>
  /** Where a part opens, for its link: on the page its stage works on, or on `tab`. */
  hrefFor: (part: PartSummary, tab?: PartTab) => string
  /**
   * Where a split assembly's row opens (`itemStagePath`): its own page on the tab its stage opens,
   * or the quote in Quote — or its page on `tab`.
   */
  assemblyHref: (item: AssemblyItem, tab?: PartTab) => string
  /** What opening a row opens, for the link's accessible name. */
  opens: (part: PartSummary) => string
  locked: boolean
  onChanged: () => void
  figures: ReadonlyMap<string, FiguresState>
  update: (partId: string, payload: EstimateStatePayload) => void
  /** The parts flagged, by id, with their notes. */
  flags: ReadonlyMap<string, PartFlag>
  /** Flag a part with a note, change the note, or clear the flag (`null`). */
  onFlag: (partId: string, note: string | null) => Promise<void>
  /** The parts a search matched, picked out among their assembly's; none without a search. */
  matched?: ((part: PartSummary) => boolean) | undefined
  /**
   * Why no group can be folded now: a search or filter narrows the list, and every group it shows
   * holds a part it kept, so each is held open to show it. Undefined while nothing narrows it.
   */
  heldOpen?: string | undefined
}> = ({
  parts,
  all = parts,
  hrefFor,
  assemblyHref,
  opens,
  locked,
  onChanged,
  figures,
  update,
  flags,
  onFlag,
  matched,
  heldOpen,
}) => {
  const { units } = useUnits()
  const toasts = Toast.useToastManager()
  const askUnsendRename = useAskUnsend('renameAssembly')
  const items = assemblyItems(parts, all)
  const { isFolded, setFolded } = useFoldedAssemblies(items)
  /**
   * Folded as it was left, unless the list is narrowed: then it is held open, whatever it was left
   * as, to show the part it kept. Its saved state stands, and is what it goes back to after.
   */
  const folded = (item: AssemblyItem) => heldOpen === undefined && isFolded(item.id)
  /**
   * Every row the grid edits: each part, and each split assembly's own row before its parts —
   * unless they are folded away under it, when the grid passes them over.
   */
  const rows = items.flatMap((item) =>
    item.single
      ? [item.lead]
      : [
          { ...assemblyStanding(item), id: assemblyRowId(item) },
          // Its parts marked: a part not marked is a body of its file, a line of its own below.
          ...(folded(item) ? [] : markedParts(item.parts)),
        ],
  )
  const splitOf = (rowId: string) =>
    items.find((item) => !item.single && assemblyRowId(item) === rowId)

  /** The headline names what did not happen; the server's own message says why, underneath. */
  const fail = (title: string, err: unknown, fallback: string) =>
    toasts.add(failed(title, reason(err, fallback)))

  /** Save to the part's estimate and price the row from what the server answered with. */
  const saveEstimate = async (
    part: PartSummary,
    input: Parameters<typeof savePartEstimate>[1],
    title: string,
  ) => {
    try {
      update(part.id, await savePartEstimate(part.id, input))
      // The quote as well: a quantity is what the quote document prices.
      onChanged()
    } catch (err) {
      fail(title, err, 'Could not save this part.')
    }
  }

  /**
   * Set how many of the part's assembly are quoted, and price again every row of it the list holds:
   * each one's pieces follow from the quantity.
   */
  const saveQuantity = async (part: PartSummary, quantity: number) => {
    try {
      await setAssemblyQuantity(part.assemblyId, quantity)
      await Promise.all(
        all
          .filter((row) => row.assemblyId === part.assemblyId)
          .map(async (row) => update(row.id, await fetchPartEstimate(row.id))),
      )
    } catch (err) {
      fail('Quantity not saved', err, 'Could not save the quantity.')
    } finally {
      // The quote as well: a quantity is what the quote document prices.
      onChanged()
    }
  }

  /** A split assembly's name, asked first on a sent quote; its approval stands. */
  const renameSplit = async (item: AssemblyItem, name: string) => {
    try {
      // Said no to unsending, nothing changed: nothing to read again.
      const renamed = await withUnsendRetry(async (unsend) => {
        await renameAssembly(item.id, name, { unsend })
        return true
      }, askUnsendRename)
      if (renamed) {
        onChanged()
      }
    } catch (err) {
      fail('Assembly not renamed', err, 'Could not rename the assembly.')
    }
  }

  /** A split assembly's own row edits its name and its quantity, at the assembly. */
  const applyAssemblyEdit = async (item: AssemblyItem, field: EditField, raw: string) => {
    if (field === 'name') {
      const name = raw.trim()
      if (name !== '' && name !== item.name) {
        await renameSplit(item, name)
      }
      return
    }
    const quantity = Number(raw)
    if (
      field === 'quantity' &&
      Number.isInteger(quantity) &&
      quantity >= 1 &&
      quantity <= MAX_ASSEMBLY_COUNT &&
      quantity !== item.lead.assemblyQuantity
    ) {
      await saveQuantity(item.lead, quantity)
    }
  }

  const applyEdit = async (partId: string, field: EditField, raw: string) => {
    const split = splitOf(partId)
    if (split) {
      await applyAssemblyEdit(split, field, raw)
      return
    }
    const part = rows.find((candidate) => candidate.id === partId)
    const state = figures.get(partId)
    if (!part) {
      return
    }
    if (field === 'flagNote') {
      const note = raw.trim()
      if (note === (flags.get(part.id)?.note ?? '')) {
        return
      }
      await flag(part, note)
      return
    }
    if (field === 'name') {
      const name = raw.trim()
      if (name === '' || name === part.name) {
        return
      }
      try {
        await renamePart(part.id, name)
        onChanged()
      } catch (err) {
        fail('Part not renamed', err, 'Could not rename the part.')
      }
      return
    }
    if (state?.state !== 'ready') {
      return
    }
    const current = state.figures
    // How many of its assembly are quoted, not the part's pieces: those follow from its count.
    if (field === 'quantity') {
      const quantity = Number(raw)
      if (
        !Number.isInteger(quantity) ||
        quantity < 1 ||
        quantity > MAX_ASSEMBLY_COUNT ||
        quantity === current.assemblyQuantity
      ) {
        return
      }
      await saveQuantity(part, quantity)
      return
    }
    /*
      A figure. Blank takes the override off, putting the figure back to what the estimate works
      out — the same as clearing the cell in the part's Estimate table. Anything else that is not
      a time or an amount is ignored rather than stored as nothing.
    */
    const target = FIGURE_PATCH[field]
    let value: number | undefined
    if (raw.trim() !== '') {
      const typed = target.field === 'durationSeconds' ? parseDuration(raw) : Number(raw)
      if (typed === null || !Number.isFinite(typed) || typed < 0) {
        return
      }
      const stored = target.perPiece ? typed / current.quantity : typed
      value = target.field === 'durationSeconds' ? Math.round(stored) : roundMoney(stored)
    }
    await saveEstimate(
      part,
      { patches: withPatch(current.patches, target.key, target.field, value) },
      'Figure not saved',
    )
  }

  /*
    A row edits only the stage its part is in: its figures — the estimate — in Estimate, once they
    are read; what it is made of and on — the plan's inputs — in Plan Part. A name and a flag's
    note are the row's own, any time.
  */
  const figuresEditable = (part: PartSummary) =>
    part.stage === 'estimate' && partMade(part) && figures.get(part.id)?.state === 'ready'
  /** A split assembly's row: its name any time, its quantity in Estimate, as a part's is. */
  const assemblyEditable = (row: PartSummary, field: string) =>
    field === 'name' || (field === 'quantity' && row.stage === 'estimate')
  /** Parts alone ×1: beneath a split assembly, a part’s quantity is its count, edited elsewhere. */
  const singles = new Set(items.flatMap((item) => (item.single ? [item.lead.id] : [])))

  const grid = useEditableGrid<PartSummary>({
    data: rows,
    fields: EDIT_FIELDS,
    getId: (part) => part.id,
    // The figures a field is written over have to be in before it can be written; a name does not.
    isFieldEditable: (part, field) =>
      !locked &&
      (splitOf(part.id)
        ? assemblyEditable(part, field)
        : field === 'name' ||
          (field === 'flagNote'
            ? flags.has(part.id)
            : (field !== 'quantity' || singles.has(part.id)) && figuresEditable(part))),
    // The grid commits only the fields it was given (`EDIT_FIELDS`).
    onCommit: (rowId, field, rawValue) => {
      if (isEditField(field)) {
        void applyEdit(String(rowId), field, rawValue)
      }
    },
    onBatchCommit: (cells, rawValue) => {
      for (const { rowId, field } of cells) {
        if (isEditField(field)) {
          void applyEdit(String(rowId), field, rawValue)
        }
      }
    },
  })
  const editingCell = editingCellOf(grid)

  /** What every cell needs from the grid. A cell handed no `onStartEdit` renders as text. */
  const cellHandlers = {
    editingCell,
    additionalCells: grid.additionalCells,
    modifierHeld: grid.modifierHeld,
    onToggleAdditional: grid.handleToggleAdditional,
    onSelectThrough: grid.handleSelectThrough,
    onExtendSelection: grid.handleExtendSelection,
    onCommit: grid.handleCommit,
    onNavigate: grid.handleNavigate,
    onCancel: grid.handleCancel,
  }
  const startEdit = (part: PartSummary, field: EditField) =>
    !locked && (field === 'name' || figuresEditable(part)) ? grid.handleStartEdit : undefined

  /** A write to an item's row: marked busy meanwhile, so a second press cannot race the first. */
  const writing = async (item: AssemblyItem, write: () => Promise<void>) => {
    const key = rowIdOf(item)
    setBusy((current) => new Set(current).add(key))
    try {
      await write()
    } finally {
      // Either way the quote is read again: its status, totals and document follow the write.
      onChanged()
      setBusy((current) => {
        const next = new Set(current)
        next.delete(key)
        return next
      })
    }
  }

  /**
   * Leave the part — its assembly — off the quote, or put it back. Nothing about it changes but
   * that: its estimates and sign-off are kept, so putting it back is where it was.
   */
  const setNoQuote = (item: AssemblyItem, noQuote: boolean) =>
    writing(item, async () => {
      try {
        await setAssemblyNoQuote(item.id, noQuote)
        // Leaving a part off moves it away from its flag: there is nothing left on it to come back to.
        for (const part of item.parts.filter((each) => noQuote && flags.has(each.id))) {
          await onFlag(part.id, null)
        }
      } catch (err) {
        const what = item.single ? 'Part' : 'Assembly'
        fail(
          noQuote ? `${what} not left off` : `${what} not put back`,
          err,
          `Could not change this ${what.toLowerCase()}.`,
        )
      }
    })

  /** Flag the part (or change its note), or clear the flag. */
  const flag = async (part: PartSummary, note: string | null) => {
    try {
      await onFlag(part.id, note)
    } catch (err) {
      fail(note === null ? 'Flag not cleared' : 'Part not flagged', err, 'Could not save the flag.')
    }
  }

  /** Raise a flag and go straight to its note, which is what a flag is for. */
  const raiseFlag = async (part: PartSummary) => {
    await flag(part, '')
    grid.handleStartEdit(part.id, 'flagNote')
  }

  const options = useStageOptions()
  /** Rows whose sign-off is being written, by the grid's id (`rowIdOf`). */
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set())

  /**
   * Move the part to another stage, as `moveFor` says — see `movePart` — or a split assembly, as
   * `moveForAssembly` says (`moveAssembly`): its Apply gone in while another part's state kept it
   * in Plan Part is said, as not moved.
   */
  const signOff = (item: AssemblyItem, to: PartStage) =>
    writing(item, async () => {
      const { lead } = item
      const what = item.single ? 'Part' : 'Assembly'
      try {
        if (item.single) {
          const estimate = await movePart(lead, to, options(lead.id))
          if (estimate) {
            update(lead.id, estimate)
          }
          return
        }
        const blocked = await moveAssembly(item, to, options(lead.id, 'assembly'))
        if (blocked) {
          toasts.add(failed(`${what} not moved`, blockedWords(blocked)))
        }
      } catch (err) {
        fail(`${what} not moved`, err, `Could not move this ${what.toLowerCase()}.`)
      }
    })

  /** Send a plan Toolpath refused again (billed). */
  const retry = async (part: PartSummary) => {
    try {
      await retryPart(part.id)
    } catch (err) {
      fail('Plan not sent again', err, 'Could not send this part’s plan.')
    } finally {
      onChanged()
    }
  }

  /**
   * A part's row: on its own, a part alone ×1, exactly as a part always was; beneath its split
   * assembly, its count and pieces in place of the quantity, its pipeline in place of the stage,
   * and counted 0, muted as not made, with no figures.
   */
  const partRow = (part: PartSummary, item: AssemblyItem, last = false) => {
    const state = figures.get(part.id)
    const beneath = !item.single
    const made = partMade(part)
    /** A figure's cell, empty for a part not made: it is not priced. */
    const ifMade = (cell: ReactNode) => (made ? cell : null)
    return (
      <PartRow
        key={part.id}
        name={part.name}
        href={hrefFor(part)}
        opens={opens(part)}
        muted={part.noQuote || !made}
        nested={beneath ? { last, matched: matched?.(part) ?? false } : undefined}
        thumbnail={
          <PartThumbnail
            partId={part.id}
            name={part.name}
            estimated={part.stage === 'quote'}
            analysis={part.state.kind}
            // No badge: the Status column says the same thing in words.
            hideStatus
            className={beneath ? 'ml-3 size-8' : 'size-11'}
          />
        }
        menu={
          <PartMenu
            part={part}
            href={hrefFor(part)}
            locked={locked}
            beneath={beneath}
            onChanged={onChanged}
          />
        }
        flagged={flags.has(part.id)}
        note={
          flags.has(part.id) ? (
            <FlagNote
              note={flags.get(part.id)?.note ?? ''}
              editing={editingCell?.rowId === part.id && editingCell.field === 'flagNote'}
              locked={locked}
              onEdit={() => grid.handleStartEdit(part.id, 'flagNote')}
              cell={(children) => (
                <EditableCell
                  rowId={part.id}
                  field="flagNote"
                  value={flags.get(part.id)?.note ?? ''}
                  type="text"
                  {...cellHandlers}
                >
                  {children}
                </EditableCell>
              )}
            />
          ) : null
        }
      >
        <div className="min-w-0 text-sm">
          {/*
                The name is the row's link like the rest of it — a click opens the part. Renaming is
                the pencil beside it, which is the only thing that turns the name into a field.
              */}
          {editingCell?.rowId === part.id && editingCell.field === 'name' ? (
            <Editable className="text-gray-600 dark:text-zinc-100">
              <EditableCell
                rowId={part.id}
                field="name"
                value={part.name}
                type="text"
                {...cellHandlers}
              >
                <span className="block truncate">{part.name}</span>
              </EditableCell>
            </Editable>
          ) : (
            <div className="flex h-5 min-w-0 items-center gap-0.5">
              <span className="truncate text-gray-600 dark:text-zinc-100">{part.name}</span>
              {/* Nothing to rename on a locked revision, where the name is part of what was
                      offered. Shown on the row's hover or focus, as the part page's pencil is. */}
              {locked ? null : (
                <Tooltip tip="Rename">
                  <button
                    type="button"
                    onClick={() => grid.handleStartEdit(part.id, 'name')}
                    aria-label={`Rename ${part.name}`}
                    className="pointer-events-auto relative z-10 shrink-0 rounded p-1 text-gray-300 opacity-0 transition group-focus-within/row:opacity-100 group-hover/row:opacity-100 [@media(hover:none)]:opacity-100 hover:bg-gray-100 hover:text-gray focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info/75 dark:text-zinc-400 dark:hover:bg-zinc-700 dark:hover:text-zinc-100"
                  >
                    <PencilSimpleIcon className="size-3.5" aria-hidden />
                  </button>
                </Tooltip>
              )}
            </div>
          )}
          {/*
                The size as soon as it is known, which is well before the times are. It is
                measured from the display mesh, and that is tessellated long before the part is
                planned — so a row can say how big a part is while it is still being priced.
              */}
          {part.sizeMm !== null || (part.size ?? '') !== '' ? (
            <div className="flex min-w-0 items-center gap-1.5 text-xs text-gray-300 dark:text-zinc-400">
              <span className="min-w-0 truncate">
                {part.sizeMm ? formatDimensions(part.sizeMm, units) : part.size}
              </span>
              {/* On the same line, in a badge that never wraps: a count per rule colour, and
                      on hover each rule broken with how many features break it. */}
              <DfmPills summary={part.dfm} />
            </div>
          ) : part.state.kind === 'inspection_failed' ? (
            // Where the size would be: why the file is not a part — too many shapes for one
            // request, say — which the status's tooltip would otherwise keep to itself.
            <div className="truncate text-xs text-warning-darken dark:text-warning">
              {part.state.error}
            </div>
          ) : !isAnalyzed(part.state) ? (
            <div
              className="my-0.5 h-3 w-28 animate-pulse rounded bg-gray-100 dark:bg-zinc-800"
              aria-hidden
            />
          ) : null}
          {/*
                Under the size: how many ways it has to be cut from, and with how many tools — with
                the size, what says how much handling a part takes before any figure does. Only once
                Toolpath has planned it.
              */}
          {state?.state === 'ready' && state.figures.directions.length > 0 ? (
            <div className="truncate text-xs text-gray-300 dark:text-zinc-400">
              <Tooltip tip="Directions the part is cut from, and the distinct tools it is cut with">
                <span>
                  {`${state.figures.directions.length} ${state.figures.directions.length === 1 ? 'direction' : 'directions'}, ${state.figures.tools} ${state.figures.tools === 1 ? 'tool' : 'tools'}`}
                </span>
              </Tooltip>
            </div>
          ) : null}
        </div>

        {/* Its small print, on lines as tall as the name's, sits a pixel low without the lift.
                Pulled out by its lines' padding, so their words start under the header's. */}
        <Editable className="-mx-2 -mt-px">
          <PartProfilesCell
            part={part}
            href={hrefFor(part, 'plan')}
            estimateHref={hrefFor(part, 'estimate')}
          />
        </Editable>

        {beneath ? (
          <CountCell part={part} />
        ) : (
          <Editable className="text-right tabular-nums text-gray-600 dark:text-zinc-100">
            {state?.state === 'ready' ? (
              <FigureCell
                rowId={part.id}
                field="quantity"
                value={state.figures.assemblyQuantity}
                type="number"
                onStartEdit={startEdit(part, 'quantity')}
                {...cellHandlers}
              >
                <span className="block">{state.figures.assemblyQuantity}</span>
              </FigureCell>
            ) : (
              <Figure state={state}>{() => null}</Figure>
            )}
          </Editable>
        )}

        <Editable className={FIGURE}>
          {ifMade(
            <Figure state={state}>
              {(figures) => (
                <MachiningCell
                  figures={figures}
                  cell={(field, value, children) => (
                    <FigureCell
                      rowId={part.id}
                      field={field}
                      value={value}
                      type="text"
                      onStartEdit={startEdit(part, field)}
                      {...cellHandlers}
                    >
                      {children}
                    </FigureCell>
                  )}
                />
              )}
            </Figure>,
          )}
        </Editable>

        {(
          [
            ['materialCost', 'material'],
            ['setupCost', 'setup'],
          ] as const
        ).map(([field, figure]) => (
          <Editable key={field} className={`hidden @4xl:block ${FIGURE}`}>
            {ifMade(
              <Figure state={state}>
                {(figures) => (
                  <BreakdownCell
                    figures={figures}
                    figure={figure}
                    cell={(value, children) => (
                      <FigureCell
                        rowId={part.id}
                        field={field}
                        value={value}
                        type="text"
                        onStartEdit={startEdit(part, field)}
                        {...cellHandlers}
                      >
                        {children}
                      </FigureCell>
                    )}
                  />
                )}
              </Figure>,
            )}
          </Editable>
        ))}
        {/* Plain text, not an editable box, so it needs no lift: it already sits on the line. */}
        <div className={`${FIGURE} min-w-0 text-sm`}>
          {ifMade(
            <Figure state={state}>
              {(figures) => (
                <>
                  <TotalCell figures={figures} />
                  {/* Beneath its assembly, a piece's price under the part's total. */}
                  {beneath ? (
                    <EachLine quantity={figures.quantity}>
                      {money(figures.costEach, figures.currency)}
                    </EachLine>
                  ) : null}
                </>
              )}
            </Figure>,
          )}
        </div>
        <div className={`flex min-w-0 items-center gap-0.5 ${STATUS_GAP}`}>
          {made ? (
            <PartStatusMenu
              part={part}
              flagged={flags.has(part.id)}
              busy={busy.has(part.id)}
              locked={locked}
              // Beneath its assembly, its stage, approval and No quote are the assembly's.
              {...(beneath
                ? { moves: [] }
                : { onNoQuote: (noQuote: boolean) => void setNoQuote(item, noQuote) })}
              onRetry={() => void retry(part)}
              onMove={(to) => void signOff(item, to)}
              onFlag={(raise) => void (raise ? raiseFlag(part) : flag(part, null))}
              variant="row"
            />
          ) : (
            <>
              <span className="text-sm text-gray-300 dark:text-zinc-400">{unmadeLabel(part)}</span>
              {/* A part made waits on its size: its analysis alone is sent (billed). */}
              {!locked && measureOffered(part, item.parts) ? (
                <Tooltip tip="Waiting for the stock body’s size">
                  <IconButton
                    aria-label={`Try again on ${part.name}`}
                    variant="muted"
                    disabled={busy.has(part.id)}
                    onClick={() => void retry(part)}
                    className="relative z-10"
                  >
                    <ArrowsClockwiseIcon weight="bold" aria-hidden />
                  </IconButton>
                </Tooltip>
              ) : null}
            </>
          )}
        </div>
      </PartRow>
    )
  }

  /**
   * A split assembly's own row: its name (renamed at the assembly), how many parts it has, its
   * quantity in assemblies, what its parts made come to, and its stage — moved, approved and left
   * off at the assembly. Nothing of a part's: those are on the parts' rows beneath.
   */
  const assemblyRow = (item: AssemblyItem) => {
    const rowId = assemblyRowId(item)
    const standing = assemblyStanding(item)
    const made = item.parts.filter(partMade)
    const { assemblyQuantity } = item.lead
    return (
      <PartRow
        key={rowId}
        name={item.name}
        href={assemblyHref(item)}
        opens={opens(item.lead)}
        muted={item.lead.noQuote}
        // No one part's picture: the assembly is all of them. Its caret folds its parts away.
        thumbnail={
          <div className="flex w-11 items-center">
            <TreeGroup.Toggle
              {...(heldOpen === undefined ? {} : { disabledReason: heldOpen })}
              className="pointer-events-auto relative z-10 -ml-1"
            />
            <StackIcon className="size-5 shrink-0 text-gray-300 dark:text-zinc-400" aria-hidden />
          </div>
        }
        menu={
          <AssemblyMenu
            item={item}
            href={assemblyHref(item)}
            countsHref={assemblyHref(item, 'estimate')}
            locked={locked}
            onRename={() => grid.handleStartEdit(rowId, 'name')}
            onChanged={onChanged}
          />
        }
        flagged={false}
        note={null}
      >
        <div className="min-w-0 text-sm">
          {editingCell?.rowId === rowId && editingCell.field === 'name' ? (
            <Editable className="text-gray-600 dark:text-zinc-100">
              <EditableCell
                rowId={rowId}
                field="name"
                value={item.name}
                type="text"
                {...cellHandlers}
              >
                <span className="block truncate">{item.name}</span>
              </EditableCell>
            </Editable>
          ) : (
            <div className="flex h-5 min-w-0 items-center gap-0.5">
              <span className="truncate font-semibold text-gray-600 dark:text-zinc-100">
                {item.name}
              </span>
              {locked ? null : (
                <Tooltip tip="Rename assembly">
                  <button
                    type="button"
                    onClick={() => grid.handleStartEdit(rowId, 'name')}
                    aria-label={`Rename ${item.name}`}
                    className="pointer-events-auto relative z-10 shrink-0 rounded p-1 text-gray-300 opacity-0 transition group-focus-within/row:opacity-100 group-hover/row:opacity-100 [@media(hover:none)]:opacity-100 hover:bg-gray-100 hover:text-gray focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info/75 dark:text-zinc-400 dark:hover:bg-zinc-700 dark:hover:text-zinc-100"
                  >
                    <PencilSimpleIcon className="size-3.5" aria-hidden />
                  </button>
                </Tooltip>
              )}
            </div>
          )}
          <div className="truncate text-xs text-gray-300 dark:text-zinc-400">
            {assemblyNote(item.parts)}
          </div>
        </div>

        {/* What its parts are made of and on is theirs, on their rows. */}
        <div />

        <Editable className="text-right tabular-nums text-gray-600 dark:text-zinc-100">
          <FigureCell
            rowId={rowId}
            field="quantity"
            value={assemblyQuantity}
            type="number"
            onStartEdit={
              !locked && assemblyEditable(standing, 'quantity') ? grid.handleStartEdit : undefined
            }
            {...cellHandlers}
          >
            <span className="block">{assemblyQuantity}</span>
          </FigureCell>
        </Editable>

        <div className={`${FIGURE} min-w-0 text-sm`}>
          <TotalFigure parts={made} figures={figures}>
            {(total) => formatDuration(total.secondsTotal, { maxUnit: 'h', minUnit: 'm' })}
          </TotalFigure>
        </div>
        <div className="hidden @4xl:block" />
        <div className="hidden @4xl:block" />
        <div className={`${FIGURE} min-w-0 text-sm font-medium`}>
          <TotalFigure parts={made} figures={figures}>
            {(total) => formatCostTotal(total.costTotal)}
          </TotalFigure>
        </div>
        <div className={`flex min-w-0 items-center gap-0.5 ${STATUS_GAP}`}>
          <PartStatusMenu
            part={standing}
            // A flag on any of its parts is settled before it moves.
            flagged={item.parts.some((part) => flags.has(part.id))}
            busy={busy.has(rowId)}
            locked={locked}
            moves={assemblyMoves(item.parts)}
            onMove={(to) => void signOff(item, to)}
            onNoQuote={(noQuote) => void setNoQuote(item, noQuote)}
            variant="row"
          />
        </div>
      </PartRow>
    )
  }

  return (
    <>
      {items.map((item) =>
        item.single ? (
          partRow(item.lead, item)
        ) : (
          <TreeGroup
            key={item.id}
            label={item.name}
            expanded={!folded(item)}
            onExpandedChange={(expanded) => setFolded(item.id, !expanded)}
          >
            <TreeGroup.Header>{assemblyRow(item)}</TreeGroup.Header>
            <TreeGroup.Items>
              {listed(item).map((part, index, shown) =>
                partRow(
                  part,
                  item,
                  index === shown.length - 1 && !(item.lead.assemblyBodiesUnmarked > 0),
                ),
              )}
              {item.lead.assemblyBodiesUnmarked > 0 ? (
                <BodiesNotQuoted
                  count={item.lead.assemblyBodiesUnmarked}
                  // Only while they can be marked: in Plan Part, the revision open.
                  href={item.lead.stage === 'setup' && !locked ? assemblyHref(item, 'plan') : null}
                  name={item.name}
                />
              ) : null}
            </TreeGroup.Items>
          </TreeGroup>
        ),
      )}
    </>
  )
}

/** The parts of an assembly listed beneath it: those marked, a body not quoted being none. */
const listed = (item: AssemblyItem): Array<PartSummary> => markedParts(item.parts)

/**
 * Beneath an assembly's parts, where its file has bodies not quoted: how many, quietly, and the
 * way to its Plan page, where they are marked, while they can be (`href`). A body not quoted is
 * no row of its own: it is not on the quote.
 */
const BodiesNotQuoted: FC<{ count: number; href: string | null; name: string }> = ({
  count,
  href,
  name,
}) => (
  <div
    data-bodies-not-quoted
    className="border-b border-gray-100 bg-gray-50/40 py-2 pl-16 pr-4 text-xs text-gray-300 last:border-0 dark:border-zinc-800 dark:bg-zinc-800/20 dark:text-zinc-400"
  >
    {href ? (
      <>
        {`${bodiesNotQuotedNote(count)} — `}
        <Link
          to={href}
          aria-label={`Choose parts of ${name}`}
          className="text-info underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info/75"
        >
          Choose parts
        </Link>
      </>
    ) : (
      bodiesNotQuotedNote(count)
    )}
  </div>
)

/**
 * A part's count per assembly beneath its assembly, and the pieces that come to: the assembly's
 * quantity times the count (`piecesOf`). Edited on its Estimate page, not here.
 */
const CountCell: FC<{ part: PartSummary }> = ({ part }) => {
  const pieces = piecesOf(part.assemblyQuantity, part)
  return (
    <div className={`${FIGURE} min-w-0 text-sm`}>
      <span className="block text-gray-600 dark:text-zinc-100">{`×${part.count}`}</span>
      {pieces > 0 ? (
        <span className="block text-xs text-gray-300 dark:text-zinc-400">
          {`${pieces} ${pieces === 1 ? 'piece' : 'pieces'}`}
        </span>
      ) : null}
    </div>
  )
}

/**
 * Machining for the run: its cost first, since the cost is what the quote adds up, and beneath it,
 * quieter, on one line, the time it stands for — one part's and, for more than one, the whole
 * quantity's, each marked so the two cannot be mistaken for each other. Cost and time are each the
 * estimate's to override, each a full-width field of its own (the time is typed for the whole
 * quantity), and show blue and bold once somebody typed them, as in the part's Estimate table.
 */
const MachiningCell: FC<{
  figures: PartFigures
  /** An editable field, given what its input starts from and what it shows. */
  cell: (field: 'machiningCost' | 'machiningTime', value: string, children: ReactNode) => ReactNode
}> = ({ figures, cell }) => {
  const { quantity, currency, breakdown } = figures
  const { machining } = breakdown
  const edited = 'font-semibold text-blue-500 dark:text-blue-300'
  const each = formatDuration(machining.secondsEach, { maxUnit: 'h', minUnit: 'm' })
  const run = formatDuration(machining.secondsEach * quantity, { maxUnit: 'h', minUnit: 'm' })
  return (
    <div className="min-w-0 tabular-nums">
      {cell(
        'machiningCost',
        String(roundMoney(machining.costEach * quantity)),
        <span
          className={`block truncate ${machining.costEdited ? edited : 'text-gray-600 dark:text-zinc-100'}`}
        >
          {money(machining.costEach * quantity, currency)}
        </span>,
      )}
      {/*
        Under the cost on the same pitch as the part's size under its name — the
        editable box reserves a full input's height, so it is pulled up to meet the cost's line.
        A flex box, so this lift adds to the cell's own rather than collapsing into it.
        Written as the Part cell's lines are: the figure in words, one to a line, top first.
      */}
      <div className="-mt-1 flex flex-col">
        {cell(
          'machiningTime',
          formatDuration(machining.secondsEach * quantity, { maxUnit: 'h' }),
          <span
            className={`flex min-w-0 flex-col items-end self-start text-xs leading-4 ${machining.timeEdited ? edited : 'text-gray-300 dark:text-zinc-400'}`}
          >
            <span className="whitespace-nowrap">{`${each} per part`}</span>
            {quantity > 1 ? (
              <span className="whitespace-nowrap">{`${run} for all ${quantity}`}</span>
            ) : null}
          </span>,
        )}
      </div>
    </div>
  )
}

/**
 * One figure of the breakdown for the run: material or setups. Blue and bold when somebody typed
 * it, as in the part's Estimate table, so a figure nobody worked out does not pass for one the
 * analysis did.
 */
const BreakdownCell: FC<{
  figures: PartFigures
  figure: 'material' | 'setup'
  /** The editable cell, given what its input starts from and what it shows. */
  cell: (value: string, children: ReactNode) => ReactNode
}> = ({ figures, figure, cell }) => {
  const { currency, breakdown } = figures
  const { cost, edited } = breakdown[figure]
  return (
    <div className="tabular-nums">
      {cell(
        String(roundMoney(cost)),
        <span
          className={`block ${edited ? 'font-semibold text-blue-500 dark:text-blue-300' : 'text-gray-600 dark:text-zinc-100'}`}
        >
          {money(cost, currency)}
        </span>,
      )}
    </div>
  )
}

/**
 * The part's total on the quote: what the row adds up to, and the figure the eye should land on
 * first. Underlined, quietly; it is worked out from the figures beside it, which are the ones to
 * type over.
 */
const TotalCell: FC<{ figures: PartFigures }> = ({ figures }) => (
  <div className="tabular-nums">
    <span className="block font-medium text-gray-600 underline decoration-gray-300 decoration-1 underline-offset-4 dark:text-zinc-100 dark:decoration-zinc-500">
      {money(figures.costTotal, figures.currency)}
    </span>
  </div>
)

/**
 * A cell that takes its own clicks and keys. The row beneath is a link, and a click on a cell
 * being edited, or Enter pressed in one, is not somebody asking to open the part.
 */
const Editable: FC<{ className?: string; children: ReactNode }> = ({ className, children }) => (
  <div
    role="presentation"
    className={`pointer-events-auto relative z-10 min-w-0 text-sm ${className ?? ''}`}
    onClick={(event) => event.stopPropagation()}
    onKeyDown={(event) => event.stopPropagation()}
  >
    {children}
  </div>
)

/**
 * A figure's cell, lifted onto the name's line (see {@link ON_NAME_LINE}), and an input tall
 * whether or not it can be edited now. The kit's cell draws its box only when it is editable;
 * read-only it is a bare line of text, which the lift would pull above the name, and the machining
 * time up over its cost. So a read-only figure is drawn in the same box, without the field.
 */
const FigureCell: FC<
  Omit<ComponentProps<typeof EditableCell>, 'onStartEdit'> & {
    onStartEdit?: ComponentProps<typeof EditableCell>['onStartEdit'] | undefined
  }
> = ({ onStartEdit, ...props }) => (
  <div className={ON_NAME_LINE}>
    {onStartEdit ? (
      <EditableCell {...props} onStartEdit={onStartEdit} />
    ) : (
      <div className="flex h-8 items-center">
        <div className="mx-0.5 -my-0.5 h-6 w-full py-1">{props.children}</div>
      </div>
    )}
  </div>
)

/**
 * A flag's note, on one line across the row: small print behind a little orange flag. A click
 * anywhere on it makes it a field; an empty note says so, so a flag raised in a hurry still says it
 * wants its words.
 */
const FlagNote: FC<{
  note: string
  editing: boolean
  locked: boolean
  onEdit: () => void
  cell: (children: ReactNode) => ReactNode
}> = ({ note, editing, locked, onEdit, cell }) =>
  editing ? (
    <Editable className="text-xs text-gray dark:text-zinc-300">
      {cell(<span className="block truncate">{note}</span>)}
    </Editable>
  ) : locked ? (
    <div className="flex min-w-0 items-center gap-1 text-xs text-gray dark:text-zinc-300">
      <FlagNoteLine note={note} />
    </div>
  ) : (
    // The whole line is the way in: a click anywhere on it edits the note. The pencil says so.
    <button
      type="button"
      onClick={onEdit}
      aria-label={note ? `Edit flag note: ${note}` : 'Add a flag note'}
      className="group/note pointer-events-auto relative z-10 -mx-1 flex min-w-0 max-w-full items-center gap-1 rounded px-1 text-left text-xs text-gray hover:bg-gray-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info/75 dark:text-zinc-300 dark:hover:bg-zinc-700"
    >
      <FlagNoteLine note={note} />
      <PencilSimpleIcon
        className="size-3 shrink-0 text-gray-300 group-hover/note:text-gray dark:text-zinc-400 dark:group-hover/note:text-zinc-100"
        aria-hidden
      />
    </button>
  )

/** The note's words behind its flag, or what an empty one asks for. */
const FlagNoteLine: FC<{ note: string }> = ({ note }) => (
  <>
    <FlagIcon weight="fill" className="size-3 shrink-0 text-orange-500" aria-hidden />
    <span className={`truncate ${note ? '' : 'italic text-gray-300 dark:text-zinc-500'}`}>
      {note || 'Add a note to say what to come back to'}
    </span>
  </>
)

/**
 * One row in the list: a part, or a split assembly's own row.
 *
 * The link covers the row rather than wrapping it, the way the dashboard's rows work: the row
 * also holds a menu and cells to edit, and a control inside an anchor is invalid markup that
 * browsers and screen readers disagree about.
 */
const PartRow: FC<{
  name: string
  href: string
  opens: string
  /** Faded: left off the quote, or a part not made. */
  muted: boolean
  /**
   * A part beneath its split assembly, on a quieter ground with the tree's guide down its edge:
   * the last of them ends the guide; one a search matched is picked out.
   */
  nested?: { last: boolean; matched: boolean } | undefined
  /** Its picture, in the first column. */
  thumbnail: ReactNode
  /** Its menu, in the last. */
  menu: ReactNode
  /** Flagged: an orange bar down the row's edge, with its note on one quiet line across it. */
  flagged: boolean
  note: ReactElement | null
  children: ReactNode
}> = ({ name, href, opens, muted, nested, thumbnail, menu, flagged, note, children }) => (
  <div
    data-matched={nested?.matched === true ? true : undefined}
    // The quote summary's tour points at the first row.
    data-tour="part-row"
    className={`group/row relative border-b border-gray-100 last:border-0 dark:border-zinc-800 ${
      flagged
        ? // Only an orange bar down the edge: enough to find it by, without shouting over the row.
          'shadow-[inset_3px_0_0_var(--color-orange-500)] '
        : ''
    }${
      nested?.matched
        ? 'bg-info-lighten/60 dark:bg-info/10 '
        : nested
          ? 'bg-gray-50/40 dark:bg-zinc-800/20 '
          : ''
    }hover:bg-gray-50 dark:hover:bg-zinc-800/50 ${
      // Faded, not hidden: it is still on the revision, and still opens, but is not on the quote.
      muted ? 'opacity-60' : ''
    }`}
  >
    {/* Open while it is still analysing too. The part page draws the model from the display mesh
        and waits for the times there, which is a better place to wait than here. */}
    <Link
      {...LIST_ROW}
      to={href}
      className="absolute inset-0 z-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info/75"
      aria-label={`${opens} for ${name}`}
    />
    {/* Down from under its assembly's caret, across to its thumbnail, meeting it halfway down: the
        row's padding and half the thumbnail. */}
    {nested ? (
      <TreeGuide
        last={nested.last}
        branchAt="1.75rem"
        className="pointer-events-none absolute inset-y-0 left-[19px] w-[9px]"
      />
    ) : null}
    <div className={`grid ${ROW_COLUMNS} pointer-events-none items-start! py-3 pl-4 pr-1`}>
      {thumbnail}
      {children}
      {/* Re-enables pointer events the row-wide overlay turned off for everything under it. */}
      <div className="pointer-events-auto relative z-10">{menu}</div>
      {/* The note, under the part's name and running to the menu: one line, the whole row wide. */}
      {note !== null ? <div className="col-start-2 col-end-[-2] mt-1 min-w-0">{note}</div> : null}
    </div>
  </div>
)

const PartMenu: FC<{
  part: PartSummary
  href: string
  locked: boolean
  /** One part of a split assembly, whose approval its delete takes back. */
  beneath: boolean
  onChanged: () => void
}> = ({ part, href, locked, beneath, onChanged }) => {
  const navigate = useNavigate()
  const { units } = useUnits()
  const { confirm } = Dialog.useDialog()
  const toasts = Toast.useToastManager()
  const askUnsend = useAskUnsend('deletePart')
  const [renaming, setRenaming] = useState(false)
  const [busy, setBusy] = useState(false)

  /** The headline names what did not happen; the server's own message says why, underneath. */
  const fail = (title: string, err: unknown, fallback: string) =>
    toasts.add(failed(title, reason(err, fallback)))

  /*
    The list holds a summary, not an estimate, so the items that need one fetch it when they are
    picked. Opening the menu is not a reason to price every part on the page.
  */
  const exportCsv = async () => {
    setBusy(true)
    try {
      const { estimate } = await loadPartEstimate(part.id)
      downloadCsv(csvFilename(part.name), toCsv(estimate, units))
    } catch (err) {
      fail('Part not exported', err, 'Could not export this part.')
    } finally {
      setBusy(false)
    }
  }

  const downloadSource = async () => {
    setBusy(true)
    try {
      download(await fetchPartSource(part.id), part.sourceFilename ?? part.name)
    } catch (err) {
      fail('CAD file not downloaded', err, 'Could not download the CAD file.')
    } finally {
      setBusy(false)
    }
  }

  const remove = async () => {
    if (!(await confirm(<DeletePartDialog name={part.name} />))) {
      return
    }
    try {
      // Saved answers nothing, as declining does: `true` tells the two apart.
      const deleted = await withUnsendRetry(
        async (unsend) => {
          await deletePart(part.id, { unsend })
          return true
        },
        () => askUnsend(beneath ? 'assembly' : 'part'),
      )
      if (!deleted) {
        return
      }
      onChanged()
    } catch (err) {
      fail('Part not deleted', err, 'Could not delete the part.')
    }
  }

  return (
    <>
      <Menu>
        <Menu.Trigger>
          <IconButton aria-label={`Actions for ${part.name}`} variant="muted" size="lg">
            <DotsThreeVerticalIcon weight="bold" />
          </IconButton>
        </Menu.Trigger>
        <Menu.Popover className="min-w-44">
          {/*
            Signing off and exporting wait on the machining times: there is no price to stand
            behind and nothing to put in the file. Viewing and renaming do not — the part page
            shows the model while the times are calculated. What the part is made and priced with
            is chosen in the row's Processes cell.
          */}
          <Menu.Item onClick={() => void navigate(href)}>View</Menu.Item>
          <Menu.Item
            onClick={() => setRenaming(true)}
            disabled={locked}
            description={locked ? READ_ONLY_REVISION : undefined}
          >
            Rename
          </Menu.Item>
          <Menu.Divider />
          {/* Available on a locked revision too: both only read, and a superseded version is
              exactly what somebody wants a copy of. */}
          <Menu.Item
            onClick={() => void exportCsv()}
            disabled={viewOf(part.state).figures !== 'shown' || busy}
            description={
              busy
                ? WAIT_FOR_ACTION
                : viewOf(part.state).figures !== 'shown'
                  ? 'No price to export yet'
                  : undefined
            }
          >
            Export CSV
          </Menu.Item>
          <Menu.Item onClick={() => void downloadSource()} disabled={busy}>
            Download CAD file
          </Menu.Item>
          <Menu.Divider />
          {/* Nothing to change on a superseded revision, which is a record of what was quoted. */}
          <Menu.Item
            onClick={() => void remove()}
            disabled={locked}
            description={locked ? READ_ONLY_REVISION : undefined}
          >
            <span className={locked ? '' : 'text-danger'}>Delete</span>
          </Menu.Item>
        </Menu.Popover>
      </Menu>

      {renaming ? (
        <RenamePartModal
          partId={part.id}
          name={part.name}
          onClose={() => setRenaming(false)}
          onRenamed={() => {
            setRenaming(false)
            onChanged()
          }}
        />
      ) : null}
    </>
  )
}

/**
 * A split assembly's menu: its page, and renaming or deleting the assembly — the whole file, every
 * part of it. A sent quote asks first (`withUnsendRetry`), in words for the assembly. In Quote,
 * where its row opens the quote, Counts opens its Estimate page, where its counts are edited.
 */
const AssemblyMenu: FC<{
  item: AssemblyItem
  href: string
  /** Its Estimate page: its quantity, its parts' counts and what they come to. */
  countsHref: string
  locked: boolean
  /** Rename it in its row, as the pencil beside its name does. */
  onRename: () => void
  onChanged: () => void
}> = ({ item, href, countsHref, locked, onRename, onChanged }) => {
  const navigate = useNavigate()
  const { confirm } = Dialog.useDialog()
  const toasts = Toast.useToastManager()
  const askUnsend = useAskUnsend('deleteAssembly')

  const remove = async () => {
    if (
      !(await confirm(
        <DeleteAssemblyDialog name={item.name} parts={markedParts(item.parts).length} />,
      ))
    ) {
      return
    }
    try {
      const deleted = await withUnsendRetry(async (unsend) => {
        await deleteAssembly(item.id, { unsend })
        return true
      }, askUnsend)
      // Null: they kept the quote sent, and nothing was deleted.
      if (deleted === null) {
        return
      }
      onChanged()
    } catch (err) {
      toasts.add(failed('Assembly not deleted', reason(err, 'Could not delete the assembly.')))
    }
  }

  return (
    <Menu>
      <Menu.Trigger>
        <IconButton aria-label={`Actions for ${item.name}`} variant="muted" size="lg">
          <DotsThreeVerticalIcon weight="bold" />
        </IconButton>
      </Menu.Trigger>
      <Menu.Popover className="min-w-44">
        <Menu.Item onClick={() => void navigate(href)}>View</Menu.Item>
        {item.lead.stage === 'quote' ? (
          <Menu.Item onClick={() => void navigate(countsHref)}>Counts</Menu.Item>
        ) : null}
        <Menu.Item
          onClick={onRename}
          disabled={locked}
          description={locked ? READ_ONLY_REVISION : undefined}
        >
          Rename assembly
        </Menu.Item>
        <Menu.Divider />
        {/* Nothing to change on a superseded revision, which is a record of what was quoted. */}
        <Menu.Item
          onClick={() => void remove()}
          disabled={locked}
          description={locked ? READ_ONLY_REVISION : undefined}
        >
          <span className={locked ? '' : 'text-danger'}>Delete assembly</span>
        </Menu.Item>
      </Menu.Popover>
    </Menu>
  )
}
