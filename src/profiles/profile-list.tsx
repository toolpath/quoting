import { CaretRightIcon, DotsThreeVerticalIcon, PlusIcon } from '@phosphor-icons/react'
import { Alert, Badge, Button, Dialog, EmptyState, IconButton, Menu, Toast, cn } from '@toolpath/ui'
import { Fragment, useState, type ReactNode } from 'react'
import { useAccountCurrency } from '../account/currency-context'
import { Loading } from '../common/loading'
import type { UsingProcess } from '../api'
import { failed, reason } from '../common/toast-message'
import { withProcessesRetry } from '../common/with-confirm-retry'
import { EditRowButton } from './edit-row-button'
import { ProfileEditModal } from './profile-edit-modal'
import type { ProfileKind } from './profile-kinds'
import { useProfiles } from './use-profiles'

/** What a duplicate's dialog opens with: the profile's settings, as its kind copies them. */
const copyOf = <Summary extends { id: string; name: string }, Input extends { name: string }>(
  kind: ProfileKind<Summary, Input>,
  profile: Summary,
): Input => {
  const input = kind.toInput(profile)
  return { ...(kind.copy?.(input) ?? input), name: `${profile.name} copy` }
}

/** A column of a list laid out as a table: what it is headed, and what each profile shows in it. */
export interface ListColumn<Summary> {
  label: string
  cell: (profile: Summary) => ReactNode
  className?: string
}

/**
 * One kind of the workspace's profiles, listed, with what creates, edits and deletes them. Given
 * `columns`, the list is a table — the name, then a column each — for a kind whose rows are worth
 * comparing side by side; a row still opens its dialog to be edited. Given `expand`, each row opens
 * beneath itself onto more than its columns hold.
 *
 * Deleting is confirmed, and the confirmation says what happens to the parts, because that is the
 * part nobody expects: they keep their estimates and fall back to the defaults rather than being
 * deleted alongside.
 */
export const ProfileList = <
  Summary extends { id: string; name: string },
  Input extends { name: string },
