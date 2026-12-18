import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../api'
import {
  createReadQueue,
  engineRead,
  ENGINE_READS,
  forgetEngineReads,
  isCancelled,
  THROTTLE_RETRIES,
  THROTTLED_MS,
} from './read-queue'

/** A read held until let go, saying when it started, and with what signal. */
const held = (started: Array<string>, name: string) => {
  let release: () => void = () => undefined
  let signal: AbortSignal | null = null
  const read = (cut: AbortSignal) =>
    new Promise<string>((resolve) => {
      started.push(name)
      signal = cut
      release = () => resolve(name)
    })
  return { read, release: () => release(), signal: () => signal }
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

const throttled = (retryAfter?: number) =>
  new ApiError('Toolpath asked us to wait.', 429, { error: 'throttled', retryAfter })

afterEach(() => {
  vi.useRealTimers()
  forgetEngineReads()
})

describe('createReadQueue', () => {
  it('makes at most `cap` reads at once, the urgent first, the rest in turn as each ends', async () => {
    const queue = createReadQueue(2)
    const started: Array<string> = []
    const reads = ['a', 'b', 'c', 'd'].map((name) => held(started, name))
    const answers = reads.map((each, index) => queue.run(each.read, { urgent: () => index === 3 }))
    await tick()
    expect(started).toEqual(['d', 'a'])
    reads[3]!.release()
    await tick()
    expect(started).toEqual(['d', 'a', 'b'])
    reads[0]!.release()
    reads[1]!.release()
    await tick()
    expect(started).toEqual(['d', 'a', 'b', 'c'])
    reads[2]!.release()
    expect(await Promise.all(answers)).toEqual(['a', 'b', 'c', 'd'])
  })

  it('passes a refusal on, and goes on to the next read', async () => {
    const queue = createReadQueue(1)
    const refused = queue.run(async () => {
      throw new Error('refused')
    })
    const next = queue.run(async () => 'read')
    await expect(refused).rejects.toThrow('refused')
    expect(await next).toBe('read')
  })

  it('drops a read still waiting once its asker goes, and never makes it', async () => {
    const queue = createReadQueue(1)
    const started: Array<string> = []
    const first = held(started, 'first')
    const second = held(started, 'second')
    const third = held(started, 'third')
    const gone = new AbortController()
    void queue.run(first.read)
    const dropped = queue.run(second.read, { signal: gone.signal })
    const kept = queue.run(third.read)
    await tick()
    gone.abort()
    await expect(dropped).rejects.toSatisfy(isCancelled)
    first.release()
    await tick()
    expect(started).toEqual(['first', 'third'])
    third.release()
    expect(await kept).toBe('third')
  })

  it('cuts off a read that is out once its asker goes, and gives its place to the next', async () => {
    const queue = createReadQueue(1)
    const started: Array<string> = []
    const out = held(started, 'out')
    const next = held(started, 'next')
    const gone = new AbortController()
    const answer = queue.run(out.read, { signal: gone.signal })
    void queue.run(next.read)
    await tick()
    expect(out.signal()?.aborted).toBe(false)
    gone.abort()
    expect(out.signal()?.aborted).toBe(true)
    await expect(answer).rejects.toSatisfy(isCancelled)
    // The read cut off never answers here; the next goes all the same.
    await tick()
    expect(started).toEqual(['out', 'next'])
  })

  it('asks again after Toolpath’s Retry-After where it refuses a read as too many', async () => {
    vi.useFakeTimers()
    const queue = createReadQueue(1)
    const read = vi
      .fn<(signal: AbortSignal) => Promise<string>>()
      .mockRejectedValueOnce(throttled(5))
      .mockResolvedValueOnce('read')
    const answer = queue.run(read)
    await vi.advanceTimersByTimeAsync(0)
    expect(read).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(4_999)
    expect(read).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(read).toHaveBeenCalledTimes(2)
    expect(await answer).toBe('read')
  })

  it('waits 20 s where Toolpath gives no Retry-After, and gives up after a few tries', async () => {
    vi.useFakeTimers()
    const queue = createReadQueue(1)
    const read = vi.fn<(signal: AbortSignal) => Promise<string>>().mockRejectedValue(throttled())
    const answer = queue.run(read)
    const settled = answer.catch((error: unknown) => error)
    await vi.advanceTimersByTimeAsync(THROTTLED_MS * (THROTTLE_RETRIES + 1))
    expect(read).toHaveBeenCalledTimes(THROTTLE_RETRIES + 1)
    expect(await settled).toMatchObject({ status: 429 })
  })

  it('lets another read go while one waits out Toolpath’s wait', async () => {
    vi.useFakeTimers()
    const queue = createReadQueue(1)
    void queue.run(() => Promise.reject(throttled(30))).catch(() => undefined)
    const next = queue.run(async () => 'next')
    await vi.advanceTimersByTimeAsync(0)
    expect(await next).toBe('next')
  })
})

describe('the app’s one queue of Engine-relayed reads', () => {
  it('holds every asker to three reads at once between them: two shells share the cap', async () => {
    const started: Array<string> = []
    const shellA = ['a1', 'a2', 'a3'].map((name) => held(started, name))
    const shellB = ['b1', 'b2'].map((name) => held(started, name))
    const answers = [...shellA, ...shellB].map((each) => engineRead(each.read))
    await tick()
    expect(started).toHaveLength(ENGINE_READS)
    shellA[0]!.release()
    await tick()
    expect(started).toHaveLength(ENGINE_READS + 1)
    for (const each of [...shellA, ...shellB]) {
      each.release()
    }
    await tick()
    shellB[1]!.release()
    expect(await Promise.all(answers)).toEqual(['a1', 'a2', 'a3', 'b1', 'b2'])
  })
})
