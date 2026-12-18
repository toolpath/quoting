import {
  directionAnalysis,
  type DirectionAnalysis,
  type DirectionsKnown,
  type PlanDirection,
} from '@toolpath/plan'
import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import { requestDirections, type PartSummary } from '../api'
import { directionKey, directionStanding, type DirectionStanding } from './region-session'

/*
  The Plan page's asks for a direction's analysis (D-49, D-56, D-79): each sent once at a time, in
  order, and held on the page until Toolpath's answer reaches the part's report, so a folder reads
  "Analyzing…" from the ask to its features, and failed only once Toolpath is not on its way.
*/

export interface DirectionAsks {
  /**
   * Have Toolpath analyze a direction a folder now faces, if it has not analyzed it: its features
   * follow. Asked even while another is being analyzed — that request is the part's, not this
   * direction's — but not while its own request is out: every ask is a metered analysis, even of a
   * direction Toolpath already has. A direction read off the part that Toolpath never detected is
   * sent too (D-49).
   */
  analyze: (direction: PlanDirection) => void
  /** What the report and the part say of a direction (`directionAnalysis`), the page's asks aside. */
  analysisOf: (direction: PlanDirection) => DirectionAnalysis
  /** Where a direction stands on the page, its asks with it (`directionStanding`). */
  standingOf: (direction: PlanDirection) => DirectionStanding
  /** The last refusal of an ask for a direction, until it is asked again (D-79). */
  refusalOf: (direction: PlanDirection) => string | null
  /** Every ask sent so far, settled: Apply waits on it, so a plan never names one not sent yet. */
  settled: () => Promise<void>
}

export const useDirectionAsks = ({
  part,
  directions,
  reportBehind,
  onChanged,
  refuse,
}: {
  part: PartSummary
  directions: DirectionsKnown
  reportBehind: boolean
  /** Re-read the quote: an ask answered pending. */
  onChanged: () => void
  /** Say an ask was refused. */
  refuse: (message: string) => void
}): DirectionAsks => {
  const inFlight = useRef<Promise<void>>(Promise.resolve())
  // The directions asked about and not answered yet: each is asked about once at a time.
  const out = useRef(new Set<string>())
  /**
   * The same, for what renders: each is null while its request is out; answered pending, the part
   * as the page held it then, until the part is read again — with the ask, now held as asked
   * (`directionsAsked`).
   */
  const [asking, setAsking] = useState<Readonly<Record<string, PartSummary | null>>>({})
  const hold = (key: string, held: PartSummary | null | undefined) =>
    setAsking(({ [key]: _was, ...others }) =>
      held === undefined ? others : { ...others, [key]: held },
    )
  /** The part the page holds now, for an answer that lands after the render that asked. */
  const partNow = useRef(part)
  useLayoutEffect(() => {
    partNow.current = part
  })
  /*
    The report the part calls for, taken, lets go of every ask answered whose part has been read
    again since: the report it waited for is in, so a later report on its way never revives it.
  */
  const [wasBehind, setWasBehind] = useState(reportBehind)
  if (reportBehind !== wasBehind) {
    setWasBehind(reportBehind)
    if (!reportBehind) {
      setAsking((now) =>
        Object.fromEntries(
          Object.entries(now).filter(([, held]) => held === null || held === part),
        ),
      )
    }
  }
  const [refusals, setRefusals] = useState<Readonly<Record<string, string>>>({})
  const setRefusal = (key: string, refusal: string | null) =>
    setRefusals(({ [key]: _was, ...others }) =>
      refusal === null ? others : { ...others, [key]: refusal },
    )

  const analysisOf = useCallback(
    (direction: PlanDirection) => directionAnalysis(direction, directions),
    [directions],
  )
  const standingOf = useCallback(
    (direction: PlanDirection) =>
      directionStanding(
        directionAnalysis(direction, directions),
        asking[directionKey(direction)],
        part,
        reportBehind,
      ),
    [directions, asking, part, reportBehind],
  )
  const analyze = (direction: PlanDirection) => {
    const key = directionKey(direction)
    if (analysisOf(direction) === 'analyzed' || out.current.has(key)) {
      return
    }
    out.current.add(key)
    hold(key, null)
    setRefusal(key, null)
    // In order, and waited on by Apply: a plan never names a direction Toolpath was not given yet.
    inFlight.current = inFlight.current.then(() =>
      requestDirections(part.id, [direction])
        .then(
          ({ directionsPending }) => {
            // Pending: held until the part is read again, its ask held as asked by then; else let go.
            hold(key, directionsPending ? partNow.current : undefined)
            onChanged()
          },
          (err: unknown) => {
            hold(key, undefined)
            const message =
              err instanceof Error ? err.message : 'Toolpath could not analyze that direction.'
            refuse(message)
            // Kept for the folder's box, should it read as failed (D-79).
            setRefusal(key, message)
          },
        )
        .finally(() => {
          out.current.delete(key)
        }),
    )
  }
  return {
    analyze,
    analysisOf,
    standingOf,
    refusalOf: (direction) => refusals[directionKey(direction)] ?? null,
    settled: () => inFlight.current,
  }
}
