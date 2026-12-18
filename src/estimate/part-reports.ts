import { fetchPartReport, type PartSummary } from '../api'
import { engineRead } from '../plan/read-queue'
import { isRenderable } from './report-ready'

/*
  Parts' reports as last read, shared by the Plan page's viewer, its parts' hosts and its
  assembly's ghosts, so a part read as one is not read again as another: moving between an
  assembly's parts reads only what has changed. A report is read again when it moves on: directions
  analyzed (`directionsVersion`) or the part analyzed again (`analysisJobId`), together its
  `reportKeyOf`. One that failed or was not ready yet is forgotten, to be read again. The last
  `KEPT_REPORTS` read are kept, the longest unasked-for let go first.

  Each read is made in its turn in the app's queue of Engine-relayed reads (`engineRead`): before
  the others while any asker says it is urgent, and dropped, or cut off, once every asker has gone.
*/

/** The reports kept, at most. */
export const KEPT_REPORTS = 64

/** What a part's report is of: its analysis, and the directions analyzed since. */
export const reportKeyOf = ({
  analysisJobId,
  directionsVersion,
}: Pick<PartSummary, 'analysisJobId' | 'directionsVersion'>): string =>
  `${analysisJobId ?? ''}:${directionsVersion}`

/** Who asks for a read: whether it is urgent, and the signal aborted once it has gone. */
export interface ReportAsk {
  urgent?: () => boolean
  signal?: AbortSignal | undefined
}

interface Read {
  key: string
  report: Promise<unknown>
  /** The report, once it has landed and can be drawn. */
  landed?: object
  /** Its askers still waiting on it, each by whether it is urgent. */
  askers: Set<() => boolean>
  /** Each asker's leaving, its signal let go: every one's once the read settles. */
  leaving: Set<() => void>
  /** Cuts the read off: once every asker has gone. */
  controller: AbortController
  settled: boolean
}

/** By part id, in the order last asked for: the first is the first let go. */
const reads = new Map<string, Read>()

const NOT_URGENT = () => false

/**
 * Count `ask` among the read's askers until its signal says it has gone, or the read settles: its
 * signal is let go then, so one kept long — its host's — does not hold the read.
 */
const askFor = (read: Read, { urgent = NOT_URGENT, signal }: ReportAsk) => {
  if (signal?.aborted || read.settled) {
    return
  }
  // One asker's own entry, however alike their urgency reads.
  const asker = () => urgent()
  read.askers.add(asker)
  if (!signal) {
    return
  }
  const leave = () => {
    read.askers.delete(asker)
    read.leaving.delete(leave)
    signal.removeEventListener('abort', gone)
  }
  const gone = () => {
    leave()
    if (read.askers.size === 0 && !read.settled) {
      read.controller.abort()
    }
  }
  read.leaving.add(leave)
  signal.addEventListener('abort', gone, { once: true })
}

/** The read has its answer, or none: every asker let go. */
const settle = (read: Read) => {
  read.settled = true
  read.leaving.forEach((leave) => leave())
  read.askers.clear()
}

/** Part `partId`'s report at `key` (`reportKeyOf`): the read already made of it, else a new one. */
export const readPartReport = (
  partId: string,
  key: string,
  ask: ReportAsk = {},
): Promise<unknown> => {
  const held = reads.get(partId)
  // One cut off a moment ago, not forgotten yet, is no read: it is made afresh.
  if (held?.key === key && !held.controller.signal.aborted) {
    // Asked for again: the last to be let go.
    reads.delete(partId)
    reads.set(partId, held)
    askFor(held, ask)
    return held.report
  }
  const controller = new AbortController()
  const askers = new Set<() => boolean>()
  const read: Read = {
    key,
    askers,
    leaving: new Set(),
    controller,
    settled: false,
    report: engineRead((signal) => fetchPartReport(partId, signal), {
      urgent: () => [...askers].some((urgent) => urgent()),
      signal: controller.signal,
    }),
  }
  reads.delete(partId)
  reads.set(partId, read)
  askFor(read, ask)
  const [oldest] = reads.keys()
  if (reads.size > KEPT_REPORTS && oldest !== undefined) {
    reads.delete(oldest)
  }
  const forget = () => {
    settle(read)
    if (reads.get(partId) === read) {
      reads.delete(partId)
    }
  }
  read.report.then((report) => {
    settle(read)
    if (isRenderable(report)) {
      read.landed = report
    } else {
      forget()
    }
  }, forget)
  return read.report
}

/** Part `partId`'s report at `key`, if it has already landed: drawn at once, unwaited for. */
export const landedPartReport = (partId: string, key: string): object | undefined => {
  const held = reads.get(partId)
  return held?.key === key ? held.landed : undefined
}

/** Forget every read: for tests, each of which serves its own reports. */
export const forgetPartReports = () => reads.clear()

/**
 * Forget part `partId`'s report read, once it has settled, so the next read of it is made afresh:
 * for a report Toolpath has newer than the one read, at the same key (`reportKeyOf`). A read still
 * out is kept: it is fresh already.
 */
export const forgetPartReport = (partId: string): void => {
  if (reads.get(partId)?.settled) {
    reads.delete(partId)
  }
}
