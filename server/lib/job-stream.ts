import { JobFailedError, ResponseError, waitForJob, type JobDetail } from '@toolpath/api'
import { getJob, jobClient, jobUpdateOf, UploadError, type JobUpdate } from './engine'
import { engineBudget } from './engine-budget'
import { failure, log } from '../log'

/*
  What Toolpath says about the jobs this app waits on, heard from each job's event stream
  (`GET /v1/jobs/{id}/events`) rather than asked for on a timer.

  Process-wide: one watch per job, however many need it. Whoever needs a job follows it under a
  name of its own (`followJob`: a quote's stream, or one read), is told each time its status or
  error moves, and reads what Toolpath last said from here. The stream's first event is the job as
  it stands, so opening one is all the snapshot there is; a follower that finds nothing heard yet
  waits for that first answer (at most {@link FIRST_ANSWER_MS}). A job waiting to be tried again
  stays `running`: it is no end. The first final answer stands: nothing heard after it moves the job
  back.

  The SDK's `waitForJob` keeps the stream. One that ends, drops or goes quiet before the job is
  final — heartbeats come every 15 s, {@link QUIET_MS} is three missed — is looked at once
  (`getJob`), which says whether the job ended meanwhile or is gone, then opened again after a
  back-off ({@link BACK_OFF_MS}, the last repeating, each within ±{@link JITTER}; a 429's or 503's
  `Retry-After` in its place). Only a stream that stayed open {@link STABLE_MS} starts the back-off
  over. A job it can no longer find (404, 410) is gone.

  Between streams — waiting to open one again after one was lost or refused — nothing is heard, so a
  follower asking then has the job looked at (`getJob`), as a poll did: at most once every
  {@link LOOK_EVERY_MS} per job, the wait's own look after a loss counted, one look shared by
  everyone asking meanwhile, its answer taken as any other. None while the wait is known to be
  sleeping before it opens the next stream (`sleepingUntil`: at least its back-off after a loss,
  this app's own back-off, or the `Retry-After` of a 429 or 503 answered to the wait or to a look),
  nor while the key has no requests to spare (`engineBudget.spare`; a 429 to any of its requests
  pauses it): the wait's own stream and look say what a look would, and a look then would only wait
  its turn in the key's budget, holding up the follower.

  The job is heard with the key its latest follower asked with, as each poll used its caller's own.
  A key refused (401, 403) ends the wait: it is started again at once with another follower's key,
  if one holds a key not yet refused, or else after this app's own back-off, as is a wait that ends
  any other way short of the job's end.

  A job is heard only while somebody follows it. The stream closes once the job is final, and the
  job is forgotten — its wait aborted, its final answer dropped — the moment its last follower lets
  go (`releaseJobs`). Nothing here runs for a job nobody follows.
*/

/** The waits before opening a job's stream again, by streams lost in a row; the last repeats. */
export const BACK_OFF_MS: ReadonlyArray<number> = [1_000, 5_000, 15_000, 60_000]

/** How long an open stream may say nothing, heartbeats included, before it is taken as dropped. */
export const QUIET_MS = 45_000

/** How much each reopen's wait varies either way, so streams lost together do not reopen together. */
export const JITTER = 0.2

/** How long a stream must stay open for its loss to start the back-off over. */
export const STABLE_MS = 30_000

/** How often a job between streams may be looked at for its followers: the old poll's pace. */
export const LOOK_EVERY_MS = 2_000

/** How long a follower waits for a job's first answer: as long as a `getJob` may take. */
export const FIRST_ANSWER_MS = 30_000

/** How `waitForJob` keeps a job's stream. */
const RECONNECT = {
  delaysMs: BACK_OFF_MS,
  jitter: JITTER,
  stableMs: STABLE_MS,
  quietMs: QUIET_MS,
  lookOnLoss: true,
}

/** What Toolpath answers for a job it no longer has. */
const GONE: JobUpdate = { status: 'gone', error: null }

/** Whether Toolpath has said the last it will about the job. */
export const isFinal = (job: JobUpdate | null): boolean =>
  job !== null && job.status !== 'queued' && job.status !== 'running'

/** Whether `signal` has aborted, read now: it changes while a wait is awaited. */
const isAborted = (signal: AbortSignal): boolean => signal.aborted

