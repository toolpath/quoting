import {
  CheckIcon,
  DotsThreeVerticalIcon,
  DownloadSimpleIcon,
  EyeIcon,
  FileIcon,
  PaperclipIcon,
  PlusIcon,
} from '@phosphor-icons/react'
import { Button, cn, Combobox, Dialog, IconButton, Menu, Toast, Tooltip } from '@toolpath/ui'
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type DragEvent,
  type FC,
  type RefObject,
} from 'react'
import {
  deleteQuoteFile,
  fetchQuoteFile,
  fetchQuoteFilePreview,
  fetchQuoteFiles,
  setQuoteFilePart,
  uploadQuoteFile,
  type PartSummary,
  type QuoteFileSummary,
} from '../api'
import { download } from '../common/download'
import { Loading } from '../common/loading'
import { Modal } from '../common/modal'
import { failed, reason } from '../common/toast-message'
import { carriesFiles, MAX_PURCHASE_ORDER_BYTES } from '../pay/purchase-order'
import { assemblyItems, markedParts } from './assembly-rows'
import { formatSize } from '../common/file-size'

/** Why the file buttons wait while a batch uploads. */
const UPLOADING = 'Wait for the upload to finish'

/*
  The shop's files on a quote: drawings, images, anything. They are the quote's, not a revision's,
  so they are kept and changed whichever revision is shown, locked or not; each is linked to parts,
  and a revision shows the links to its own. Never the customer's: not on the payment page, the
  document or the email.
*/

export const FILE_TOO_LARGE = `Choose a file no larger than ${MAX_PURCHASE_ORDER_BYTES / 1024 / 1024} MB.`

/**
 * The quote's files, read again when another revision is shown, whose parts a revise has just
 * linked, and on `reload` after a change here.
 */
export const useQuoteFiles = (quoteId: string, revisionId: string | null) => {
  const [files, setFiles] = useState<Array<QuoteFileSummary> | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [nonce, setNonce] = useState(0)
  useEffect(() => {
    let cancelled = false
    fetchQuoteFiles(quoteId)
      .then((next) => {
        if (!cancelled) {
          setFiles(next)
          setError(null)
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(reason(err, 'Could not load the files.'))
        }
      })
    return () => {
      cancelled = true
    }
  }, [quoteId, revisionId, nonce])
  return { files, error, reload: useCallback(() => setNonce((n) => n + 1), []) }
}

type Previewable = QuoteFileSummary & {
  previewType: NonNullable<QuoteFileSummary['previewType']>
}

const previewable = (file: QuoteFileSummary): file is Previewable => file.previewType !== null

type PreviewSource = { status: 'loading' } | { status: 'ready'; url: string } | { status: 'failed' }

/**
 * A file's bytes as an object URL, as `purchase-order-review.tsx` shows a purchase order: fetched
 * with the shop's key and wrapped as the type the server read them as, never one from the name, so
 * a stranger's file is never read as a page of this app. Let go when the preview closes.
 */
const usePreviewUrl = (quoteId: string, file: Previewable): PreviewSource => {
  const key = JSON.stringify([quoteId, file.id, file.previewType])
  // What the fetch came to, and for which file: another file's is not this one's, which is loading.
  const [landed, setLanded] = useState<{ key: string; source: PreviewSource } | null>(null)
  useEffect(() => {
    let url: string | null = null
    let cancelled = false
    fetchQuoteFilePreview(quoteId, file.id).then(
      (blob) => {
        if (cancelled) {
          return
        }
        url = URL.createObjectURL(new Blob([blob], { type: file.previewType }))
        setLanded({ key, source: { status: 'ready', url } })
      },
      () => {
        if (!cancelled) {
          setLanded({ key, source: { status: 'failed' } })
        }
      },
    )
    return () => {
      cancelled = true
      if (url) {
        URL.revokeObjectURL(url)
      }
    }
  }, [key, quoteId, file.id, file.previewType])
  return landed?.key === key ? landed.source : { status: 'loading' }
}

