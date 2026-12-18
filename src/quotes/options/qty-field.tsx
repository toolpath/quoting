import { Tooltip, cn } from '@toolpath/ui'
import { useEffect, useRef, useState, type FC, type KeyboardEvent } from 'react'
import { OFFER_LIMITS, parseQuantityList } from '../offer'
import { BAR_CELL, READ_CELL } from './styles'

export const TOO_MANY_QUANTITIES = `At most ${OFFER_LIMITS.quantities} quantities`

const tooMany = (text: string): boolean => parseQuantityList(text).length > OFFER_LIMITS.quantities

/**
 * The Qty field, in its own cell: Enter or leaving it saves the list, Escape cancels. More than
 * ten turns its border red and saves nothing, and the field stays open.
 */
const QtyField: FC<{
  initial: string
  label: string
  placeholder: string
  onSave: (quantities: Array<number>) => void
  onCancel: () => void
}> = ({ initial, label, placeholder, onSave, onCancel }) => {
  const [text, setText] = useState(initial)
  const input = useRef<HTMLInputElement>(null)
  // Opened by a click on its cell: the field takes the focus it opened for.
  useEffect(() => {
    input.current?.focus()
  }, [])
  const refused = tooMany(text)
  const save = () => {
    const quantities = parseQuantityList(text)
    if (refused) {
      return
    }
    if (quantities.length === 0 || text === initial) {
      onCancel()
      return
    }
    onSave(quantities)
  }
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      save()
    } else if (event.key === 'Escape') {
      event.preventDefault()
      onCancel()
    }
  }
  return (
    <Tooltip tip={TOO_MANY_QUANTITIES} open={refused}>
      <input
        ref={input}
        type="text"
        aria-label={label}
        aria-invalid={refused}
        placeholder={placeholder}
        value={text}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={onKeyDown}
        onBlur={save}
        className={cn(
          '-mx-1 h-[26px] w-[calc(100%+8px)] rounded border bg-white px-[3px] tabular-nums outline-none focus-visible:ring-2 dark:bg-zinc-900',
          refused
            ? 'border-danger focus-visible:ring-danger/50'
            : 'border-gray-300 focus-visible:ring-info/75 dark:border-zinc-500',
        )}
      />
    </Tooltip>
  )
}

/** A bar's Qty cell: its quantities, typed over in place where they can be changed here. */
export const QtyCell: FC<{
  /** "1, 5, 10", or null where the parts' lists differ. */
  text: string | null
  /** Said on the cell where it has no list or cannot be changed here. */
  readTip?: string | undefined
  editable: boolean
  open: boolean
  label: string
  placeholder?: string
  onOpen: () => void
  onCancel: () => void
  onSave: (quantities: Array<number>) => void
}> = ({ text, readTip, editable, open, label, placeholder = '1, 5, 10', ...handlers }) => {
  if (!editable) {
    return (
      <Tooltip tip={readTip ?? null}>
        <span className={READ_CELL}>{text ?? '—'}</span>
      </Tooltip>
    )
  }
  if (open) {
    return (
      <QtyField
        initial={text ?? ''}
        label={label}
        placeholder={placeholder}
        onSave={handlers.onSave}
        onCancel={handlers.onCancel}
      />
    )
  }
  return (
    <Tooltip tip={readTip ?? 'Quantities, separated by commas · click to edit'}>
      <button
        type="button"
        aria-label={label}
        data-tour="quote-qty"
        className={BAR_CELL}
        onClick={handlers.onOpen}
      >
        <span className="truncate">{text ?? '—'}</span>
      </button>
    </Tooltip>
  )
}
