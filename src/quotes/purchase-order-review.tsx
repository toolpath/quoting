import { CheckCircleIcon, ClockIcon, DownloadSimpleIcon, TrashIcon } from '@phosphor-icons/react'
import { Button, Dialog, IconButton, Toast, Tooltip } from '@toolpath/ui'
import { useEffect, useState, type FC } from 'react'
import {
  confirmPurchaseOrder,
  fetchPurchaseOrderFile,
  removePurchaseOrder,
  type PurchaseOrderSummary,
  type QuoteDetail,
} from '../api'
import { money } from '../common/currencies'
import { formatDate } from '../common/dates'
import { download } from '../common/download'
import { Loading } from '../common/loading'
import { failed, reason } from '../common/toast-message'
import { DocumentHeader, OrderedLines, TotalLine } from '../pay/receipt'
import { PackingSlipButton } from './packing-slip-button'

/** Received and waiting on the shop, or confirmed — the one fact a person opening the page is after. */
const PurchaseOrderStatus: FC<{ purchaseOrder: PurchaseOrderSummary }> = ({ purchaseOrder }) =>
  purchaseOrder.confirmedAt ? (
    <span className="flex items-center gap-1.5 text-sm text-gray dark:text-zinc-300">
      <CheckCircleIcon weight="fill" className="size-4 text-success" aria-hidden />
      Confirmed {formatDate(purchaseOrder.confirmedAt)}
    </span>
  ) : (
    <span className="flex items-center gap-1.5 text-sm text-gray dark:text-zinc-300">
      <ClockIcon className="size-4" aria-hidden />
      Received {formatDate(purchaseOrder.uploadedAt)}
    </span>
  )

/**
 * Confirming the order. Says the whole of it before the press: the quote is won, and the revision
 * is locked at these prices, as a payment would leave it.
 */
const ConfirmPurchaseOrderDialog: FC<{ total: string; revisionNumber: number }> = ({
  total,
  revisionNumber,
}) => (
  <Dialog variant="success">
    <Dialog.Title>Confirm order for {total}</Dialog.Title>
    <Dialog.Message>
      The quote is marked won, and revision {revisionNumber} is locked at these prices. To change
      the order afterwards, create a new revision.
    </Dialog.Message>
    <Dialog.Actions>
      <Dialog.Dismiss>Cancel</Dialog.Dismiss>
      <Dialog.Confirm>Confirm order</Dialog.Confirm>
    </Dialog.Actions>
  </Dialog>
)

/**
 * Confirming that a customer's purchase order should be removed.
 *
 * Says what the customer can do next only where it is true: the link of an open revision takes
 * another file, and the link of a locked one is closed.
 */
const RemovePurchaseOrderDialog: FC<{ customer: string; canUploadAgain: boolean }> = ({
  customer,
  canUploadAgain,
}) => (
  <Dialog variant="danger">
    <Dialog.Title>Remove purchase order</Dialog.Title>
    <Dialog.Message>
      The file {customer} uploaded is deleted
      {canUploadAgain ? ', and their link lets them upload another' : ''}. This cannot be undone.
    </Dialog.Message>
    <Dialog.Actions>
      <Dialog.Dismiss>Cancel</Dialog.Dismiss>
      <Dialog.Confirm>Remove</Dialog.Confirm>
    </Dialog.Actions>
  </Dialog>
)

/** The uploaded PDF as an address the page can show, or why it could not be loaded. */
type PdfSource = { status: 'loading' } | { status: 'ready'; url: string } | { status: 'failed' }

/**
 * The purchase order's bytes, as an object URL to show.
 *
 * Fetched rather than linked, because the file route asks for the shop's key. The bytes are
 * wrapped as a PDF here, whatever the response said, so the browser hands them to its PDF viewer
 * and never reads a stranger's file as a page of this app. The URL is let go when the page closes.
 */
const usePurchaseOrderPdf = (quoteId: string, revisionId: string): PdfSource => {
  const [source, setSource] = useState<PdfSource>({ status: 'loading' })
  // Another order to show: loading again from this render.
  const [shownFile, setShownFile] = useState({ quoteId, revisionId })
  if (shownFile.quoteId !== quoteId || shownFile.revisionId !== revisionId) {
    setShownFile({ quoteId, revisionId })
    setSource({ status: 'loading' })
  }
  useEffect(() => {
    let url: string | null = null
    let cancelled = false
    fetchPurchaseOrderFile(quoteId, revisionId).then(
      (blob) => {
        if (cancelled) {
          return
        }
        url = URL.createObjectURL(new Blob([blob], { type: 'application/pdf' }))
        setSource({ status: 'ready', url })
      },
      () => {
        if (!cancelled) {
          setSource({ status: 'failed' })
        }
      },
    )
    return () => {
      cancelled = true
      if (url) {
        URL.revokeObjectURL(url)
      }
    }
  }, [quoteId, revisionId])
  return source
}

