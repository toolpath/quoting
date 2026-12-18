import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../api'
import { useFeatureDatasheet, useFeatureSheets } from './use-feature-data'
import type * as ApiModule from '../api'

const api = vi.hoisted(() => ({
  fetchFeatureSheets: vi.fn(),
  fetchFeatureDatasheet: vi.fn<typeof ApiModule.fetchFeatureDatasheet>(),
}))
vi.mock('../api', async (original) => ({
  ...(await original<typeof ApiModule>()),
  ...api,
}))

beforeEach(() => vi.resetAllMocks())
afterEach(() => vi.useRealTimers())

describe('useFeatureSheets', () => {
  it('reads nothing until the part is analysed, then its sheets', async () => {
    api.fetchFeatureSheets.mockResolvedValue({ sheets: { f1: { kind: 'Pocket' } } })
    const { result, rerender } = renderHook(
      ({ analysed }) => useFeatureSheets('p', analysed, ':0'),
      {
        initialProps: { analysed: false },
      },
    )
    expect(result.current).toEqual({ status: 'loading' })
    expect(api.fetchFeatureSheets).not.toHaveBeenCalled()
    rerender({ analysed: true })
    await waitFor(() =>
      expect(result.current).toEqual({ status: 'ready', value: { f1: { kind: 'Pocket' } } }),
    )
  })

  it('says why a read failed, holds Retry for Toolpath’s wait, and Retry reads again', async () => {
    const now = Date.now()
    api.fetchFeatureSheets
      .mockRejectedValueOnce(
        new ApiError('Toolpath asked us to wait.', 429, { error: 'throttled', retryAfter: 30 }),
      )
      .mockResolvedValueOnce({ sheets: {} })
    const { result } = renderHook(() => useFeatureSheets('p', true, ':0'))
    await waitFor(() => expect(result.current.status).toBe('error'))
    const failed = result.current as Extract<typeof result.current, { status: 'error' }>
    expect(failed.message).toBe('Toolpath asked us to wait.')
    expect(failed.retryAt).toBeGreaterThanOrEqual(now + 30_000)
    act(() => failed.retry!())
    await waitFor(() => expect(result.current).toEqual({ status: 'ready', value: {} }))
  })

  describe('as a direction’s analysis ends', () => {
    /** The part open at a directions version, its first read answered with a pocket's sheet. */
    const openRead = async () => {
      api.fetchFeatureSheets.mockResolvedValueOnce({ sheets: { f1: { kind: 'Pocket' } } })
      const view = renderHook(({ partId, version }) => useFeatureSheets(partId, true, version), {
        initialProps: { partId: 'p', version: ':0' },
      })
      await waitFor(() => expect(view.result.current.status).toBe('ready'))
      return view
    }

    it('reads the sheets again, keeping those in hand until the new ones are in', async () => {
      const { result, rerender } = await openRead()
      const first = result.current
      let answer!: (read: { sheets: Record<string, unknown> }) => void
      api.fetchFeatureSheets.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
      rerender({ partId: 'p', version: ':1' })
      expect(api.fetchFeatureSheets).toHaveBeenCalledTimes(2)
      // The same value, so what is worked out from it holds through the read.
      expect(result.current).toBe(first)
      await act(async () => answer({ sheets: { f2: { kind: 'Slot' } } }))
      expect(result.current).toEqual({ status: 'ready', value: { f2: { kind: 'Slot' } } })
    })

    it('keeps the sheets in hand where the new read fails', async () => {
      const { result, rerender } = await openRead()
      const first = result.current
      api.fetchFeatureSheets.mockRejectedValueOnce(new Error('down'))
      await act(async () => rerender({ partId: 'p', version: ':1' }))
      expect(api.fetchFeatureSheets).toHaveBeenCalledTimes(2)
      expect(result.current).toBe(first)
    })

    it('holds no other part’s sheets: another part reads from nothing', async () => {
      const { result, rerender } = await openRead()
      api.fetchFeatureSheets.mockReturnValueOnce(new Promise(() => undefined))
      rerender({ partId: 'q', version: ':0' })
      expect(result.current).toEqual({ status: 'loading' })
    })
  })
})

describe('useFeatureDatasheet', () => {
  it('says loading with one value while it waits, so nothing worked out from it is redone', () => {
    const { result, rerender } = renderHook(({ tag }) => useFeatureDatasheet('p', tag), {
      initialProps: { tag: 'A' },
    })
    const first = result.current
    rerender({ tag: 'A' })
    expect(result.current).toEqual({ status: 'loading' })
    expect(result.current).toBe(first)
  })

  it('reads the row settled on, not every row passed, and each only once', async () => {
    vi.useFakeTimers()
    api.fetchFeatureDatasheet.mockImplementation(async (_part: string, tag: string) => ({
      datasheet: { tag },
    }))
    const { result, rerender } = renderHook(({ tag }) => useFeatureDatasheet('p', tag), {
      initialProps: { tag: 'A' },
    })
    rerender({ tag: 'B' })
    rerender({ tag: 'C' })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300)
    })
    expect(api.fetchFeatureDatasheet.mock.calls.map(([, tag]) => tag)).toEqual(['c'])
    expect(result.current).toEqual({ status: 'ready', value: { tag: 'c' } })
    // Back to it later: kept for the visit.
    rerender({ tag: 'A' })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300)
    })
    rerender({ tag: 'C' })
    expect(result.current).toEqual({ status: 'ready', value: { tag: 'c' } })
    expect(api.fetchFeatureDatasheet).toHaveBeenCalledTimes(2)
  })

  it('reads a feature again once the part is planned again, its none kept until then', async () => {
    vi.useFakeTimers()
    api.fetchFeatureDatasheet
      .mockResolvedValueOnce({ datasheet: null })
      .mockResolvedValueOnce({ datasheet: { measured: true } })
    const { result, rerender } = renderHook(({ run }) => useFeatureDatasheet('p', 'A1', run), {
      initialProps: { run: 'plan-1:job-1' },
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300)
    })
    expect(result.current).toEqual({ status: 'ready', value: null })
    rerender({ run: 'plan-1:job-1' })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300)
    })
    expect(api.fetchFeatureDatasheet).toHaveBeenCalledTimes(1)

    rerender({ run: 'plan-2:job-2' })
    expect(result.current).toEqual({ status: 'loading' })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300)
    })
    expect(api.fetchFeatureDatasheet).toHaveBeenCalledTimes(2)
    expect(result.current).toEqual({ status: 'ready', value: { measured: true } })
  })

  it('asks nothing for a folder’s own feature: Toolpath has no datasheet for it', async () => {
    vi.useFakeTimers()
    const { result } = renderHook(() => useFeatureDatasheet('p', 'custom:f1:0'))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300)
    })
    expect(api.fetchFeatureDatasheet).not.toHaveBeenCalled()
    expect(result.current).toEqual({ status: 'ready', value: null })
  })
})
