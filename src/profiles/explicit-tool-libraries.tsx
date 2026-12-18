import {
  CircleNotchIcon,
  DotsThreeVerticalIcon,
  FileArrowUpIcon,
  PencilSimpleIcon,
  TrashIcon,
  UploadSimpleIcon,
} from '@phosphor-icons/react'
import { Badge, Button, Dialog, IconButton, Input, Menu, Toast, FormField } from '@toolpath/ui'
import { useRef, useState, type FC } from 'react'
import { explicitToolLibraryApi, type ExplicitToolLibrarySummary } from '../api'
import { DocsLink } from '../docs/docs-link'
import { formatSize } from '../common/file-size'
import { Modal } from '../common/modal'
import { failed, reason } from '../common/toast-message'
import { DeleteProfileDialog, removeConfirmingProcesses } from './profile-list'
import type { ProfilesState } from './use-profiles'

/*
  A shop's uploaded tool libraries — Fusion's JSON export of the tools it owns — listed with its
  implicit ones on the Tool Libraries page. Uploaded, renamed, given new versions and deleted here;
  their tools are never edited here. A new version leaves every part on the version it has, and a
  library deleted stays in effect for the parts whose cribs name it, so nothing here changes a part.
*/

/** "11,412 tools": an uploaded library's tool count. */
export const toolCountLabel = (count: number): string =>
  `${count.toLocaleString('en-US')} tool${count === 1 ? '' : 's'}`

/** `Nov 4, 2026`. */
const dateLabel = (iso: string): string =>
  new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })

/** A file's name without its `.json`: what a library is called when nobody names it. */
const baseName = (file: File): string => file.name.replace(/\.json$/i, '')

const ACCEPT = '.json,application/json'

/**
 * The uploaded libraries, in a table of their own above the implicit ones: each one's name, its
 * kind, its latest version's file and its tools, then its actions — rename, upload a new version,
 * or delete. A row opens onto nothing. A deleted library is not listed, and with none left the
 * table is not drawn.
 */
