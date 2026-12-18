import { FilePdfIcon } from '@phosphor-icons/react'
import { Button, cn } from '@toolpath/ui'
import { useEffect, useRef, useState, type DragEvent as ReactDragEvent, type FC } from 'react'
import {
  ApiError,
  isIncompleteSelection,
  uploadPurchaseOrder,
  type PurchaseOrderSummary,
} from '../api'
import type { PaySelection } from './pay-order'
import { carriesFiles, purchaseOrderFrom } from './purchase-order'

/**
 * The customer's way to say yes to a quote without a card: send a purchase order.
 *
 * A place to drop the PDF, with a button in it for anyone who would rather pick the file — the
 * button drives a hidden file input, since the package has no file control. Either way the PDF is
 * sent the moment it arrives: there is nothing else to fill in, so there is no form to submit. The
 * file is checked here first only to spare an upload the server would refuse; the server checks
 * again.
 *
 * The options chosen go with the file, so the page shows the box only once every line has one
 * (C-4) — the same rule the Pay button keeps.
 *
 * The drop target is the box and the button is the only control in it, so the keyboard and a
 * screen reader meet one button and nothing nested inside another.
 */
export const PurchaseOrderUpload: FC<{
  token: string
  /** The option chosen of every part made. */
  selection: PaySelection
  onUploaded: (purchaseOrder: PurchaseOrderSummary) => void
  /** The server no longer takes one — already uploaded, or the quote has moved on. Look again. */
  onRefused: () => void
  /** An option chosen is no longer offered (C-6, C-7): load the options again, and ask again. */
  onOptionsChanged: () => void
}> = ({ token, selection, onUploaded, onRefused, onOptionsChanged }) => {
  const input = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  /** A file is being held over the box, which says so by lighting up. */
  const [dragging, setDragging] = useState(false)
  /** A file is already on its way. */
  const closed = busy

  /*
    A file dropped beside the box would otherwise be opened by the browser in place of the quote —
    and take an upload in flight with it. So while the box is on the page, a file dropped anywhere
    else is refused rather than opened. The box's own handlers have already answered a drag over
    it, which is what `defaultPrevented` says, and those are left alone.
  */
  useEffect(() => {
    const keepThePage = (event: DragEvent) => {
      if (
        event.defaultPrevented ||
        !event.dataTransfer ||
        !carriesFiles(event.dataTransfer.types)
      ) {
        return
      }
      event.preventDefault()
      event.dataTransfer.dropEffect = 'none'
    }
    window.addEventListener('dragover', keepThePage)
    window.addEventListener('drop', keepThePage)
    return () => {
      window.removeEventListener('dragover', keepThePage)
      window.removeEventListener('drop', keepThePage)
    }
  }, [])

  const upload = async (files: ReadonlyArray<File>) => {
    if (busy) {
      return
    }
    const chosen = purchaseOrderFrom(files)
    if ('problem' in chosen) {
      setError(chosen.problem)
      return
    }
    setBusy(true)
    setError(null)
    try {
      onUploaded((await uploadPurchaseOrder(token, chosen.file, selection)).purchaseOrder)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not upload the purchase order.')
      if (isIncompleteSelection(err)) {
        onOptionsChanged()
      } else if (err instanceof ApiError && err.status === 409) {
        onRefused()
      }
    } finally {
      setBusy(false)
    }
  }

  /*
    Only a drag that carries files is answered. Without `preventDefault` on the way in, the browser
    never offers the box as a place to drop — and on the way down, it opens the PDF in place of the
    quote instead of handing it over.
  */
  const onDragOver = (event: ReactDragEvent<HTMLDivElement>) => {
    if (!carriesFiles(event.dataTransfer.types)) {
      return
    }
    event.preventDefault()
    event.dataTransfer.dropEffect = closed ? 'none' : 'copy'
    setDragging(!closed)
  }

  /** Leaving for something inside the box is not leaving it. */
  const onDragLeave = (event: ReactDragEvent<HTMLDivElement>) => {
    const { relatedTarget } = event
    if (!event.currentTarget.contains(relatedTarget instanceof Node ? relatedTarget : null)) {
      setDragging(false)
    }
  }

  const onDrop = (event: ReactDragEvent<HTMLDivElement>) => {
    if (!carriesFiles(event.dataTransfer.types)) {
      return
    }
    event.preventDefault()
    setDragging(false)
    void upload(Array.from(event.dataTransfer.files))
  }

  return (
    <div className="mt-6">
      <div
        onDragEnter={onDragOver}
        onDragOver={onDragOver}
        onDragLeave={onDragLeave}
        onDrop={onDrop}
        className={cn(
          'flex flex-col items-center gap-4 rounded-xl border border-dashed px-6 py-8 text-center',
          dragging
            ? 'border-info bg-info/5'
            : 'border-gray-200 bg-white dark:border-zinc-700 dark:bg-zinc-900',
        )}
      >
        <FilePdfIcon
          className={cn(
            'size-8 shrink-0',
            dragging ? 'text-info' : 'text-gray-300 dark:text-zinc-400',
          )}
          aria-hidden
        />
        <div>
          <p className="text-sm font-semibold text-gray-600 dark:text-zinc-100">
            {dragging
              ? 'Drop your purchase order to upload it'
              : 'Send a purchase order to place this order'}
          </p>
          <p className="text-sm text-gray-300 dark:text-zinc-400">
            Drag a PDF here, or use the button. One file, up to 10 MB.
          </p>
        </div>
        <input
          ref={input}
          className="hidden"
          type="file"
          accept="application/pdf"
          onChange={(event) => {
            // Copied out first: clearing the input, so the same file can be picked again, empties
            // the list it handed over. A picker closed with nothing chosen is not a mistake to
            // report, unlike a drop that carried nothing.
            const files = Array.from(event.target.files ?? [])
            event.currentTarget.value = ''
            if (files.length > 0) {
              void upload(files)
            }
          }}
        />
        {/* The same button as the quote's empty parts list offers for uploading a part. */}
        <Button onClick={() => input.current?.click()} disabled={closed} isLoading={busy}>
          Send a purchase order
        </Button>
      </div>
      {error ? (
        <p role="alert" className="mt-2 text-center text-sm text-danger">
          {error}
        </p>
      ) : null}
    </div>
  )
}
