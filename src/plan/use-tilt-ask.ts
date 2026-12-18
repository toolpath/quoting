import { useEffect, useRef, useState } from 'react'
import { requestTilt, type PartSummary } from '../api'
import { isObject } from '../common/is-record'
import { tiltCovers } from '../common/part-directions'
import type { DirectionStanding } from './region-session'

/*
  The Plan page's ask for the part's analysis at its 3+2 setups' tilt: its report then lists the
  features of the directions their machines tilt to, which their Adopt offers. Asked as an edit
  makes a 3+2 setup need a tilt the report was not read for, or as the person first stages
  something or switches Selection Mode in an open 3+2 setup, never by a page or setup opening or a
  stage move (it is a metered analysis), and held as a direction's ask is (`useDirectionAsks`):
  "Analyzing…" from the ask until Toolpath's answer reaches the report, failed only once Toolpath
  is not on its way and the report still is not read for it. A failed ask is sent again only by
  its Retry.
*/

/**
 * The page's ask, for the tilt the page needed (`needed`): its request out; answered `covered`
 * (the report the server holds is read for the tilt, `report` the page's own copy then); `sent`, an
 * analysis on its way (`part`, the part as held then); or `waiting` on another analysis pending
 * first, asked again once it lands with a report of its own (`reportId`, of the one the page held
 * then: each analysis done makes a new report, one that failed none). `resolved` is the tilt the server read from the machines, which
 * the report is judged by: the page's copy of the machines may be older than the server's.
 */
export type TiltAsked = { needed: number } & (
  | { state: 'out' }
  | { state: 'covered'; resolved: number; report: unknown }
  | { state: 'sent'; resolved: number; part: PartSummary }
  | { state: 'waiting'; resolved: number; part: PartSummary; reportId: string | null }
)

/** The id of a report (Engine API `reportId`, new with each analysis done), or null for none. */
const reportIdOf = (report: unknown): string | null =>
  isObject(report) && typeof report.reportId === 'string' ? report.reportId : null

/** Whether an analysis is on its way still, or its report not read yet, `held` the part as it was asked. */
const stillOut = (held: PartSummary, part: PartSummary, reportBehind: boolean): boolean =>
  held === part || reportBehind || part.directionsPending

/** A tilt to ask for, and the machines it is of: an ask sent again names its own. */
interface TiltWanted {
  needed: number
  machines: ReadonlyArray<string>
}

/**
 * Where the report stands with the tilt the 3+2 setups need (`needed`): read for it or more
 * (`analyzed`, though it may list no tilt direction); on its way; failed — refused, or sent,
 * Toolpath no longer on its way, and the report read since still for less, or the analysis waited
 * on ended with no new report; or not asked yet
 * (`unanalyzed`). An answer that the report is read for the tilt already ends analyzed once the
 * page's copy is read again, never failed.
 */
export const tiltStanding = (
  needed: number,
  report: unknown,
  asked: TiltAsked | null,
  part: PartSummary,
  reportBehind: boolean,
  refused: boolean,
): DirectionStanding => {
  const ask = asked?.needed === needed ? asked : null
  const target = ask && ask.state !== 'out' ? ask.resolved : needed
  if (tiltCovers(report, target)) {
    return 'analyzed'
  }
  if (!ask) {
    return 'unanalyzed'
  }
  if (refused) {
    return 'failed'
  }
  switch (ask.state) {
    case 'out':
      return 'analyzing'
    case 'covered':
      return report === ask.report ? 'analyzing' : 'analyzed'
    case 'sent':
      return stillOut(ask.part, part, reportBehind) ? 'analyzing' : 'failed'
    case 'waiting':
      return stillOut(ask.part, part, reportBehind) || reportIdOf(report) !== ask.reportId
        ? 'analyzing'
        : 'failed'
  }
}

export interface TiltAsk {
  /** Where the report stands with `tilt` (`tiltStanding`). */
  standingOf: (tilt: number) => DirectionStanding
  /**
   * Have Toolpath analyze the part for `tilt`, the largest of `machineProfileIds`' as the page reads
   * them, where it is not asked yet: at once, or, with a request for another tilt out, once that
   * settles without answering for it. A failed one is asked again only by `retry`: each ask is a
   * metered analysis.
   */
  ensure: (tilt: number, machineProfileIds: ReadonlyArray<string>) => void
  /** Ask again for a tilt that failed. */
  retry: (tilt: number, machineProfileIds: ReadonlyArray<string>) => void
  /** The last refusal of the ask, until it is asked again. */
  refusal: string | null
}

