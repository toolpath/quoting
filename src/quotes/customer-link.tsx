import { Popover } from '@base-ui/react/popover'
import { CheckIcon, CopyIcon, LinkIcon } from '@phosphor-icons/react'
import { Button, Checkbox, Input, Tooltip } from '@toolpath/ui'
import { useEffect, useState, type FC } from 'react'
import { createPaymentLink, saveQuotePayBy } from '../api'
import { dropdownProps } from '../common/modal'
import { Note } from '../common/note'
import { TICKED_BOX } from './options/styles'
import { leavesAWayToOrder, takesCard, type PayBy } from './pay-by'

const LINK_FAILED = 'Could not make the link.'

/**
 * The link, asked for when the popover first opens: its token, and the address customers open
 * (`url`, null while the server has no `APP_URL` to build it on). The server makes it once and
 * answers the same one after, so opening this twice does not hand out two addresses for a quote.
 */
const useCustomerLink = (quoteId: string, wanted: boolean) => {
  const [link, setLink] = useState<Awaited<ReturnType<typeof createPaymentLink>> | null>(null)
  const [error, setError] = useState<string | null>(null)

  // Asked again: the last refusal is cleared while the new answer comes.
  const [asked, setAsked] = useState({ quoteId, wanted })
  if (asked.quoteId !== quoteId || asked.wanted !== wanted) {
    setAsked({ quoteId, wanted })
    if (wanted) {
      setError(null)
    }
  }

  useEffect(() => {
    if (!wanted) {
      return
    }
    let cancelled = false
    createPaymentLink(quoteId)
      .then((made) => {
        if (!cancelled) {
          setLink(made)
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(err instanceof Error && err.message ? err.message : LINK_FAILED)
        }
      })
    return () => {
      cancelled = true
    }
  }, [quoteId, wanted])

  return { link, error }
}

const CopyButton: FC<{ url: string | null }> = ({ url }) => {
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    if (!url) {
      return
    }
    try {
      await navigator.clipboard.writeText(url)
      setCopied(true)
    } catch (_error) {
      // No clipboard here: the field beside this is selectable, which is the fallback.
    }
  }
  return (
    <Button variant="secondary" onClick={() => void copy()} disabled={!url}>
      <span className="flex items-center gap-1">
        {copied ? (
          <CheckIcon className="size-3.5" aria-hidden />
        ) : (
          <CopyIcon className="size-3.5" aria-hidden />
        )}
        {copied ? 'Copied' : 'Copy'}
      </span>
    </Button>
  )
}

const SAVE_FAILED = 'Could not save how the customer pays.'
const NEEDS_PAYMENTS = 'Set up payments to take cards'
const ONE_WAY_NEEDED = 'The customer needs one way to order'
const SAVING = 'Saving…'

/** What the customer does at the link, as the popover's sentence ends. */
const orderingWords = (payBy: PayBy, paymentsReady: boolean): string => {
  if (!takesCard(payBy, paymentsReady)) {
    return 'sends a PO'
  }
  return payBy.purchaseOrder ? 'pays or sends a PO' : 'pays'
}

/**
 * How the customer may order, shown at once and saved after. A save that fails puts the boxes
 * back and says so.
 */
const usePayBy = (quoteId: string, revisionId: string | null, stored: PayBy) => {
  const [payBy, setPayBy] = useState(stored)
  const [error, setError] = useState<string | null>(null)
  /** One save at a time, so two quick clicks cannot land out of order. */
  const [saving, setSaving] = useState(false)
  const [storedShown, setStoredShown] = useState(stored)
  if (storedShown !== stored) {
    setStoredShown(stored)
    setPayBy(stored)
  }

  const change = (next: PayBy) => {
    const previous = payBy
    setPayBy(next)
    setError(null)
    setSaving(true)
    saveQuotePayBy(quoteId, next, revisionId)
      .catch((err: unknown) => {
        setPayBy(previous)
        setError(err instanceof Error && err.message ? err.message : SAVE_FAILED)
      })
      .finally(() => setSaving(false))
  }

  return { payBy, error, saving, change }
}

const PayByBox: FC<{
  name: string
  label: string
  checked: boolean
  /** Why the box cannot change, or null. */
  blocked: string | null
  onChange: () => void
}> = ({ name, label, checked, blocked, onChange }) => (
  <Tooltip tip={blocked}>
    <label className="flex items-center gap-1.5 text-xs text-gray-600 dark:text-zinc-100">
      <Checkbox
        name={name}
        aria-label={label}
        size="sm"
        checked={checked}
        {...(checked ? { className: TICKED_BOX } : {})}
        disabled={blocked !== null}
        onChange={onChange}
      />
      {label}
    </label>
  </Tooltip>
)