const FilePreview: FC<{
  quoteId: string
  file: Previewable
  onDownload: () => void
  onClose: () => void
}> = ({ quoteId, file, onDownload, onClose }) => {
  const source = usePreviewUrl(quoteId, file)
  return (
    <Modal
      title="Preview"
      size="xl"
      onClose={onClose}
      headerAction={
        <Tooltip tip="Download">
          <IconButton variant="muted" aria-label={`Download ${file.filename}`} onClick={onDownload}>
            <DownloadSimpleIcon className="size-4" aria-hidden />
          </IconButton>
        </Tooltip>
      }
    >
      <div className="truncate text-sm text-gray-300 dark:text-zinc-400" title={file.filename}>
        {file.filename}
      </div>
      {source.status === 'ready' ? (
        file.previewType === 'application/pdf' ? (
          <iframe
            title={file.filename}
            src={`${source.url}#navpanes=0&view=FitH`}
            className="h-[70vh] w-full rounded-xl border border-gray-100 bg-white dark:border-zinc-800"
          />
        ) : (
          <img
            src={source.url}
            alt={file.filename}
            className="mx-auto max-h-[70vh] max-w-full rounded-xl object-contain"
          />
        )
      ) : (
        <div className="flex h-48 flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-gray-200 text-sm text-gray-300 dark:border-zinc-700 dark:text-zinc-400">
          {source.status === 'loading' ? (
            <Loading className="py-0" />
          ) : (
            <>
              The file could not be shown here.
              <Button variant="secondary" onClick={onDownload}>
                Download it instead
              </Button>
            </>
          )}
        </div>
      )}
    </Modal>
  )
}

/** A file's preview, open or not, and its download under its stored name. */
const usePreview = (quoteId: string) => {
  const toasts = Toast.useToastManager()
  const [previewing, setPreviewing] = useState<Previewable | null>(null)
  const save = async (file: QuoteFileSummary) => {
    try {
      download(await fetchQuoteFile(quoteId, file.id), file.filename)
    } catch (err) {
      toasts.add(failed('File not downloaded', reason(err, `Could not download ${file.filename}.`)))
    }
  }
  const modal = previewing ? (
    <FilePreview
      quoteId={quoteId}
      file={previewing}
      onDownload={() => void save(previewing)}
      onClose={() => setPreviewing(null)}
    />
  ) : null
  return { preview: setPreviewing, save, modal }
}

const DeleteFileDialog: FC<{ name: string }> = ({ name }) => (
  <Dialog variant="danger">
    <Dialog.Title>Delete “{name}”</Dialog.Title>
    <Dialog.Message>
      Removes the file from the quote and every part it is linked to. This can’t be undone.
    </Dialog.Message>
    <Dialog.Actions>
      <Dialog.Dismiss>Cancel</Dialog.Dismiss>
      <Dialog.Confirm>Delete file</Dialog.Confirm>
    </Dialog.Actions>
  </Dialog>
)

/** A part as the link picker names it: in a split assembly, with the assembly's name beside it. */
interface LinkablePart {
  part: PartSummary
  assemblyName: string | null
}

/**
 * The parts a file is linked to, searched by part or assembly name, opened from its row's menu and
 * hung from its ⋮, to which focus goes back. Choosing one links or unlinks it at once and leaves the
 * list open for the next. The kit's `Combobox` has no `multiple`, so a choice is a toggle and the
 * list is narrowed here, as the tag picker's is.
 */
