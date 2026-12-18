import {
  ArrowCounterClockwiseIcon,
  CheckCircleIcon,
  InfoIcon,
  WarningCircleIcon,
} from '@phosphor-icons/react'
import { Button } from '@toolpath/ui'
import { useCallback, useEffect, useMemo, useRef, useState, type FC } from 'react'
import { useParams, useSearchParams } from 'react-router'
import {
  ApiError,
  completePayCheckout,
  fetchPayableQuote,
  isIncompleteSelection,
  payLogoUrl,
  startPayCheckout,
  type PayableQuote,
  type PayState,
} from '../api'
import { money } from '../common/currencies'
import { formatDueDate } from '../common/dates'
import { Loading } from '../common/loading'
import { StatusPage } from '../common/status-page'
import { ChargeRows } from './charge-rows'
import { CheckoutModal } from './checkout-modal'
import { DownloadQuotePdf } from './download-quote-pdf'
import { OptionsPicker, type PickerSelection } from './options-picker'
import { defaultPickerSelection } from './options-picker-model'
import { keptSelection, orderSelection, payPageView, type PayFooter } from './pay-page-view'
import { PurchaseOrderUpload } from './purchase-order-upload'
import { DocumentHeader, OrderedLines, TotalLine, orderStatusText } from './receipt'

/**
 * The payment page: a quote as its customer reads it, and a way to pay it.
 *
 * Reached by the link the shop sends, which carries the token that is the whole of the
 * credential — there is no sign-in here and nothing else to reach. The page is the quote document
 * again, with the one thing the document does not have: where a line comes in more than one
 * option, the customer picks the one they are taking, and the total follows (`OptionsPicker`).
 *
 * The total is shown from the same arithmetic the server charges by, but it is the server that
 * charges: the page sends the choices, and Stripe's form shows the amount the server priced them
 * at. Nothing typed or computed here decides what a card is charged.
 *
 * Where the shop takes purchase orders, the page takes one — instead of a card, or beside it: the
 * same quote and the same choices, and one PDF sent with them. That decides nothing either — the
 * business reads it, and the options chosen beside it. Which of the two the page offers is the
 * server's to say (`ways`).
 */
