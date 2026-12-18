import { CaretDownIcon, CheckIcon, DotsThreeVerticalIcon, PlusIcon } from '@phosphor-icons/react'
import {
  Button,
  Dialog,
  EditableCell,
  EmptyState,
  IconButton,
  Menu,
  Toast,
  Tooltip,
  cn,
  useEditableGrid,
} from '@toolpath/ui'
import { Fragment, useLayoutEffect, useRef, useState, type FC, type ReactElement } from 'react'
import { LIST_ROW, onListKeyDown } from '../common/list-nav'
import { Loading } from '../common/loading'
import { failed, reason } from '../common/toast-message'
import { EditRowButton } from './edit-row-button'
import { uniqueName } from './profile-cells'
import { DeleteProfileDialog, removeConfirmingProcesses } from './profile-list'
import { useProfiles } from './use-profiles'

/** What a cell's edit makes of a profile: its input with the change in, or why it can't be. */
export type Applied<Input> = { input: Input } | { error: string }

/** A cell typed into: a name or a figure. */
interface TextEdit<Summary, Input> {
  kind: 'text'
  /** What the cell's input opens with. */
  raw: (profile: Summary) => string | number
  apply: (raw: string, input: Input) => Applied<Input>
}

/** A cell chosen from a short list: a material's family, a profile's email template. */
interface ChoiceEdit<Summary, Input> {
  kind: 'choice'
  options: ReadonlyArray<{ id: string; name: string }>
  loading?: boolean
  current: (profile: Summary) => string
  apply: (id: string, input: Input) => Input
}

/**
 * A cell that opens a panel under its row: a setting too large for a cell, such as a profile's
 * delivery options. One panel is open in a table at a time.
 */
interface PanelEdit<Summary, Input> {
  kind: 'panel'
  /** The cell, told whether its panel is open and how to open or close it. */
  cell: (said: string, text: string, open: boolean, onToggle: () => void) => ReactElement
  /** The panel, given what saves the row with a change in. */
  panel: (profile: Summary, save: (input: Input) => void) => ReactElement
}

/**
 * The least a column is wide, so its cell keeps room to type in beside a column that fills the
 * table.
 */
const TYPING_WIDTH = 'min-w-28'

/** A summary cell that opens a panel under its row. */
export const ProfilePanelCell: FC<{
  said: string
  action: string
  summary: string
  open: boolean
  onToggle: () => void
}> = ({ said, action, summary, open, onToggle }) => (
  <Tooltip tip={action}>
    <button
      type="button"
      aria-expanded={open}
      aria-label={`${said}. ${action}`}
      onClick={onToggle}
      className="flex w-full min-w-0 items-center gap-1 rounded px-1.5 py-1 text-left hover:bg-gray-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info/75 dark:hover:bg-zinc-800"
    >
      <span className="min-w-0 flex-1 truncate">{summary}</span>
      <CaretDownIcon
        className={cn(
          'size-3 shrink-0 text-gray-300 transition-transform dark:text-zinc-400',
          open ? 'rotate-180' : null,
        )}
        aria-hidden
      />
    </button>
  </Tooltip>
)

export interface ProfileColumn<Summary, Input> {
  field: string
  label: string
  /** Right-aligned, as figures are. */
  numeric?: boolean
  /** A width class for the column, where its content wants one. */
  width?: string
  /** Takes the width the other columns leave, truncating longer cell values. */
  fill?: boolean
  /** A width class the column grows to at most, truncating longer cell values. */
  max?: string
  /** What the cell reads as when it isn't being edited. */
  text: (profile: Summary) => string
  edit: TextEdit<Summary, Input> | ChoiceEdit<Summary, Input> | PanelEdit<Summary, Input>
}

/**
 * Where a table's rows come from and go to: one kind of profile (any `ProfileKind` serves), or
 * anything else kept the same way, such as customers.
 */
export interface TableSource<Summary, Input> {
  /** Singular, lower case — "machine profile" — for the sentences the table builds around it. */
  noun: string
  api: {
    list: () => Promise<Array<Summary>>
    create: (input: Input) => Promise<Summary>
    update: (id: string, input: Input) => Promise<Summary>
    remove: (id: string, deleteProcesses?: ReadonlyArray<string>) => Promise<unknown>
  }
  toInput: (row: Summary) => Input
  sent?: (edited: Input, opened: Input) => Input
  /** What a duplicate starts as, where a copy can't keep everything: ids of its own, say. */
  copy?: (input: Input) => Input
  canDelete?: (row: Summary, rows: ReadonlyArray<Summary>) => boolean
  deleteMessage?: string
}