/** Resolves after `ms`, or as soon as `signal` aborts. */
const sleep = (ms: number, signal: AbortSignal): Promise<void> =>
  new Promise((resolve) => {
    if (signal.aborted) {
      resolve()
      return
    }
    const done = () => {
      clearTimeout(timer)
      signal.removeEventListener('abort', done)
      resolve()
    }
    const timer = setTimeout(done, ms)
    signal.addEventListener('abort', done)
  })

interface Watch {
  jobId: string
  /** The key the latest follower asked with: what the job is heard with, unless it was refused. */
  apiKey: string
  /** Keys refused (401, 403) since a stream last opened. */
  refusedKeys: Set<string>
  /** The key the wait last asked for a client with: the one a refusal refused. */
  usedKey: string
  /** What Toolpath last said; null until it has said anything. */
  latest: JobUpdate | null
  /** Who follows the job, by name: the key each asked with, and how each is told it moved. */
  followers: Map<string, { apiKey: string; onNews: () => void }>
  /** Aborted once the job is final or nobody follows it: ends its wait, closing any stream. */
  stopped: AbortController
  /** Whether a stream is open now, as the wait tells it. */
  listening: boolean
  /** When the stream open now, or last, opened; null once its end has been counted. */
  openedAt: number | null
  /** Waits ended in a row short of the job's end, since a stream stayed open {@link STABLE_MS}. */
  failures: number
  /**
   * Streams lost in a row since one stayed open {@link STABLE_MS}: the wait's back-off before the
   * next, as `waitForJob` counts it — at least, since a stream it could not open counts there too.
   */
  losses: number
  /**
   * Until when no look is made between streams: the wait is sleeping before opening the next — at
   * least this long — or Toolpath slowed a look down. 0 for none.
   */
  sleepingUntil: number
  /** The look under way, shared by everyone asking meanwhile; when the last one began. */
  looking: Promise<void> | null
  lookedAt: number | null
  /** Settles once the first try to hear the job is over: answered, refused, unreadable, or let go. */
  firstTry: Promise<void>
  firstTryOver: boolean
  endFirstTry: () => void
}