const PartLinker: FC<{
  filename: string
  parts: ReadonlyArray<LinkablePart>
  linkedIds: ReadonlyArray<string>
  onLink: (part: PartSummary, linked: boolean) => void
  anchor: RefObject<HTMLButtonElement | null>
  open: boolean
  onClose: () => void
}> = ({ filename, parts, linkedIds, onLink, anchor, open, onClose }) => {
  const [query, setQuery] = useState('')
  const typed = query.trim().toLowerCase()
  const shown = parts.filter(
    ({ part, assemblyName }) =>
      part.name.toLowerCase().includes(typed) ||
      Boolean(assemblyName?.toLowerCase().includes(typed)),
  )
  return (
    <Combobox<LinkablePart>
      items={shown}
      value={null}
      open={open}
      onOpenChange={(next, details) => {
        if (!next && details.reason === 'item-press') {
          details.cancel()
        } else if (!next) {
          setQuery('')
          onClose()
        }
      }}
      inputValue={query}
      onInputValueChange={setQuery}
      filter={null}
      onValueChange={(choice) => {
        if (choice) {
          onLink(choice.part, !linkedIds.includes(choice.part.id))
        }
      }}
      itemToStringLabel={(choice) => choice.part.name}
      autoHighlight
    >
      <Combobox.Popover
        anchor={anchor}
        align="end"
        sideOffset={4}
        finalFocus={anchor}
        className="w-max min-w-56 max-w-72 rounded-md pt-0 shadow-lg data-[side=bottom]:rounded-t-md data-[side=top]:rounded-b-md"
      >
        <Combobox.Input
          aria-label={`Search parts to link ${filename} to`}
          placeholder="Search parts"
          className="block h-7 rounded-none border-0 border-b border-gray-100 bg-transparent px-2.5 focus-visible:border-gray-100 focus-visible:ring-0 data-[popup-open]:border-gray-100 dark:border-zinc-800 dark:bg-transparent dark:focus-visible:border-zinc-800 dark:data-[popup-open]:border-zinc-800"
        />
        <Combobox.List aria-multiselectable className="max-h-52 pt-1">
          {(choice: LinkablePart) => {
            const linked = linkedIds.includes(choice.part.id)
            return (
              <Combobox.Item key={choice.part.id} value={choice} aria-selected={linked}>
                <span className="flex min-w-0 items-center gap-2">
                  <span className="truncate">{choice.part.name}</span>
                  {choice.assemblyName ? (
                    <span className="truncate text-gray-300 dark:text-zinc-400">
                      {choice.assemblyName}
                    </span>
                  ) : null}
                  <CheckIcon
                    weight="bold"
                    aria-hidden
                    className={cn('ml-auto size-3.5 shrink-0 text-info', !linked && 'invisible')}
                  />
                </span>
              </Combobox.Item>
            )
          }}
        </Combobox.List>
        <Combobox.Empty>
          {parts.length === 0 ? 'No parts on this revision' : 'No matching parts'}
        </Combobox.Empty>
      </Combobox.Popover>
    </Combobox>
  )
}

const FileRow: FC<{
  file: QuoteFileSummary
  parts: ReadonlyArray<LinkablePart>
  onPreview: (file: Previewable) => void
  onDownload: (file: QuoteFileSummary) => void
  onLink: (part: PartSummary, linked: boolean) => void
  onDelete: () => void
}> = ({ file, parts, onPreview, onDownload, onLink, onDelete }) => {
  const actions = useRef<HTMLButtonElement>(null)
  const [linking, setLinking] = useState(false)
  const linked = parts.filter(({ part }) => file.partIds.includes(part.id))
  const details = [formatSize(file.sizeBytes), ...linked.map(({ part }) => part.name)].join(' · ')
  return (
    <li className="flex items-center gap-1.5 py-1">
      <FileIcon className="size-4 shrink-0 text-gray-300 dark:text-zinc-400" aria-hidden />
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm text-gray-600 dark:text-zinc-100" title={file.filename}>
          {file.filename}
        </div>
        <div className="truncate text-xs text-gray-300 dark:text-zinc-400" title={details}>
          {details}
        </div>
      </div>
      <Menu>
        <Menu.Trigger>
          <IconButton ref={actions} variant="muted" aria-label={`Actions for ${file.filename}`}>
            <DotsThreeVerticalIcon weight="bold" className="size-4" aria-hidden />
          </IconButton>
        </Menu.Trigger>
        <Menu.Popover className="min-w-44 max-w-72">
          {previewable(file) ? (
            <Menu.Item onClick={() => onPreview(file)}>Preview</Menu.Item>
          ) : null}
          <Menu.Item onClick={() => onDownload(file)}>Download</Menu.Item>
          <Menu.Item onClick={() => setLinking(true)}>Link parts…</Menu.Item>
          <Menu.Divider />
          <Menu.Item variant="danger" onClick={onDelete}>
            Delete file
          </Menu.Item>
        </Menu.Popover>
      </Menu>
      <PartLinker
        filename={file.filename}
        parts={parts}
        linkedIds={file.partIds}
        onLink={onLink}
        anchor={actions}
        open={linking}
        onClose={() => setLinking(false)}
      />
    </li>
  )
}