export const ExplicitToolLibraryTable: FC<{
  state: ProfilesState<ExplicitToolLibrarySummary>
  onRename: (library: ExplicitToolLibrarySummary) => void
}> = ({ state, onRename }) => {
  const [updating, setUpdating] = useState<ExplicitToolLibrarySummary | null>(null)
  /** The rows with an upload or a delete in flight, and which: their menus wait until it is done. */
  const [busy, setBusy] = useState<ReadonlyMap<string, string>>(new Map())
  const picker = useRef<HTMLInputElement>(null)
  const { confirm } = Dialog.useDialog()
  const toasts = Toast.useToastManager()

  /** `work`, named `doing`, with the library's row marked busy until it settles. */
  const whileBusy = async <T,>(id: string, doing: string, work: () => Promise<T>): Promise<T> => {
    setBusy((current) => new Map(current).set(id, doing))
    try {
      return await work()
    } finally {
      setBusy((current) => {
        const next = new Map(current)
        next.delete(id)
        return next
      })
    }
  }

  const addVersion = async (library: ExplicitToolLibrarySummary, file: File) => {
    try {
      await explicitToolLibraryApi.addVersion(library.id, file)
      state.reload()
    } catch (err) {
      toasts.add(failed('No new version', reason(err, 'Could not upload the new version.')))
    }
  }

  const remove = async (library: ExplicitToolLibrarySummary) => {
    if (
      !(await confirm(
        <DeleteProfileDialog
          noun="tool library"
          name={library.name}
          message="Parts already using this library keep it until their tool crib is next changed. It is no longer offered for other parts."
        />,
      ))
    ) {
      return
    }
    try {
      const removed = await whileBusy(library.id, 'Deleting', () =>
        removeConfirmingProcesses(library.name, confirm, (deleteProcesses) =>
          explicitToolLibraryApi.remove(library.id, deleteProcesses),
        ),
      )
      if (!removed) {
        return
      }
      state.reload()
    } catch (err) {
      toasts.add(failed('Not deleted', reason(err, 'Could not delete the tool library.')))
    }
  }

  const listed = state.profiles.filter((library) => !library.deleted)
  if (listed.length === 0) {
    return null
  }
  return (
    <div className="mb-4 overflow-x-auto rounded-xl border border-gray-100 bg-white dark:border-zinc-800 dark:bg-zinc-900">
      <table aria-label="Fusion tool libraries" className="w-full text-sm">
        <thead>
          <tr className="border-b border-gray-100 text-left text-xs text-gray-300 dark:border-zinc-800 dark:text-zinc-400">
            <th scope="col" className="px-4 py-2 font-semibold">
              Name
            </th>
            <th scope="col" className="px-3 py-2 font-semibold">
              Kind
            </th>
            <th scope="col" className="min-w-32 px-3 py-2 font-semibold">
              File
            </th>
            <th scope="col" className="px-3 py-2 font-semibold">
              Tools
            </th>
            <th scope="col" className="w-10">
              <span className="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {listed.map((library) => (
            <tr
              key={library.id}
              className="border-b border-gray-100 align-top last:border-0 hover:bg-gray-50 dark:border-zinc-800 dark:hover:bg-zinc-800/50"
            >
              <td className="px-4 py-2 text-gray-600 dark:text-zinc-100">{library.name}</td>
              <td className="px-3 py-2">
                <Badge variant="info">Fusion</Badge>
              </td>
              <td className="min-w-32 px-3 py-2">
                <span className="block truncate text-gray-600 dark:text-zinc-100">
                  {library.latest.filename}
                </span>
                <span className="block text-xs text-gray-300 dark:text-zinc-400">
                  v{library.latest.number} · {formatSize(library.latest.sizeBytes)} · Uploaded{' '}
                  {dateLabel(library.latest.createdAt)}
                </span>
              </td>
              <td className="px-3 py-2">
                {busy.has(library.id) ? (
                  <CircleNotchIcon
                    weight="bold"
                    role="img"
                    aria-label={`${busy.get(library.id) ?? ''} ${library.name}`}
                    className="size-3.5 animate-spin text-gray-300 dark:text-zinc-400"
                  />
                ) : (
                  toolCountLabel(library.latest.toolCount)
                )}
              </td>
              <td className="pr-1 text-right align-middle">
                <Menu>
                  <Menu.Trigger>
                    <IconButton
                      aria-label={`More actions for ${library.name}`}
                      variant="muted"
                      size="md"
                      disabled={busy.has(library.id)}
                    >
                      <DotsThreeVerticalIcon weight="bold" />
                    </IconButton>
                  </Menu.Trigger>
                  <Menu.Popover className="min-w-40 max-w-60">
                    <Menu.Item
                      onClick={() => onRename(library)}
                      icon={<PencilSimpleIcon weight="bold" className="size-3.5" aria-hidden />}
                    >
                      Rename
                    </Menu.Item>
                    <Menu.Item
                      onClick={() => {
                        setUpdating(library)
                        picker.current?.click()
                      }}
                      description="Parts keep their version until it is updated in their tool crib"
                      icon={<UploadSimpleIcon weight="bold" className="size-3.5" aria-hidden />}
                    >
                      Upload new version
                    </Menu.Item>
                    <Menu.Divider />
                    <Menu.Item
                      onClick={() => void remove(library)}
                      icon={
                        <TrashIcon weight="bold" className="size-3.5 text-danger" aria-hidden />
                      }
                    >
                      <span className="text-danger">Delete</span>
                    </Menu.Item>
                  </Menu.Popover>
                </Menu>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {/* Driven by a row's Upload new version, as the upload dialog drives its own. */}
      <input
        ref={picker}
        type="file"
        tabIndex={-1}
        accept={ACCEPT}
        aria-label="Choose the library’s new version"
        className="sr-only"
        onChange={(event) => {
          const file = event.target.files?.[0]
          event.currentTarget.value = ''
          if (file && updating) {
            void whileBusy(updating.id, 'Uploading', () => addVersion(updating, file))
          }
        }}
      />
    </div>
  )
}

/**
 * Uploading a Fusion tool library: a name, and Fusion's JSON export of the library. The server
 * minifies and stores it; a file over 100 MB, or not a Fusion library, is refused with why.
 */
