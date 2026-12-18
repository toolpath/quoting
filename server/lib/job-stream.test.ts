import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { JobUpdate } from './engine'
import {
  BACK_OFF_MS,
  createJobStreams,
  FIRST_ANSWER_MS,
  JITTER,
  LOOK_EVERY_MS,
  QUIET_MS,
  STABLE_MS,
} from './job-stream'
import { engineBudget } from './engine-budget'
import { log } from '../log'

/*
  The job streams over the real SDK and engine client: only Toolpath, the `fetch` beneath them, is a
  fake. `openJobEvents` answers each job event stream opened, and `getJob` each job read, the
  `waitForJob` look's and a follower's alike.
*/

const mocks = vi.hoisted(() => ({
  /** A stream's body, or a refusal (`refused`), for a key and job. */
  openJobEvents:
    vi.fn<
      (apiKey: string, jobId: string, signal: AbortSignal) => Promise<ReadableStream | Response>
    >(),
  /** The job as Toolpath reads it, `gone` for a 404; rejected for no answer. */
  getJob: vi.fn<(apiKey: string, jobId: string) => Promise<JobUpdate>>(),
}))

/** A job's stream as a test drives it: events sent, heartbeats, ended or dropped. */
interface TestStream {
  jobId: string
  signal: AbortSignal
  /** Whether the reader cancelled the stream: how this app closes one. */
  cancelled: () => boolean
  send: (status: string, retriesRemaining?: number | null) => void
  /** Send a `job` event with this data as it is. */
  sendRaw: (data: string) => void
  heartbeat: () => void
  end: () => void
  drop: () => void
}

const encoder = new TextEncoder()

/** A `JobDetail`, as Toolpath sends one in a `job` event. */
const detail = (jobId: string, status: string, retriesRemaining: number | null = null) => ({
  partUuid: 'engine-part',
  holderUuid: null,
  fileUuid: null,
  jobUuid: jobId,
  productType: 'analyze-part',
  status,
  progress: null,
  retriesRemaining,
  error: status === 'failed' ? 'boom' : null,
  reportId: null,
  importId: null,
  createdAt: '2026-10-16T12:00:00.000Z',
  updatedAt: '2026-10-16T12:00:01.000Z',
  durationMs: 1000,
})

/** A refusal, as Toolpath answers one. */
const refused = (status: number, headers: Record<string, string> = {}) =>
  Response.json({}, { status, headers })

/** Toolpath as the SDK reaches it: `GET /v1/jobs/{id}/events` and `GET /v1/jobs/{id}`. */
const toolpath = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  const { pathname } = new URL(input instanceof Request ? input.url : String(input))
  const [, jobId = '', events] = /^\/v1\/jobs\/([^/]+)(\/events)?$/.exec(pathname) ?? []
  const apiKey = new Headers(init?.headers).get('Authorization')?.replace(/^Bearer /, '') ?? ''
  if (events) {
    const opened = await mocks.openJobEvents(
      apiKey,
      jobId,
      init?.signal ?? new AbortController().signal,
    )
    return opened instanceof Response
      ? opened
      : new Response(opened, { headers: { 'content-type': 'text/event-stream' } })
  }
  const job = await mocks.getJob(apiKey, jobId)
  return job.status === 'gone' ? refused(404) : Response.json(detail(jobId, job.status))
}

/** Let the streams' reads, and what they answer, run. */
const flush = async () => {
  for (let i = 0; i < 10; i += 1) {
    await new Promise((resolve) => setImmediate(resolve))
  }
}

/**
 * Move the faked time on by `ms`, running what comes due in order, and what each sets off, as it
 * goes. Node's `setImmediate` stays real, so the streams' reads still run (`flush`).
 */
const advance = async (ms: number) => {
  const until = Date.now() + ms
  // Something always due by `until`, so stepping timer to timer never passes it.
  const mark = setTimeout(() => undefined, ms)
  for (;;) {
    await flush()
    vi.advanceTimersByTime(0)
    await flush()
    if (Date.now() >= until) {
      break
    }
    vi.advanceTimersToNextTimer()
  }
  clearTimeout(mark)
}

