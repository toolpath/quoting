import { ArrowElbowDownLeftIcon, PencilSimpleIcon } from '@phosphor-icons/react'
import { Button, Input, Tooltip } from '@toolpath/ui'
import { useEffect, useRef, useState, type FC, type SVGProps } from 'react'
import { setQuoteReference } from '../api'

/** The ⏎ the `Input` component shows for a field that commits on Enter, as `EditableCell` does. */
const ReturnIcon = ({ color, ...props }: SVGProps<SVGSVGElement>) => (
  <ArrowElbowDownLeftIcon weight="bold" {...props} {...(color === undefined ? {} : { color })} />
)

/**
 * The quote's ID, editable in place at the head of the side panel.
 *
 * Shops number their work in ways this app has no business inventing, so a quote can be created
 * without one and given one later — when the job is real, or when their own system has issued a
 * number for it. An unnumbered quote offers "Add quote ID", which opens the field. The ID is the
 * quote's, not a revision's, so a closed revision offers it too.
 *
 * Enter saves and Escape abandons, as in the due date beneath it. Blur closes without saving,
 * because a click somewhere else is not an instruction about this field.
 */
export const ReferenceField: FC<{
  quoteId: string
  reference: string | null
  onSaved: () => void
}> = ({ quoteId, reference, onSaved }) => {
  const [editing, setEditing] = useState(false)
  const [value, setValue] = useState(reference ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const input = useRef<HTMLInputElement>(null)

  // Reopening starts from what is stored, not from what was abandoned last time.
  const [opened, setOpened] = useState({ editing, reference })
  if (opened.editing !== editing || opened.reference !== reference) {
    setOpened({ editing, reference })
    if (editing) {
      setValue(reference ?? '')
      setError(null)
    }
  }
  useEffect(() => {
    if (editing) {
      input.current?.select()
    }
  }, [editing, reference])

  const save = async () => {
    if (busy) {
      return
    }
    setBusy(true)
    setError(null)
    try {
      await setQuoteReference(quoteId, value.trim() || null)
      setEditing(false)
      onSaved()
    } catch (err) {
      // A duplicate is the likely failure and is worth staying open for: the number is nearly
      // right and the person needs the field to correct it in.
      setError(err instanceof Error ? err.message : 'Could not save the ID.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      {editing ? (
        <Input
          ref={input}
          id="quote-reference"
          name="reference"
          variant="secondary"
          icon={ReturnIcon}
          iconPosition="right"
          value={value}
          aria-label="Quote ID"
          placeholder="XYZ-1234"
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
          className="font-bold"
        />
      ) : (
        /*
          The pencil hangs off the ID's own line rather than the corner of the block around it.
          Pinned to the corner it sat against the customer's name — the line above — and read as
          the control for that instead of for the number beneath it.
        */
        <div className="relative flex items-center">
          <div className="max-w-full truncate pr-7 font-bold text-gray-600 dark:text-zinc-50">
            {reference ?? (
              <Button variant="muted" size="sm" onClick={() => setEditing(true)}>
                Add quote ID
              </Button>
            )}
          </div>
          {/* The pencil is the control, as it is on the contact and the due date: one labelled
              button per thing to edit. "Add quote ID" is the control while there is none. */}
          {reference !== null ? (
            <span className="absolute right-0 top-1/2 flex -translate-y-1/2">
              <Tooltip tip="Edit Quote ID">
                <button
                  type="button"
                  onClick={() => setEditing(true)}
                  aria-label="Edit Quote ID"
                  className="rounded p-1 text-gray-300 dark:text-zinc-400 opacity-0 transition group-focus-within:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100 hover:bg-gray-100 hover:text-gray focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info/75 dark:hover:bg-zinc-700 dark:hover:text-zinc-100"
                >
                  <PencilSimpleIcon className="size-3.5" aria-hidden />
                </button>
              </Tooltip>
            </span>
          ) : null}
        </div>
      )}
      {/* Shown in both states: a refused ID leaves the field open, and the reason belongs beside
          the value being corrected. */}
      {error ? (
        <p role="alert" className="mt-0.5 text-xs text-danger">
          {error}
        </p>
      ) : null}
    </>
  )
}
