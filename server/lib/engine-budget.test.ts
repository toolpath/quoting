import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createEngineBudget,
  engineBudget,
  HEADROOM,
  SLOWED_WAIT_MAX_MS,
  TAKE_WAIT_MAX_MS,
} from './engine-budget'
import { engineClient, engineFetch, TOOLPATH_API_URL } from './engine'

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  engineBudget.clear()
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

/** Whether each promise has settled yet, after what is due has run. */
const settled = async (promises: ReadonlyArray<Promise<unknown>>): Promise<Array<boolean>> => {
  const done = promises.map(() => false)
  promises.forEach((promise, index) => {
    void promise.then(
      () => {
        done[index] = true
      },
      () => {
        done[index] = true
      },
    )
  })
  await vi.advanceTimersByTimeAsync(0)
  return done
}

describe('createEngineBudget', () => {
  it('lets max requests through a window at once, and the next once the oldest leaves it', async () => {
    const budget = createEngineBudget({ max: 3, windowMs: 60_000 })
    const first = [budget.take('key'), budget.take('key'), budget.take('key')]
    expect(await settled(first)).toEqual([true, true, true])
    await vi.advanceTimersByTimeAsync(10_000)
    const fourth = budget.take('key')
    const fifth = budget.take('key')
    expect(await settled([fourth, fifth])).toEqual([false, false])
    // The first three leave the window 60 s after they were sent: in turn, the fourth first.
    await vi.advanceTimersByTimeAsync(49_999)
    expect(await settled([fourth, fifth])).toEqual([false, false])
    await vi.advanceTimersByTimeAsync(1)
    expect(await settled([fourth, fifth])).toEqual([true, true])
  })

  it('counts each key alone', async () => {
    const budget = createEngineBudget({ max: 1 })
    await budget.take('one')
    expect(await settled([budget.take('two')])).toEqual([true])
    expect(await settled([budget.take('one')])).toEqual([false])
  })

  it('holds every request of a paused key until the pause ends', async () => {
    const budget = createEngineBudget({ max: 10 })
    budget.pause('key', 10)
    expect(budget.pausedUntil('key')).toBe(Date.now() + 10_000)
    const waiting = [budget.take('key'), budget.take('key')]
    await vi.advanceTimersByTimeAsync(9_999)
    expect(await settled(waiting)).toEqual([false, false])
    await vi.advanceTimersByTimeAsync(1)
    expect(await settled(waiting)).toEqual([true, true])
    expect(budget.pausedUntil('key')).toBe(0)
  })

  it('lengthens a pause by a longer one, never shortens it', async () => {
    const budget = createEngineBudget({ max: 10 })
    budget.pause('key', 30)
    budget.pause('key', 5)
    const waiting = budget.take('key')
    await vi.advanceTimersByTimeAsync(29_999)
    expect(await settled([waiting])).toEqual([false])
    await vi.advanceTimersByTimeAsync(1)
    expect(await settled([waiting])).toEqual([true])
  })

  it('pauses a key no longer than one window, whatever wait Toolpath named', async () => {
    const budget = createEngineBudget({ max: 10 })
    budget.pause('key', 600)
    expect(budget.pausedUntil('key')).toBe(Date.now() + SLOWED_WAIT_MAX_MS)
    const waiting = budget.take('key')
    await vi.advanceTimersByTimeAsync(SLOWED_WAIT_MAX_MS - 1)
    expect(await settled([waiting])).toEqual([false])
    await vi.advanceTimersByTimeAsync(1)
    expect(await settled([waiting])).toEqual([true])
  })

  it('lets a request go once it has waited 2 minutes, counted, whatever holds the key', async () => {
    expect(TAKE_WAIT_MAX_MS).toBe(120_000)
    const budget = createEngineBudget({ max: 1, windowMs: 600_000 })
    await budget.take('key')
    const waiting = budget.take('key')
    await vi.advanceTimersByTimeAsync(TAKE_WAIT_MAX_MS - 1)
    expect(await settled([waiting])).toEqual([false])
    await vi.advanceTimersByTimeAsync(1)
    expect(await settled([waiting])).toEqual([true])
    // Counted all the same: the window, full twice over, has nothing to spare.
    expect(budget.spare('key', 0)).toBe(false)
    // And a pause holds no request past it either.
    budget.pause('other', 60)
    const paused = budget.take('other')
    await vi.advanceTimersByTimeAsync(59_999)
    expect(await settled([paused])).toEqual([false])
    await vi.advanceTimersByTimeAsync(1)
    expect(await settled([paused])).toEqual([true])
  })

  it('lets requests that waited 2 minutes together go spaced, not as a burst', async () => {
    const budget = createEngineBudget({ max: 54 })
    let gone = 0
    for (let i = 0; i < 200; i += 1) {
      void budget.take('key').then(() => {
        gone += 1
      })
    }
    await vi.advanceTimersByTimeAsync(0)
    expect(gone).toBe(54)
    await vi.advanceTimersByTimeAsync(TAKE_WAIT_MAX_MS - 1)
    const before = gone
    await vi.advanceTimersByTimeAsync(1)
    // The window's room and one waited past the cap at that instant; the rest a window's share apart.
    expect(gone - before).toBeLessThanOrEqual(55)
    const atCap = gone
    await vi.advanceTimersByTimeAsync(Math.ceil(60_000 / 54) - 1)
    expect(gone - atCap).toBeLessThanOrEqual(1)
    await vi.advanceTimersByTimeAsync(10 * 60_000)
    expect(gone).toBe(200)
  })

  it('forgets a key with nothing left in the window, nobody waiting and no pause', async () => {
    const budget = createEngineBudget({ max: 1 })
    await budget.take('once')
    expect(budget.spare('once', 1)).toBe(false)
    await vi.advanceTimersByTimeAsync(60_000)
    // Another key's request sweeps it: it has as much to spare as a key never seen.
    await budget.take('other')
    expect(budget.spare('once', 1)).toBe(true)
  })

  it('gives up a turn whose signal aborts, letting the next go', async () => {
    const budget = createEngineBudget({ max: 1 })
    await budget.take('key')
    const aborted = new AbortController()
    const gaveUp = budget.take('key', aborted.signal)
    const next = budget.take('key')
    aborted.abort(new Error('closed'))
    await expect(gaveUp).rejects.toThrow('closed')
    await vi.advanceTimersByTimeAsync(60_000)
    expect(await settled([next])).toEqual([true])
  })

  it('has room to spare while a share of the window is free, nothing waits and no pause holds', async () => {
    const budget = createEngineBudget({ max: 8 })
    expect(budget.spare('key')).toBe(true)
    for (let i = 0; i < 6; i += 1) {
      await budget.take('key')
    }
    // 2 of 8 free: a quarter.
    expect(budget.spare('key')).toBe(true)
    expect(budget.spare('key', 0.5)).toBe(false)
    await budget.take('key')
    expect(budget.spare('key')).toBe(false)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(budget.spare('key')).toBe(true)
    budget.pause('key', 5)
    expect(budget.spare('key', 0)).toBe(false)
    await vi.advanceTimersByTimeAsync(5_000)
    expect(budget.spare('key', 0)).toBe(true)
  })
})

