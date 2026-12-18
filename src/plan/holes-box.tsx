import {
  CaretDownIcon,
  CaretRightIcon,
  CaretUpDownIcon,
  CaretUpIcon,
  EyeIcon,
  EyeSlashIcon,
  XIcon,
} from '@phosphor-icons/react'
import { Button, cn, Combobox, IconButton, Tooltip } from '@toolpath/ui'
import type { StatedThread } from '@toolpath/plan'
import type { Units } from '@toolpath/quoting/units'
import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FC,
  type ReactNode,
} from 'react'
import { sortedHoles, type HolesSort, type HolesSortKeys } from './hole-groups'
import { LEVEL_ICONS, SplitMark } from './plan-tree'
import { GLASS } from './folder-details'
import {
  ThreadFields,
  ThreadPicker,
  ThreadWarning,
  WIDE_LIST,
  type ThreadActions,
  type ThreadView,
} from './threads'

/*
  The Holes box (D-11): the part's holes as a table, a row per group of identical holes, laid out as
  the Kennametal Tool Finder's Holes tab — "4×  ⌀5  ↓12" — with the folder each group is in and
  its thread. Narrow columns of a fixed width, so the table fits the right column as it is.
*/

/** A folder a group can be put in from the Holes box, with its colour; `id` null for Toolpath. */
export interface FolderChoice {
  id: string | null
  name: string
  /** Null for Toolpath, drawn as an empty dot. */
  color: string | null
}

/** A folder's dot, in its colour; Toolpath's, empty. */
const FolderDot: FC<{ color: string | null }> = ({ color }) =>
  color ? (
    <span aria-hidden className="size-2 shrink-0 rounded-full" style={{ backgroundColor: color }} />
  ) : (
    <span aria-hidden className="size-2 shrink-0 rounded-full border border-gray-400" />
  )

/** One row of the Holes box: a group of identical holes. */
export interface HolesRowView {
  key: string
  /** The group's name, for what reads it out: "4× M6×1 tapped hole ↧12 mm". */
  name: string
  count: number
  /** Its bore and depth, bare: the unit is the header's. */
  diameter: string
  depth: string
  /** What it sorts by (`sortedHoles`). */
  sortKeys: HolesSortKeys
  /** The folder it is in, by its number and colour, its name on hover; null for Toolpath's. */
  folder: { id: string; name: string; number: string; color: string } | null
  /**
   * Where the group can be put from here: the folders facing a way it is read from, and Toolpath
   * (`id` null). Null where it is read one way only, and moved with its folder's rows (D-20).
   */
  folders: ReadonlyArray<FolderChoice> | null
  thread: ThreadView
  /** Taken out of its group by hand: from where, for its split mark (D-13); null for none. */
  split: string | null
}

export interface HolesBoxView {
  /** "96 holes in 24 groups". */
  heading: string
  rows: ReadonlyArray<HolesRowView>
  /** The length unit its columns and its threads' steps are in. */
  unit: Units
  /** Said over the table where nothing in it can be changed here: Review Plan. */
  note: string | null
  /** The row under the pointer, those opened, and the one drawn alone, by key. */
  hover: string | null
  open: ReadonlySet<string>
  isolated: string | null
  /** A row to scroll to, opened from the part: its key, and when. */
  reveal?: { key: string; at: number } | undefined
}

export interface HolesBoxActions {
  onHover: (key: string | null) => void
  onToggle: (key: string) => void
  onIsolate: (key: string) => void
  /** Put a group in a folder, or with null leave it to Toolpath. */
  onFolder: (key: string, folderId: string | null) => void
  /** State a thread on every hole of a group, or with null make them plain. */
  onThread: (key: string, threading: StatedThread | null) => void
  /** Open a group's feature box over the box; absent where there is none to open (Review Plan). */
  onDetails?: (key: string) => void
  onClose: () => void
}

/** The Setup or frame column's head: a frame, as the tree draws one. */
const FrameIcon = LEVEL_ICONS.frame

const HEAD =
  'flex items-center gap-0.5 whitespace-nowrap rounded text-left text-xs font-semibold text-gray-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info/75'
/** A header cell, and a body cell: one inset, so each value sits under its head. */
const TH = 'px-1 pb-1.5 text-left align-bottom font-normal'
const TD = 'px-1 py-1 align-middle'

/**
 * A column's head: sorts by it, again the other way. `label` names it, holding the words it shows
 * (WCAG label in name); the cell says which way it is sorted (`aria-sort`).
 */