/**
 * The Files section of the quote's side panel: add by the + or by dropping on it, then preview,
 * download, link to the shown revision's parts, or delete.
 */
export const QuoteFiles: FC<{
  quoteId: string
  /** The shown revision's parts: those marked are what a file can be linked to here. */
  parts: ReadonlyArray<PartSummary>
  files: ReturnType<typeof useQuoteFiles>
}> = ({ quoteId, parts, files }) => {
  const toasts = Toast.useToastManager()
  const { confirm } = Dialog.useDialog()
  const { preview, save, modal } = usePreview(quoteId)
  const picker = useRef<HTMLInputElement>(null)
  const [dragging, setDragging] = useState(false)
  /** Batches in flight: a drop while one uploads starts another. */
  const [uploading, setUploading] = useState(0)
  const reasonId = useId()

  const split = new Set(
    assemblyItems(parts)
      .filter((item) => !item.single)
      .map((item) => item.id),
  )
  const linkable = markedParts(parts).map((part): LinkablePart => ({
    part,
    assemblyName: split.has(part.assemblyId) ? part.assemblyName : null,
  }))

  /** One after another; one refused is named and the rest still go. */
  const upload = async (chosen: Array<File>) => {
    setUploading((n) => n + 1)
    for (const file of chosen) {
      if (file.size > MAX_PURCHASE_ORDER_BYTES) {
        toasts.add(failed('File not uploaded', `${file.name}: ${FILE_TOO_LARGE}`))
        continue
      }
      try {
        await uploadQuoteFile(quoteId, file)
      } catch (err) {
        toasts.add(
          failed('File not uploaded', `${file.name}: ${reason(err, 'Could not upload it.')}`),
        )
      }
    }
    setUploading((n) => n - 1)
    files.reload()
  }

  const link = async (file: QuoteFileSummary, part: PartSummary, linked: boolean) => {
    try {
      await setQuoteFilePart(quoteId, file.id, part.id, linked)
    } catch (err) {
      toasts.add(
        failed(
          linked ? 'File not linked' : 'File not unlinked',
          reason(err, `Could not change ${file.filename}’s parts.`),
        ),
      )
    }
    files.reload()
  }

  const remove = async (file: QuoteFileSummary) => {
    if (!(await confirm(<DeleteFileDialog name={file.filename} />))) {
      return
    }
    try {
      await deleteQuoteFile(quoteId, file.id)
    } catch (err) {
      toasts.add(failed('File not deleted', reason(err, `Could not delete ${file.filename}.`)))
    }
    files.reload()
  }

  const onDragOver = (event: DragEvent<HTMLDivElement>) => {
    if (!carriesFiles(event.dataTransfer.types)) {
      return
    }
    event.preventDefault()
    event.dataTransfer.dropEffect = 'copy'
    setDragging(true)
  }

  return (
    <div
      onDragEnter={onDragOver}
      onDragOver={onDragOver}
      // Leaving for something inside the section is not leaving it.
      onDragLeave={(event) => {
        const to = event.relatedTarget
        if (!(to instanceof Node && event.currentTarget.contains(to))) {
          setDragging(false)
        }
      }}
      onDrop={(event) => {
        if (!carriesFiles(event.dataTransfer.types)) {
          return
        }
        event.preventDefault()
        setDragging(false)
        void upload(Array.from(event.dataTransfer.files))
      }}
      className={cn(
        'border-t border-gray-100 px-4 py-3 transition-colors dark:border-zinc-800',
        dragging &&
          'bg-info/5 outline-dashed outline-1 -outline-offset-1 outline-info dark:bg-info/10',
      )}
    >
      <div className="flex items-center justify-between">
        <span className="text-xs text-gray-300 dark:text-zinc-400">Files</span>
        <Tooltip tip={uploading > 0 ? UPLOADING : 'Add files'}>
          <IconButton
            variant="muted"
            aria-label="Add files"
            aria-disabled={uploading > 0 || undefined}
            aria-describedby={uploading > 0 ? reasonId : undefined}
            className={uploading > 0 ? 'cursor-not-allowed opacity-40' : undefined}
            onClick={() => {
              if (uploading === 0) {
                picker.current?.click()
              }
            }}
          >
            <PlusIcon weight="bold" className="size-3.5" aria-hidden />
          </IconButton>
        </Tooltip>
        {uploading > 0 ? (
          <span id={reasonId} className="sr-only">
            {UPLOADING}
          </span>
        ) : null}
        {/* Driven by the + above, as the upload dialog's picker is by its button. */}
        <input
          ref={picker}
          type="file"
          multiple
          tabIndex={-1}
          aria-label="Choose files"
          className="sr-only"
          onChange={(event) => {
            const chosen = Array.from(event.target.files ?? [])
            // Cleared, so choosing the same file again is a change.
            event.target.value = ''
            void upload(chosen)
          }}
        />
      </div>
      {files.error && !files.files ? (
        <p className="mt-1 text-xs text-danger">{files.error}</p>
      ) : files.files && files.files.length > 0 ? (
        <ul aria-label="Files" className="mt-1">
          {files.files.map((file) => (
            <FileRow
              key={file.id}
              file={file}
              parts={linkable}
              onPreview={preview}
              onDownload={(each) => void save(each)}
              onLink={(part, linked) => void link(file, part, linked)}
              onDelete={() => void remove(file)}
            />
          ))}
        </ul>
      ) : files.files ? (
        <div className="mt-0.5">
          <Button
            variant="muted"
            size="sm"
            {...(uploading > 0 ? { disabledReason: UPLOADING } : {})}
            onClick={() => picker.current?.click()}
          >
            Add or drop files
          </Button>
        </div>
      ) : null}
      {modal}
    </div>
  )
}