/**
 * How a row is named, for the name a new or duplicated row is saved under: read from its input and
 * written back, and the column that opens for a new row to be typed over.
 */
export interface Naming<Input> {
  field: string
  get: (input: Input) => string
  set: (input: Input, name: string) => Input
}

const BY_NAME: Naming<{ name: string }> = {
  field: 'name',
  get: (input) => input.name,
  set: (input, name) => ({ ...input, name }),
}

/** A row's own button beside its menu, for what a row is opened for most; or an item in the menu. */
export interface RowAction {
  label: string
  onClick: () => void
}

interface Problem {
  field: string
  message: string
}

/**
 * One kind of the workspace's profiles as a table edited where it stands: a row per profile, a
 * column per setting, every cell saved as it is left — a shop keeps several of these and compares
 * them, which a list of names that each open a dialog makes hard.
 *
 * A change shows at once and goes to the server one save at a time per row, so two cells left in
 * quick succession can't land out of order. A save the server refuses puts the row back as it was
 * and keeps the cell outlined, with the reason under the row, until the next edit of that row.
 * A new profile is saved straight away under a name nobody has used, and its name cell opens to be
 * typed over.
 */
export const ProfileTable = <Summary extends { id: string; name: string }, Input>({
  kind,
  columns,
  blank,
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a table that omits naming has inputs with a `name`, as the prop says; a default cannot depend on the type argument
  naming = BY_NAME as unknown as Naming<Input>,
  deleteDialog,
  rowButton,
  menuItems,
}: {
  kind: TableSource<Summary, Input>
  columns: ReadonlyArray<ProfileColumn<Summary, Input>>
  /** What a new row starts as, named `New <noun>` before it is given a name nobody has used. */
  blank: () => Input
  /** Omitted, a row is its input's `name`. */
  naming?: Naming<Input>
  /** The confirmation a Delete asks; omitted, the profiles' own. */
  deleteDialog?: (row: Summary) => ReactElement
  /** A button on every row beside its menu, given what reloads the table. */
  rowButton?: (row: Summary, reload: () => void) => RowAction
  /** Further items for a row's menu, above Duplicate. */
  menuItems?: (row: Summary, save: (input: Input, field: string) => void) => Array<RowAction>
}) => {
  const { profiles, loading, error, reload } = useProfiles(kind.api.list)
  const [rows, setRows] = useState<Array<Summary>>([])
  const rowsRef = useRef(rows)
  useLayoutEffect(() => {
    rowsRef.current = rows
  })
  const [problems, setProblems] = useState<Record<string, Problem>>({})
  const [adding, setAdding] = useState(false)
  /** A row just added, whose name opens for typing once it is on screen. */
  const [opening, setOpening] = useState<string | null>(null)
  /** The one panel open under a row, or null: none to begin with. */
  const [openPanel, setOpenPanel] = useState<{ rowId: string; field: string } | null>(null)
  const queues = useRef(new Map<string, Promise<void>>())
  const { confirm } = Dialog.useDialog()
  const toasts = Toast.useToastManager()

  // A freshly loaded list replaces the rows as it renders, not an effect later: otherwise the table
  // shows "none yet" for a frame between the list arriving and the rows taking it.
  const [loaded, setLoaded] = useState(profiles)
  if (loaded !== profiles) {
    setLoaded(profiles)
    setRows(profiles)
  }

  const replace = (id: string, profile: Summary) =>
    setRows((current) => current.map((row) => (row.id === id ? profile : row)))

  const setProblem = (id: string, problem: Problem | null) =>
    setProblems((current) => {
      if (problem) {
        return { ...current, [id]: problem }
      }
      return Object.fromEntries(Object.entries(current).filter(([key]) => key !== id))
    })

  const save = (profile: Summary, field: string, input: Input) => {
    setProblem(profile.id, null)
    replace(profile.id, { ...profile, ...input })
    const sent = kind.sent?.(input, kind.toInput(profile)) ?? input
    const run = async () => {
      try {
        replace(profile.id, await kind.api.update(profile.id, sent))
      } catch (err) {
        replace(profile.id, profile)
        setProblem(profile.id, {
          field,
          message: reason(err, `Could not save the ${kind.noun}.`),
        })
      }
    }
    const queued = (queues.current.get(profile.id) ?? Promise.resolve()).then(run)
    queues.current.set(profile.id, queued)
  }

  /** A change to one cell, saved unless it changes nothing or can't be read. */
  const change = (profile: Summary, field: string, applied: Applied<Input>) => {
    if ('error' in applied) {
      setProblem(profile.id, { field, message: applied.error })
      return
    }
    if (JSON.stringify(applied.input) === JSON.stringify(kind.toInput(profile))) {
      setProblem(profile.id, null)
      return
    }
    save(profile, field, applied.input)
  }

  const textFields = columns.filter((column) => column.edit.kind === 'text').map((c) => c.field)
  const grid = useEditableGrid<Summary>({
    data: rows,
    fields: textFields,
    getId: (profile) => profile.id,
    onCommit: (rowId, field, raw) => {
      const profile = rowsRef.current.find((row) => row.id === rowId)
      const edit = columns.find((column) => column.field === field)?.edit
      if (profile && edit?.kind === 'text') {
        change(profile, field, edit.apply(raw, kind.toInput(profile)))
      }
    },
  })

  // A row just added opens its name for typing in the render that first has it.
  if (opening !== null && rows.some((row) => row.id === opening)) {
    setOpening(null)
    grid.handleStartEdit(opening, naming.field)
  }

  const add = async (input: Input, after?: string): Promise<Summary | null> => {
    setAdding(true)
    try {
      const created = await kind.api.create(
        naming.set(
          input,
          uniqueName(
            naming.get(input),
            rowsRef.current.map((row) => row.name),
          ),
        ),
      )
      setRows((current) => {
        const at = after ? current.findIndex((row) => row.id === after) + 1 : 0
        return at > 0
          ? [...current.slice(0, at), created, ...current.slice(at)]
          : [...current, created]
      })
      return created
    } catch (err) {
      toasts.add(failed('Not added', reason(err, `Could not add the ${kind.noun}.`)))
      return null
    } finally {
      setAdding(false)
    }
  }

  const addNew = async () => {
    const created = await add(naming.set(blank(), `New ${kind.noun}`))
    if (created) {
      setOpening(created.id)
    }
  }

  const remove = async (profile: Summary) => {
    if (
      !(await confirm(
        deleteDialog?.(profile) ?? (
          <DeleteProfileDialog noun={kind.noun} name={profile.name} message={kind.deleteMessage} />
        ),
      ))
    ) {
      return
    }
    try {
      if (
        !(await removeConfirmingProcesses(profile.name, confirm, (deleteProcesses) =>
          kind.api.remove(profile.id, deleteProcesses),
        ))
      ) {
        return
      }
      setRows((current) => current.filter((row) => row.id !== profile.id))
      setProblem(profile.id, null)
    } catch (err) {
      // Under the row as well as in a toast: the row it is about is still here.
      const message = reason(err, `Could not delete the ${kind.noun}.`)
      setProblem(profile.id, { field: '', message })
      toasts.add(failed('Not deleted', message))
    }
  }

  const isOpen = (profile: Summary, column: ProfileColumn<Summary, Input>): boolean =>
    openPanel?.rowId === profile.id && openPanel.field === column.field

  /** The panel open under a row, or null. */
  const panelOf = (profile: Summary): ReactElement | null => {
    const column = columns.find((candidate) => isOpen(profile, candidate))
    return column?.edit.kind === 'panel'
      ? column.edit.panel(profile, (input) => change(profile, column.field, { input }))
      : null
  }

  const cellHandlers = {
    editingCell: grid.editingCell,
    onStartEdit: grid.handleStartEdit,
    onCommit: grid.handleCommit,
    onNavigate: grid.handleNavigate,
    onCancel: grid.handleCancel,
  }

  const cell = (profile: Summary, column: ProfileColumn<Summary, Input>) => {
    const text = column.text(profile)
    // The first cell of each row is where Up and Down move between rows, as in the app's lists.
    const rowMarker = column === columns[0] ? LIST_ROW : {}
    const said = `${column.label} for ${profile.name}: ${text}`
    if (column.edit.kind === 'panel') {
      const open = isOpen(profile, column)
      return column.edit.cell(said, text, open, () =>
        setOpenPanel(open ? null : { rowId: profile.id, field: column.field }),
      )
    }
    if (column.edit.kind === 'choice') {
      const { edit } = column
      return (
        <ChoiceCell
          marker={rowMarker}
          said={said}
          text={text}
          options={edit.options}
          loading={edit.loading ?? false}
          current={edit.current(profile)}
          onChoose={(id) =>
            change(profile, column.field, { input: edit.apply(id, kind.toInput(profile)) })
          }
        />
      )
    }
    return (
      <EditableCell
        rowId={profile.id}
        field={column.field}
        value={column.edit.raw(profile)}
        type="text"
        {...cellHandlers}
      >
        {/* A button inside, so the cell can be reached and opened from the keyboard: the kit's
            display is a plain element that only a click opens. */}
        <button
          type="button"
          {...rowMarker}
          aria-label={`${said}. Edit`}
          className={cn(
            'block w-full truncate rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info/75',
            column.numeric ? 'text-right' : 'text-left',
          )}
        >
          {text}
        </button>
      </EditableCell>
    )
  }

  return (
    <>
      <div className="mb-3 flex items-center justify-end">
        <Button variant="secondary" onClick={() => void addNew()} disabled={adding || loading}>
          <span className="flex items-center gap-1">
            <PlusIcon className="size-3.5" aria-hidden />
            New {kind.noun}
          </span>
        </Button>
      </div>

      {error ? (
        <p role="alert" className="mb-2 text-sm text-danger">
          {error}
        </p>
      ) : null}

      <div className="overflow-x-auto rounded-xl border border-gray-100 bg-white dark:border-zinc-800 dark:bg-zinc-900">
        {loading ? (
          <Loading />
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-gray-100 text-xs text-gray-300 dark:border-zinc-800 dark:text-zinc-400">
                {columns.map((column) => (
                  <th
                    key={column.field}
                    scope="col"
                    className={cn(
                      'px-2 py-2 font-semibold first:pl-3',
                      column.numeric ? 'text-right' : 'text-left',
                      column.fill ? cn('w-full', column.width) : (column.width ?? TYPING_WIDTH),
                    )}
                  >
                    {column.label}
                  </th>
                ))}
                <th scope="col" className={rowButton ? 'w-24' : 'w-10'}>
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            {/* oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- the arrow keys move between the rows' controls as their keydown bubbles up to the body; the body is no control itself, and a wrapper would break the table */}
            <tbody onKeyDown={onListKeyDown}>
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={columns.length + 1}>
                    <EmptyState size="compact" title="None yet" />
                  </td>
                </tr>
              ) : null}
              {/* oxlint-disable-next-line react/refs -- each row's panel gets a callback that saves through the save queue's ref; the panel calls it at its own edits, never while the table renders */}
              {rows.map((profile) => {
                const problem = problems[profile.id]
                const panel = panelOf(profile)
                return (
                  <Fragment key={profile.id}>
                    <tr
                      className={cn(
                        'text-gray-600 dark:text-zinc-100',
                        problem || panel
                          ? null
                          : 'border-b border-gray-100 last:border-0 dark:border-zinc-800',
                      )}
                    >
                      {columns.map((column) => (
                        <td
                          key={column.field}
                          className={cn(
                            'px-2 py-1 first:pl-3',
                            column.numeric ? 'text-right tabular-nums' : null,
                            column.fill ? 'w-full max-w-0' : column.max,
                          )}
                        >
                          <div
                            data-invalid={problem?.field === column.field ? '' : undefined}
                            className={cn(
                              'rounded',
                              problem?.field === column.field ? 'ring-1 ring-danger' : null,
                            )}
                          >
                            {cell(profile, column)}
                          </div>
                        </td>
                      ))}
                      <td className="whitespace-nowrap pr-1 text-right">
                        <span className="inline-flex items-center gap-0.5">
                          {rowButton ? (
                            <RowButton name={profile.name} {...rowButton(profile, reload)} />
                          ) : null}
                          <RowMenu
                            name={profile.name}
                            items={
                              menuItems?.(profile, (input, field) =>
                                change(profile, field, { input }),
                              ) ?? []
                            }
                            canDelete={kind.canDelete?.(profile, rows) !== false}
                            disabled={adding}
                            onDuplicate={() => {
                              const original = kind.toInput(profile)
                              const input = kind.copy?.(original) ?? original
                              void add(naming.set(input, `${naming.get(input)} copy`), profile.id)
                            }}
                            onDelete={() => void remove(profile)}
                            small={Boolean(rowButton)}
                          />
                        </span>
                      </td>
                    </tr>
                    {panel ? (
                      <tr
                        className={
                          problem
                            ? undefined
                            : 'border-b border-gray-100 last:border-0 dark:border-zinc-800'
                        }
                      >
                        <td colSpan={columns.length + 1} className="p-0">
                          {panel}
                        </td>
                      </tr>
                    ) : null}
                    {problem ? (
                      <tr className="border-b border-gray-100 last:border-0 dark:border-zinc-800">
                        <td colSpan={columns.length + 1} className="px-3 pb-2 text-xs text-danger">
                          <div role="alert">{problem.message}</div>
                        </td>
                      </tr>
                    ) : null}
                  </Fragment>
                )
              })}
            </tbody>
          </table>
        )}
      </div>
    </>
  )
}

