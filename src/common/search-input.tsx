import { Input } from '@toolpath/ui'
import { useEffect, useRef, useState, type FC } from 'react'
import { useSearchParams } from 'react-router'

/** Long enough for typing to settle, short enough to feel live. */
export const DEBOUNCE_MS = 300

/**
 * The list pages' search box, mirrored into `?q=` once typing pauses so each keystroke is not a
 * round trip.
 *
 * Writing `q` drops `page` — a narrowed listing starts over on page one — and replaces the
 * history entry, so Back leaves the page instead of replaying keystrokes. When `q` moves
 * underneath the box (the Back button, a link) the box re-syncs, guarded by the ref so its own
 * write never clobbers what was typed while a navigation settled.
 */
export const SearchInput: FC<{ placeholder: string }> = ({ placeholder }) => {
  const [searchParams, setSearchParams] = useSearchParams()
  const applied = searchParams.get('q') ?? ''
  const [value, setValue] = useState(applied)
  // The `q` the box last took in, its own write included: a different one has moved underneath it.
  const [syncedTo, setSyncedTo] = useState(applied)
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  if (syncedTo !== applied) {
    setSyncedTo(applied)
    setValue(applied)
  }

  useEffect(() => () => clearTimeout(timeoutRef.current), [])

  const handleChange = (next: string) => {
    setValue(next)
    clearTimeout(timeoutRef.current)
    timeoutRef.current = setTimeout(() => {
      const trimmed = next.trim()
      setSyncedTo(trimmed)
      setSearchParams(
        (previous) => {
          const params = new URLSearchParams(previous)
          params.delete('page')
          if (trimmed) {
            params.set('q', trimmed)
          } else {
            params.delete('q')
          }
          return params
        },
        { replace: true },
      )
    }, DEBOUNCE_MS)
  }

  return (
    <Input
      name="q"
      id="q"
      type="search"
      size="md"
      variant="secondary"
      className="w-56 sm:w-72"
      placeholder={placeholder}
      value={value}
      onValueChange={(next) => handleChange(next ?? '')}
    />
  )
}
