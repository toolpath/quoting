import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { setRowColor } from '../api'
import { useRowColors } from './use-row-colors'

vi.mock('../api', () => ({ setRowColor: vi.fn() }))

/** A save's answer, settled when the test says. */
const deferred = <T,>() => {
  let resolve: (value: T) => void = () => undefined
  let reject: (reason: unknown) => void = () => undefined
  const promise = new Promise<T>((yes, no) => {
    resolve = yes
    reject = no
  })
  return { promise, resolve, reject }
}

const saved = vi.mocked(setRowColor)

beforeEach(() => {
  saved.mockReset()
})

describe('useRowColors', () => {
  it('shows a pick at once and sends the next only once the one before is answered', async () => {
    const first = deferred<{ rowColors: Array<{ row: string; color: number }> }>()
    const second = deferred<{ rowColors: Array<{ row: string; color: number }> }>()
    saved.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
    const refuse = vi.fn()
    const { result } = renderHook(() => useRowColors('p1', [], refuse))
    act(() => {
      result.current.saveRowColor({ row: 'a', color: 1 })
      result.current.saveRowColor({ row: 'b', color: 2 })
    })
    expect(result.current.rowColors).toEqual([
      { row: 'a', color: 1 },
      { row: 'b', color: 2 },
    ])
    await act(async () => Promise.resolve())
    expect(saved).toHaveBeenCalledOnce()
    await act(async () => {
      first.resolve({ rowColors: [{ row: 'a', color: 1 }] })
      await first.promise
    })
    // The first answered: it stands, the second still shown over it, and sent now.
    expect(result.current.rowColors).toEqual([
      { row: 'a', color: 1 },
      { row: 'b', color: 2 },
    ])
    expect(saved).toHaveBeenLastCalledWith('p1', 'b', 2, undefined)
    await act(async () => {
      second.resolve({
        rowColors: [
          { row: 'a', color: 1 },
          { row: 'b', color: 2 },
        ],
      })
      await second.promise
    })
    expect(result.current.rowColors).toEqual([
      { row: 'a', color: 1 },
      { row: 'b', color: 2 },
    ])
    expect(refuse).not.toHaveBeenCalled()
  })

  it('takes back a refused save’s own change alone, a later pick standing', async () => {
    const first = deferred<{ rowColors: Array<{ row: string; color: number }> }>()
    saved
      .mockReturnValueOnce(first.promise)
      .mockResolvedValueOnce({ rowColors: [{ row: 'b', color: 2 }] })
    const refuse = vi.fn()
    const { result } = renderHook(() => useRowColors('p1', [], refuse))
    act(() => {
      result.current.saveRowColor({ row: 'a', color: 1 })
      result.current.saveRowColor({ row: 'b', color: 2 })
    })
    await act(async () => {
      first.reject(new Error('The revision is locked.'))
      await first.promise.catch(() => undefined)
    })
    await act(async () => Promise.resolve())
    expect(result.current.rowColors).toEqual([{ row: 'b', color: 2 }])
    expect(refuse).toHaveBeenCalledExactlyOnceWith('The revision is locked.')
  })

  it('moves a colour in one save, the row it was cleared', async () => {
    saved.mockResolvedValueOnce({ rowColors: [{ row: 'new', color: 9 }] })
    const { result } = renderHook(() => useRowColors('p1', [{ row: 'old', color: 9 }], vi.fn()))
    act(() => result.current.saveRowColor({ row: 'new', color: 9, from: 'old' }))
    expect(result.current.rowColors).toEqual([{ row: 'new', color: 9 }])
    await act(async () => Promise.resolve())
    expect(saved).toHaveBeenCalledExactlyOnceWith('p1', 'new', 9, 'old')
  })

  it('reads the part’s colours again as they change, what is still on its way shown over them', () => {
    const { result, rerender } = renderHook(({ stored }) => useRowColors('p1', stored, vi.fn()), {
      initialProps: { stored: [{ row: 'a', color: 1 }] as unknown },
    })
    expect(result.current.rowColors).toEqual([{ row: 'a', color: 1 }])
    rerender({
      stored: [
        { row: 'a', color: 3 },
        { row: '', color: 1 },
      ],
    })
    expect(result.current.rowColors).toEqual([{ row: 'a', color: 3 }])
  })
})