let streams: Array<TestStream>
let jobs: ReturnType<typeof createJobStreams>

/** Every call made to Toolpath: streams opened, and jobs asked about. */
const calls = () => mocks.openJobEvents.mock.calls.length + mocks.getJob.mock.calls.length

const RUNNING: JobUpdate = { status: 'running', error: null }

beforeEach(() => {
  vi.resetAllMocks()
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date', 'performance'] })
  vi.stubGlobal('fetch', vi.fn(toolpath))
  // Reopen waits land mid-spread, at the back-off itself.
  vi.spyOn(Math, 'random').mockReturnValue(0.5)
  jobs = createJobStreams()
  streams = []
  mocks.openJobEvents.mockImplementation(async (_apiKey, jobId, signal) => {
    let controller!: ReadableStreamDefaultController<Uint8Array>
    let cancelled = false
    // No body erroring on abort here, as not every fetch's does: the reader is cancelled.
    const body = new ReadableStream<Uint8Array>({
      start: (c) => {
        controller = c
      },
      cancel: () => {
        cancelled = true
      },
    })
    streams.push({
      jobId,
      signal,
      cancelled: () => cancelled,
      send: (status, retriesRemaining) =>
        controller.enqueue(
          encoder.encode(
            `event: job\ndata: ${JSON.stringify(detail(jobId, status, retriesRemaining))}\n\n`,
          ),
        ),
      sendRaw: (data) => controller.enqueue(encoder.encode(`event: job\ndata: ${data}\n\n`)),
      heartbeat: () => controller.enqueue(encoder.encode(': keepalive\n\n')),
      end: () => controller.close(),
      drop: () => controller.error(new Error('dropped')),
    })
    return body
  })
  mocks.getJob.mockResolvedValue(RUNNING)
})