/** A cell picked from a short list, as the parts list picks a part's material: the current choice ticked. */
const ChoiceCell = ({
  marker,
  said,
  text,
  options,
  loading,
  current,
  onChoose,
}: {
  marker: object
  said: string
  text: string
  options: ReadonlyArray<{ id: string; name: string }>
  loading: boolean
  current: string
  onChoose: (id: string) => void
}) => (
  <Menu>
    <Menu.Trigger
      nativeButton
      render={
        <button
          type="button"
          {...marker}
          aria-label={`${said}. Change`}
          className="flex w-full min-w-0 items-center gap-1 rounded px-1.5 py-1 text-left hover:bg-gray-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info/75 dark:hover:bg-zinc-800"
        >
          <span className="min-w-0 flex-1 truncate">{text}</span>
          <CaretDownIcon className="size-3 shrink-0 text-gray-300 dark:text-zinc-400" aria-hidden />
        </button>
      }
    />
    <Menu.Popover className="min-w-48">
      {loading && options.length === 0 ? <Menu.Item disabled>Loading…</Menu.Item> : null}
      {options.map((option) => {
        const chosen = option.id === current
        return (
          <Menu.Item key={option.id} onClick={() => (chosen ? undefined : onChoose(option.id))}>
            <span className="flex items-center gap-2">
              <span className="size-3.5 shrink-0">
                {chosen ? (
                  <CheckIcon weight="bold" className="size-3.5 text-info" aria-hidden />
                ) : null}
              </span>
              {option.name}
            </span>
          </Menu.Item>
        )
      })}
    </Menu.Popover>
  </Menu>
)