export const PayPage: FC = () => {
  const { token = '' } = useParams()
  const [searchParams, setSearchParams] = useSearchParams()
  const [quote, setQuote] = useState<PayableQuote | null>(null)
  const [error, setError] = useState<{ missing: boolean; message: string } | null>(null)
  const [reload, setReload] = useState(0)
  /** The option picked on each line that asks for one, by line id. */
  const [selection, setSelection] = useState<PickerSelection>({})
  const loadedToken = useRef<string | null>(null)
  /** The shop changed the options while the page was open, so the customer is asked again. */
  const [optionsChanged, setOptionsChanged] = useState(false)
  const [checkingOut, setCheckingOut] = useState(false)
  /** The form finished but the payment is not recorded yet — Stripe is still being asked. */
  const [confirming, setConfirming] = useState(false)
  // The last check gave a payment back, which the customer should hear from this page and not
  // first from their bank statement.
  const [refunded, setRefunded] = useState(false)

  const refresh = useCallback(() => setReload((count) => count + 1), [])

  useEffect(() => {
    let cancelled = false
    fetchPayableQuote(token)
      .then((next) => {
        if (!cancelled) {
          setQuote(next)
          setError(null)
          if (loadedToken.current === token) {
            // A reload asks again about any option the shop has removed (C-6).
            setSelection((current) => keptSelection(next.lines, current))
          } else {
            loadedToken.current = token
            setSelection(defaultPickerSelection(next.lines))
          }
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError({
            missing: err instanceof ApiError && err.status === 404,
            message: err instanceof Error ? err.message : 'Could not load this quote.',
          })
        }
      })
    return () => {
      cancelled = true
    }
  }, [token, reload])

  /**
   * Back from a payment method that left the page: Stripe put `session_id` on the return URL.
   * Report it the same way the form does when it finishes in place, then drop the parameter so a
   * reload does not report it again.
   */
  const returnedSession = searchParams.get('session_id')
  useEffect(() => {
    if (!returnedSession) {
      return
    }
    setSearchParams(
      (previous) => {
        const params = new URLSearchParams(previous)
        params.delete('session_id')
        return params
      },
      { replace: true },
    )
    void completePayCheckout(token).then((result) => {
      setRefunded(result.refunded)
      refresh()
    }, refresh)
  }, [returnedSession, token, setSearchParams, refresh])

  const select = useCallback((lineId: string, optionKey: string) => {
    setOptionsChanged(false)
    setSelection((current) => ({ ...current, [lineId]: optionKey }))
  }, [])

  /** An option chosen is no longer offered (C-6, C-7): load the options again, and ask again. */
  const askAgain = useCallback(() => {
    setCheckingOut(false)
    setOptionsChanged(true)
    refresh()
  }, [refresh])

  // Stable while the choice stands: Stripe's form reads it once, when it mounts.
  const chosen = useMemo(
    () => (quote ? orderSelection(quote.lines, selection) : null),
    [quote, selection],
  )
  const fetchClientSecret = useCallback(async () => {
    try {
      return (await startPayCheckout(token, chosen ?? {})).clientSecret
    } catch (err) {
      if (isIncompleteSelection(err)) {
        askAgain()
      }
      throw err
    }
  }, [token, chosen, askAgain])

  /*
    Stripe says the form finished. The server is asked to check with Stripe and record it — the
    page does not decide that a quote is paid — and shows whatever the server now says, which is
    the paid state on the ordinary path.
  */
  const onComplete = useCallback(() => {
    setCheckingOut(false)
    setConfirming(true)
    void completePayCheckout(token)
      .then(({ state, refunded }) => {
        setRefunded(refunded)
        setQuote((current) => (current ? { ...current, state } : current))
      })
      .catch(() => refresh())
      .finally(() => setConfirming(false))
  }, [token, refresh])

  /*
    The app's own error pages offer a way back to the dashboard, which for the customer this page
    is for is a sign-in form they have no key to. So: the same status page, without that.
  */
  if (error) {
    return (
      <StatusPage>
        <StatusPage.Title>
          {error.missing ? 'Payment link not valid' : 'Could not open this quote'}
        </StatusPage.Title>
        <StatusPage.Message>
          <span role="alert">
            {error.missing
              ? 'This link does not point at a quote. Ask whoever sent it for a new one.'
              : error.message}
          </span>
        </StatusPage.Message>
        {error.missing ? null : (
          <StatusPage.Buttons>
            <Button variant="success" onClick={refresh}>
              Try again
            </Button>
          </StatusPage.Buttons>
        )}
      </StatusPage>
    )
  }

  if (!quote) {
    return (
      <main>
        <Loading extent="page" />
      </main>
    )
  }

  const { state, currency } = quote
  const view = payPageView(quote, selection)
  const { footer } = view

  return (
    <main className="min-h-screen overflow-y-auto bg-gray-50 dark:bg-zinc-950">
      <div className="mx-auto w-full max-w-4xl px-4 py-8 sm:px-6">
        {/* No heading over the document: it says Quote in its own title block, and the card
            beneath it says what to do about it. */}
        {/* A purchase order received, or one the customer can send, says so under the quote: no
            card is missing to excuse. */}
        {(view.order || quote.ways.purchaseOrder) &&
        state.status === 'unavailable' &&
        !confirming &&
        !refunded ? null : (
          <StateNotice state={state} confirming={confirming} refunded={refunded} />
        )}
        {optionsChanged ? <OptionsChangedNotice /> : null}

        {/* A copy to keep or pass on, over the quote it is a copy of. */}
        {view.showDownloadPdf ? <DownloadQuotePdf token={token} onRefused={refresh} /> : null}

        <div className="rounded-xl border border-gray-100 bg-white p-6 sm:p-8 dark:border-zinc-800 dark:bg-zinc-900">
          {quote.logo ? (
            <img
              src={payLogoUrl(token)}
              alt={quote.from.name ? `${quote.from.name} logo` : 'Logo'}
              className="mb-6 max-h-16 max-w-56 object-contain"
            />
          ) : null}
          <DocumentHeader
            reference={quote.reference}
            createdAt={quote.createdAt}
            expiresAt={quote.expiresAt}
            revisionNumber={quote.revisionNumber}
            from={quote.from}
            billTo={quote.billTo}
          />

          {/* Scrolls sideways rather than squeezing, where a choice grid is wide. */}
          <div className="mt-10 overflow-x-auto">
            {view.order ? (
              <OrderedLines order={view.order} />
            ) : (
              <>
                <OptionsPicker
                  lines={quote.lines}
                  currency={currency}
                  selection={selection}
                  onSelect={select}
                  readOnly={!view.canChoose}
                />
                {quote.charges.length > 0 ? (
                  <ChargeRows charges={quote.charges} currency={currency} />
                ) : null}
              </>
            )}
          </div>

          {/* The total closes the quote, as it does on the document. A dash while a part is
              still unchosen (C-4): there is no total to state until the customer has decided. */}
          <TotalLine amount={view.total ? money(view.total.amount, view.total.currency) : '—'} />

          {quote.customerNote ? (
            <div className="mt-10 text-sm text-gray-300 dark:text-zinc-400">
              Note
              <div className="mt-1 max-w-md whitespace-pre-line text-gray-600 dark:text-zinc-100">
                {quote.customerNote}
              </div>
            </div>
          ) : null}
        </div>

        {/*
          What to do about the quote, under it rather than in it. The quote above is what the
          customer is reading; a button inside it made the quote look like a form.
        */}
        <PayFooterView
          footer={footer}
          currency={currency}
          confirming={confirming}
          onPay={() => setCheckingOut(true)}
        />
        {footer.kind === 'order' && footer.purchaseOrder && footer.selection ? (
          <PurchaseOrderUpload
            token={token}
            selection={footer.selection}
            onUploaded={refresh}
            onRefused={refresh}
            onOptionsChanged={askAgain}
          />
        ) : null}
      </div>

      {checkingOut && quote.stripe ? (
        <CheckoutModal
          publishableKey={quote.stripe.publishableKey}
          fetchClientSecret={fetchClientSecret}
          onComplete={onComplete}
          onClose={() => setCheckingOut(false)}
        />
      ) : null}
    </main>
  )
}

