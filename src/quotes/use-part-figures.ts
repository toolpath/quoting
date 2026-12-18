import { useCallback, useEffect, useRef, useState } from 'react'
import type { EstimateStatePayload, PartSummary } from '../api'
import type { PartState } from '@toolpath/quoting'
import { loadPartEstimate, resolvePayload } from '../estimate/load-estimate'
import { partFigures, type PartFigures } from './part-figures'
import { viewOf } from './part-state-view'

export type FiguresState =
  | { state: 'loading' }
  /** Toolpath is still working on the part: no figures yet. */
  | { state: 'waiting' }
  | { state: 'error'; message: string }
  /** `stale`: the last good figures, from a plan that is no longer the part's (edited, updating). */
  | { state: 'ready'; figures: PartFigures; stale: boolean }

/**
 * How many estimates to read at once. A dashboard page can hold a couple of hundred parts, and
 * asking for all of them in one burst queues them behind each other in the browser anyway while
 * keeping every other request on the page waiting at the back.
 */
const CONCURRENT = 4

/** A part's state as a key: figures read for one state are read again when it changes. */
const keyOf = (state: PartState): string => JSON.stringify(state)

/**
 * The figures for every part in a list, read once per part state.
 *
 * Once, not once per render of the list: the list is re-read whenever anything on it changes, and
 * re-pricing every part each time would be a request per part per keystroke's worth of change. A
 * part is read when it first appears and again whenever its state changes — its times landing, a
 * plan updating — and what its state says there is to show decides what is read at all
 * (`part-state-view.ts`). A write from the list itself answers with the part's estimate, which
 * {@link update} prices in place.
 *
 * A part that leaves the list keeps its figures: a search that hides it, or a page of the dashboard
 * left and come back to, brings it back as it was rather than as a skeleton nothing reads again.
 */
export const usePartFigures = (parts: ReadonlyArray<PartSummary>) => {
  const [figures, setFigures] = useState<ReadonlyMap<string, FiguresState>>(new Map())
  /**
   * What `figures` holds, for every part this list has shown — including those it no longer does —
   * readable by the effect below without waiting for a render.
   */
  const known = useRef(new Map<string, FiguresState>())
  /** The state each part's figures were read for. */
  const readFor = useRef(new Map<string, string>())
  /** Parts being read right now, and the state each is read for. */
  const reading = useRef(new Map<string, string>())
  /** Each part's state as the list last said it: an answer for another one is already stale. */
  const current = useRef(new Map<string, PartState>())
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  const set = useCallback((partId: string, next: FiguresState) => {
    known.current.set(partId, next)
    if (mounted.current) {
      setFigures(new Map(known.current))
    }
  }, [])

  // What decides whether anything needs reading, so the effect runs when that changes and only then.
  const key = parts.map((part) => `${part.id}:${keyOf(part.state)}`).join(',')

  useEffect(() => {
    current.current = new Map(parts.map((part) => [part.id, part.state]))
    const queue: Array<PartSummary> = []
    for (const part of parts) {
      const view = viewOf(part.state)
      if (view.figures === 'waiting') {
        known.current.set(part.id, { state: 'waiting' })
        continue
      }
      if (view.figures === 'none') {
        known.current.set(part.id, { state: 'error', message: view.note ?? 'No figures.' })
        continue
      }
      const state = keyOf(part.state)
      const was = known.current.get(part.id)
      if (was?.state === 'ready' && readFor.current.get(part.id) === state) {
        continue
      }
      if (reading.current.get(part.id) === state) {
        continue
      }
      if (was?.state !== 'ready') {
        known.current.set(part.id, { state: 'loading' })
      }
      reading.current.set(part.id, state)
      queue.push(part)
    }
    setFigures(new Map(known.current))
    /*
      Not cancelled when the list changes under it: the parts it is reading are still parts, and
      their figures are kept when they leave the list. Only unmounting stops the writes, which
      `set` checks for.
    */
    const worker = async () => {
      for (let part = queue.shift(); part; part = queue.shift()) {
        const state = reading.current.get(part.id)
        let next: FiguresState
        try {
          next = {
            state: 'ready',
            figures: partFigures(await loadPartEstimate(part.id)),
            stale: viewOf(part.state).figures === 'stale',
          }
        } catch (err) {
          next = {
            state: 'error',
            message: err instanceof Error ? err.message : 'Could not price this part.',
          }
        }
        if (reading.current.get(part.id) === state) {
          reading.current.delete(part.id)
        }
        // Moved on while it was read: this answers for the old state, and the new one is read.
        const now = current.current.get(part.id)
        if (now && keyOf(now) === state) {
          readFor.current.set(part.id, state)
          set(part.id, next)
        }
      }
    }
    void Promise.all(Array.from({ length: Math.min(CONCURRENT, queue.length) }, worker))
    // `parts` is read through `key`, which is everything about it this depends on.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, set])

  /** Price a part from the estimate a write answered with. */
  const update = useCallback(
    (partId: string, payload: EstimateStatePayload) => {
      readFor.current.set(partId, keyOf(payload.state))
      set(partId, {
        state: 'ready',
        figures: partFigures(resolvePayload(payload)),
        stale: viewOf(payload.state).figures === 'stale',
      })
    },
    [set],
  )

  return { figures, update }
}