const Head: FC<{
  by: HolesSort['by']
  sort: HolesSort
  onSort: (sort: HolesSort) => void
  label: string
  className?: string
  children: ReactNode
}> = ({ by, sort, onSort, label, className, children }) => {
  const sorted = sort.by === by
  const Caret = !sorted ? null : sort.descending ? CaretDownIcon : CaretUpIcon
  return (
    <th
      className={cn(TH, className)}
      aria-sort={!sorted ? 'none' : sort.descending ? 'descending' : 'ascending'}
    >
      <button
        type="button"
        aria-label={label}
        onClick={() => onSort({ by, descending: sorted && !sort.descending })}
        className={HEAD}
      >
        {children}
        {Caret ? <Caret className="size-3" aria-hidden /> : null}
      </button>
    </th>
  )
}

/** The folder cell: a dropdown where the group can move from here, else its number and colour. */
const FolderCell: FC<{
  row: HolesRowView
  onFolder: HolesBoxActions['onFolder']
}> = ({ row, onFolder }) => {
  const shown = row.folder ? (
    <span className="flex items-center gap-1 tabular-nums">
      <FolderDot color={row.folder.color} />
      {row.folder.number}
    </span>
  ) : (
    <span className="text-gray-400">—</span>
  )
  if (!row.folders) {
    return (
      <Tooltip tip={row.folder?.name ?? 'Toolpath decides'}>
        <span>
          {shown}
          <span className="sr-only">{row.folder?.name ?? 'Toolpath decides'}</span>
        </span>
      </Tooltip>
    )
  }
  const choice = row.folders.find((each) => each.id === (row.folder?.id ?? null))
  return (
    <Combobox<FolderChoice>
      items={row.folders}
      value={choice ?? null}
      onValueChange={(next) => {
        if (next) {
          onFolder(row.key, next.id)
        }
      }}
      itemToStringLabel={(each) => each.name}
      itemToStringValue={(each) => each.id ?? 'toolpath'}
      isItemEqualToValue={(a, b) => a.id === b.id}
      size="md"
      variant="secondary"
    >
      <Tooltip tip={row.folder?.name ?? 'Toolpath decides'}>
        <Combobox.Trigger
          nativeButton
          aria-label={`Setup or frame of ${row.name}: ${row.folder?.name ?? 'Toolpath decides'}`}
          className="flex items-center gap-0.5 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info/75 disabled:cursor-not-allowed"
        >
          {shown}
          <CaretUpDownIcon className="size-3 text-gray-300" aria-hidden />
        </Combobox.Trigger>
      </Tooltip>
      {/* Wider than its cell: each folder's whole name. */}
      <Combobox.Popover className={WIDE_LIST}>
        <Combobox.List>
          {(each: FolderChoice) => (
            <Combobox.Item key={each.id ?? 'toolpath'} value={each}>
              <span className="flex items-center gap-2">
                <FolderDot color={each.color} />
                {each.name}
              </span>
            </Combobox.Item>
          )}
        </Combobox.List>
      </Combobox.Popover>
    </Combobox>
  )
}

/** One group's rows: its row, and opened, its thread's settings under it. */
const HolesRow: FC<{
  row: HolesRowView
  open: boolean
  /** Under the pointer, or opened: lit orange, as its holes are on the part. */
  lit: boolean
  isolated: boolean
  unit: Units
  actions: HolesBoxActions
  /** Keeps the row's element by its key, so a row opened from the part can be scrolled to. */
  onElement: (key: string, node: HTMLTableRowElement | null) => void
}> = memo(({ row, open, lit, isolated, unit, actions, onElement }) => {
  const { key } = row
  const threadActions = useMemo(
    (): ThreadActions => ({ onSet: (threading) => actions.onThread(key, threading) }),
    [actions, key],
  )
  const element = useCallback(
    (node: HTMLTableRowElement | null) => onElement(key, node),
    [onElement, key],
  )
  return (
    <>
      <tr
        ref={element}
        onMouseEnter={() => actions.onHover(key)}
        onMouseLeave={() => actions.onHover(null)}
        onFocus={() => actions.onHover(key)}
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) {
            actions.onHover(null)
          }
        }}
        className={cn(lit && 'bg-warning/10')}
      >
        <td className={TD}>
          {/* The caret folds the row open for its thread's settings, as a tree row's does. */}
          <button
            type="button"
            aria-expanded={open}
            aria-label={row.name}
            onClick={() => actions.onToggle(key)}
            className="flex items-center gap-1 rounded tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info/75"
          >
            {open ? (
              <CaretDownIcon className="size-3 shrink-0 text-gray-400" aria-hidden />
            ) : (
              <CaretRightIcon className="size-3 shrink-0 text-gray-400" aria-hidden />
            )}
            {row.count}×
          </button>
        </td>
        <td className={cn(TD, 'truncate tabular-nums')}>{row.diameter}</td>
        <td className={cn(TD, 'truncate tabular-nums')}>{row.depth}</td>
        <td className={TD}>
          <span className="flex items-center gap-0.5">
            <FolderCell row={row} onFolder={actions.onFolder} />
            <SplitMark split={row.split} />
          </span>
        </td>
        <td className={TD}>
          <span className="flex min-w-0 items-center gap-1">
            <span className="min-w-0 flex-1">
              <ThreadPicker view={row.thread} actions={threadActions} label={row.name} size="sm" />
            </span>
            <ThreadWarning view={row.thread} />
          </span>
        </td>
        <td className={cn(TD, 'px-0')}>
          <Tooltip tip={isolated ? 'Show the whole part' : 'Draw only these holes'}>
            <IconButton
              aria-label={`Isolate ${row.name}`}
              aria-pressed={isolated}
              variant="muted"
              size="sm"
              onClick={() => actions.onIsolate(key)}
            >
              {isolated ? <EyeSlashIcon /> : <EyeIcon />}
            </IconButton>
          </Tooltip>
        </td>
      </tr>
      {open ? (
        <tr className="bg-warning/5">
          <td colSpan={6} className="pb-3 pl-5 pr-2 pt-1">
            <div className="flex flex-col gap-2">
              <ThreadFields view={row.thread} actions={threadActions} units={unit} />
              {actions.onDetails ? (
                <span className="flex">
                  <Button variant="muted" size="sm" onClick={() => actions.onDetails?.(key)}>
                    All options and details →
                  </Button>
                </span>
              ) : null}
            </div>
          </td>
        </tr>
      ) : null}
    </>
  )
})
HolesRow.displayName = 'HolesRow'

