import { log } from '../log'

/** How often an outage is logged while it lasts. */
const OUTAGE_LOG_INTERVAL_MS = 60_000

/**
 * Logs `message` for each failure of something asked on every request, but at most once a minute,
 * with how many failed since the last line (`failedSinceLastLog`). Every open page asks again
 * every 15 s, so an outage would otherwise log a line per page per keepalive. A failure more than
 * two minutes after the last line starts a new outage, counted from nothing.
 */
export const outageLog = (message: string): ((details: Record<string, unknown>) => void) => {
  let last = { at: 0, failedSince: 0 }
  return (details) => {
    const now = Date.now()
    const sinceLastLog = now - last.at
    if (sinceLastLog < OUTAGE_LOG_INTERVAL_MS) {
      last.failedSince += 1
      return
    }
    const sameOutage = sinceLastLog < 2 * OUTAGE_LOG_INTERVAL_MS
    log.error(message, { ...details, failedSinceLastLog: sameOutage ? last.failedSince : 0 })
    last = { at: now, failedSince: 0 }
  }
}
