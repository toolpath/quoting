import { act, renderHook, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { EnginePlan } from '@toolpath/plan'
import { useEnginePlan } from './use-engine-plan'
import type * as ApiModule from '../api'

const mocks = vi.hoisted(() => ({ fetchEnginePlan: vi.fn() }))
vi.mock('../api', async (original) => ({
  ...(await original<typeof ApiModule>()),
  fetchEnginePlan: mocks.fetchEnginePlan,
}))

const plan = (planId: string) => ({ planId }) as unknown as EnginePlan

describe('useEnginePlan', () => {
  it('keeps the plan in hand as a fresh plan is sent, and reads again once Toolpath has planned it', async () => {
    mocks.fetchEnginePlan.mockResolvedValueOnce(plan('plan-1'))
    const { result, rerender } = renderHook(({ step }) => useEnginePlan('part-1', step), {
      initialProps: { step: 2 },
    })
    await waitFor(() =>
      expect(result.current).toMatchObject({ plan: plan('plan-1'), settled: true }),
    )

    // A fresh plan sent: `planId` moved to one Toolpath has not written yet. Nothing to read.
    rerender({ step: 0 })
    expect(mocks.fetchEnginePlan).toHaveBeenCalledTimes(1)
    expect(result.current).toMatchObject({ plan: plan('plan-1'), settled: true })

    // Planned, its times on the way: the new plan — the old one in hand, unsettled, until it is in.
    mocks.fetchEnginePlan.mockResolvedValueOnce(plan('plan-2'))
    rerender({ step: 1 })
    expect(result.current).toMatchObject({ plan: plan('plan-1'), settled: false })
    await waitFor(() =>
      expect(result.current).toMatchObject({ plan: plan('plan-2'), settled: true }),
    )
    expect(mocks.fetchEnginePlan).toHaveBeenCalledTimes(2)
  })

  it('reads on opening whatever the step, and again for another part', async () => {
    mocks.fetchEnginePlan
      .mockResolvedValueOnce(plan('plan-1'))
      .mockResolvedValueOnce(plan('plan-9'))
    const { result, rerender } = renderHook(({ partId }) => useEnginePlan(partId, 0), {
      initialProps: { partId: 'part-1' },
    })
    await waitFor(() => expect(result.current.plan).toEqual(plan('plan-1')))
    rerender({ partId: 'part-2' })
    // Another part's plan is not this one's, whatever the step.
    expect(result.current.settled).toBe(false)
    await waitFor(() => expect(result.current.plan).toEqual(plan('plan-9')))
    expect(mocks.fetchEnginePlan).toHaveBeenLastCalledWith('part-2', expect.any(AbortSignal))
  })

  it('reads again for another calculation at the same step: a stream that skipped its pending phases', async () => {
    mocks.fetchEnginePlan.mockResolvedValueOnce(plan('plan-1'))
    const { result, rerender } = renderHook(
      ({ run }) => useEnginePlan('part-1', 2, undefined, run),
      {
        initialProps: { run: 'run-1' },
      },
    )
    await waitFor(() =>
      expect(result.current).toMatchObject({ plan: plan('plan-1'), settled: true }),
    )
    mocks.fetchEnginePlan.mockResolvedValueOnce(plan('plan-2'))
    rerender({ run: 'run-2' })
    expect(result.current).toMatchObject({ plan: plan('plan-1'), settled: false })
    await waitFor(() =>
      expect(result.current).toMatchObject({ plan: plan('plan-2'), settled: true }),
    )
  })

  it('says a failed read, unsettled, and reads again on retry; not planned is no plan', async () => {
    const { ApiError } = await import('../api')
    mocks.fetchEnginePlan.mockRejectedValueOnce(new Error('Plan unavailable'))
    const { result } = renderHook(() => useEnginePlan('part-1', 2))
    await waitFor(() => expect(result.current.error).toBe('Plan unavailable'))
    expect(result.current.settled).toBe(false)
    mocks.fetchEnginePlan.mockRejectedValueOnce(
      new ApiError('Not planned yet.', 404, { error: 'not_planned' }),
    )
    act(() => result.current.retry())
    await waitFor(() =>
      expect(result.current).toMatchObject({ plan: null, settled: true, error: null }),
    )
  })
})
