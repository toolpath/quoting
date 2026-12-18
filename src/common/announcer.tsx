import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type FC,
  type ReactNode,
} from 'react'

/** Messages this close together are said as one. */
const BATCH_MS = 300
/** How long a message stays in the region once said. */
const CLEAR_MS = 5000

const AnnounceContext = createContext<(text: string) => void>(() => undefined)

/**
 * The app's one polite live region, for a result that shows away from where the person is: a card
 * moved to another lane, say. Not for anything they can see where they are looking, nor for
 * anything that is already an alert.
 *
 * Messages within 300 ms are said together, a repeat among them once. Each is said as new text,
 * and the region empties five seconds later, so the same words said again are heard again.
 */
export const AnnouncerProvider: FC<{ children: ReactNode }> = ({ children }) => {
  const [said, setSaid] = useState<{ text: string; key: number }>({ text: '', key: 0 })
  const waiting = useRef<Array<string>>([])
  const batch = useRef<ReturnType<typeof setTimeout> | null>(null)
  const clear = useRef<ReturnType<typeof setTimeout> | null>(null)

  const announce = useCallback((text: string) => {
    waiting.current.push(text)
    if (batch.current !== null) {
      return
    }
    batch.current = setTimeout(() => {
      batch.current = null
      // The same words twice in one batch are said once.
      const text = [...new Set(waiting.current)].join(' ')
      waiting.current = []
      setSaid((previous) => ({ text, key: previous.key + 1 }))
      if (clear.current !== null) {
        clearTimeout(clear.current)
      }
      clear.current = setTimeout(() => setSaid((previous) => ({ ...previous, text: '' })), CLEAR_MS)
    }, BATCH_MS)
  }, [])

  useEffect(
    () => () => {
      for (const timer of [batch.current, clear.current]) {
        if (timer !== null) {
          clearTimeout(timer)
        }
      }
    },
    [],
  )

  return (
    <AnnounceContext value={announce}>
      {children}
      <div role="status" aria-live="polite" className="sr-only">
        {/* A new node for every message, so a repeat is still a change to the region. */}
        <span key={said.key}>{said.text}</span>
      </div>
    </AnnounceContext>
  )
}

/** Says something to screen readers through the app's live region; outside one, nothing. */
export const useAnnounce = (): ((text: string) => void) => useContext(AnnounceContext)
