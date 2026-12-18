import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ApiError, fetchEnginePlan } from '../api'
import type { EnginePlanWithLibraries } from './plan-tool-library'
import { type Queued, UNQUEUED } from './read-queue'

/**
 * Toolpath's plan for the part: what each direction machines, and the operations and tools it
 * takes. Read as the page opens, and again as Toolpath gets further with a plan — `step` 1, its
 * setups planned before their times; 2, done — but not as a fresh plan is sent (step 0): the part's
 * plan id has moved to one Toolpath has not written yet, and the plan in hand is what the page
 * shows until it has. Read again, past step 0, when the calculation (`calculation`) changes with
 * the step unchanged — a stream reconnecting past a run's pending phases — and on `retry`.
 * `plan` is null until read, or when Toolpath has none; `settled` says the plan in hand answers
 * the latest read asked — false while it is out, or failed (`error`), so the page does not name
 * the old plan as the one just planned.
 */
export const useEnginePlan = (
  partId: string,
  step: number,
  /** How the read is made: in its turn, where the reads are queued (`read-queue.ts`). */
  queued: Queued = UNQUEUED,
  /** The calculation the part's summary names (`planRun` and its state). */
  calculation = '',
  enabled = true,
): {
  plan: EnginePlanWithLibraries | null
  settled: boolean
  error: string | null
  retry: () => void
} => {
  const queue = useRef(queued)
  useLayoutEffect(() => {
    queue.current = queued
  })
  const [attempt, setAttempt] = useState(0)
  const retry = useCallback(() => setAttempt((count) => count + 1), [])
  const [read, setRead] = useState<{
    partId: string
    plan: EnginePlanWithLibraries | null
    ask: number
    error: string | null
  } | null>(null)
  // Each read is one ask, numbered as it is made — another part, or a step, calculation or retry
  // past step 0: the plan in hand is settled while it answers the latest. Counted while rendering,
  // from what the last ask was made for.
  const [asks, setAsks] = useState({ partId: '', step, calculation, attempt, ask: 0 })
  const anew =
    asks.partId !== partId ||
    (step !== 0 &&
      (asks.step !== step || asks.calculation !== calculation || asks.attempt !== attempt))
  if (anew || asks.step !== step || asks.calculation !== calculation || asks.attempt !== attempt) {
    setAsks({ partId, step, calculation, attempt, ask: anew ? asks.ask + 1 : asks.ask })
  }
  const ask = anew ? asks.ask + 1 : asks.ask
  /** The read whose answer is taken; an earlier one's is not, nor any once the page is gone. */
  const latest = useRef<{ partId: string; ask: number } | null>(null)
  useEffect(() => {
    if (!enabled) {
      latest.current = null
      return
    }
    if (latest.current?.partId === partId && latest.current.ask === ask) {
      return
    }
    const asked = { partId, ask }
    latest.current = asked
    queue
      .current((signal) => fetchEnginePlan(partId, signal))
      .then((next) => latest.current === asked && setRead({ partId, plan: next, ask, error: null }))
      .catch((err: unknown) => {
        if (latest.current !== asked) {
          return
        }
        // Not planned yet is no plan, not a failure to read one.
        if (err instanceof ApiError && err.body?.error === 'not_planned') {
          setRead({ partId, plan: null, ask, error: null })
          return
        }
        const error = err instanceof Error ? err.message : 'Could not read the plan.'
        // A failed read leaves this part's plan in hand, unsettled.
        setRead((held) => ({
          partId,
          plan: held?.partId === partId ? held.plan : null,
          ask,
          error,
        }))
      })
  }, [partId, ask, enabled])
  useEffect(
    () => () => {
      latest.current = null
    },
    [],
  )
  const current = read?.ask === ask
  return {
    plan: read?.plan ?? null,
    settled: current && read.error === null,
    error: current ? read.error : null,
    retry,
  }
}