/** A pencil, its label in the tooltip and, with the row it is for, to a screen reader. */
const RowButton = ({ name, label, onClick }: RowAction & { name: string }) => (
  <EditRowButton tip={label} label={`${label} for ${name}`} onClick={onClick} />
)

const RowMenu = ({
  name,
  small,
  items,
  canDelete,
  disabled,
  onDuplicate,
  onDelete,
}: {
  name: string
  /** Beside a pencil, the menu steps back. */
  small: boolean
  items: Array<RowAction>
  canDelete: boolean
  disabled: boolean
  onDuplicate: () => void
  onDelete: () => void
}) => (
  <Menu>
    <Menu.Trigger>
      <IconButton
        aria-label={small ? `More actions for ${name}` : `Actions for ${name}`}
        variant="muted"
        size={small ? 'md' : 'lg'}
        disabled={disabled}
      >
        <DotsThreeVerticalIcon weight="bold" />
      </IconButton>
    </Menu.Trigger>
    <Menu.Popover className="min-w-40">
      {items.map((item) => (
        <Menu.Item key={item.label} onClick={item.onClick}>
          {item.label}
        </Menu.Item>
      ))}
      <Menu.Item onClick={onDuplicate}>Duplicate</Menu.Item>
      {canDelete ? (
        <>
          <Menu.Divider />
          <Menu.Item onClick={onDelete}>
            <span className="text-danger">Delete</span>
          </Menu.Item>
        </>
      ) : null}
    </Menu.Popover>
  </Menu>
)