export const useTiltAsk = ({
  part,
  report,
  reportBehind,
  refreshReport,
  onChanged,
  refuse,
}: {
  part: PartSummary
  report: unknown
  reportBehind: boolean
  /** Read the report afresh: the server holds one newer than the page's at the same version. */
  refreshReport: () => void
  /** Re-read the quote: an ask answered. */
  onChanged: () => void
  /** Say an ask was refused. */
  refuse: (message: string) => void
}): TiltAsk => {
  const out = useRef(false)
  /** The tilt the request out is for. */
  const outFor = useRef<number | null>(null)
  const [asked, setAsked] = useState<(TiltAsked & TiltWanted) | null>(null)
  const [refusal, setRefusal] = useState<string | null>(null)
  /** The last tilt wanted while a request for another is out, as it renders and as it settles. */
  const [wanted, setWanted] = useState<TiltWanted | null>(null)
  const wantedNow = useRef<TiltWanted | null>(null)
  const want = (next: TiltWanted | null) => {
    wantedNow.current = next
    setWanted(next)
  }
  /** The part and report the page holds now, for an answer that lands after the render that asked. */
  const now = useRef({ part, report })
  now.current = { part, report }

  const standingOf = (tilt: number) =>
    wanted?.needed === tilt && !tiltCovers(report, tilt)
      ? 'analyzing'
      : tiltStanding(tilt, report, asked, part, reportBehind, refusal !== null)
  const send = (ask: TiltWanted) => {
    if (out.current) {
      // Its own request, or the last of the others wanted after it: one ask at a time.
      want(ask.needed === outFor.current ? null : ask)
      return
    }
    out.current = true
    outFor.current = ask.needed
    setAsked({ ...ask, state: 'out' })
    setRefusal(null)
    /** The request settled: the tilt wanted meanwhile, which it may answer for. */
    const settled = () => {
      out.current = false
      const next = wantedNow.current
      want(null)
      return next
    }
    requestTilt(part.id, ask.machines).then(
      ({ maxTiltDeg: resolved, covered, sent }) => {
        const held = now.current
        const next = settled()
        if (next && resolved < next.needed) {
          onChanged()
          send(next)
          return
        }
        // Answered for the tilt wanted meanwhile too: held as its ask.
        const answered = next ?? ask
        if (covered) {
          setAsked({ ...answered, state: 'covered', resolved, report: held.report })
          // The page's copy is older than the server's: read again, it is the server's.
          if (!tiltCovers(held.report, resolved)) {
            refreshReport()
          }
          return
        }
        setAsked({
          ...answered,
          resolved,
          part: held.part,
          ...(sent ? { state: 'sent' } : { state: 'waiting', reportId: reportIdOf(held.report) }),
        })
        onChanged()
      },
      (err: unknown) => {
        const next = settled()
        if (next) {
          send(next)
          return
        }
        const message = err instanceof Error ? err.message : 'Toolpath could not analyze the tilts.'
        refuse(message)
        setRefusal(message)
      },
    )
  }
  /*
    Waiting on another analysis pending first: once it has landed and its new report is read, asked
    again where that report does not answer — the same ask, never a new one of the page's own. Where
    it failed, with no new report, only Retry asks again: each ask is a metered analysis.
  */
  const waitedOn = asked?.state === 'waiting' ? asked : null
  const landed =
    waitedOn !== null &&
    !stillOut(waitedOn.part, part, reportBehind) &&
    reportIdOf(report) !== waitedOn.reportId
  useEffect(() => {
    if (landed && !tiltCovers(report, waitedOn.resolved)) {
      setAsked(null)
      send({ needed: waitedOn.needed, machines: waitedOn.machines })
    }
    // Only as the analysis waited on lands; `send` is new each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [landed])
  const ask = (needed: number, machines: ReadonlyArray<string>) => send({ needed, machines })
  return {
    standingOf,
    ensure: (tilt, machineProfileIds) => {
      // One already out, wanted again after another: that other is wanted no more (`send`).
      if (standingOf(tilt) === 'unanalyzed' || (out.current && outFor.current === tilt)) {
        ask(tilt, machineProfileIds)
      }
    },
    retry: ask,
    refusal,
  }
}