const FOOTER_LINE =
  'flex items-center gap-2 text-base font-semibold text-gray-600 dark:text-zinc-50'

/** The Pay button: disabled, with what is left to choose beside it, until every line is chosen. */
const PayButton: FC<{
  total: number | null
  hint: string | null
  currency: string
  confirming: boolean
  onPay: () => void
}> = ({ total, hint, currency, confirming, onPay }) => (
  <div className="mt-6 flex items-center justify-end gap-4">
    {hint ? <p className="text-sm text-gray-300 dark:text-zinc-400">{hint}</p> : null}
    <Button
      variant="success"
      size="lg"
      onClick={onPay}
      disabled={total === null || confirming}
      isLoading={confirming}
    >
      {total === null ? 'Pay' : `Pay ${money(total, currency)}`}
    </Button>
  </div>
)

/** What closes the page: what became of the order, or the Pay button. */
const PayFooterView: FC<{
  footer: PayFooter
  currency: string
  confirming: boolean
  onPay: () => void
}> = ({ footer, currency, confirming, onPay }) => {
  const settled = orderStatusText(footer)
  if (settled) {
    return (
      <div className="mt-6 flex items-center justify-end">
        <span className={FOOTER_LINE}>
          {footer.kind === 'refunded' ? (
            <ArrowCounterClockwiseIcon className="size-5" aria-hidden />
          ) : (
            <CheckCircleIcon weight="fill" className="size-5 text-success" aria-hidden />
          )}
          {settled}
        </span>
      </div>
    )
  }
  if (footer.kind !== 'order') {
    return null
  }
  if (footer.card) {
    return (
      <PayButton
        total={footer.total}
        hint={footer.hint}
        currency={currency}
        confirming={confirming}
        onPay={onPay}
      />
    )
  }
  // No card here: the purchase order box follows once every line is chosen, and until then this.
  return footer.hint ? (
    <p className="mt-6 text-right text-sm text-gray-300 dark:text-zinc-400">{footer.hint}</p>
  ) : null
}

const NOTICE =
  'mb-4 flex items-center gap-2 rounded-lg border border-gray-100 bg-white px-4 py-3 text-sm text-gray dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300'

/** Said after the server refused a choice the shop has since removed (C-6, C-7). */
const OptionsChangedNotice: FC = () => (
  <p role="status" className={NOTICE}>
    <InfoIcon weight="fill" className="size-4 shrink-0 text-info" aria-hidden />
    The options on this quote have changed. Choose an option for every item again.
  </p>
)

/** What the page cannot do today, and why — by where the quote stands. Nothing when it can be paid. */
const STATE_NOTICES: Record<PayState['status'], string | null> = {
  payable: null,
  paid: null,
  refunded: 'Your payment for this quote has been refunded in full.',
  superseded: 'This quote has been revised since this link was sent. Ask for the current one.',
  closed: 'This quote is no longer open.',
  // Said with the date, by `noticeFor`.
  expired: 'This quote has expired.',
  not_ready: 'This quote is being updated and cannot be paid right now.',
  unavailable: 'Online payment is not available for this quote.',
}

/** The one sentence above the quote, if any: a payment in progress, one given back, or the state. */
const noticeFor = (state: PayState, confirming: boolean, refunded: boolean): string | null => {
  if (confirming) {
    return 'Confirming your payment…'
  }
  if (state.status === 'expired' && !refunded) {
    return `This quote expired on ${formatDueDate(state.expiresAt)}, so it can no longer be paid or ordered.`
  }
  if (!refunded) {
    return STATE_NOTICES[state.status]
  }
  if (state.status === 'paid') {
    return 'This quote had already been paid, so your payment has been refunded in full.'
  }
  if (state.status === 'refunded' || state.status === 'closed') {
    return 'This quote is no longer open, so your payment has been refunded in full.'
  }
  return 'This quote changed while you were paying, so your payment has been refunded in full.'
}

/**
 * Why the quote cannot be paid, when it cannot — above the document, where it is read first.
 *
 * Nothing at all on the ordinary path: a payable quote needs no banner over it. A paid one says
 * so in the heading instead, and this stays out of the way.
 */
const StateNotice: FC<{ state: PayState; confirming: boolean; refunded: boolean }> = ({
  state,
  confirming,
  refunded,
}) => {
  const message = noticeFor(state, confirming, refunded)
  if (!message) {
    return null
  }
  return (
    <p role="status" className={NOTICE}>
      {/* An expired quote is an error to the customer, not a passing note: there is nothing to do here. */}
      {state.status === 'expired' && !confirming && !refunded ? (
        <WarningCircleIcon weight="fill" className="size-4 shrink-0 text-danger" aria-hidden />
      ) : (
        <InfoIcon weight="fill" className="size-4 shrink-0 text-info" aria-hidden />
      )}
      {message}
    </p>
  )
}
