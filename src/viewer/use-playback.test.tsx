import { act, renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { usePlayback } from './use-playback'

const order = ['a', 'b'].map((actionId) => ({ actionId, sourceKey: actionId, total: 10 }))

const player = (initial: { scope: string; visit: string }) =>
  renderHook(
    (props: { scope: string; visit: string }) =>
      usePlayback({
        actionId: null,
        selection: [],
        order,
        toolpathOf: () => undefined,
        failedOf: () => false,
        select: vi.fn(),
        prefetch: vi.fn(),
        inspection: true,
        ...props,
      }),
    { initialProps: initial },
  )

describe('Autoplay across scopes and visits', () => {
  it('starts on, and keeps being off through a new calculation', () => {
    const { result, rerender } = player({ scope: 'program:1:run-a', visit: 'program' })
    expect(result.current.autoplay).toBe(true)
    act(() => result.current.onAutoplay())
    expect(result.current.autoplay).toBe(false)
    // The estimate went stale and was accepted again: another scope, the same visit.
    rerender({ scope: 'program:1:none', visit: 'program' })
    rerender({ scope: 'program:2:run-b', visit: 'program' })
    expect(result.current.autoplay).toBe(false)
  })

  it('starts on again at the next visit', () => {
    const { result, rerender } = player({ scope: 'program:1:run-a', visit: 'program' })
    act(() => result.current.onAutoplay())
    expect(result.current.autoplay).toBe(false)
    rerender({ scope: 'estimate:1:run-a', visit: 'estimate' })
    rerender({ scope: 'program:1:run-a', visit: 'program' })
    expect(result.current.autoplay).toBe(true)
  })
})
