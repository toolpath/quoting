import { Tooltip, cn } from '@toolpath/ui'
import { useRef, useState, type FC, type KeyboardEvent } from 'react'
import { EDITED, GHOST_FIELD } from './styles'
import { readTypedNumber } from './typed-input'

/** Enter saves by leaving the field; Escape drops what was typed and keeps the key to itself. */
const useTypedField = (shown: string, onSave: (text: string) => void) => {
  const [draft, setDraft] = useState<string | null>(null)
  const dropped = useRef(false)
  return {
    value: draft ?? shown,
    onFocus: () => setDraft(shown),
    onChange: (event: { target: { value: string } }) => setDraft(event.target.value),
    onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => {
      if (event.key === 'Enter') {
        event.currentTarget.blur()
      } else if (event.key === 'Escape') {
        event.preventDefault()
        dropped.current = true
        event.currentTarget.blur()
      }
    },
    onBlur: () => {
      const typed = draft
      setDraft(null)
      if (dropped.current) {
        dropped.current = false
        return
      }
      if (typed !== null && typed !== shown) {
        onSave(typed)
      }
    },
  }
}

/**
 * A number typed over in place: shown formatted, edited as text. Clearing it commits null, which
 * restores what the page fills in; text that is not a number changes nothing.
 */
export const TypedNumber: FC<{
  value: number | null
  format?: (value: number) => string
  /** Differs from what the page would fill in: blue and semibold. */
  edited?: boolean
  locked: boolean
  label: string
  tip?: string | undefined
  placeholder?: string
  /** Sized to its text, for the small figures in chips. */
  fit?: boolean
  className?: string
  onCommit: (value: number | null) => void
}> = ({
  value,
  format = String,
  edited = false,
  locked,
  label,
  tip,
  placeholder,
  fit = false,
  className,
  onCommit,
}) => {
  const shown = value === null ? '' : format(value)
  const field = useTypedField(shown, (text) => {
    const typed = readTypedNumber(text)
    if (typed.kind !== 'invalid') {
      onCommit(typed.kind === 'cleared' ? null : typed.value)
    }
  })
  if (locked) {
    return <span className={cn('px-1', edited ? EDITED : null, className)}>{shown || '—'}</span>
  }
  return (
    <Tooltip tip={tip ?? null}>
      <input
        type="text"
        inputMode="decimal"
        aria-label={label}
        placeholder={placeholder}
        size={
          fit
            ? Math.max(1, (field.value !== '' ? field.value : (placeholder ?? '')).length)
            : undefined
        }
        className={cn(
          GHOST_FIELD,
          fit ? 'w-auto px-0.5' : 'w-full',
          edited ? EDITED : 'text-inherit',
          className,
        )}
        {...field}
      />
    </Tooltip>
  )
}

/** Plain text typed in place (a custom delivery's name, a note), saved like a number. */
export const TypedText: FC<{
  value: string
  label: string
  locked: boolean
  placeholder?: string
  maxLength?: number
  className?: string
  onCommit: (value: string) => void
}> = ({ value, label, locked, placeholder, maxLength, className, onCommit }) => {
  const field = useTypedField(value, onCommit)
  if (locked) {
    return <span className={className}>{value}</span>
  }
  return (
    <input
      type="text"
      aria-label={label}
      placeholder={placeholder}
      maxLength={maxLength}
      className={className}
      {...field}
    />
  )
}
