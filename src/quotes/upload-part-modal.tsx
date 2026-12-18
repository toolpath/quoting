import { FormField } from '@toolpath/ui'
import { FileArrowUpIcon } from '@phosphor-icons/react'
import { useRef, useState, type FC } from 'react'
import { estimateProfileApi, processApi, stockProfileApi, uploadPart } from '../api'
import { CAD_EXTENSIONS } from '../common/cad-files'
import { formatSize } from '../common/file-size'
import { Modal } from '../common/modal'
import { fillDefaults, newDraft, uploadProblem, type PartDraft } from '../profiles/part-inputs'
import { loadedProfiles, profilesLoaded, usePartProfiles } from '../profiles/part-inputs-fields'
import { useProfiles } from '../profiles/use-profiles'
import { PartInputsTable, type UploadRow } from './part-inputs-table'

interface Props {
  quoteId: string
  /**
   * How many parts made it onto the quote — zero when the first file failed.
   *
   * How many landed. Called on a partial upload too, so the list shows what did go up. The dialog closes itself
   * only when every file went up; a failure keeps it open on the one that did not.
   */
  onAdded: (count: number) => void
  onClose: () => void
  /** Files already chosen — dropped on the page — so the dialog opens on them. */
  files?: ReadonlyArray<File> | undefined
}

/**
 * Uploading a part.
 *
 * The file goes to this app's server, which puts it through Toolpath's three-step upload and
 * hands back the part and job ids it was given. Nothing is added to the quote unless that whole
 * sequence works, so a failed upload leaves the quote as it was rather than adding a part with no
 * model behind it.
 *
 * Which files, and what to quote each with — a process to start from (the workspace's default,
 * where it has one), then a material, a machine, a tool crib, its stock and its DFM rule sets — and
 * the estimate profile each is priced at, its quote's unless another is chosen. Asked in a table,
 * one file or many: a row of dropdowns per file with an "All parts" row that sets every file at
 * once, since a job's parts are not all cut from the same material or on the same machine. The name
 * comes from the filename, which is what people call their parts anyway.
 *
 * Several at once, because a quote is a job and a job arrives as a folder. They go up one after
 * another rather than together: each is its own upload, and the server hands each new part the
 * position after the current highest, which concurrent inserts would race for.
 */