>({
  kind,
  columns,
  expand,
  actions,
  before,
  lead,
}: {
  kind: ProfileKind<Summary, Input>
  columns?: ReadonlyArray<ListColumn<Summary>>
  /** What a row opens onto beneath itself, in table layout. */
  expand?: (profile: Summary) => ReactNode
  /** More buttons beside New, for rows of another kind listed with these. */
  actions?: ReactNode
  /** Another kind's own list, listed with these: drawn between the buttons and this list. */
  before?: ReactNode
  /** At the start of the header row, opposite the button that creates one: a title, with its help. */
  lead?: ReactNode
}) => {
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set())
  const toggle = (id: string) =>
    setOpen((current) => {
      const next = new Set(current)
      if (!next.delete(id)) {
        next.add(id)
      }
      return next
    })
  const { profiles, loading, error, reload } = useProfiles(kind.api.list)
  const hint = loading || error ? null : kind.hint?.(profiles)
  const { currency } = useAccountCurrency()
  const [editing, setEditing] = useState<Summary | null>(null)
  const [creating, setCreating] = useState(false)
  /** A profile to start a new one from: Duplicate. */
  const [copying, setCopying] = useState<Summary | null>(null)
  const { confirm } = Dialog.useDialog()
  const toasts = Toast.useToastManager()

  const remove = async (profile: Summary) => {
    if (
      !(await confirm(
        <DeleteProfileDialog noun={kind.noun} name={profile.name} message={kind.deleteMessage} />,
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
      reload()
    } catch (err) {
      toasts.add(failed('Not deleted', reason(err, `Could not delete the ${kind.noun}.`)))
    }
  }

  /** One of the kind's own actions, run: the list read again; a failure said in a toast. */
  const flip = async (set: () => Promise<unknown>, title: string) => {
    try {
      await set()
      reload()
    } catch (err) {
      toasts.add(failed(title, reason(err, `Could not update the ${kind.noun}.`)))
    }
  }

  /** The name a row shows, and the kind's word beside it where it has one. */
  const nameOf = (profile: Summary) => {
    const badge = kind.badge?.(profile)
    return badge ? (
      <span className="flex min-w-0 items-center gap-2">
        <span className="truncate">{profile.name}</span>
        <Badge size="sm" variant="info" className="shrink-0">
          {badge}
        </Badge>
      </span>
    ) : (
      profile.name
    )
  }

  /**
   * A pencil into the editor, the obvious way in; a small menu after it for the kind's own actions,
   * Duplicate and Delete.
   */
  const rowMenu = (profile: Summary) => (
    <span className="inline-flex items-center gap-0.5">
      <EditRowButton
        tip="Edit"
        label={`Edit ${profile.name}`}
        onClick={() => setEditing(profile)}
      />
      <Menu>
        <Menu.Trigger>
          <IconButton aria-label={`More actions for ${profile.name}`} variant="muted" size="md">
            <DotsThreeVerticalIcon weight="bold" />
          </IconButton>
        </Menu.Trigger>
        <Menu.Popover className="min-w-40">
          {kind.menuItems?.(profile).map(({ label, run }) => (
            <Menu.Item key={label} onClick={() => void flip(run, 'Not saved')}>
              {label}
            </Menu.Item>
          ))}
          <Menu.Item onClick={() => setCopying(profile)}>Duplicate</Menu.Item>
          {kind.canDelete?.(profile, profiles) === false ? null : (
            <>
              <Menu.Divider />
              <Menu.Item onClick={() => void remove(profile)}>
                <span className="text-danger">Delete</span>
              </Menu.Item>
            </>
          )}
        </Menu.Popover>
      </Menu>
    </span>
  )

  const close = () => {
    setEditing(null)
    setCreating(false)
    setCopying(null)
  }

  return (
    <>
      <div className="mb-3 flex items-center justify-end gap-2">
        {Boolean(lead) && <div className="mr-auto">{lead}</div>}
        {actions}
        <Button variant="secondary" onClick={() => setCreating(true)}>
          <span className="flex items-center gap-1">
            <PlusIcon className="size-3.5" aria-hidden />
            New {kind.noun}
          </span>
        </Button>
      </div>

      {before}

      {error ? (
        <Alert variant="danger" className="mb-2">
          {error}
        </Alert>
      ) : null}

      {hint ? <p className="mb-2 text-sm text-gray-300 dark:text-zinc-400">{hint}</p> : null}

      <div className="rounded-xl border border-gray-100 bg-white dark:border-zinc-800 dark:bg-zinc-900">
        {loading ? (
          <Loading />
        ) : columns && profiles.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-gray-100 text-left text-xs text-gray-300 dark:border-zinc-800 dark:text-zinc-400">
                  <th scope="col" className="px-4 py-2 font-semibold">
                    Name
                  </th>
                  {columns.map((column) => (
                    <th
                      key={column.label}
                      scope="col"
                      className={cn('px-3 py-2 font-semibold', column.className)}
                    >
                      {column.label}
                    </th>
                  ))}
                  <th scope="col" className="w-10">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {profiles.map((profile) => (
                  <Fragment key={profile.id}>
                    <tr
                      className={cn(
                        'align-top hover:bg-gray-50 dark:hover:bg-zinc-800/50',
                        open.has(profile.id)
                          ? null
                          : 'border-b border-gray-100 last:border-0 dark:border-zinc-800',
                      )}
                    >
                      <td className="py-2 pl-2 pr-4">
                        <span className="flex items-start gap-1">
                          {expand ? (
                            <IconButton
                              variant="muted"
                              size="sm"
                              aria-expanded={open.has(profile.id)}
                              aria-label={`${open.has(profile.id) ? 'Hide' : 'Show'} details of ${profile.name}`}
                              onClick={() => toggle(profile.id)}
                            >
                              <CaretRightIcon
                                weight="bold"
                                className={cn(
                                  'transition-transform',
                                  open.has(profile.id) ? 'rotate-90' : null,
                                )}
                              />
                            </IconButton>
                          ) : null}
                          <button
                            type="button"
                            onClick={() => setEditing(profile)}
                            className="rounded text-left text-gray-600 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info/75 dark:text-zinc-100"
                          >
                            {nameOf(profile)}
                          </button>
                        </span>
                      </td>
                      {columns.map((column) => (
                        <td key={column.label} className={cn('px-3 py-2', column.className)}>
                          {column.cell(profile)}
                        </td>
                      ))}
                      <td className="pr-1 text-right align-middle">{rowMenu(profile)}</td>
                    </tr>
                    {expand && open.has(profile.id) ? (
                      <tr className="border-b border-gray-100 last:border-0 dark:border-zinc-800">
                        <td colSpan={columns.length + 2} className="px-4 pb-3 pl-10">
                          {expand(profile)}
                        </td>
                      </tr>
                    ) : null}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        ) : profiles.length === 0 ? (
          <EmptyState size="compact" title="None yet" />
        ) : (
          profiles.map((profile) => (
            <div
              key={profile.id}
              className="relative border-b border-gray-100 last:border-0 hover:bg-gray-50 dark:border-zinc-800 dark:hover:bg-zinc-800/50"
            >
              {/* The row opens the profile, as the parts and quotes lists open theirs. An overlay
                  rather than a wrapper: the row also holds a menu, and a button inside a button is
                  invalid markup. */}
              <button
                type="button"
                onClick={() => setEditing(profile)}
                aria-label={`Edit ${profile.name}`}
                className="absolute inset-0 z-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info/75"
              />
              <div className="pointer-events-none flex items-center gap-3 py-3 pl-4 pr-1">
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm text-gray-600 dark:text-zinc-100">
                    {nameOf(profile)}
                  </div>
                  <div className="truncate text-xs text-gray-300 dark:text-zinc-400">
                    {kind.describe(profile, currency)}
                  </div>
                </div>
                <div className="pointer-events-auto relative z-10">{rowMenu(profile)}</div>
              </div>
            </div>
          ))
        )}
      </div>

      {editing || creating || copying ? (
        <ProfileEditModal
          kind={kind}
          profile={editing}
          initial={copying ? copyOf(kind, copying) : undefined}
          onSaved={() => {
            close()
            reload()
          }}
          onClose={close}
        />
      ) : null}
    </>
  )
}

/**
 * Confirming that a profile should go. Passed to `Dialog.useDialog().confirm`, which resolves true or
 * false — markup rather than a component with its own state.
 */
export const DeleteProfileDialog = ({
  noun,
  name,
  message,
}: {
  noun: string
  name: string
  message?: string | undefined
}) => (
  <Dialog variant="danger">
    <Dialog.Title>Delete “{name}”</Dialog.Title>
    <Dialog.Message>
      {message ??
        `Anything using this ${noun} keeps its estimates and falls back to the defaults. This cannot be undone.`}
    </Dialog.Message>
    <Dialog.Actions>
      <Dialog.Dismiss>Cancel</Dialog.Dismiss>
      <Dialog.Confirm>Delete</Dialog.Confirm>
    </Dialog.Actions>
  </Dialog>
)

/**
 * Confirming that a setting goes with the processes that use it: their names, and where one of them
 * is the default, that none will be afterwards. Passed to `Dialog.useDialog().confirm`.
 */
export const DeleteProcessesDialog = ({
  name,
  processes,
}: {
  name: string
  processes: ReadonlyArray<UsingProcess>
}) => {
  const count = processes.length === 1 ? '1 process' : `${processes.length} processes`
  const fallback = processes.find((process) => process.isDefault)
  return (
    <Dialog variant="danger">
      <Dialog.Title>Delete “{name}” and its processes</Dialog.Title>
      <Dialog.Message>
        <span className="block">
          {processes.length === 1 ? 'This process uses' : 'These processes use'} “{name}”, and are
          deleted with it. Parts started with them keep their settings.
        </span>
        <ul className="my-2 list-disc pl-5">
          {processes.map((process) => (
            <li key={process.id}>{process.name}</li>
          ))}
        </ul>
        {fallback ? (
          <span className="block">
            “{fallback.name}” is the default process: afterwards no process will be the default, and
            new uploads start with none.
          </span>
        ) : null}
      </Dialog.Message>
      <Dialog.Actions>
        <Dialog.Dismiss>Cancel</Dialog.Dismiss>
        <Dialog.Confirm>Delete with {count}</Dialog.Confirm>
      </Dialog.Actions>
    </Dialog>
  )
}

/**
 * Delete a setting already confirmed (`remove`), and where processes use it, ask again with them
 * listed (`DeleteProcessesDialog`) before deleting them with it. False where the person cancelled:
 * nothing was deleted.
 */
export const removeConfirmingProcesses = async (
  name: string,
  confirm: ReturnType<typeof Dialog.useDialog>['confirm'],
  remove: (deleteProcesses: Array<string>) => Promise<unknown>,
): Promise<boolean> =>
  (await withProcessesRetry(
    async (deleteProcesses) => {
      await remove(deleteProcesses)
      return true
    },
    (processes) => confirm(<DeleteProcessesDialog name={name} processes={processes} />),
  )) ?? false
