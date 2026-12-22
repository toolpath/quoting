import { CalendarSlashIcon, PencilSimpleIcon } from '@phosphor-icons/react'
import { Input, Tooltip } from '@toolpath/ui'
import { useEffect, useRef, useState, type FC } from 'react'
import { ReturnIcon } from '../common/return-icon'
import { setQuoteExpiry } from '../api'
import { formatDueDate, toDateInputValue } from '../common/dates'
import { isQuoteExpired } from '@toolpath/quoting'

/**
 * The heading's Expires line, with a pencil on hover that swaps the date for a date input.
 *
 * Enter saves and Escape abandons; blur closes without saving, because a click somewhere else is
 * not an instruction about this date. Saved blank, the offer has no end. Past the date, the
 * customer's link takes neither payment nor a purchase order.
 *
 * On a locked revision there is no pencil, as there is none on the letterhead or the customer: a
 * pencil among a record of what was sent reads as an offer to edit that record. With no expiry the
 * line still shows on screen, so there is somewhere to set one, but is left off the printed page.
 */
export const QuoteExpiry: FC<{
  quoteId: string
  expiresAt: string | null
  readOnly: boolean
  /** The quote has gone out, so a customer may hold its link: what expiring does to it is said. */
  sent?: boolean
  onChanged: () => void
}> = ({ quoteId, expiresAt, readOnly, sent = false, onChanged }) => {
  const [editing, setEditing] = useState(false)
  const [value, setValue] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const input = useRef<HTMLInputElement>(null)

  // Reopening starts from what is stored, not from what was abandoned last time.
  const [opened, setOpened] = useState({ editing, expiresAt })
  if (opened.editing !== editing || opened.expiresAt !== expiresAt) {
    setOpened({ editing, expiresAt })
    if (editing) {
      setValue(toDateInputValue(expiresAt))
    }
  }
  useEffect(() => {
    if (editing) {
      input.current?.focus()
    }
  }, [editing, expiresAt])

  if (!expiresAt && readOnly) {
    return null
  }

  const save = async () => {
    setBusy(true)
    setError(null)
    try {
      await setQuoteExpiry(quoteId, value || null)
      setEditing(false)
      onChanged()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the expiry date.')
    } finally {
      setBusy(false)
    }
  }

  const unset = expiresAt ? '' : 'print:hidden'
  return (
    <>
      <dt className={`text-gray-300 dark:text-zinc-400 ${unset}`}>Expires</dt>
      <dd className={`group flex items-center gap-1 text-gray-600 dark:text-zinc-100 ${unset}`}>
        {editing ? (
          <Input
            ref={input}
            id="quote-expiresAt"
            name="expiresAt"
            type="date"
            variant="secondary"
            icon={ReturnIcon}
            iconPosition="right"
            value={value}
            // Disabling the focused date input fires blur and closes the editor.
            readOnly={busy}
            aria-label="Expires"
            onValueChange={(next) => setValue(next ?? '')}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault()
                if (!busy) {
                  void save()
                }
              }
              if (event.key === 'Escape' && !busy) {
                setEditing(false)
              }
            }}
            onBlur={() => setEditing(false)}
            className="print:hidden"
          />
        ) : (
          <>
            <span>
              {expiresAt ? (
                formatDueDate(expiresAt)
              ) : (
                <span className="text-gray-200 dark:text-zinc-600">Never</span>
              )}
            </span>
            {/* For the shop, on screen: the customer's link takes nothing past this date. */}
            {isQuoteExpired(expiresAt) ? (
              <Tooltip
                tip={
                  sent
                    ? 'Expired: the customer’s link no longer takes payment or a purchase order'
                    : 'Expired'
                }
              >
                <span
                  role="img"
                  aria-label="Expired"
                  className="ml-0.5 flex shrink-0 cursor-default print:hidden"
                >
                  <CalendarSlashIcon className="size-3.5 text-danger" aria-hidden />
                </span>
              </Tooltip>
            ) : null}
            {readOnly ? null : (
              <Tooltip tip="Edit expiry date">
                <button
                  type="button"
                  onClick={() => setEditing(true)}
                  aria-label="Edit expiry date"
                  // Pulled into the line's own height, so hovering does not nudge the rows below.
                  className="-my-1 flex items-center rounded p-1 text-gray-300 opacity-0 transition group-focus-within:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100 hover:bg-gray-100 hover:text-gray focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info/75 print:hidden dark:text-zinc-400 dark:hover:bg-zinc-700 dark:hover:text-zinc-100"
                >
                  <PencilSimpleIcon className="size-3.5" aria-hidden />
                </button>
              </Tooltip>
            )}
          </>
        )}
      </dd>
      {error ? (
        <dd role="alert" className="col-span-2 text-xs text-danger print:hidden">
          {error}
        </dd>
      ) : null}
    </>
  )
}
