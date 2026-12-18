import { ArrowElbowDownLeftIcon, PencilSimpleIcon } from '@phosphor-icons/react'
import { Input, Tooltip } from '@toolpath/ui'
import { useEffect, useRef, useState, type FC, type SVGProps } from 'react'
import { setQuoteDueDate } from '../api'
import { formatDueDate, toDateInputValue } from '../common/dates'

/** The ⏎ the `Input` component shows for a field that commits on Enter, as `EditableCell` does. */
const ReturnIcon = ({ color, ...props }: SVGProps<SVGSVGElement>) => (
  <ArrowElbowDownLeftIcon weight="bold" {...props} {...(color === undefined ? {} : { color })} />
)

/**
 * The quote's due date, in the side panel, editable in place.
 *
 * Always shown, even unset — a date nobody has entered is a fact about the quote worth seeing,
 * and a row that only appears once it is filled in gives no way to fill it in. Empty reads as
 * "No due date" in the muted tone the rest of the panel uses for absent things.
 *
 * Clicking swaps the text for a native date input rather than opening a dialog. This is one
 * value; a modal to set it would be three clicks and a context switch for something a person is
 * changing while looking straight at it.
 *
 * Enter saves and Escape abandons, which is what a field inside a form would do — but this is not
 * in a form, so both are handled here. Blur closes without saving, because a click somewhere else
 * is not an instruction about this date.
 */
export const DueDateField: FC<{
  quoteId: string
  dueAt: string | null
  onSaved: () => void
}> = ({ quoteId, dueAt, onSaved }) => {
  const [editing, setEditing] = useState(false)
  const [value, setValue] = useState(() => toDateInputValue(dueAt))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const input = useRef<HTMLInputElement>(null)

  // Reopening starts from what is stored, not from what was abandoned last time.
  const [opened, setOpened] = useState({ editing, dueAt })
  if (opened.editing !== editing || opened.dueAt !== dueAt) {
    setOpened({ editing, dueAt })
    if (editing) {
      setValue(toDateInputValue(dueAt))
    }
  }
  useEffect(() => {
    if (editing) {
      input.current?.focus()
    }
  }, [editing, dueAt])

  const save = async () => {
    setBusy(true)
    setError(null)
    try {
      // Blank clears it, which is how a date already set is taken off again.
      await setQuoteDueDate(quoteId, value || null)
      setEditing(false)
      onSaved()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the due date.')
    } finally {
      setBusy(false)
    }
  }

  return (
    // No border or padding of its own: it sits inside the dates section beside Created, which is
    // where the section's edges come from.
    <div className="group relative mt-3">
      <div className="text-xs text-gray-300 dark:text-zinc-400">Due Date</div>
      {editing ? (
        <Input
          ref={input}
          id="quote-due"
          name="dueAt"
          type="date"
          variant="secondary"
          icon={ReturnIcon}
          iconPosition="right"
          value={value}
          disabled={busy}
          aria-label="Due date"
          onValueChange={(next) => setValue(next ?? '')}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault()
              void save()
            }
            if (event.key === 'Escape') {
              setEditing(false)
            }
          }}
          onBlur={() => setEditing(false)}
          className="mt-0.5"
        />
      ) : (
        <>
          <div className="mt-0.5 text-sm text-gray-600 dark:text-zinc-100">
            {dueAt ? (
              formatDueDate(dueAt)
            ) : (
              <span className="text-gray-200 dark:text-zinc-600">&mdash;</span>
            )}
          </div>
          {/* The pencil is the control, as it is on the contact above: one labelled button per
              thing to edit, rather than a decorative icon over a clickable value. */}
          <span className="absolute -right-1 -top-1 flex">
            <Tooltip tip="Edit Due Date">
              <button
                type="button"
                onClick={() => setEditing(true)}
                aria-label="Edit Due Date"
                className="rounded p-1 text-gray-300 dark:text-zinc-400 opacity-0 transition group-focus-within:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100 hover:bg-gray-100 hover:text-gray focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info/75 dark:hover:bg-zinc-700 dark:hover:text-zinc-100"
              >
                <PencilSimpleIcon className="size-3.5" aria-hidden />
              </button>
            </Tooltip>
          </span>
        </>
      )}
      {error ? (
        <p role="alert" className="mt-1 text-xs text-danger">
          {error}
        </p>
      ) : null}
    </div>
  )
}
