import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RemovalSeekStatus } from './seek-status'

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

const fixture = () => {
  const publish = vi.fn(),
    status = new RemovalSeekStatus(publish)
  return { status, publish }
}

describe('seek feedback without scrub flicker', () => {
  it('keeps repeated short seeks silent while targets settle independently', () => {
    const { status, publish } = fixture()
    for (let i = 0; i < 20; i++) {
      status.begin()
      vi.advanceTimersByTime(80)
      status.settle()
      vi.advanceTimersByTime(50)
    }
    vi.advanceTimersByTime(1000)
    expect(publish).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
    status.dispose()
  })
  it('shows a genuinely pending seek after 250 ms without restarting on newer targets', () => {
    const { status, publish } = fixture()
    status.begin()
    vi.advanceTimersByTime(200)
    status.begin()
    vi.advanceTimersByTime(49)
    expect(publish).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(publish).toHaveBeenCalledExactlyOnceWith(true)
    status.dispose()
  })
  it('keeps a displayed indicator stable across short gaps between seek acknowledgments', () => {
    const { status, publish } = fixture()
    status.begin()
    vi.advanceTimersByTime(250)
    for (let i = 0; i < 10; i++) {
      status.settle()
      vi.advanceTimersByTime(100)
      status.begin()
      vi.advanceTimersByTime(50)
    }
    expect(publish).toHaveBeenCalledTimes(1)
    status.settle()
    vi.advanceTimersByTime(149)
    expect(publish).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(1)
    expect(publish).toHaveBeenLastCalledWith(false)
    status.dispose()
  })
  it('prevents a just-displayed indicator from flashing away immediately on attachment', () => {
    const { status, publish } = fixture()
    status.begin()
    vi.advanceTimersByTime(260)
    status.settle()
    vi.advanceTimersByTime(289)
    expect(publish).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(1)
    expect(publish).toHaveBeenLastCalledWith(false)
    status.dispose()
  })
  it.each([100, 260])(
    'cleans up pending feedback on action change, failure or close at %i ms',
    (delay) => {
      const { status, publish } = fixture()
      status.begin()
      vi.advanceTimersByTime(delay)
      status.settle()
      status.dispose()
      publish.mockClear()
      status.begin()
      vi.advanceTimersByTime(1000)
      expect(publish).not.toHaveBeenCalled()
      expect(vi.getTimerCount()).toBe(0)
    },
  )
})