/**
 * On a part's bar: the files linked to it, each previewed — or, where it can't be, downloaded —
 * from a menu. Nothing when it has none.
 */
export const PartFiles: FC<{
  quoteId: string
  partId: string
  files: ReadonlyArray<QuoteFileSummary>
}> = ({ quoteId, partId, files }) => {
  const { preview, save, modal } = usePreview(quoteId)
  const linked = files.filter((file) => file.partIds.includes(partId))
  if (linked.length === 0) {
    return null
  }
  return (
    <>
      <Menu>
        <Menu.Trigger>
          <Button variant="muted" size="sm">
            <span className="flex items-center gap-1">
              <PaperclipIcon className="size-3.5 shrink-0" aria-hidden />
              {linked.length === 1 ? '1 file' : `${linked.length} files`}
            </span>
          </Button>
        </Menu.Trigger>
        <Menu.Popover align="start" className="min-w-44 max-w-72">
          {linked.map((file) => (
            <Menu.Item
              key={file.id}
              aria-label={`${previewable(file) ? 'Preview' : 'Download'} ${file.filename}`}
              onClick={() => (previewable(file) ? preview(file) : void save(file))}
            >
              <span className="flex min-w-0 flex-1 items-center gap-2">
                {previewable(file) ? (
                  <EyeIcon className="size-3.5 shrink-0" aria-hidden />
                ) : (
                  <DownloadSimpleIcon className="size-3.5 shrink-0" aria-hidden />
                )}
                <span className="truncate">{file.filename}</span>
              </span>
            </Menu.Item>
          ))}
        </Menu.Popover>
      </Menu>
      {modal}
    </>
  )
}
