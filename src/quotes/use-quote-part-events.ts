import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { partMarked } from '@toolpath/quoting'
import {
  onJobWrite,
  streamRevisionParts,
  type PartSummary,
  type QuoteAssemblyEvent,
  type QuotePartEvent,
  type QuoteStreamEvent,
} from '../api'
import { noteMeshes } from '../plan/use-assembly-bodies'

/** How long to gather news before reloading, so a folder of parts finishing at once is one read. */
const RELOAD_MS = 300

/** How long to wait before reopening a dropped stream: backing off, never giving up. */
const REOPEN_MS = [1000, 3000, 10_000]

/**
 * How long the stream may go unheard before live updates count as stopped. The server sends a
 * keepalive every 15 s, so three missed ones is no jitter: a proxy holding the stream back, a
 * server that is down, or a connection that is gone. A dropped stream is reopened after at most
 * 10 s, so a brief drop never gets here.
 */
export const STALLED_MS = 45_000

/**
 * Whether an event says something the page does not know yet about a part it shows. A part it
 * doesn't show — on a revision listed, but not on the page — is no news to it.
 */
export const isNews = (event: QuotePartEvent, part: PartSummary | undefined): boolean =>
  part !== undefined &&
  (event.stage !== part.stage ||
    JSON.stringify(event.state) !== JSON.stringify(part.state) ||
    event.plan !== part.plan ||
    event.estimate !== part.estimate ||
    event.sized !== (part.sizeMm !== null || part.size !== null) ||
    event.stockVersion !== part.stockVersion ||
    event.directionsPending !== part.directionsPending ||
    event.directionsVersion !== part.directionsVersion ||
    event.planned !== part.planned ||
    // A run that landed as the last did — or one a reconnect missed the pending phases of.
    (event.resultsVersion !== null && event.resultsVersion !== part.resultsVersion))

/**
 * Whether an event says something the page does not know yet about an assembly it shows: its
 * stage, quantity or No quote, a part's count or mark, a part deleted, or a part the page does not hold
 * yet — a sibling made when the file was read. An assembly it shows no part of is no news to it.
 * Approval reaches the page as its parts' states, which their own events carry.
 */
export const isAssemblyNews = (
  event: QuoteAssemblyEvent,
  parts: ReadonlyArray<PartSummary>,
): boolean => {
  const held = parts.filter((part) => part.assemblyId === event.assemblyId)
  if (held.length === 0) {
    return false
  }
  const told = new Map(event.parts.map((part) => [part.partId, part]))
  return (
    held.length !== event.parts.length ||
    held.some(
      (part) =>
        told.get(part.id)?.count !== part.count ||
        told.get(part.id)?.marked !== partMarked(part) ||
        part.stage !== event.stage ||
        part.assemblyQuantity !== event.quantity ||
        part.noQuote !== event.noQuote,
    )
  )
}

/** Whether an event from the quote's stream is news to a page holding these parts. */
export const isStreamNews = (
  { event, data }: QuoteStreamEvent,
  parts: ReadonlyArray<PartSummary>,
): boolean =>
  event === 'part'
    ? isNews(
        data,
        parts.find((part) => part.id === data.partId),
      )
    : isAssemblyNews(data, parts)

/**
 * Parts as the server moves them on — how a quote's pages and the dashboard learn a part was
 * analyzed, planned, refused or updated, without asking.
 *
 * One stream for the revisions shown, open for as long as they are. The server says where each part
 * and assembly stands when it opens and again whenever that changes; this reloads the quote (`onArrived`) when
 * what it says differs from what the page shows, and the page then renders from the quote. Nothing
 * is kept here: a dropped stream is reopened, and its first events are the parts as they stand. An
 * assembly's shapes' display meshes are its bodies' news (`noteMeshes`), not the quote's.
 *
 * Answers whether live updates have stopped: nothing, not even a keepalive, heard for
 * {@link STALLED_MS}. Parts then sit on what they last said until the page is reloaded.
 */
export const usePartEvents = (
  revisionIds: ReadonlyArray<string>,
  parts: ReadonlyArray<PartSummary>,
  onArrived: () => void,
): boolean => {
  const [stalled, setStalled] = useState(false)
  // One stream per set of revisions, however often the list holding them is made anew.
  const followed = [...new Set(revisionIds)].sort().join(',')
  const partsRef = useRef(parts)
  const onArrivedRef = useRef(onArrived)
  // The newest list and callback, for the stream's handlers to read once this render commits.
  useLayoutEffect(() => {
    partsRef.current = parts
    onArrivedRef.current = onArrived
  })

  useEffect(() => {
    if (!followed) {
      return
    }
    // The open stream's, so a reopen can close it without ending the effect.
    let stream: AbortController
    let reload: ReturnType<typeof setTimeout> | undefined
    /** The news gathered for the next reload: asked again then, as it may be in hand by now. */
    let gathered: Array<QuoteStreamEvent> = []
    let reopen: ReturnType<typeof setTimeout> | undefined
    let failures = 0
    /** Runs out unless the stream is heard from again: then live updates have stopped. */
    let silence: ReturnType<typeof setTimeout> | undefined
    const listen = () => {
      clearTimeout(silence)
      silence = setTimeout(() => setStalled(true), STALLED_MS)
    }
    const heard = () => {
      setStalled(false)
      listen()
    }

    const open = async (): Promise<void> => {
      stream = new AbortController()
      const { signal } = stream
      try {
        await streamRevisionParts(
          followed.split(','),
          (event) => {
            failures = 0
            // A shape's display mesh landed: the assembly's bodies, read where it is drawn, again.
            if (event.event === 'assembly') {
              noteMeshes(event.data)
            }
            if (isStreamNews(event, partsRef.current)) {
              gathered.push(event)
              clearTimeout(reload)
              // A write the page made itself reads the quote again as it lands: where that read
              // has brought the news already, it is not read a second time.
              reload = setTimeout(() => {
                const news = gathered.some((each) => isStreamNews(each, partsRef.current))
                gathered = []
                if (news) {
                  onArrivedRef.current()
                }
              }, RELOAD_MS)
            }
          },
          signal,
          heard,
        )
      } catch (_error) {
        // Dropped, or never opened: reopened below.
      }
      // Closed on purpose: unmounted, or already reopened.
      if (signal.aborted) {
        return
      }
      reopen = setTimeout(() => void open(), REOPEN_MS[Math.min(failures, REOPEN_MS.length - 1)])
      failures += 1
    }

    listen()
    void open()
    // This tab sent a job: a stream opened now follows it from the start, so its result lands
    // when the job finishes rather than at the server's next look at the parts.
    const stopHearing = onJobWrite(() => {
      clearTimeout(reopen)
      stream.abort()
      void open()
    })
    return () => {
      stopHearing()
      stream.abort()
      clearTimeout(reload)
      clearTimeout(reopen)
      clearTimeout(silence)
    }
  }, [followed])

  return followed !== '' && stalled
}
