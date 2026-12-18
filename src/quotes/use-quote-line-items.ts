import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ApiError, saveQuoteLineItems } from '../api'
import { newQuoteLineItem, toQuoteLineItems, type QuoteLineItem } from './quote-line-items'

/** Long enough for a burst of typing to settle, short enough that nothing is lost on navigation. */
const SAVE_DEBOUNCE_MS = 600

/**
 * The quote's own charges: add one, edit one, delete one, and keep the server told.
 *
 * The same bargain the estimate table makes. The list on screen is the truth while somebody is
 * working on it and the write follows on a debounce, because a shipping charge is typed digit by
 * digit and a document that re-totalled only after a round trip would be a document that lags the
 * conversation it is being read out in.
 *
 * Adding and deleting write immediately rather than on the debounce. Those are single decisive
 * acts — nobody adds a charge eight times in a second — and a row that vanished on screen and
 * came back on refresh is the kind of thing that makes a person stop trusting the page.
 */
export const useQuoteLineItems = (
  quoteId: string,
  /** The revision on screen, so a write cannot land on one created since the page loaded. */
  revisionId: string,
  stored: Array<unknown>,
  /** A superseded revision. The charges are then what was quoted, and nothing writes them. */
  readOnly: boolean,
  estimateProfileId: string | null,
  jobDefaultsVersion: number,
) => {
  const initial = useMemo(() => toQuoteLineItems(stored), [stored])
  const initialRef = useRef(initial)
  const [items, setItems] = useState<Array<QuoteLineItem>>(initial)
  const [error, setError] = useState<string | null>(null)
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  /** The newest list, so a save that fires late still sends what is on screen. */
  const pendingRef = useRef<Array<QuoteLineItem> | null>(null)
  const inFlightRef = useRef<Promise<void> | null>(null)

  // The quote is re-read after a revision is created or a customer changes, and the charges come
  // back with it. Following the stored list means this hook shows what the server holds rather
  // than what it was handed when the document first mounted — except while a write is still
  // pending, because then the newest version of the charges is the one on screen and the answer
  // being taken over it is a few hundred milliseconds out of date.
  useEffect(() => {
    initialRef.current = initial
    if (pendingRef.current === null) {
      setItems(initial)
    }
  }, [initial])

  const flush = useCallback(async () => {
    if (inFlightRef.current) {
      await inFlightRef.current
    }
    const pending = pendingRef.current
    if (!pending) {
      return
    }
    pendingRef.current = null
    const write = saveQuoteLineItems(
      quoteId,
      pending,
      revisionId,
      estimateProfileId,
      jobDefaultsVersion,
    ).then(() => undefined)
    inFlightRef.current = write
    try {
      await write
      setError(null)
    } catch (err) {
      if (err instanceof ApiError && err.body?.error === 'profile_changed') {
        pendingRef.current = null
        setItems(initialRef.current)
      } else {
        pendingRef.current ??= pending
      }
      setError(err instanceof Error ? err.message : 'Could not save the charges.')
      throw err
    } finally {
      if (inFlightRef.current === write) {
        inFlightRef.current = null
      }
    }
  }, [quoteId, revisionId, estimateProfileId, jobDefaultsVersion])

  /**
   * Every change goes through here, so there is one place that decides when it is written — and
   * one place that refuses. The document hides its controls on a locked revision; this is what
   * makes that a rule rather than a matter of every control remembering.
   */
  const change = useCallback(
    (update: (current: Array<QuoteLineItem>) => Array<QuoteLineItem>, now = false) => {
      if (readOnly) {
        return
      }
      setItems((current) => {
        const next = update(current)
        pendingRef.current = next
        clearTimeout(timeoutRef.current)
        if (now) {
          void flush().catch(() => undefined)
        } else {
          timeoutRef.current = setTimeout(
            () => void flush().catch(() => undefined),
            SAVE_DEBOUNCE_MS,
          )
        }
        return next
      })
    },
    [flush, readOnly],
  )

  // Leaving the page must not drop the last few hundred milliseconds of typing.
  useEffect(
    () => () => {
      clearTimeout(timeoutRef.current)
      void flush().catch(() => undefined)
    },
    [flush],
  )

  const addItem = useCallback(
    () => change((current) => [...current, newQuoteLineItem(crypto.randomUUID())], true),
    [change],
  )

  const removeItem = useCallback(
    (id: string) => change((current) => current.filter((item) => item.id !== id), true),
    [change],
  )

  const patchItem = useCallback(
    (id: string, fields: Partial<Omit<QuoteLineItem, 'id'>>) =>
      change((current) => current.map((item) => (item.id === id ? { ...item, ...fields } : item))),
    [change],
  )

  return { items, error, addItem, removeItem, patchItem, flush }
}
