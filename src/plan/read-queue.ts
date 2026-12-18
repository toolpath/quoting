import { ApiError } from '../api'

/*
  Reads the server relays to Toolpath — a part's report, feature sheets, plan and estimate, its
  mesh, datasheets, bodies and stock — made at most a few at a time across the whole app, so
  opening an assembly's Plan page, whose every part is read, does not ask Toolpath for them all at
  once and get refused (429). The part open is read first. A read refused with a 429 is made again
  after Toolpath's wait, a few times; one whose asker has gone is dropped from the line, or cut off.
*/

/** A read, handed the signal that cuts it off once its asker has gone. */
export type Read<T> = (signal: AbortSignal) => Promise<T>

/** A read made through the queue: the read's own answer, once it has had its turn. */
export type Queued = <T>(read: Read<T>) => Promise<T>

export interface ReadOptions {
  /** Before the others waiting while this says so: the part open. */
  urgent?: () => boolean
  /** Aborted once the read is not wanted: dropped from the line, or cut off where it is out. */
  signal?: AbortSignal | undefined
}

export interface ReadQueue {
  /** Make `read` in its turn. */
  run: <T>(read: Read<T>, options?: ReadOptions) => Promise<T>
}

interface Waiting {
  urgent: () => boolean
  start: () => void
}

/** Engine-relayed reads made at once, at most. */
export const ENGINE_READS = 3
/** How many times a read Toolpath refused as too many (429) is made again. */
export const THROTTLE_RETRIES = 2
/** What to wait when Toolpath is busy and supplies no Retry-After. */
export const THROTTLED_MS = 20_000

/** How long to wait before asking again, where `error` is Toolpath's 429; else null. */
export const throttledFor = (error: unknown): number | null => {
  if (!(error instanceof ApiError) || error.status !== 429) {
    return null
  }
  const seconds = Number(error.body?.retryAfter)
  return Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : THROTTLED_MS
}

const NOT_URGENT = () => false
/** A read someone is waiting on now — a feature chosen, the part open's model — made first. */
export const URGENT = () => true
/** A signal never aborted: a read whose asker never goes. */
const KEPT = new AbortController().signal

/** Whether `error` is a read cut off, or dropped, because its asker has gone. */
export const isCancelled = (error: unknown): boolean =>
  error instanceof DOMException && error.name === 'AbortError'

const cancelled = () => new DOMException('The read is no longer wanted.', 'AbortError')

/**
 * A queue making at most `cap` reads at once. Those asked for in one go — every part's, as the
 * page opens — are all waiting before any starts, so the urgent ones go first. A read refused with
 * a 429 gives up its place for Toolpath's wait, then waits its turn again.
 */
export const createReadQueue = (cap: number): ReadQueue => {
  let running = 0
  const waiting: Array<Waiting> = []
  let scheduled = false
  const pump = () => {
    scheduled = false
    while (running < cap && waiting.length > 0) {
      const urgent = waiting.findIndex((each) => each.urgent())
      const [next] = waiting.splice(Math.max(urgent, 0), 1)
      running += 1
      next?.start()
    }
  }
  const schedule = () => {
    if (!scheduled) {
      scheduled = true
      queueMicrotask(pump)
    }
  }
  return {
    run: <T>(read: Read<T>, { urgent = NOT_URGENT, signal = KEPT }: ReadOptions = {}) =>
      new Promise<T>((resolve, reject) => {
        if (signal.aborted) {
          reject(cancelled())
          return
        }
        let retries = 0
        let timer: ReturnType<typeof setTimeout> | undefined
        /** Whether the read is out, holding one of the places. */
        let out = false
        const done = () => {
          if (out) {
            out = false
            running -= 1
            schedule()
          }
        }
        const enqueue = () => {
          waiting.push(entry)
          schedule()
        }
        const entry: Waiting = {
          urgent,
          start: () => {
            out = true
            Promise.resolve()
              .then(() => read(signal))
              .then(
                (value) => {
                  done()
                  signal.removeEventListener('abort', cancel)
                  resolve(value)
                },
                (error: unknown) => {
                  done()
                  const wait = signal.aborted ? null : throttledFor(error)
                  if (wait !== null && retries < THROTTLE_RETRIES) {
                    retries += 1
                    timer = setTimeout(enqueue, wait)
                    return
                  }
                  signal.removeEventListener('abort', cancel)
                  // oxlint-disable-next-line typescript/prefer-promise-reject-errors -- passed on as the read failed, unchanged: callers read it (`throttledFor`, `isCancelled`, `ApiError`)
                  reject(error)
                },
              )
          },
        }
        // Not wanted any more: out of the line, or its wait, at once. One out is cut off by its
        // signal, and its place given to the next at once: a fetch aborted ends as it is.
        const cancel = () => {
          const at = waiting.indexOf(entry)
          if (at >= 0) {
            waiting.splice(at, 1)
          }
          clearTimeout(timer)
          done()
          reject(cancelled())
        }
        signal.addEventListener('abort', cancel, { once: true })
        enqueue()
      }),
  }
}

/** The app's one queue of Engine-relayed reads: every page's, and every Plan page shell's. */
let engineQueue = createReadQueue(ENGINE_READS)

/** Make `read` in its turn in the app's one queue of Engine-relayed reads. */
export const engineRead = <T>(read: Read<T>, options?: ReadOptions): Promise<T> =>
  engineQueue.run(read, options)

/** Start the app's queue afresh: for tests, each of which makes its own reads. */
export const forgetEngineReads = () => {
  engineQueue = createReadQueue(ENGINE_READS)
}

/** No queue: each read made as it is asked for. */
export const UNQUEUED: Queued = (read) => read(KEPT)