export const UploadToolLibraryModal: FC<{
  onUploaded: (library: ExplicitToolLibrarySummary) => void
  onClose: () => void
}> = ({ onUploaded, onClose }) => {
  const [name, setName] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)

  const submit = async () => {
    if (!file) {
      setError('Choose a Fusion tool library (.json) to upload.')
      return
    }
    setBusy(true)
    setError(null)
    try {
      onUploaded(await explicitToolLibraryApi.upload(name.trim() || baseName(file), file))
    } catch (err) {
      setError(reason(err, 'Could not upload the tool library.'))
      setBusy(false)
    }
  }

  return (
    <Modal
      title="Upload Fusion library"
      submitLabel={busy ? 'Uploading…' : 'Upload'}
      error={error}
      footerAction={error ? <DocsLink place="troubleshooting#library-upload" /> : undefined}
      busy={busy}
      onSubmit={() => void submit()}
      onClose={onClose}
    >
      <FormField label="Name">
        <Input
          variant="secondary"
          id="explicit-tool-library-name"
          name="name"
          placeholder={file ? baseName(file) : 'Shop tools'}
          value={name}
          disabled={busy}
          onValueChange={(next) => setName(next ?? '')}
        />
      </FormField>
      <FormField label="Fusion tool library (.json)">
        {/*
          Hidden, and driven by the button beside it, as the part upload's is
          (`upload-part-modal.tsx`): a native file control cannot be styled to match the form. Out
          of the tab order, and not `required`: `submit` says when no file is chosen.
        */}
        <input
          ref={fileInput}
          type="file"
          name="file"
          tabIndex={-1}
          accept={ACCEPT}
          className="sr-only"
          onChange={(event) => setFile(event.target.files?.[0] ?? null)}
        />
        <button
          type="button"
          onClick={() => fileInput.current?.click()}
          disabled={busy}
          className="flex w-full items-center gap-2 rounded-md border border-dashed border-gray-200 px-3 py-3 text-left text-sm text-gray hover:border-info hover:bg-gray-50 disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info/75 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
        >
          <FileArrowUpIcon
            className="size-5 shrink-0 text-gray-300 dark:text-zinc-400"
            aria-hidden
          />
          {file ? (
            <span className="min-w-0">
              <span className="block truncate text-gray-600 dark:text-zinc-100">{file.name}</span>
              <span className="text-xs text-gray-300 dark:text-zinc-400">
                {formatSize(file.size)}
              </span>
            </span>
          ) : (
            <span>Choose a Fusion library</span>
          )}
        </button>
      </FormField>
    </Modal>
  )
}

/** Renaming an uploaded library: its tools and file stay as they are. */
export const RenameToolLibraryModal: FC<{
  library: ExplicitToolLibrarySummary
  onRenamed: () => void
  onClose: () => void
}> = ({ library, onRenamed, onClose }) => {
  const [name, setName] = useState(library.name)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const submit = async () => {
    if (!name.trim()) {
      setError('Give the tool library a name.')
      return
    }
    setBusy(true)
    setError(null)
    try {
      await explicitToolLibraryApi.rename(library.id, name.trim())
      onRenamed()
    } catch (err) {
      setError(reason(err, 'Could not rename the tool library.'))
      setBusy(false)
    }
  }

  return (
    <Modal
      title="Rename tool library"
      submitLabel={busy ? 'Saving…' : 'Save'}
      error={error}
      busy={busy}
      onSubmit={() => void submit()}
      onClose={onClose}
    >
      <FormField label="Name">
        <Input
          variant="secondary"
          id="explicit-tool-library-rename"
          name="name"
          required
          value={name}
          disabled={busy}
          onValueChange={(next) => setName(next ?? '')}
        />
      </FormField>
    </Modal>
  )
}

/** The button that opens the upload dialog, beside New on the Tool Libraries page. */
export const UploadToolLibraryButton: FC<{ onClick: () => void }> = ({ onClick }) => (
  <Button variant="secondary" onClick={onClick}>
    <span className="flex items-center gap-1">
      <UploadSimpleIcon className="size-3.5 shrink-0" aria-hidden />
      Upload Fusion library
    </span>
  </Button>
)