afterEach(() => {
  jobs.closeAll()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

/** Follow a job as `follower`, its first answer left to come: the job as it stands once it has. */
const follow = (follower = 'stream-1', onNews: () => void = vi.fn(), jobId = 'job-1') =>
  jobs.followJob(follower, 'tp_key', jobId, onNews)

describe('following a job', () => {
  it('opens one stream per job, however many follow it, and tells each of them', async () => {
    const one = vi.fn()
    const other = vi.fn()
    const first = follow('stream-1', one)
    const second = follow('stream-2', other)
    await flush()
    expect(mocks.openJobEvents).toHaveBeenCalledTimes(1)
    // The stream's first event is the job as it stands: both wait for it, with no read beside it.
    streams[0]!.send('running')
    expect(await first).toEqual(RUNNING)
    expect(await second).toEqual(RUNNING)
    expect(one).toHaveBeenCalledTimes(1)
    expect(other).toHaveBeenCalledTimes(1)
    // Heard already: answered at once, from what the stream last said.
    expect(await follow('stream-1', one)).toEqual(RUNNING)
    expect(mocks.openJobEvents).toHaveBeenCalledTimes(1)
    expect(mocks.getJob).not.toHaveBeenCalled()
  })

  it('tells nobody of an event that moves nothing, and closes the stream on a final status', async () => {
    const onNews = vi.fn()
    void follow('stream-1', onNews)
    await flush()
    streams[0]!.send('running', 2)
    streams[0]!.send('running', 1)
    await flush()
    expect(onNews).toHaveBeenCalledTimes(1)
    streams[0]!.send('succeeded')
    await flush()
    expect(onNews).toHaveBeenCalledTimes(2)
    expect(streams[0]!.signal.aborted).toBe(true)
    expect(streams[0]!.cancelled()).toBe(true)
    expect(await follow('stream-1', onNews)).toEqual({ status: 'succeeded', error: null })
    expect(jobs.openStreams()).toBe(0)
  })

  it('keeps following a job waiting to be tried again: it stays running', async () => {
    void follow()
    await flush()
    streams[0]!.send('running', 0)
    await flush()
    expect(streams[0]!.signal.aborted).toBe(false)
    streams[0]!.send('failed')
    await flush()
    expect(await follow()).toEqual({ status: 'failed', error: 'boom' })
  })

  it.each([404, 410])(
    'takes a job the stream will not open for (%i) as gone, and opens nothing again',
    async (status) => {
      mocks.openJobEvents.mockResolvedValueOnce(refused(status))
      const onNews = vi.fn()
      expect(await follow('stream-1', onNews)).toEqual({ status: 'gone', error: null })
      expect(onNews).toHaveBeenCalledTimes(1)
      await advance(10 * 60_000)
      expect(calls()).toBe(1)
    },
  )

  it('lets the first final answer stand: nothing after it moves the job back', async () => {
    const onNews = vi.fn()
    void follow('stream-1', onNews)
    await flush()
    streams[0]!.send('failed')
    streams[0]!.send('running')
    streams[0]!.send('succeeded')
    await flush()
    expect(await follow('stream-1', onNews)).toEqual({ status: 'failed', error: 'boom' })
    expect(onNews).toHaveBeenCalledTimes(1)
  })
})

describe('the first answer', () => {
  it('is the reopened stream’s, where the first is refused: the wait opens it again itself', async () => {
    mocks.openJobEvents.mockResolvedValueOnce(refused(502))
    let answer: JobUpdate | null | undefined
    void follow().then((job) => {
      answer = job
    })
    await advance(BACK_OFF_MS[0]!)
    expect(answer).toBeUndefined()
    streams[0]!.send('running')
    await flush()
    expect(answer).toEqual(RUNNING)
    expect(mocks.getJob).not.toHaveBeenCalled()
  })

  it('is the look’s, where the stream ends before saying anything', async () => {
    mocks.getJob.mockResolvedValueOnce({ status: 'succeeded', error: null })
    const answer = follow()
    await flush()
    streams[0]!.end()
    expect(await answer).toEqual({ status: 'succeeded', error: null })
  })

  it('is waited for no longer than a job read would have taken', async () => {
    let answer: JobUpdate | null | undefined
    void follow().then((job) => {
      answer = job
    })
    await advance(FIRST_ANSWER_MS - 1)
    expect(answer).toBeUndefined()
    await advance(1)
    expect(answer).toBeNull()
    // Still followed: a later answer is told, and read on the next ask.
    streams[0]!.send('running')
    await flush()
    expect(await follow()).toEqual(RUNNING)
  })

  it('is null at once where the stream’s first event cannot be read', async () => {
    vi.spyOn(log, 'warn').mockImplementation(() => undefined)
    let answer: JobUpdate | null | undefined
    void follow().then((job) => {
      answer = job
    })
    await flush()
    streams[0]!.sendRaw('{"status":"retrying"}')
    await flush()
    expect(answer).toBeNull()
    // The stream stays open: a readable event later is still heard.
    expect(streams[0]!.signal.aborted).toBe(false)
    streams[0]!.send('running')
    await flush()
    expect(await follow()).toEqual(RUNNING)
  })

  it('is null at once where the stream sends what is not JSON, which is opened again after the back-off', async () => {
    vi.spyOn(log, 'warn').mockImplementation(() => undefined)
    let answer: JobUpdate | null | undefined
    void follow().then((job) => {
      answer = job
    })
    await flush()
    streams[0]!.sendRaw('{')
    await flush()
    expect(answer).toBeNull()
    expect(streams[0]!.cancelled()).toBe(true)
    await advance(BACK_OFF_MS[0]! - 1)
    expect(mocks.openJobEvents).toHaveBeenCalledTimes(1)
    await advance(1)
    expect(mocks.openJobEvents).toHaveBeenCalledTimes(2)
  })

  it('is null for one let go before it came', async () => {
    const answer = follow()
    await flush()
    jobs.releaseJobs('stream-1')
    expect(await answer).toBeNull()
  })
})

describe('letting go', () => {
  it('closes the stream once nobody follows the job, and keeps it while somebody does', async () => {
    void follow('stream-1')
    void follow('stream-2')
    await flush()
    jobs.releaseJobs('stream-1')
    expect(streams[0]!.signal.aborted).toBe(false)
    jobs.releaseJobs('stream-2', new Set(['job-1']))
    expect(streams[0]!.signal.aborted).toBe(false)
    jobs.releaseJobs('stream-2')
    expect(streams[0]!.signal.aborted).toBe(true)
    await flush()
    expect(streams[0]!.cancelled()).toBe(true)
    expect(jobs.followedJobs()).toBe(0)
    await advance(10 * 60_000)
    expect(calls()).toBe(1)
  })

  it('keeps a final answer only while somebody follows, telling nobody again and asking nothing', async () => {
    const onNews = vi.fn()
    void follow('stream-1', onNews)
    await flush()
    streams[0]!.send('succeeded')
    await advance(60 * 60_000)
    expect(onNews).toHaveBeenCalledTimes(1)
    expect(calls()).toBe(1)
    expect(jobs.followedJobs()).toBe(1)
    jobs.releaseJobs('stream-1')
    expect(jobs.followedJobs()).toBe(0)
    // Followed again later, it is heard afresh: its new stream starts with the final answer.
    const again = follow('stream-1', onNews)
    await flush()
    expect(mocks.openJobEvents).toHaveBeenCalledTimes(2)
    streams[1]!.send('succeeded')
    expect(await again).toEqual({ status: 'succeeded', error: null })
  })

  it('lets go only of the jobs not kept', async () => {
    void follow('stream-1', vi.fn(), 'job-1')
    void follow('stream-1', vi.fn(), 'job-2')
    await flush()
    jobs.releaseJobs('stream-1', new Set(['job-2']))
    expect(streams.map((stream) => stream.signal.aborted)).toEqual([true, false])
    expect(jobs.followedJobs()).toBe(1)
  })

  it('opens nothing for a job nobody follows', async () => {
    jobs.releaseJobs('stream-1')
    await advance(10 * 60_000)
    expect(calls()).toBe(0)
    expect(jobs.openStreams()).toBe(0)
  })
})

describe('a job between streams', () => {
  /**
   * Follow a job whose stream was lost, then refused on every opening, naming no wait
   * (`retryAfter` none): between streams for good, the wait sleeping it knows not how long — however
   * the SDK's back-off falls, no stream opens while a test looks.
   */
  const betweenStreams = async (retryAfter?: string) => {
    void follow()
    await flush()
    streams[0]!.send('running')
    mocks.openJobEvents.mockResolvedValue(
      refused(503, retryAfter ? { 'retry-after': retryAfter } : {}),
    )
    streams[0]!.drop()
    // Lost, looked at once, then refused on opening again after the first back-off.
    await advance(BACK_OFF_MS[0]!)
    expect(mocks.getJob).toHaveBeenCalledTimes(1)
    expect(mocks.openJobEvents).toHaveBeenCalledTimes(2)
    expect(jobs.openStreams()).toBe(0)
  }

  /** The jobs looked at, refused or not: every request but the streams. */
  const looks = () =>
    vi
      .mocked(fetch)
      .mock.calls.filter(
        ([input]) => !String(input instanceof Request ? input.url : input).endsWith('/events'),
      ).length

  it('is not looked at while the wait sleeps the Retry-After it was told', async () => {
    await betweenStreams('60')
    await advance(LOOK_EVERY_MS)
    expect(await follow('read-1')).toEqual(RUNNING)
    await advance(30_000)
    expect(await follow('read-1')).toEqual(RUNNING)
    expect(mocks.getJob).toHaveBeenCalledTimes(1)
  })

  it('is not looked at again before the Retry-After a look was slowed down with', async () => {
    await betweenStreams()
    await advance(LOOK_EVERY_MS)
    vi.mocked(fetch).mockResolvedValueOnce(refused(429, { 'retry-after': '10' }))
    expect(await follow('read-1')).toEqual(RUNNING)
    expect(looks()).toBe(2)
    // The key's budget, paused by that 429 too, let go: only the watch's own wait holds looks.
    engineBudget.clear()
    await advance(LOOK_EVERY_MS)
    await follow('read-1')
    await advance(10_000 - LOOK_EVERY_MS - 1)
    await follow('read-1')
    expect(looks()).toBe(2)
    await advance(1)
    await follow('read-1')
    expect(looks()).toBe(3)
  })

  it('is not looked at while the key has no requests to spare', async () => {
    await betweenStreams()
    await advance(LOOK_EVERY_MS)
    engineBudget.pause('tp_key', 5)
    expect(await follow('read-1')).toEqual(RUNNING)
    expect(mocks.getJob).toHaveBeenCalledTimes(1)
  })

  it('is not looked at while the wait sleeps its back-off after a loss', async () => {
    void follow()
    await flush()
    // Lost three times in a row, each looked at: the wait then sleeps 15 s before the next.
    streams[0]!.send('running')
    streams[0]!.drop()
    await advance(BACK_OFF_MS[0]!)
    streams[1]!.drop()
    await advance(BACK_OFF_MS[1]!)
    streams[2]!.drop()
    await flush()
    expect(mocks.getJob).toHaveBeenCalledTimes(3)
    await advance(LOOK_EVERY_MS)
    await follow('read-1')
    // Spread no shorter than a fifth under it.
    await advance(BACK_OFF_MS[2]! * (1 - JITTER) - LOOK_EVERY_MS - 1)
    await follow('read-1')
    expect(mocks.getJob).toHaveBeenCalledTimes(3)
    await advance(1)
    await follow('read-1')
    expect(mocks.getJob).toHaveBeenCalledTimes(4)
  })

  it('is looked at for a read, which takes a job that ended meanwhile, and the watch with it', async () => {
    await betweenStreams()
    await advance(LOOK_EVERY_MS)
    mocks.getJob.mockResolvedValueOnce({ status: 'succeeded', error: null })
    expect(await follow('read-1')).toEqual({ status: 'succeeded', error: null })
    expect(mocks.getJob).toHaveBeenCalledTimes(2)
    // Final: nothing opened again, however long.
    const opened = mocks.openJobEvents.mock.calls.length
    await advance(10 * 60_000)
    expect(mocks.openJobEvents).toHaveBeenCalledTimes(opened)
  })

  it('takes a job a read finds gone as gone', async () => {
    await betweenStreams()
    await advance(LOOK_EVERY_MS)
    mocks.getJob.mockResolvedValueOnce({ status: 'gone', error: null })
    expect(await follow('read-1')).toEqual({ status: 'gone', error: null })
    const opened = mocks.openJobEvents.mock.calls.length
    await advance(10 * 60_000)
    expect(mocks.openJobEvents).toHaveBeenCalledTimes(opened)
  })

  it('shares one look between reads asking together', async () => {
    await betweenStreams()
    await advance(LOOK_EVERY_MS)
    const answers = await Promise.all([follow('read-1'), follow('read-2'), follow('read-3')])
    expect(answers).toEqual([RUNNING, RUNNING, RUNNING])
    expect(mocks.getJob).toHaveBeenCalledTimes(2)
  })

  it('is looked at no more than once every 2 s', async () => {
    await betweenStreams()
    // The look after the stream was lost was 1 s ago, at most: none yet.
    expect(await follow('read-1')).toEqual(RUNNING)
    expect(mocks.getJob).toHaveBeenCalledTimes(1)
    await advance(LOOK_EVERY_MS)
    await follow('read-1')
    expect(mocks.getJob).toHaveBeenCalledTimes(2)
    await advance(LOOK_EVERY_MS - 1)
    await follow('read-1')
    expect(mocks.getJob).toHaveBeenCalledTimes(2)
    await advance(1)
    await follow('read-1')
    expect(mocks.getJob).toHaveBeenCalledTimes(3)
    expect(LOOK_EVERY_MS).toBe(2_000)
  })

  it('is not looked at while its stream is open', async () => {
    void follow()
    await flush()
    streams[0]!.send('running')
    await advance(LOOK_EVERY_MS)
    expect(await follow('read-1')).toEqual(RUNNING)
    expect(mocks.getJob).not.toHaveBeenCalled()
  })
})

describe('the key a job is heard with', () => {
  /** The keys each stream was opened with, in order. */
  const openedWith = () => mocks.openJobEvents.mock.calls.map(([apiKey]) => apiKey)

  it('is the latest follower’s, when the stream is opened again and when the job is looked at', async () => {
    void jobs.followJob('stream-1', 'key-a', 'job-1', vi.fn())
    await flush()
    streams[0]!.send('running')
    void jobs.followJob('stream-2', 'key-b', 'job-1', vi.fn())
    streams[0]!.drop()
    await advance(BACK_OFF_MS[0]!)
    expect(mocks.getJob).toHaveBeenCalledWith('key-b', 'job-1')
    expect(openedWith()).toEqual(['key-a', 'key-b'])
  })

  it('moves to another follower’s key at once where Toolpath refuses the first one', async () => {
    void jobs.followJob('stream-1', 'key-a', 'job-1', vi.fn())
    await flush()
    streams[0]!.send('running')
    void jobs.followJob('stream-2', 'key-b', 'job-1', vi.fn())
    // The first follower asks again, and its key is the latest: then it is revoked.
    void jobs.followJob('stream-1', 'key-a', 'job-1', vi.fn())
    mocks.openJobEvents.mockResolvedValueOnce(refused(401))
    streams[0]!.drop()
    await advance(BACK_OFF_MS[0]!)
    // Refused with key-a, opened again with key-b without a back-off.
    expect(openedWith()).toEqual(['key-a', 'key-a', 'key-b'])
    expect(jobs.openStreams()).toBe(1)
    streams[1]!.send('succeeded')
    await flush()
    expect(await jobs.followJob('stream-1', 'key-a', 'job-1', vi.fn())).toEqual({
      status: 'succeeded',
      error: null,
    })
  })

  it('moves to another follower’s key at once where Toolpath refuses the look after a loss', async () => {
    void jobs.followJob('stream-1', 'key-a', 'job-1', vi.fn())
    await flush()
    streams[0]!.send('running')
    void jobs.followJob('stream-2', 'key-b', 'job-1', vi.fn())
    void jobs.followJob('stream-1', 'key-a', 'job-1', vi.fn())
    vi.mocked(fetch).mockResolvedValueOnce(refused(401))
    streams[0]!.drop()
    await flush()
    // The look's refusal ends the wait: no back-off before key-b's stream.
    expect(openedWith()).toEqual(['key-a', 'key-b'])
  })

  it('backs off as ever where every follower’s key is refused', async () => {
    mocks.openJobEvents.mockResolvedValueOnce(refused(403)).mockResolvedValueOnce(refused(403))
    const first = jobs.followJob('stream-1', 'key-a', 'job-1', vi.fn())
    void jobs.followJob('stream-2', 'key-b', 'job-1', vi.fn())
    // Refused with key-a, then at once with key-b: only then is the first try over.
    expect(await first).toBeNull()
    expect(openedWith()).toEqual(['key-a', 'key-b'])
    await advance(BACK_OFF_MS[0]! - 1)
    expect(mocks.openJobEvents).toHaveBeenCalledTimes(2)
    await advance(1)
    expect(mocks.openJobEvents).toHaveBeenCalledTimes(3)
  })

  it('backs off its own way where every key is refused: growing, bounded and spread', async () => {
    // The SDK hands a refusal back, so these waits are this app's, not the SDK's.
    const openedAt: Array<number> = []
    mocks.openJobEvents.mockImplementation(async () => {
      openedAt.push(Date.now())
      return refused(403)
    })
    // At the bottom of the spread: each wait is a fifth short of its back-off.
    vi.mocked(Math.random).mockReturnValue(0)
    const waits = [...BACK_OFF_MS, BACK_OFF_MS.at(-1) ?? 0].map((ms) => ms * 0.8)
    void follow()
    await advance(waits.reduce((sum, ms) => sum + ms, 0) + 100)
    expect(openedAt.slice(1).map((at, i) => at - openedAt[i]!)).toEqual(waits)
  })

  it('takes a key refused once again after a stream opens', async () => {
    void jobs.followJob('stream-2', 'key-b', 'job-1', vi.fn())
    await flush()
    streams[0]!.send('running')
    void jobs.followJob('stream-1', 'key-a', 'job-1', vi.fn())
    mocks.openJobEvents.mockResolvedValueOnce(refused(401))
    streams[0]!.drop()
    // Refused with key-a, opened at once with key-b: the open clears key-a's refusal.
    await advance(BACK_OFF_MS[0]!)
    expect(openedWith()).toEqual(['key-b', 'key-a', 'key-b'])
    streams[1]!.drop()
    await advance(BACK_OFF_MS[0]!)
    expect(openedWith()).toEqual(['key-b', 'key-a', 'key-b', 'key-a'])
  })
})

describe('a stream that ends before its job', () => {
  it('looks once, then opens it again after a back-off that grows and stays bounded', async () => {
    void follow()
    await flush()
    for (const [lost, wait] of [...BACK_OFF_MS, BACK_OFF_MS.at(-1) ?? 0].entries()) {
      streams[lost]!.end()
      await flush()
      expect(mocks.getJob).toHaveBeenCalledTimes(lost + 1)
      await advance(wait - 1)
      expect(mocks.openJobEvents).toHaveBeenCalledTimes(lost + 1)
      await advance(1)
      expect(mocks.openJobEvents).toHaveBeenCalledTimes(lost + 2)
    }
  })

  it('keeps backing off a stream that opens, sends the job, and drops at once', async () => {
    void follow()
    await flush()
    for (const [lost, wait] of BACK_OFF_MS.slice(0, 3).entries()) {
      streams[lost]!.send('running')
      streams[lost]!.drop()
      await advance(wait - 1)
      expect(mocks.openJobEvents).toHaveBeenCalledTimes(lost + 1)
      await advance(1)
    }
    expect(mocks.openJobEvents).toHaveBeenCalledTimes(4)
  })

  it('starts the back-off over once a stream stayed open a while', async () => {
    void follow()
    await flush()
    streams[0]!.drop()
    await advance(BACK_OFF_MS[0]!)
    streams[1]!.drop()
    await advance(BACK_OFF_MS[1]!)
    // Open a good while, heartbeats and all, then lost: the next wait is the first again.
    for (let at = 0; at < STABLE_MS; at += 15_000) {
      streams[2]!.heartbeat()
      await advance(15_000)
    }
    streams[2]!.end()
    await advance(BACK_OFF_MS[0]!)
    expect(mocks.openJobEvents).toHaveBeenCalledTimes(4)
  })

  it('starts its own back-off over too once a stream stayed open a while', async () => {
    mocks.openJobEvents.mockResolvedValueOnce(refused(403)).mockResolvedValueOnce(refused(403))
    void follow()
    await advance(BACK_OFF_MS[0]!)
    await advance(BACK_OFF_MS[1]!)
    // Two refusals in: this app's next wait would be the third back-off.
    expect(mocks.openJobEvents).toHaveBeenCalledTimes(3)
    for (let at = 0; at < STABLE_MS; at += 15_000) {
      streams[0]!.heartbeat()
      await advance(15_000)
    }
    mocks.openJobEvents.mockResolvedValueOnce(refused(403))
    streams[0]!.end()
    // The wait opens it again after its own first back-off, and is refused.
    await advance(BACK_OFF_MS[0]!)
    expect(mocks.openJobEvents).toHaveBeenCalledTimes(4)
    // The open a while ago starts this app's back-off over: the first, not the third.
    await advance(BACK_OFF_MS[0]!)
    expect(mocks.openJobEvents).toHaveBeenCalledTimes(5)
  })

  it('spreads each reopen’s wait within a fifth either way', async () => {
    for (const [random, wait] of [
      [0, BACK_OFF_MS[0]! * 0.8],
      [1, BACK_OFF_MS[0]! * 1.2],
    ] as const) {
      mocks.openJobEvents.mockReset()
      mocks.openJobEvents.mockResolvedValue(refused(503))
      vi.mocked(Math.random).mockReturnValue(random)
      const spreadJobs = createJobStreams()
      void spreadJobs.followJob('stream-1', 'tp_key', 'job-1', vi.fn())
      await advance(wait - 1)
      expect(mocks.openJobEvents).toHaveBeenCalledTimes(1)
      // Within a millisecond of it: the spread is a fraction.
      await advance(2)
      expect(mocks.openJobEvents).toHaveBeenCalledTimes(2)
      spreadJobs.closeAll()
    }
  })

  it('takes the look’s answer: a job that ended while its stream was lost lands, with nothing opened again', async () => {
    const onUpdate = vi.fn()
    void follow('stream-1', onUpdate)
    await flush()
    streams[0]!.send('running')
    mocks.getJob.mockResolvedValueOnce({ status: 'succeeded', error: null })
    streams[0]!.end()
    await flush()
    expect(onUpdate).toHaveBeenCalledTimes(2)
    await advance(10 * 60_000)
    expect(mocks.openJobEvents).toHaveBeenCalledTimes(1)
  })

  it('takes a job the look finds Toolpath no longer has as gone', async () => {
    const onUpdate = vi.fn()
    void follow('stream-1', onUpdate)
    await flush()
    mocks.getJob.mockResolvedValueOnce({ status: 'gone', error: null })
    streams[0]!.end()
    await flush()
    expect(await follow('stream-1', onUpdate)).toEqual({ status: 'gone', error: null })
    await advance(10 * 60_000)
    expect(mocks.openJobEvents).toHaveBeenCalledTimes(1)
  })

  it('opens it again after the back-off when the look is not answered either', async () => {
    void follow()
    await flush()
    mocks.getJob.mockRejectedValueOnce(new Error('unanswered'))
    streams[0]!.drop()
    await advance(BACK_OFF_MS[0]!)
    expect(mocks.openJobEvents).toHaveBeenCalledTimes(2)
  })

  it('takes a stream gone quiet, heartbeats and all, as dropped', async () => {
    void follow()
    await flush()
    await advance(QUIET_MS - 1)
    streams[0]!.heartbeat()
    await advance(QUIET_MS - 1)
    expect(streams[0]!.cancelled()).toBe(false)
    await advance(1)
    // Closed by cancelling its read, not by aborting its request.
    expect(streams[0]!.cancelled()).toBe(true)
    expect(mocks.getJob).toHaveBeenCalledTimes(1)
    await advance(BACK_OFF_MS[0]!)
    expect(mocks.openJobEvents).toHaveBeenCalledTimes(2)
  })
})

describe('a stream that will not open', () => {
  it('opens it again after the back-off, with no look: there was no stream to end', async () => {
    mocks.openJobEvents.mockResolvedValueOnce(refused(502))
    void follow()
    await advance(BACK_OFF_MS[0]!)
    expect(mocks.openJobEvents).toHaveBeenCalledTimes(2)
    expect(mocks.getJob).not.toHaveBeenCalled()
  })

  it('waits out a 429’s Retry-After in place of the back-off, only ever longer', async () => {
    mocks.openJobEvents.mockResolvedValueOnce(refused(429, { 'retry-after': '30' }))
    void follow()
    // 30 s, lengthened by up to a fifth: by a tenth at the middle of the spread.
    await advance(32_999)
    expect(mocks.openJobEvents).toHaveBeenCalledTimes(1)
    await advance(2)
    expect(mocks.openJobEvents).toHaveBeenCalledTimes(2)
  })

  it('stops trying once nobody follows the job', async () => {
    mocks.openJobEvents.mockResolvedValue(refused(503))
    void follow()
    await flush()
    jobs.releaseJobs('stream-1')
    await advance(10 * 60_000)
    expect(calls()).toBe(1)
  })
})
