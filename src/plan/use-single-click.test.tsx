import { act, renderHook } from '@testing-library/react'
import { DOUBLE_TAP_MS, type PartPick } from '@toolpath/viewer'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useSingleClick } from './use-single-click'

// The real package starts camera controls that jsdom cannot; only the window is needed here.
vi.mock('@toolpath/viewer', () => ({ DOUBLE_TAP_MS: 400 }))

const pick = (region: number, { doubled = false, secondary = false } = {}) =>
  ({
    region,
    doubled,
    modifiers: { alt: false, ctrl: false, meta: false, shift: false, secondary },
  }) as unknown as PartPick

describe('useSingleClick', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('lands a click once the double-click window has passed', () => {
    const onClick = vi.fn()
    const { result } = renderHook(() => useSingleClick(onClick))
    act(() => result.current?.(pick(1)))
    expect(onClick).not.toHaveBeenCalled()
    act(() => {
      vi.advanceTimersByTime(DOUBLE_TAP_MS)
    })
    expect(onClick).toHaveBeenCalledExactlyOnceWith(pick(1))
  })

  it('lands neither click of a double click', () => {
    const onClick = vi.fn()
    const { result } = renderHook(() => useSingleClick(onClick))
    act(() => result.current?.(pick(1)))
    act(() => result.current?.(pick(1, { doubled: true })))
    act(() => {
      vi.advanceTimersByTime(DOUBLE_TAP_MS * 2)
    })
    expect(onClick).not.toHaveBeenCalled()
  })

  it('lands a held click at once when another click arrives that is not its pair', () => {
    const onClick = vi.fn()
    const { result } = renderHook(() => useSingleClick(onClick))
    act(() => result.current?.(pick(1)))
    act(() => result.current?.(pick(2)))
    expect(onClick).toHaveBeenCalledExactlyOnceWith(pick(1))
    act(() => {
      vi.advanceTimersByTime(DOUBLE_TAP_MS)
    })
    expect(onClick).toHaveBeenLastCalledWith(pick(2))
  })

  it('does not hold a right click', () => {
    const onClick = vi.fn()
    const { result } = renderHook(() => useSingleClick(onClick))
    act(() => result.current?.(pick(1, { secondary: true })))
    expect(onClick).toHaveBeenCalledExactlyOnceWith(pick(1, { secondary: true }))
  })

  it('hands a held click to the handler current when the wait ends', () => {
    const first = vi.fn()
    const second = vi.fn()
    const { result, rerender } = renderHook(({ onClick }) => useSingleClick(onClick), {
      initialProps: { onClick: first },
    })
    act(() => result.current?.(pick(1)))
    rerender({ onClick: second })
    act(() => {
      vi.advanceTimersByTime(DOUBLE_TAP_MS)
    })
    expect(first).not.toHaveBeenCalled()
    expect(second).toHaveBeenCalledOnce()
  })

  it('drops a held click on unmount, and offers nothing without a handler', () => {
    const onClick = vi.fn()
    const { result, unmount } = renderHook(() => useSingleClick(onClick))
    act(() => result.current?.(pick(1)))
    unmount()
    vi.advanceTimersByTime(DOUBLE_TAP_MS)
    expect(onClick).not.toHaveBeenCalled()
    expect(renderHook(() => useSingleClick(undefined)).result.current).toBeUndefined()
  })
})