/** "Customer can pay by": card, purchase order, or both. One way always stays. */
const PayByBoxes: FC<{
  payBy: PayBy
  paymentsReady: boolean
  /** A save is on its way: the boxes wait for it. */
  saving: boolean
  onChange: (next: PayBy) => void
}> = ({ payBy, paymentsReady, saving, onChange }) => {
  const withoutCard = { ...payBy, card: false }
  const withoutOrder = { ...payBy, purchaseOrder: false }
  const cardBlocked = (): string | null => {
    if (!paymentsReady) {
      return NEEDS_PAYMENTS
    }
    return payBy.card && !leavesAWayToOrder(withoutCard, paymentsReady) ? ONE_WAY_NEEDED : null
  }
  const orderBlocked =
    payBy.purchaseOrder && !leavesAWayToOrder(withoutOrder, paymentsReady) ? ONE_WAY_NEEDED : null
  return (
    <fieldset className="flex flex-col gap-1">
      <legend className="text-xs font-semibold text-gray-500 dark:text-zinc-300">
        Customer can pay by
      </legend>
      <div className="flex items-center gap-4">
        <PayByBox
          name="pay-by-card"
          label="Card"
          checked={takesCard(payBy, paymentsReady)}
          blocked={saving ? SAVING : cardBlocked()}
          onChange={() => onChange({ ...payBy, card: !payBy.card })}
        />
        <PayByBox
          name="pay-by-purchase-order"
          label="Purchase order"
          checked={payBy.purchaseOrder}
          blocked={saving ? SAVING : orderBlocked}
          onChange={() => onChange({ ...payBy, purchaseOrder: !payBy.purchaseOrder })}
        />
      </div>
    </fieldset>
  )
}

/**
 * The link to send a customer, in a popover under its button. One link whatever the business can
 * do with it: the page at the other end takes payment where the business can, and a purchase
 * order either way. Shown in a field rather than only copied, because a link is something a
 * person wants to see before they send it. There is no sending here: this app has no mail.
 */
export const CustomerLink: FC<{
  quoteId: string
  /** The revision being looked at; null saves to the open one. */
  revisionId: string | null
  /** Whether the business can take payment now, which is what the link's page will offer. */
  paymentsReady: boolean
  /** How the customer may order, as stored on the revision. */
  payBy: PayBy
  customerName: string
  /** "part" on a quote of single parts, "item" once it has an assembly. */
  itemWord: string
  /** Why there is no link yet, or null: a link is a price the customer can take. */
  notReady: string | null
}> = ({ quoteId, revisionId, paymentsReady, payBy: stored, customerName, itemWord, notReady }) => {
  const [open, setOpen] = useState(false)
  const { link, error } = useCustomerLink(quoteId, open)
  const { payBy, error: payByError, saving, change } = usePayBy(quoteId, revisionId, stored)
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Tooltip tip={notReady}>
        <span className="inline-flex">
          <Popover.Trigger
            nativeButton
            disabled={notReady !== null}
            render={
              <Button variant="secondary" disabled={notReady !== null}>
                <span className="flex items-center gap-1">
                  <LinkIcon className="size-3.5" aria-hidden />
                  Customer link
                </span>
              </Button>
            }
          />
        </span>
      </Tooltip>
      <Popover.Portal>
        <Popover.Positioner className="z-50 outline-none" side="bottom" align="end" sideOffset={4}>
          <Popover.Popup
            {...dropdownProps}
            aria-label="Customer link"
            className="flex w-80 flex-col gap-2 rounded-lg border border-gray-100 bg-white p-3 shadow-lg outline-none dark:border-zinc-800 dark:bg-zinc-900"
          >
            <Popover.Title className="text-sm font-semibold text-gray-600 dark:text-zinc-100">
              Customer link
            </Popover.Title>
            <p className="text-xs text-gray-500 dark:text-zinc-300">
              {customerName} picks one option per {itemWord}, then{' '}
              {orderingWords(payBy, paymentsReady)}.
            </p>
            <PayByBoxes
              payBy={payBy}
              paymentsReady={paymentsReady}
              saving={saving}
              onChange={change}
            />
            {payByError ? (
              <p role="alert" className="text-xs text-danger">
                {payByError}
              </p>
            ) : null}
            {error ? (
              <p role="alert" className="text-xs text-danger">
                {error}
              </p>
            ) : link?.url === null ? (
              <Note kind="hint" docs="troubleshooting#customer-link">
                Customers can’t open the link until APP_URL is set to this app’s address.
              </Note>
            ) : (
              <div className="flex items-center gap-2">
                <div className="min-w-0 flex-1">
                  <Input
                    id="customer-link"
                    name="customer-link"
                    aria-label="Customer link address"
                    variant="secondary"
                    readOnly
                    value={link?.url ?? 'Making the link…'}
                    onFocus={(event) => event.currentTarget.select()}
                  />
                </div>
                <CopyButton url={link?.url ?? null} />
              </div>
            )}
            {link ? (
              <a
                // The page at this browser's own address, which is always one it can open.
                href={`/pay/${encodeURIComponent(link.token)}`}
                target="_blank"
                rel="noreferrer"
                className="self-start text-xs font-semibold text-teal-700 underline dark:text-teal-300"
              >
                Open as the customer →
              </a>
            ) : null}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}