/** The PDF, read in place — in the browser's own viewer — with a way to save it when it cannot. */
const PdfPreview: FC<{ source: PdfSource; onDownload: () => void }> = ({ source, onDownload }) => {
  if (source.status === 'ready') {
    return (
      <iframe
        title="Purchase order PDF"
        // The page, fitted to the width, without the viewer's strip of page thumbnails beside it.
        src={`${source.url}#navpanes=0&view=FitH`}
        className="h-[80vh] w-full rounded-xl border border-gray-100 bg-white dark:border-zinc-800"
      />
    )
  }
  return (
    <div className="flex h-48 flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-gray-200 text-sm text-gray-300 dark:border-zinc-700 dark:text-zinc-400">
      {source.status === 'loading' ? (
        <Loading className="py-0" />
      ) : (
        <>
          The purchase order could not be shown here.
          <Button variant="secondary" onClick={onDownload}>
            Download it instead
          </Button>
        </>
      )}
    </div>
  )
}

/**
 * A customer's purchase order: what they ordered, the PDF they sent, and the shop's answer.
 *
 * The counterpart of the invoice for a business that takes no payment here. The order is read off
 * the purchase order — the quantities the customer chose, priced when it arrived — and the PDF sits
 * beneath it, so the two can be checked against each other on one page. Confirming wins the quote
 * and locks the revision, as a payment does; a wrong file is removed instead, and only until then.
 */
export const PurchaseOrderReview: FC<{
  quote: QuoteDetail
  purchaseOrder: PurchaseOrderSummary
  onChanged: () => void
}> = ({ quote, purchaseOrder, onChanged }) => {
  const { confirm } = Dialog.useDialog()
  const toasts = Toast.useToastManager()
  const [busy, setBusy] = useState(false)
  const pdf = usePurchaseOrderPdf(quote.id, quote.revision.id)
  const total = money(purchaseOrder.total, purchaseOrder.currency)
  const confirmed = purchaseOrder.confirmedAt !== null

  const downloadPurchaseOrder = async () => {
    setBusy(true)
    try {
      download(await fetchPurchaseOrderFile(quote.id, quote.revision.id), purchaseOrder.filename)
    } catch (err) {
      toasts.add(
        failed(
          'Purchase order not downloaded',
          reason(err, 'Could not download the purchase order.'),
        ),
      )
    } finally {
      setBusy(false)
    }
  }

  const confirmOrder = async () => {
    const accepted = await confirm(
      <ConfirmPurchaseOrderDialog total={total} revisionNumber={quote.revision.number} />,
    )
    if (!accepted) {
      return
    }
    setBusy(true)
    try {
      await confirmPurchaseOrder(quote.id, quote.revision.id)
      onChanged()
    } catch (err) {
      toasts.add(failed('Order not confirmed', reason(err, 'Could not confirm the order.')))
    } finally {
      setBusy(false)
    }
  }

  const remove = async () => {
    const removing = await confirm(
      <RemovePurchaseOrderDialog
        customer={quote.customer.name}
        canUploadAgain={!quote.revision.locked}
      />,
    )
    if (!removing) {
      return
    }
    setBusy(true)
    try {
      await removePurchaseOrder(quote.id, quote.revision.id)
      onChanged()
    } catch (err) {
      toasts.add(
        failed('Purchase order not removed', reason(err, 'Could not remove the purchase order.')),
      )
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto w-full max-w-4xl px-6 py-8">
        <div className="mb-4 flex items-center justify-between gap-4">
          <h1 className="text-lg font-bold text-gray-600 dark:text-zinc-50">Purchase order</h1>
          <div className="flex items-center gap-2">
            <PurchaseOrderStatus purchaseOrder={purchaseOrder} />
            <PackingSlipButton quote={quote} />
            <Tooltip tip="Download purchase order">
              <IconButton
                variant="muted"
                aria-label="Download purchase order"
                onClick={() => void downloadPurchaseOrder()}
                disabled={busy}
              >
                <DownloadSimpleIcon className="size-4" aria-hidden />
              </IconButton>
            </Tooltip>
            {confirmed ? null : (
              <Tooltip tip="Remove purchase order">
                <IconButton
                  variant="muted"
                  aria-label="Remove purchase order"
                  onClick={() => void remove()}
                  disabled={busy}
                >
                  <TrashIcon className="size-4" aria-hidden />
                </IconButton>
              </Tooltip>
            )}
            {confirmed || quote.revision.locked ? null : (
              <Button
                variant="success"
                onClick={() => void confirmOrder()}
                disabled={busy}
                isLoading={busy}
              >
                Confirm order
              </Button>
            )}
          </div>
        </div>

        <div className="rounded-xl border border-gray-100 bg-white p-8 dark:border-zinc-800 dark:bg-zinc-900">
          <DocumentHeader
            title="Purchase order"
            reference={quote.reference}
            createdAt={purchaseOrder.uploadedAt}
            revisionNumber={quote.revision.number}
            from={{ name: quote.fromName, address: quote.fromAddress }}
            billTo={quote.customer}
          />
          <div className="mt-10">
            <OrderedLines order={purchaseOrder} />
          </div>
          <TotalLine amount={total} />
        </div>

        <div className="mt-6">
          <div
            className="mb-2 truncate text-sm text-gray-300 dark:text-zinc-400"
            title={purchaseOrder.filename}
          >
            {purchaseOrder.filename}
          </div>
          <PdfPreview source={pdf} onDownload={() => void downloadPurchaseOrder()} />
        </div>
      </div>
    </div>
  )
}