describe('engineBudget', () => {
  it('allows 90% of 100 requests a minute unless TOOLPATH_API_RATE_LIMIT says otherwise', async () => {
    vi.resetModules()
    vi.stubEnv('TOOLPATH_API_RATE_LIMIT', undefined)
    const { config } = await import('../config')
    expect(config.toolpath.rateLimit).toBe(100)
    expect(HEADROOM).toBe(0.9)
    vi.resetModules()
    vi.stubEnv('TOOLPATH_API_RATE_LIMIT', '200')
    expect((await import('../config')).config.toolpath.rateLimit).toBe(200)
    vi.resetModules()
    vi.stubEnv('TOOLPATH_API_RATE_LIMIT', '-5')
    expect((await import('../config')).config.toolpath.rateLimit).toBe(100)
  })

  it('paces requests to the Engine API made with a key, 90 a minute by default', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json({}))
    const sends = Array.from({ length: 91 }, () =>
      engineFetch(`${TOOLPATH_API_URL}/v1/jobs/job-1`, {}, 'tp_key'),
    )
    await vi.advanceTimersByTimeAsync(0)
    expect(fetch).toHaveBeenCalledTimes(90)
    await vi.advanceTimersByTimeAsync(60_000)
    await Promise.all(sends)
    expect(fetch).toHaveBeenCalledTimes(91)
  })

  it('does not count a presigned artifact’s URL, nor a request with no key', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json({}))
    engineBudget.pause('tp_key', 60)
    await engineFetch('https://storage.example/mesh.glb?signature=abc', {}, 'tp_key')
    await engineFetch(`${TOOLPATH_API_URL}/v1/jobs/job-1`)
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(engineBudget.spare('tp_key', 0)).toBe(false)
  })

  it('pauses the key for a 429’s Retry-After, holding its next request until then', async () => {
    const fetch = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(null, { status: 429, headers: { 'retry-after': '10' } }))
      .mockImplementation(async () => Response.json({ id: 'job-1', status: 'running' }))
    await expect(engineClient('tp_key').jobs.getJob({ id: 'job-1' })).rejects.toMatchObject({
      response: { status: 429 },
    })
    expect(engineBudget.spare('tp_key', 0)).toBe(false)
    const next = engineFetch(`${TOOLPATH_API_URL}/v1/jobs/job-1`, {}, 'tp_key')
    await vi.advanceTimersByTimeAsync(9_999)
    expect(fetch).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    await next
    expect(fetch).toHaveBeenCalledTimes(2)
  })
})