export const UploadPartModal: FC<Props> = ({ quoteId, onAdded, onClose, files: dropped = [] }) => {
  const fileInput = useRef<HTMLInputElement>(null)
  /**
   * Each file's draft as chosen. What is drawn and uploaded is `shown`: these with their blanks
   * filled from the workspace's defaults as those load (`fillDefaults`).
   */
  const [chosenRows, setRows] = useState<Array<UploadRow>>(() =>
    dropped.map((file) => ({ file, draft: newDraft(), estimateProfileId: '' })),
  )
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  /** How many are in, so a long upload says which one it is on rather than only that it is busy. */
  const [uploaded, setUploaded] = useState(0)

  const profiles = usePartProfiles()
  const processes = useProfiles(processApi.list)
  const stocks = useProfiles(stockProfileApi.list)
  const estimateProfiles = useProfiles(estimateProfileApi.list)
  // A new row starts on the workspace's default process, once it and every list it is checked
  // against have loaded; with none, on the defaults alone.
  const defaultProcess =
    profilesLoaded(profiles) && !processes.loading
      ? processes.profiles.find((process) => process.isDefault)
      : undefined
  const fill = (each: PartDraft) => fillDefaults(each, loadedProfiles(profiles), defaultProcess)
  const rows = chosenRows.map((row) => ({ ...row, draft: fill(row.draft) }))
  const files = rows.map((row) => row.file)

  const chooseFiles = (chosen: FileList | null) => {
    // Choosing again keeps what was being chosen: every new row starts on the first row's choices.
    const start = rows[0] ?? { draft: newDraft(), estimateProfileId: '' }
    setRows(chosen ? [...chosen].map((file) => ({ ...start, file })) : [])
    setError(null)
  }

  const submit = async () => {
    const problem = uploadProblem(
      rows.map(({ file, draft: each }) => ({ file, inputs: each.inputs })),
    )
    if (problem) {
      setError(problem)
      return
    }
    setBusy(true)
    setError(null)
    setUploaded(0)

    for (const [index, { file, draft: each, estimateProfileId }] of rows.entries()) {
      try {
        await uploadPart(quoteId, file, {
          // The filename without its extension. The server does the same if this is ever blank.
          name: file.name.replace(/\.[^.]+$/, ''),
          estimateProfileId,
          ...each.inputs,
        })
        setUploaded(index + 1)
      } catch (err) {
        /*
          Stop at the first failure and keep what is already in. The parts uploaded before it are
          on the quote and undoing them would throw away work that succeeded; leaving the
          remaining files chosen would claim they are still going up. Naming the file that failed
          is what lets somebody retry just that one.
        */
        setRows(rows.slice(index))
        setError(`${file.name}: ${err instanceof Error ? err.message : 'could not be uploaded.'}`)
        setBusy(false)
        onAdded(index)
        return
      }
    }
    // Everything asked for is in, so the dialog has nothing left to show.
    onAdded(files.length)
    onClose()
  }

  return (
    <Modal
      title={files.length > 1 ? 'Upload parts' : 'Upload part'}
      /*
        No "uploading…" wording here: `Button` replaces its children with an animated ellipsis
        while `isLoading`, so a label written for that state would never be seen. Progress is the
        count below, which says how far through rather than only that something is happening.
      */
      submitLabel={files.length > 1 ? `Upload ${files.length} parts` : 'Upload part'}
      error={error}
      busy={busy}
      size={files.length > 0 ? 'xl' : 'md'}
      onSubmit={() => void submit()}
      onClose={onClose}
    >
      <FormField label={files.length > 1 ? 'CAD files' : 'CAD file'}>
        {/*
          The input itself is hidden because a native file control cannot be styled to match the
          rest of the form; the button below drives it.

          No `required`, and out of the tab order. A hidden control cannot be focused, so the
          browser refused to submit the form at all rather than reporting on it — an empty submit
          silently did nothing instead of saying "choose a file". The check in `submit` is what
          validates this now. `tabIndex={-1}` keeps it from being a second tab stop for the button
          beside it, which would also have shown the browser's own focus ring on nothing visible.
        */}
        <input
          ref={fileInput}
          type="file"
          name="file"
          multiple
          tabIndex={-1}
          accept={CAD_EXTENSIONS}
          className="sr-only"
          onChange={(event) => chooseFiles(event.target.files)}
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
          {files.length === 1 ? (
            <span className="min-w-0">
              <span className="block truncate text-gray-600 dark:text-zinc-100">
                {files[0]!.name}
              </span>
              <span className="text-xs text-gray-300 dark:text-zinc-400">
                {formatSize(files[0]!.size)}
              </span>
            </span>
          ) : files.length > 1 ? (
            <span className="min-w-0">
              <span className="block truncate text-gray-600 dark:text-zinc-100">
                {files.length} files
              </span>
              <span className="text-xs text-gray-300 dark:text-zinc-400">
                {formatSize(files.reduce((sum, chosen) => sum + chosen.size, 0))}
              </span>
            </span>
          ) : (
            <span>Choose CAD files</span>
          )}
        </button>
        {/* How far through, rather than which files: the picker above already says how many were
            chosen, and a list of names is a wall to scroll where a count is a thing to read. */}
        {busy && files.length > 1 ? (
          <p className="mt-2 text-xs text-gray-300 dark:text-zinc-400">
            {uploaded} of {files.length} uploaded
          </p>
        ) : null}
      </FormField>
      {files.length > 0 ? (
        <PartInputsTable
          rows={rows}
          profiles={profiles}
          processes={processes}
          stocks={stocks}
          estimateProfiles={estimateProfiles}
          disabled={busy}
          onChange={setRows}
        />
      ) : null}
    </Modal>
  )
}