/**
 * The Holes box: a row per group of identical holes, each opened for its thread's settings. Its
 * rows are drawn again only as their own state changes: give it the same `rows` and `actions` for a
 * hover, and only the rows lit and put out draw again.
 */
export const HolesBox: FC<{ view: HolesBoxView; actions: HolesBoxActions }> = ({
  view,
  actions,
}) => {
  const [sort, setSort] = useState<HolesSort>({ by: 'diameter', descending: false })
  const rows = useMemo(() => sortedHoles(view.rows, sort, (row) => row.sortKeys), [view.rows, sort])
  // A row opened from the part comes into view.
  const shown = useRef(new Map<string, HTMLTableRowElement>())
  const onElement = useCallback((key: string, node: HTMLTableRowElement | null) => {
    if (node) {
      shown.current.set(key, node)
    } else {
      shown.current.delete(key)
    }
  }, [])
  const reveal = view.reveal
  useEffect(() => {
    if (reveal) {
      shown.current.get(reveal.key)?.scrollIntoView({ block: 'nearest' })
    }
  }, [reveal])
  return (
    <section aria-label="Holes" className={GLASS}>
      <header className="flex items-start gap-2 p-3 pb-2">
        <div className="min-w-0 flex-1">
          <h2 className="text-base font-bold text-gray-600 dark:text-zinc-50">Holes</h2>
          <p className="text-sm text-gray-400">{view.heading}</p>
          {view.note ? <p className="text-sm text-gray dark:text-zinc-300">{view.note}</p> : null}
        </div>
        <Tooltip tip="Close Holes">
          <IconButton aria-label="Close Holes" variant="muted" size="lg" onClick={actions.onClose}>
            <XIcon weight="bold" />
          </IconButton>
        </Tooltip>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
        <table className="w-full table-fixed border-collapse text-sm">
          {/* Fixed widths, the thread taking the rest: the table fits the column as it is. */}
          <colgroup>
            <col className="w-12" />
            <col className="w-11" />
            <col className="w-[4.25rem]" />
            <col className="w-10" />
            <col />
            <col className="w-7" />
          </colgroup>
          <thead>
            <tr>
              {/* The caret's room first, so the count sits under its head. */}
              <Head by="count" sort={sort} onSort={setSort} label="Hole count" className="pl-5">
                Hole
              </Head>
              <Head by="diameter" sort={sort} onSort={setSort} label="Diameter">
                ⌀
              </Head>
              <Head by="depth" sort={sort} onSort={setSort} label={`Depth ${view.unit}`}>
                Depth {view.unit}
              </Head>
              <Head by="folder" sort={sort} onSort={setSort} label="Setup or frame">
                <FrameIcon className="size-3.5" aria-hidden />
              </Head>
              <Head by="thread" sort={sort} onSort={setSort} label="Thread">
                Thread
              </Head>
              <th className={TH}>
                <span className="sr-only">Isolate</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const open = view.open.has(row.key)
              return (
                <HolesRow
                  key={row.key}
                  row={row}
                  open={open}
                  lit={open || view.hover === row.key}
                  isolated={view.isolated === row.key}
                  unit={view.unit}
                  actions={actions}
                  onElement={onElement}
                />
              )
            })}
          </tbody>
        </table>
      </div>
    </section>
  )
}
