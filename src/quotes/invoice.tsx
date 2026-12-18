import { ArrowCounterClockwiseIcon, CheckCircleIcon } from '@phosphor-icons/react'
import { Button, Dialog, Toast } from '@toolpath/ui'
import { useState, type FC } from 'react'
import { refundPayment, type PaymentSummary, type QuoteDetail } from '../api'
import { money } from '../common/currencies'
import { formatDate } from '../common/dates'
import { failed, reason } from '../common/toast-message'
import { DocumentHeader, OrderedLines, TotalLine } from '../pay/receipt'
import { PackingSlipButton } from './packing-slip-button'
import { RefundPaymentDialog } from './refund-payment-dialog'

/** Paid, or given back — the one fact about the money a person opening the invoice is after. */
const PaymentStatus: FC<{ payment: PaymentSummary }> = ({ payment }) =>
  payment.refundedAt ? (
    <span className="flex items-center gap-1.5 text-sm text-gray dark:text-zinc-300">
      <ArrowCounterClockwiseIcon className="size-4" aria-hidden />
      Refunded {formatDate(payment.refundedAt)}
    </span>
  ) : (
    <span className="flex items-center gap-1.5 text-sm text-gray dark:text-zinc-300">
      <CheckCircleIcon weight="fill" className="size-4 text-success" aria-hidden />
      Paid {formatDate(payment.paidAt)}
    </span>
  )

/** Give the whole payment back, once the shop has confirmed it. */
const RefundButton: FC<{ quote: QuoteDetail; payment: PaymentSummary; onRefunded: () => void }> = ({
  quote,
  payment,
  onRefunded,
}) => {
  const { confirm } = Dialog.useDialog()
  const toasts = Toast.useToastManager()
  const [refunding, setRefunding] = useState(false)
  const amount = money(payment.amount, payment.currency)

  const refund = async () => {
    const confirmed = await confirm(
      <RefundPaymentDialog amount={amount} customer={quote.customer.name} />,
    )
    if (!confirmed) {
      return
    }
    setRefunding(true)
    try {
      await refundPayment(quote.id, quote.revision.id)
      onRefunded()
    } catch (err) {
      toasts.add(failed('Payment not refunded', reason(err, 'Could not refund the payment.')))
    } finally {
      setRefunding(false)
    }
  }

  return (
    <Button
      variant="secondary"
      onClick={() => void refund()}
      isLoading={refunding}
      disabled={refunding}
    >
      Refund
    </Button>
  )
}

/**
 * The invoice for a paid revision: what the customer chose, and what they paid for it.
 *
 * Read from the payment rather than from the quote. The revision's parts can be re-priced after it
 * was paid, and the receipt is the only record of the quantity the customer chose at each price
 * break — and the only set of figures that still adds up to the money that arrived.
 */
export const Invoice: FC<{
  quote: QuoteDetail
  payment: PaymentSummary
  onChanged: () => void
}> = ({ quote, payment, onChanged }) => {
  return (
    <div className="h-full overflow-y-auto print:h-auto print:overflow-visible">
      <div className="mx-auto w-full max-w-4xl px-6 py-8">
        <div className="mb-4 flex items-center justify-between gap-4 print:hidden">
          <h1 className="text-lg font-bold text-gray-600 dark:text-zinc-50">Invoice</h1>
          <div className="flex items-center gap-4">
            <PaymentStatus payment={payment} />
            <PackingSlipButton quote={quote} />
            {payment.refundedAt ? null : (
              <RefundButton quote={quote} payment={payment} onRefunded={onChanged} />
            )}
          </div>
        </div>

        <div className="rounded-xl border border-gray-100 bg-white p-8 print:rounded-none print:border-0 print:p-0 dark:border-zinc-800 dark:bg-zinc-900">
          <DocumentHeader
            title="Invoice"
            reference={quote.reference}
            createdAt={payment.paidAt}
            revisionNumber={quote.revision.number}
            from={{ name: quote.fromName, address: quote.fromAddress }}
            billTo={quote.customer}
          />

          <div className="mt-10">
            <OrderedLines order={payment} />
          </div>
          <TotalLine amount={money(payment.amount, payment.currency)} />
        </div>
      </div>
    </div>
  )
}
