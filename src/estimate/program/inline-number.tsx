import { cn, Input } from '@toolpath/ui'
import { useId, useRef, useState, type KeyboardEvent } from 'react'
import { focusOnMount } from '../../common/focus-on-mount'

/**
 * A figure edited where it stands. Enter or blur commits a valid edit once, Escape discards it, a
 * blank resets to the source, and 0 is a value.
 *
 * `cell` is how the estimate table's rows read: text until pressed, the unit dimmed, then the
 * kit's field in the cell's place. Without it the figure is always a bordered field.
 */
export const InlineNumber = ({
  label,
  value,
  unit,
  parsed,
  parse,
  commit,
  readOnly,
  edited,
  cell = false,
  className = '',
}: {
  label: string
  value: string
  /** Set after the value in a lighter weight, in a cell: `/hr`. */
  unit?: string | null
  parsed?: string
  parse: (raw: string) => number | null
  commit: (value: number | undefined) => void
  readOnly?: boolean
  edited?: boolean
  cell?: boolean
  className?: string
}) => {
  const id = useId()
  const [draft, setDraft] = useState<string | null>(null)
  const cancelled = useRef(false)
  const invalid = draft !== null && draft.trim() !== '' && parse(draft) === null
  const shown = `${value}${unit ?? ''}`
  const finish = () => {
    const cancel = cancelled.current
    cancelled.current = false
    if (!cancel && draft !== null && draft !== (parsed ?? value)) {
      const next = parse(draft)
      if (next !== null || draft.trim() === '') {
        commit(next ?? undefined)
      }
    }
    setDraft(null)
  }
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      cancelled.current = true
      event.currentTarget.blur()
    }
    if (event.key === 'Enter') {
      event.preventDefault()
      event.stopPropagation()
      event.currentTarget.blur()
    }
  }
  if (readOnly) {
    return <span className={className}>{shown}</span>
  }
  if (cell) {
    if (draft === null) {
      return (
        <button
          type="button"
          aria-label={label}
          className={`-mx-1.5 flex h-8 w-full flex-1 cursor-text items-center text-left focus-visible:outline-info ${className}`}
          onClick={(event) => {
            event.stopPropagation()
            setDraft(parsed ?? value)
          }}
        >
          <span className="mx-0.5 -my-0.5 h-6 w-full rounded px-1.5 py-1 hover:bg-gray-50 dark:hover:bg-zinc-800">
            <span
              className={
                edited
                  ? 'font-semibold tabular-nums text-blue-500 dark:text-blue-300'
                  : 'tabular-nums text-gray dark:text-zinc-300'
              }
            >
              {value}
              {unit ? (
                <span className="ml-0.5 font-normal text-gray-300 dark:text-zinc-500">{unit}</span>
              ) : null}
            </span>
          </span>
        </button>
      )
    }
    return (
      // oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions -- only keeps a press in the field from reaching the row; the field is the control
      <div className="-mx-1 m-0 p-0" onClick={(event) => event.stopPropagation()}>
        <Input
          name={`estimate-${label}`}
          id={`estimate-${label}`}
          size="md"
          aria-label={label}
          aria-invalid={invalid || undefined}
          invalid={invalid}
          autoComplete="off"
          ref={focusOnMount}
          data-commit-estimate-field
          value={draft}
          onFocus={(event) => event.currentTarget.select()}
          onChange={(event) => setDraft(event.currentTarget.value)}
          onKeyDown={onKeyDown}
          onBlur={finish}
          className="px-0.5 focus-within:ring-1 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
        />
      </div>
    )
  }
  return (
    <Input
      name={`estimate-${label}`}
      id={id}
      variant="secondary"
      size="md"
      textEnd
      aria-label={label}
      aria-invalid={invalid || undefined}
      invalid={invalid}
      className={cn(
        'min-w-0 tabular-nums text-gray dark:text-zinc-300',
        edited && 'font-semibold text-blue-500 dark:text-blue-300',
        className,
      )}
      data-commit-estimate-field
      value={draft ?? shown}
      onFocus={(event) => {
        setDraft(parsed ?? value)
        event.currentTarget.select()
      }}
      onClick={(event) => event.stopPropagation()}
      onChange={(event) => setDraft(event.currentTarget.value)}
      onKeyDown={onKeyDown}
      onBlur={finish}
    />
  )
}
