import { act, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { PartSummary } from '../api'
import { STALLED_MS, usePartEvents } from './use-quote-part-events'
import type * as ApiModule from '../api'

/** The stream as the test drives it: what the hook is handed to hear, and how it ends. */
const stream = vi.hoisted(() => ({
  alive: (): void => undefined,
  fail: (_error: Error): void => undefined,
  opened: 0,
}))
vi.mock('../plan/use-assembly-bodies', () => ({ noteMeshes: vi.fn() }))
vi.mock('../api', async (original) => ({
  ...(await original<typeof ApiModule>()),
  streamRevisionParts: (
    _ids: ReadonlyArray<string>,
    _onEvent: unknown,
    signal: AbortSignal,
    onAlive: () => void,
  ) =>
    new Promise<void>((resolve, reject) => {
      stream.opened += 1
      stream.alive = onAlive
      stream.fail = reject
      signal.addEventListener('abort', () => resolve())
    }),
}))

const PARTS: Array<PartSummary> = []

describe('whether live updates have stopped', () => {
  afterEach(() => {
    vi.useRealTimers()
    stream.opened = 0
  })

  it('is not, while the stream is heard from', async () => {
    vi.useFakeTimers()
    const { result } = renderHook(() => usePartEvents(['rev-1'], PARTS, vi.fn()))
    // A keepalive comes every 15 s: hearing it is hearing the stream.
    for (let seconds = 0; seconds < 120; seconds += 15) {
      await act(async () => {
        stream.alive()
        await vi.advanceTimersByTimeAsync(15_000)
      })
    }
    expect(result.current).toBe(false)
  })

  it('is, once nothing has been heard for a sustained time, and ends when it is heard again', async () => {
    vi.useFakeTimers()
    const { result } = renderHook(() => usePartEvents(['rev-1'], PARTS, vi.fn()))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(STALLED_MS - 1000)
    })
    expect(result.current).toBe(false)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000)
    })
    expect(result.current).toBe(true)

    await act(async () => {
      stream.alive()
    })
    expect(result.current).toBe(false)
  })

  it('is, when the stream never opens at all', async () => {
    vi.useFakeTimers()
    const { result } = renderHook(() => usePartEvents(['rev-1'], PARTS, vi.fn()))
    // Each attempt refused, as a server that is down refuses it, and reopened as it backs off.
    for (let attempt = 0; attempt < 8; attempt += 1) {
      await act(async () => {
        stream.fail(new Error('refused'))
        await vi.advanceTimersByTimeAsync(10_000)
      })
    }
    expect(stream.opened).toBeGreaterThan(2)
    expect(result.current).toBe(true)
  })

  it('has nothing to report while no revision is followed', async () => {
    vi.useFakeTimers()
    const { result } = renderHook(() => usePartEvents([], PARTS, vi.fn()))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(STALLED_MS * 2)
    })
    expect(result.current).toBe(false)
  })
})
