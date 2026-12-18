// @vitest-environment jsdom
import { renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CalculationRun } from '../common/playback-artifacts'
import { useFixtureModel } from './use-fixture-model'

const mocks = vi.hoisted(() => ({
  manifest: vi.fn(),
  fixture:
    vi.fn<(partId: string, run: CalculationRun, idx: number, signal: AbortSignal) => unknown>(),
}))
vi.mock('../api', () => ({
  fetchPlaybackArtifacts: mocks.manifest,
  fetchFixtureMeshBytes: mocks.fixture,
}))
vi.mock('../plan/read-queue', () => ({
  URGENT: 0,
  engineRead: <T>(read: (signal: AbortSignal) => Promise<T>, { signal }: { signal: AbortSignal }) =>
    read(signal),
}))

const run = { planId: 'plan', jobId: 'job' }
const glb = new ArrayBuffer(16)

beforeEach(() => {
  vi.resetAllMocks()
  mocks.manifest.mockResolvedValue({ run, initialStock: true, actions: [], fixtures: [1] })
  mocks.fixture.mockResolvedValue(glb)
})

describe('the open setup’s fixture model', () => {
  it('reads the model of a setup the run lists, once, and none of a setup it does not', async () => {
    const first: { setup: number | null } = { setup: 1 }
    const { result, rerender } = renderHook(
      ({ setup }: { setup: number | null }) => useFixtureModel('part', run, setup),
      { initialProps: first },
    )
    await waitFor(() => expect(result.current).toBe(glb))
    expect(mocks.fixture).toHaveBeenCalledWith('part', run, 1, expect.any(AbortSignal))
    rerender({ setup: 0 })
    expect(result.current).toBeNull()
    rerender({ setup: null })
    expect(result.current).toBeNull()
    rerender({ setup: 1 })
    await waitFor(() => expect(result.current).toBe(glb))
    expect(mocks.manifest).toHaveBeenCalledTimes(1)
    expect(mocks.fixture).toHaveBeenCalledTimes(1)
  })
  it('reads nothing without a run, and none from a manifest stored before fixtures', async () => {
    const { result, rerender } = renderHook(
      ({ shown }: { shown: CalculationRun | null }) => useFixtureModel('part', shown, 1),
      { initialProps: { shown: null as CalculationRun | null } },
    )
    expect(result.current).toBeNull()
    expect(mocks.manifest).not.toHaveBeenCalled()
    mocks.manifest.mockResolvedValue({ run, initialStock: true, actions: [] })
    rerender({ shown: run })
    await waitFor(() => expect(mocks.manifest).toHaveBeenCalled())
    expect(result.current).toBeNull()
    expect(mocks.fixture).not.toHaveBeenCalled()
  })
  it('reads every setup the run lists up front, once each, and moves between them without asking', async () => {
    mocks.manifest.mockResolvedValue({ run, initialStock: true, actions: [], fixtures: [0, 2] })
    const models = new Map([0, 2].map((idx) => [idx, new ArrayBuffer(idx + 1)]))
    mocks.fixture.mockImplementation(async (_part: string, _run: CalculationRun, idx: number) =>
      models.get(idx),
    )
    const { result, rerender } = renderHook(
      ({ shown, setup }: { shown: CalculationRun; setup: number | null }) =>
        useFixtureModel('part', shown, setup, { prefetch: true }),
      { initialProps: { shown: run, setup: null as number | null } },
    )
    await waitFor(() => expect(mocks.fixture).toHaveBeenCalledTimes(2))
    expect(mocks.fixture.mock.calls.map((call) => call[2])).toEqual([0, 2])
    expect(result.current).toBeNull()
    rerender({ shown: run, setup: 0 })
    await waitFor(() => expect(result.current).toBe(models.get(0)))
    rerender({ shown: run, setup: 2 })
    expect(result.current).toBe(models.get(2))
    rerender({ shown: run, setup: 1 })
    expect(result.current).toBeNull()
    rerender({ shown: run, setup: 0 })
    expect(result.current).toBe(models.get(0))
    expect(mocks.manifest).toHaveBeenCalledTimes(1)
    expect(mocks.fixture).toHaveBeenCalledTimes(2)
    // Another run reads its own; the last run's are not shown for it meanwhile.
    const next = { planId: 'plan', jobId: 'next' }
    mocks.manifest.mockResolvedValue({
      run: next,
      initialStock: true,
      actions: [],
      fixtures: [0, 2],
    })
    rerender({ shown: next, setup: 0 })
    expect(result.current).toBeNull()
    await waitFor(() => expect(mocks.fixture).toHaveBeenCalledTimes(4))
    expect(mocks.fixture).toHaveBeenLastCalledWith('part', next, 2, expect.any(AbortSignal))
    await waitFor(() => expect(result.current).toBe(models.get(0)))
  })
})