/** The job watches one process keeps. */
export const createJobStreams = () => {
  const watches = new Map<string, Watch>()
  /** The jobs each follower follows, so it can let go of those it no longer needs. */
  const followed = new Map<string, Set<string>>()

  const live = (watch: Watch): boolean => watches.get(watch.jobId) === watch

  /** Forget the job: its wait aborted, anybody waiting on it let go. */
  const stop = (watch: Watch): void => {
    if (!live(watch)) {
      return
    }
    watches.delete(watch.jobId)
    watch.stopped.abort()
    watch.endFirstTry()
  }

  /**
   * Take what Toolpath said, and tell the followers when it moved the job. The first final answer
   * stands: a late event, or a look answered before the stream's last, does not move it back.
   */
  const answer = (watch: Watch, job: JobUpdate): void => {
    if (!live(watch) || isFinal(watch.latest)) {
      return
    }
    const news = watch.latest?.status !== job.status || watch.latest.error !== job.error
    watch.latest = job
    watch.endFirstTry()
    if (isFinal(job)) {
      watch.listening = false
      watch.stopped.abort()
    }
    if (news) {
      // A copy: a follower told may leave, or another join, before the rest are told.
      for (const { onNews } of Array.from(watch.followers.values())) {
        onNews()
      }
    }
  }

  /** Take a job as the wait sent it; one this app cannot read ends the first try, saying nothing. */
  const hear = (watch: Watch, job: JobDetail): void => {
    const update = jobUpdateOf(job)
    if (!update) {
      log.warn('Toolpath sent a job an event this app cannot read', { jobId: watch.jobId })
      watch.endFirstTry()
      return
    }
    answer(watch, update)
  }

  /** The key to hear the job with: the latest follower's, or, that one refused, another's not refused. */
  const keyOf = (watch: Watch): string => {
    if (!watch.refusedKeys.has(watch.apiKey)) {
      return watch.apiKey
    }
    const other = [...watch.followers.values()].find(({ apiKey }) => !watch.refusedKeys.has(apiKey))
    return other?.apiKey ?? watch.apiKey
  }

  /** Count the end of the stream last opened: one that stayed open a while starts the back-off over. */
  const streamEnded = (watch: Watch): void => {
    watch.listening = false
    if (watch.openedAt !== null && Date.now() - watch.openedAt >= STABLE_MS) {
      watch.failures = 0
    }
    watch.openedAt = null
  }

  /** No look between streams before `ms` from now: a later end already set stands. */
  const sleepFor = (watch: Watch, ms: number): void => {
    watch.sleepingUntil = Math.max(watch.sleepingUntil, Date.now() + ms)
  }

  /** The next wait before the job's wait starts again, spread within ±{@link JITTER}. */
  const backOff = (watch: Watch): number => {
    const ms = BACK_OFF_MS[Math.min(watch.failures, BACK_OFF_MS.length - 1)] ?? 0
    watch.failures += 1
    return ms * (1 - JITTER + 2 * JITTER * Math.random())
  }

  /**
   * Hear the job until Toolpath has said its last of it or nobody follows it: one `waitForJob` after
   * another, started again at once with another key where one was refused, or after the back-off.
   */
  const watchJob = async (watch: Watch): Promise<void> => {
    const { signal } = watch.stopped
    while (!signal.aborted) {
      // A new wait counts its losses afresh, as `waitForJob` counts its attempts.
      watch.losses = 0
      try {
        // The job's end is told through `onUpdate`, which stops the watch.
        await waitForJob(
          () => {
            watch.usedKey = keyOf(watch)
            // A 429's or 503's `Retry-After`, on the stream or the look after a loss: slept at least.
            return jobClient(watch.usedKey, (seconds) => sleepFor(watch, seconds * 1000))
          },
          watch.jobId,
          {
            signal,
            reconnect: RECONNECT,
            onUpdate: (job) => hear(watch, job),
            onStream: (state) => {
              if (state === 'open') {
                watch.listening = true
                watch.openedAt = Date.now()
                watch.refusedKeys.clear()
              } else {
                if (watch.openedAt !== null && Date.now() - watch.openedAt >= STABLE_MS) {
                  watch.losses = 0
                }
                streamEnded(watch)
                // The wait looks at the job now: a follower's look need not follow on its heels.
                watch.lookedAt = Date.now()
                // Then sleeps its back-off, spread no shorter than this, before opening the next.
                const delay = BACK_OFF_MS[Math.min(watch.losses, BACK_OFF_MS.length - 1)] ?? 0
                watch.losses += 1
                sleepFor(watch, delay * (1 - JITTER))
              }
            },
          },
        )
        return
      } catch (error) {
        if (isAborted(signal) || error instanceof JobFailedError) {
          return
        }
        streamEnded(watch)
        const status = error instanceof ResponseError ? error.response.status : null
        if (status === 404 || status === 410) {
          answer(watch, GONE)
          return
        }
        if (status === 401 || status === 403) {
          watch.refusedKeys.add(watch.usedKey)
          if (keyOf(watch) !== watch.usedKey) {
            // Started again at once with another key: the first try goes on.
            continue
          }
        } else if (status === null) {
          // An event the SDK could not read, say: Toolpath did not refuse anything.
          log.warn('Hearing a Toolpath job failed', { jobId: watch.jobId, ...failure(error) })
        }
        watch.endFirstTry()
        const wait = backOff(watch)
        sleepFor(watch, wait)
        await sleep(wait, signal)
      }
    }
  }

  /** Ask Toolpath where the job stands for a follower between streams, sharing a look under way. */
  const look = (watch: Watch): Promise<void> => {
    watch.looking ??= (async () => {
      watch.lookedAt = Date.now()
      try {
        answer(watch, await getJob(keyOf(watch), watch.jobId))
      } catch (error) {
        // Unanswered, or refused: the stream is opened again after the back-off, and says. Slowed
        // down, nobody looks again before the wait Toolpath named.
        if (error instanceof UploadError && error.status === 429 && error.retryAfter !== null) {
          sleepFor(watch, error.retryAfter * 1000)
        }
      } finally {
        watch.looking = null
      }
    })()
    return watch.looking
  }

  /**
   * Look at a job between streams for a follower: no more than once every {@link LOOK_EVERY_MS},
   * none while the wait sleeps or Toolpath asked for a wait (`sleepingUntil`), and none while the
   * key has no requests to spare.
   */
  const lookBetweenStreams = async (watch: Watch): Promise<void> => {
    const now = Date.now()
    if (
      !watch.looking &&
      ((watch.lookedAt !== null && now - watch.lookedAt < LOOK_EVERY_MS) ||
        now < watch.sleepingUntil ||
        !engineBudget.spare(keyOf(watch)))
    ) {
      return
    }
    await look(watch)
  }

  /**
   * Wait until the job's first try is over, {@link FIRST_ANSWER_MS} has passed, or `signal` aborts,
   * whichever comes first.
   */
  const firstAnswer = (watch: Watch, signal?: AbortSignal): Promise<void> =>
    new Promise((resolve) => {
      if (signal?.aborted) {
        resolve()
        return
      }
      const done = () => {
        clearTimeout(timer)
        signal?.removeEventListener('abort', done)
        resolve()
      }
      const timer = setTimeout(done, FIRST_ANSWER_MS)
      signal?.addEventListener('abort', done)
      void watch.firstTry.then(done)
    })

  /**
   * Follow a job as `follower`, told through `onNews` each time its status or error moves; its
   * stream opened if nobody hears it yet. What Toolpath last said of it — waiting for the first
   * answer where nothing has been heard yet, until `signal` aborts — or null where the first try
   * said nothing.
   */
  const followJob = async (
    follower: string,
    apiKey: string,
    jobId: string,
    onNews: () => void,
    signal?: AbortSignal,
  ): Promise<JobUpdate | null> => {
    let watch = watches.get(jobId)
    if (!watch) {
      let resolveFirstTry = (): void => undefined
      const firstTry = new Promise<void>((resolve) => {
        resolveFirstTry = resolve
      })
      const created: Watch = {
        jobId,
        apiKey,
        refusedKeys: new Set(),
        usedKey: apiKey,
        latest: null,
        followers: new Map(),
        stopped: new AbortController(),
        listening: false,
        openedAt: null,
        failures: 0,
        losses: 0,
        sleepingUntil: 0,
        looking: null,
        lookedAt: null,
        firstTry,
        firstTryOver: false,
        endFirstTry: () => {
          created.firstTryOver = true
          resolveFirstTry()
        },
      }
      watch = created
      watches.set(jobId, watch)
      void watchJob(watch)
    }
    watch.apiKey = apiKey
    watch.followers.set(follower, { apiKey, onNews })
    const jobs = followed.get(follower) ?? new Set<string>()
    jobs.add(jobId)
    followed.set(follower, jobs)
    // Before the first try is over the stream may still be opening: its first answer is waited for.
    if (watch.firstTryOver && !watch.listening && !isFinal(watch.latest)) {
      await lookBetweenStreams(watch)
    } else if (watch.latest === null) {
      await firstAnswer(watch, signal)
    }
    return watch.latest
  }

  /** Let go of every job `follower` follows but those in `keep`; a job nobody follows is forgotten. */
  const releaseJobs = (follower: string, keep: ReadonlySet<string> = new Set()): void => {
    const jobs = followed.get(follower)
    if (!jobs) {
      return
    }
    for (const jobId of jobs) {
      if (keep.has(jobId)) {
        continue
      }
      jobs.delete(jobId)
      const watch = watches.get(jobId)
      watch?.followers.delete(follower)
      if (watch?.followers.size === 0) {
        stop(watch)
      }
    }
    if (jobs.size === 0) {
      followed.delete(follower)
    }
  }

  /** Close every stream and forget every job. */
  const closeAll = (): void => {
    for (const watch of watches.values()) {
      stop(watch)
    }
    followed.clear()
  }

  /** How many job streams are open now: their response arrived, and they are not yet lost. */
  const openStreams = (): number => [...watches.values()].filter((watch) => watch.listening).length

  /** How many jobs are followed now, final ones included. */
  const followedJobs = (): number => watches.size

  return { followJob, releaseJobs, closeAll, openStreams, followedJobs }
}

const streams = createJobStreams()

export const { followJob, releaseJobs, openStreams, followedJobs } = streams

// Dev only: a hot reload of this module aborts the old one's waits rather than leaving them running
// beside the new one's (`import.meta.hot` is undefined in production and tests).
import.meta.hot?.dispose(() => streams.closeAll())
