import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { EstimateStatePayload } from '../api'
import { profileLineKey } from './profile-line-items'
import { usePartEstimate } from './use-estimate'
import type * as ApiModule from '../api'

const api = vi.hoisted(() => ({
  fetchPartEstimate: vi.fn(),
  savePartEstimate: vi.fn(),
  setAssemblyQuantity: vi.fn(),
}))
vi.mock('../api', async (original) => ({
  ...(await original<typeof ApiModule>()),
  ...api,
}))

const PAYLOAD = {
  locked: false,
  assemblyQuantity: 1,
  count: 1,
  quantity: 1,
  patches: {},
  userLines: [],
  baseline: null,
  stock: { policy: null, profileId: null, version: 0 },
} as unknown as EstimateStatePayload

/** The hook, once its estimate has loaded: the payload's unless a test says. */
const loaded = async (payload: EstimateStatePayload = PAYLOAD) => {
  api.fetchPartEstimate.mockResolvedValue(payload)
  const hook = renderHook(() => usePartEstimate('part-1', 'assembly-1'))
  await waitFor(() => expect(hook.result.current.payload).not.toBeNull())
  vi.useFakeTimers()
  return hook
}

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

beforeEach(() => {
  api.fetchPartEstimate.mockReset().mockResolvedValue(PAYLOAD)
  api.savePartEstimate.mockReset().mockResolvedValue(PAYLOAD)
  api.setAssemblyQuantity.mockReset().mockResolvedValue(null)
})

/** The lines edited, as a person typing a figure does: one line's total, `total`. */
const typed = (hook: { current: ReturnType<typeof usePartEstimate> }, total: number) =>
  act(() => hook.current.patchLine('action:0:0', 'total', total))

/** The lines the last estimate save sent. */
const savedTotal = () =>
  (api.savePartEstimate.mock.lastCall![1] as { patches: Record<string, { total?: number }> })
    .patches['action:0:0']?.total

describe('settling an estimate before it is approved', () => {
  it('saves only after the latest edit has paused for the full debounce', async () => {
    const { result } = await loaded()
    typed(result, 3)
    await act(() => vi.advanceTimersByTimeAsync(599))
    expect(api.savePartEstimate).not.toHaveBeenCalled()
    typed(result, 5)
    await act(() => vi.advanceTimersByTimeAsync(1))
    expect(api.savePartEstimate).not.toHaveBeenCalled()
    await act(() => vi.advanceTimersByTimeAsync(598))
    expect(api.savePartEstimate).not.toHaveBeenCalled()
    await act(() => vi.advanceTimersByTimeAsync(1))
    expect(api.savePartEstimate).toHaveBeenCalledOnce()
    expect(savedTotal()).toBe(5)
  })

  it('sends the edit waiting for its pause at once, rather than after it', async () => {
    const { result } = await loaded()
    typed(result, 3)
    expect(api.savePartEstimate).not.toHaveBeenCalled()

    let settled = false
    await act(async () => {
      settled = await result.current.settle()
    })
    expect(settled).toBe(true)
    expect(api.savePartEstimate).toHaveBeenCalledOnce()
    expect(savedTotal()).toBe(3)
  })

  it('waits for a save already on its way', async () => {
    const { result } = await loaded()
    let land!: () => void
    api.savePartEstimate.mockReturnValueOnce(
      new Promise((resolve) => {
        land = () => resolve(PAYLOAD)
      }),
    )
    typed(result, 3)
    // The pause passes, and the save goes out without landing yet.
    await act(() => vi.advanceTimersByTimeAsync(600))
    expect(api.savePartEstimate).toHaveBeenCalledTimes(1)

    let settled: boolean | null = null
    const settling = result.current.settle().then((value) => (settled = value))
    await act(async () => {
      await Promise.resolve()
    })
    expect(settled).toBeNull()
    await act(async () => {
      land()
      await settling
    })
    expect(settled).toBe(true)
  })

  it('keeps an edit that could not be saved, so trying again saves it rather than approving', async () => {
    const { result } = await loaded()
    api.savePartEstimate.mockRejectedValueOnce(new Error('Offline'))
    typed(result, 3)
    await act(async () => {
      await result.current.settle()
    })
    let again = false
    await act(async () => {
      again = await result.current.settle()
    })
    expect(again).toBe(true)
    expect(api.savePartEstimate).toHaveBeenCalledTimes(2)
    expect(savedTotal()).toBe(3)
  })

  it('never puts a failed edit back over a newer one made while it was on its way', async () => {
    const { result } = await loaded()
    let fail!: () => void
    api.savePartEstimate.mockReturnValueOnce(
      new Promise((_, reject) => {
        fail = () => reject(new Error('Offline'))
      }),
    )
    typed(result, 3)
    // The pause passes, and the save of 3 goes out without landing yet.
    await act(() => vi.advanceTimersByTimeAsync(600))
    expect(api.savePartEstimate).toHaveBeenCalledTimes(1)
    // A newer edit waits for its own pause, and only then does the save of 3 fail.
    typed(result, 5)
    await act(async () => {
      fail()
      await Promise.resolve()
    })
    await act(async () => {
      await result.current.settle()
    })
    // What is on screen is sent, not the failed edit it replaced.
    expect(savedTotal()).toBe(5)
  })

  it('says so when the edit could not be saved, so nothing is approved over it', async () => {
    const { result } = await loaded()
    api.savePartEstimate.mockRejectedValueOnce(new Error('Offline'))
    typed(result, 3)
    let settled = true
    await act(async () => {
      settled = await result.current.settle()
    })
    expect(settled).toBe(false)
    expect(result.current.error).toBe('Offline')
  })
})

/** A plan of one setup with two actions, so there are analysis lines to move. */
const PLANNED = {
  ...PAYLOAD,
  baseline: {
    partId: 'p',
    planId: 'pl',
    setups: [
      {
        idx: 0,
        actions: [0, 1].map((idx) => ({
          actionId: `a${idx}`,
          idx,
          planCase: 'WholePartRoughing',
          toolName: 'endmill',
          machiningTime: 600,
        })),
      },
    ],
  },
} as unknown as EstimateStatePayload

const keysUnder = (hook: Awaited<ReturnType<typeof loaded>>, parentSourceKey: string) =>
  hook.result.current.estimate?.lines
    .filter((line) => line.parentSourceKey === parentSourceKey)
    .map((line) => line.sourceKey)

describe('rearranging the estimate', () => {
  it('saves a move, and a reload lists the lines as they were left', async () => {
    const hook = await loaded(PLANNED)
    act(() => hook.result.current.moveLine('action:0:1', 'setup:0', 'action:0:0'))
    await act(() => vi.advanceTimersByTimeAsync(600))
    const [, saved] = api.savePartEstimate.mock.calls[0] as Parameters<
      typeof ApiModule.savePartEstimate
    >
    expect(saved.patches).toEqual({ 'action:0:1': { sortOrder: 10 } })

    vi.useRealTimers()
    const reloaded = await loaded({ ...PLANNED, ...saved })
    expect(keysUnder(reloaded, 'setup:0')).toEqual(['action:0:1', 'action:0:0'])
  })

  it('changes nothing on a locked revision', async () => {
    const { result } = await loaded({ ...PLANNED, locked: true })
    const before = result.current.state
    act(() => {
      result.current.duplicateLine('action:0:0')
      result.current.convertLine('action:0:0')
      result.current.moveLine('action:0:1', 'setup:0', 'action:0:0')
    })
    await act(() => vi.advanceTimersByTimeAsync(600))
    expect(result.current.state).toBe(before)
    expect(api.savePartEstimate).not.toHaveBeenCalled()
  })
})

describe('the part’s own estimate profile', () => {
  it('flushes the waiting document before switching to the profile’s applied rows', async () => {
    const { result } = await loaded(PLANNED)
    const before = result.current.estimate!.totals.machining
    typed(result, 5)
    api.savePartEstimate.mockResolvedValueOnce(PLANNED).mockResolvedValueOnce({
      ...PLANNED,
      ownEstimateProfileId: 'rush',
      estimateProfile: { id: 'rush', machiningRatePerHour: 400, setupCost: 0, nre: 0 },
    })
    await act(async () => {
      expect(await result.current.setEstimateProfile('rush')).toBe(true)
    })
    expect(api.savePartEstimate.mock.calls).toEqual([
      ['part-1', { patches: { 'action:0:0': { total: 5 } }, userLines: [] }],
      ['part-1', { estimateProfileId: 'rush' }],
    ])
    expect(result.current.payload?.ownEstimateProfileId).toBe('rush')
    expect(result.current.estimate!.totals.machining).not.toBe(before)
    await act(() => vi.advanceTimersByTimeAsync(600))
    expect(result.current.state.patches['action:0:0']?.total).toBe(5)
  })

  it('changes nothing on a locked revision', async () => {
    const { result } = await loaded({ ...PLANNED, locked: true })
    await act(async () => {
      expect(await result.current.setEstimateProfile(null)).toBe(false)
    })
    expect(api.savePartEstimate).not.toHaveBeenCalled()
  })
})

describe('the quantity: how many assemblies, never the part’s pieces', () => {
  /** A part counted `count` per assembly, two assemblies quoted. */
  const counted = (count: number) => ({
    ...PAYLOAD,
    assemblyQuantity: 2,
    count,
    quantity: 2 * count,
  })

  it.each([3, 0])(
    'sends no quantity with an edit of the lines alone, the part counted %i',
    async (count) => {
      const { result } = await loaded(counted(count))
      typed(result, 5)
      await act(async () => {
        await result.current.settle()
      })
      expect(api.setAssemblyQuantity).not.toHaveBeenCalled()
      const [, sent] = api.savePartEstimate.mock.calls[0]!
      expect(sent).not.toHaveProperty('quantity')
      expect(sent).not.toHaveProperty('assemblyQuantity')
    },
  )

  it('sends the assemblies typed to the assembly, then the lines, pricing the part at their pieces', async () => {
    const { result } = await loaded(counted(3))
    expect(result.current.assemblyQuantity).toBe(2)
    act(() => result.current.setQuantity(5))
    expect(result.current.assemblyQuantity).toBe(5)
    expect(result.current.state.quantity).toBe(15)
    await act(async () => {
      await result.current.settle()
    })
    expect(api.setAssemblyQuantity).toHaveBeenCalledExactlyOnceWith('assembly-1', 5)
    expect(api.savePartEstimate).toHaveBeenCalledOnce()
    expect(api.savePartEstimate.mock.calls[0]![1]).not.toHaveProperty('quantity')
    expect(api.savePartEstimate.mock.calls[0]![1]).not.toHaveProperty('assemblyQuantity')
    expect(api.setAssemblyQuantity.mock.invocationCallOrder[0]).toBeLessThan(
      api.savePartEstimate.mock.invocationCallOrder[0]!,
    )
  })

  it('keeps a quantity whose save failed with the edit of the lines made after it', async () => {
    const { result } = await loaded(counted(3))
    let fail!: () => void
    api.setAssemblyQuantity.mockReturnValueOnce(
      new Promise((_, reject) => {
        fail = () => reject(new Error('Offline'))
      }),
    )
    act(() => result.current.setQuantity(4))
    await act(() => vi.advanceTimersByTimeAsync(600))
    typed(result, 5)
    await act(async () => {
      fail()
      await Promise.resolve()
    })
    await act(async () => {
      await result.current.settle()
    })
    expect(api.setAssemblyQuantity).toHaveBeenLastCalledWith('assembly-1', 4)
    expect(api.setAssemblyQuantity).toHaveBeenCalledTimes(2)
    expect(savedTotal()).toBe(5)
  })

  it('sends a quantity that landed once only, though the lines after it failed', async () => {
    const { result } = await loaded(counted(3))
    api.savePartEstimate.mockRejectedValueOnce(new Error('Offline'))
    act(() => result.current.setQuantity(4))
    await act(async () => {
      await result.current.settle()
    })
    await act(async () => {
      await result.current.settle()
    })
    expect(api.setAssemblyQuantity).toHaveBeenCalledOnce()
    expect(api.savePartEstimate).toHaveBeenCalledTimes(2)
  })
})

describe('reading the estimate again', () => {
  /** The hook at a pricing version the test moves on. */
  const at = async () => {
    const hook = renderHook(({ version }) => usePartEstimate('part-1', 'assembly-1', version), {
      initialProps: { version: 0 },
    })
    await waitFor(() => expect(hook.result.current.payload).not.toBeNull())
    return hook
  }

  it('takes the assemblies and pieces changed elsewhere, with no edit of them waiting', async () => {
    const { result, rerender } = await at()
    api.fetchPartEstimate.mockResolvedValue({
      ...PAYLOAD,
      assemblyQuantity: 3,
      count: 2,
      quantity: 6,
    })
    rerender({ version: 1 })
    await waitFor(() => expect(result.current.assemblyQuantity).toBe(3))
    expect(result.current.state.quantity).toBe(6)
  })

  it('keeps the assemblies typed here while they wait to be saved', async () => {
    const { result, rerender } = await at()
    act(() => result.current.setQuantity(4))
    api.fetchPartEstimate.mockResolvedValue({ ...PAYLOAD, assemblyQuantity: 3, quantity: 3 })
    rerender({ version: 1 })
    await waitFor(() => expect(api.fetchPartEstimate).toHaveBeenCalledTimes(2))
    await act(async () => undefined)
    expect(result.current.assemblyQuantity).toBe(4)
    expect(result.current.state.quantity).toBe(4)
  })
})

describe('a read racing a save', () => {
  it('leaves the quantity saved here when a read made before the save answers after it', async () => {
    const { result, rerender } = renderHook(
      ({ version }) => usePartEstimate('part-1', 'assembly-1', version),
      { initialProps: { version: 0 } },
    )
    await waitFor(() => expect(result.current.payload).not.toBeNull())
    let answer!: (value: EstimateStatePayload) => void
    api.fetchPartEstimate.mockReturnValueOnce(
      new Promise((resolve) => {
        answer = resolve
      }),
    )
    rerender({ version: 1 })
    await waitFor(() => expect(api.fetchPartEstimate).toHaveBeenCalledTimes(2))
    vi.useFakeTimers()
    act(() => result.current.setQuantity(5))
    await act(() => vi.advanceTimersByTimeAsync(700))
    expect(api.setAssemblyQuantity).toHaveBeenCalledWith('assembly-1', 5)
    await act(async () => {
      answer({ ...PAYLOAD, assemblyQuantity: 1, quantity: 1 })
    })
    expect(result.current.assemblyQuantity).toBe(5)
    expect(result.current.state.quantity).toBe(5)
  })
})

describe('a feed save across a new calculation', () => {
  const held = () => {
    let settle!: { ok: (value: EstimateStatePayload) => void; fail: (error: Error) => void }
    api.savePartEstimate.mockReturnValueOnce(
      new Promise((resolve, reject) => {
        settle = { ok: resolve, fail: reject }
      }),
    )
    return () => settle
  }

  it('still counts as acknowledged when it lands after the calculation changed', async () => {
    api.fetchPartEstimate.mockResolvedValue(PAYLOAD)
    const { result, rerender } = renderHook(
      ({ run }) => usePartEstimate('part-1', 'assembly-1', 0, run),
      { initialProps: { run: 'first' } },
    )
    await waitFor(() => expect(result.current.current).toBe(true))
    const save = held()
    act(() => result.current.setFeedOverride(0.5))
    rerender({ run: 'second' })
    await waitFor(() => expect(result.current.current).toBe(true))
    await act(async () => save().ok({ ...PAYLOAD, feedOverride: 0.5 }))
    expect(result.current.feedOverride).toBe(0.5)
    // A later edit that fails goes back to what the server last said, which is this.
    const next = held()
    act(() => result.current.setFeedOverride(0.7))
    await act(async () => next().fail(new Error('Offline')))
    expect(result.current.feedOverride).toBe(0.5)
    expect(result.current.error).toBe('Offline')
  })

  it('says it failed and goes back, though the calculation changed meanwhile', async () => {
    api.fetchPartEstimate.mockResolvedValue(PAYLOAD)
    const { result, rerender } = renderHook(
      ({ run }) => usePartEstimate('part-1', 'assembly-1', 0, run),
      { initialProps: { run: 'first' } },
    )
    await waitFor(() => expect(result.current.current).toBe(true))
    const save = held()
    act(() => result.current.setFeedOverride(0.5))
    expect(result.current.feedOverride).toBe(0.5)
    rerender({ run: 'second' })
    await act(async () => save().fail(new Error('Offline')))
    expect(result.current.feedOverride).toBeNull()
    expect(result.current.error).toBe('Offline')
  })
})

describe('calculation transitions', () => {
  it('keeps the last estimate shown, not current, while the newest is read; a superseded read loses', async () => {
    let landOld!: (payload: EstimateStatePayload) => void
    api.fetchPartEstimate.mockResolvedValueOnce(PAYLOAD)
    const { result, rerender } = renderHook(
      ({ run }) => usePartEstimate('part-1', 'assembly-1', 0, run),
      { initialProps: { run: 'first' } },
    )
    await waitFor(() => expect(result.current.payload).toBe(PAYLOAD))
    expect(result.current.current).toBe(true)
    api.fetchPartEstimate.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          landOld = resolve
        }),
    )
    rerender({ run: 'second' })
    // The last one stays to look at, not to edit.
    expect(result.current.payload).toBe(PAYLOAD)
    expect(result.current.current).toBe(false)
    const newest = { ...PAYLOAD, quantity: 3 }
    api.fetchPartEstimate.mockResolvedValueOnce(newest)
    rerender({ run: 'third' })
    await waitFor(() => expect(result.current.payload).toBe(newest))
    expect(result.current.current).toBe(true)
    await act(async () => landOld(PAYLOAD))
    expect(result.current.payload).toBe(newest)
  })

  it('says a failed read of the newest, keeping the last shown, and reads again on retry', async () => {
    api.fetchPartEstimate.mockResolvedValueOnce(PAYLOAD)
    const { result, rerender } = renderHook(
      ({ run }) => usePartEstimate('part-1', 'assembly-1', 0, run),
      { initialProps: { run: 'first' } },
    )
    await waitFor(() => expect(result.current.current).toBe(true))
    api.fetchPartEstimate.mockRejectedValueOnce(new Error('offline'))
    rerender({ run: 'second' })
    await waitFor(() => expect(result.current.error).toBe('offline'))
    expect(result.current.payload).toBe(PAYLOAD)
    expect(result.current.current).toBe(false)
    const newest = { ...PAYLOAD, quantity: 5 }
    api.fetchPartEstimate.mockResolvedValueOnce(newest)
    act(() => result.current.retry())
    await waitFor(() => expect(result.current.payload).toBe(newest))
    expect(result.current.current).toBe(true)
    expect(result.current.error).toBeNull()
  })

  it('keeps saying a save failed while the newest calculation is read and after', async () => {
    api.fetchPartEstimate.mockResolvedValueOnce(PAYLOAD)
    const { result, rerender } = renderHook(
      ({ run }) => usePartEstimate('part-1', 'assembly-1', 0, run),
      { initialProps: { run: 'first' } },
    )
    await waitFor(() => expect(result.current.current).toBe(true))
    api.savePartEstimate.mockRejectedValueOnce(new Error('Offline'))
    typed(result, 3)
    await act(async () => {
      await result.current.settle()
    })
    expect(result.current.error).toBe('Offline')
    rerender({ run: 'second' })
    expect(result.current.current).toBe(false)
    expect(result.current.error).toBe('Offline')
    await waitFor(() => expect(result.current.current).toBe(true))
    expect(result.current.error).toBe('Offline')
  })
})

describe('an edit saved across a new calculation', () => {
  const onRun = async () => {
    const hook = renderHook(({ run }) => usePartEstimate('part-1', 'assembly-1', 0, run), {
      initialProps: { run: 'first' },
    })
    await waitFor(() => expect(hook.result.current.current).toBe(true))
    return hook
  }

  it('says the save failed, though the calculation changed while it was on its way', async () => {
    const { result, rerender } = await onRun()
    let fail!: (error: Error) => void
    api.savePartEstimate.mockReturnValueOnce(
      new Promise((_, reject) => {
        fail = reject
      }),
    )
    let settled!: Promise<boolean>
    act(() => result.current.patchLine('action:0:0', 'total', 3))
    act(() => {
      settled = result.current.settle()
    })
    rerender({ run: 'second' })
    await act(async () => {
      fail(new Error('Offline'))
      await settled
    })
    expect(result.current.error).toBe('Offline')
  })

  it('takes a profile saved while the calculation changed', async () => {
    const { result, rerender } = await onRun()
    let land!: (payload: EstimateStatePayload) => void
    api.savePartEstimate.mockReturnValueOnce(
      new Promise((resolve) => {
        land = resolve
      }),
    )
    let saved!: Promise<boolean>
    act(() => {
      saved = result.current.setEstimateProfile('rush')
    })
    rerender({ run: 'second' })
    await waitFor(() => expect(result.current.current).toBe(true))
    await act(async () => {
      land({ ...PAYLOAD, ownEstimateProfileId: 'rush' })
      await saved
    })
    expect(result.current.payload?.ownEstimateProfileId).toBe('rush')
  })
})

describe('edits of the rows an estimate profile supplies', () => {
  const OLD = '11111111-1111-4111-8111-111111111111'
  const NEW = '22222222-2222-4222-8222-222222222222'
  const supplying = (id: string) =>
    ({
      ...PAYLOAD,
      defaultLineItems: [{ id, name: 'Packing', amount: 10, scope: 'perPart' }],
    }) as EstimateStatePayload
  const sentPatches = () =>
    (api.savePartEstimate.mock.lastCall![1] as { patches: Record<string, unknown> }).patches

  it('saves an edit of a row that arrived after the part’s profile was changed', async () => {
    api.fetchPartEstimate.mockResolvedValue(PAYLOAD)
    const { result, rerender } = renderHook(
      ({ pricing }) => usePartEstimate('part-1', 'assembly-1', pricing),
      { initialProps: { pricing: 0 } },
    )
    await waitFor(() => expect(result.current.current).toBe(true))
    api.savePartEstimate.mockResolvedValueOnce(supplying(OLD))
    await act(async () => {
      await result.current.setEstimateProfile(null)
    })
    // The quote's profile changes elsewhere, and supplies another row.
    api.fetchPartEstimate.mockResolvedValue(supplying(NEW))
    rerender({ pricing: 1 })
    await waitFor(() => expect(result.current.payload?.defaultLineItems?.[0]?.id).toBe(NEW))
    act(() => result.current.patchLine(profileLineKey(NEW), 'unitPrice', 25))
    await act(async () => {
      await result.current.settle()
    })
    expect(sentPatches()).toEqual({ [profileLineKey(NEW)]: { unitPrice: 25 } })
  })

  it('drops a removed row’s edit from a save waiting behind the profile change, and its retry', async () => {
    const { result } = await loaded(supplying(OLD))
    let land!: (payload: EstimateStatePayload) => void
    api.savePartEstimate
      .mockReturnValueOnce(
        new Promise((resolve) => {
          land = resolve
        }),
      )
      .mockRejectedValueOnce(new Error('Offline'))
    let saved!: Promise<boolean>
    act(() => {
      saved = result.current.setEstimateProfile('rush')
    })
    act(() => result.current.patchLine(profileLineKey(OLD), 'unitPrice', 25))
    await act(() => vi.advanceTimersByTimeAsync(600))
    await act(async () => {
      land(supplying(NEW))
      await saved
    })
    expect(sentPatches()).toEqual({})
    await act(async () => {
      await result.current.settle()
    })
    expect(api.savePartEstimate).toHaveBeenCalledTimes(3)
    expect(sentPatches()).toEqual({})
  })
})

describe('feed override and serialized price edits', () => {
  it('keeps the latest optimistic reset through an older acknowledgment and rolls back on its own failure', async () => {
    const { result } = await loaded({ ...PLANNED, feedOverride: 0.8 })
    let land!: (value: EstimateStatePayload) => void
    let fail!: (error: Error) => void
    api.savePartEstimate.mockReturnValueOnce(
      new Promise((resolve) => {
        land = resolve
      }),
    )
    api.savePartEstimate.mockReturnValueOnce(
      new Promise((_, reject) => {
        fail = reject
      }),
    )
    act(() => result.current.setFeedOverride(0.5))
    await act(async () => {
      await Promise.resolve()
    })
    expect(result.current.estimate?.settings.feedOverride).toBe(0.5)
    act(() => result.current.setFeedOverride(null))
    expect(result.current.estimate?.settings.feedOverride).toBe(1)
    await act(async () => {
      land({ ...PLANNED, feedOverride: 0.5 })
    })
    expect(result.current.feedOverride).toBeNull()
    expect(api.savePartEstimate.mock.calls).toEqual([
      ['part-1', { feedOverride: 0.5 }],
      ['part-1', { feedOverride: null }],
    ])
    await act(async () => {
      fail(new Error('Offline'))
    })
    expect(result.current.feedOverride).toBe(0.5)
    expect(result.current.error).toBe('Offline')
  })

  it('waits for feed and the pending document and refuses new edits during Confirm', async () => {
    const { result } = await loaded(PLANNED)
    let land!: (value: EstimateStatePayload) => void
    api.savePartEstimate.mockReturnValueOnce(
      new Promise((resolve) => {
        land = resolve
      }),
    )
    act(() => result.current.setFeedOverride(0.5))
    typed(result, 12)
    const confirming = result.current.settle(true)
    typed(result, 40)
    await act(async () => {
      land({ ...PLANNED, feedOverride: 0.5 })
    })
    expect(await confirming).toBe(true)
    expect(savedTotal()).toBe(12)
  })

  it('drains an edit whose debounce fires while an earlier save is in flight', async () => {
    const { result } = await loaded(PLANNED)
    let land!: (value: EstimateStatePayload) => void
    let landSecond!: (value: EstimateStatePayload) => void
    api.savePartEstimate
      .mockReturnValueOnce(
        new Promise((resolve) => {
          land = resolve
        }),
      )
      .mockReturnValueOnce(
        new Promise((resolve) => {
          landSecond = resolve
        }),
      )
    typed(result, 12)
    await act(() => vi.advanceTimersByTimeAsync(600))
    typed(result, 20)
    let done = false
    const confirming = result.current.settle(true).then((saved) => {
      done = true
      return saved
    })
    await act(() => vi.advanceTimersByTimeAsync(700))
    expect(done).toBe(false)
    await act(async () => {
      land(PLANNED)
    })
    expect(api.savePartEstimate).toHaveBeenCalledTimes(2)
    expect(done).toBe(false)
    await act(async () => {
      landSecond(PLANNED)
    })
    expect(await confirming).toBe(true)
    expect(savedTotal()).toBe(20)
  })

  it('batches tool charges and keeps their identities across a failed save and retry', async () => {
    const { result } = await loaded(PLANNED)
    api.savePartEstimate.mockRejectedValueOnce(new Error('Offline'))
    act(() => {
      result.current.addToolCharges([
        { key: 't1', name: 'First', price: 12.5 },
        { key: 't2', name: 'Second', price: 0 },
        { key: 't1', name: 'Duplicate', price: 12.5 },
      ])
      result.current.addToolCharges([{ key: 't1', name: 'Duplicate', price: 20 }])
    })
    await act(async () => {
      expect(await result.current.settle()).toBe(false)
    })
    const batch = result.current.state.userLines
    expect(
      batch.map((line) => [line.fromTool, line.patch.unitPrice, line.patch.totalScope]),
    ).toEqual([
      ['t1', 12.5, 'quote'],
      ['t2', 0, 'quote'],
    ])
    await act(async () => {
      expect(await result.current.settle()).toBe(true)
    })
    expect(api.savePartEstimate).toHaveBeenCalledTimes(2)
    for (const call of [1, 2]) {
      expect(api.savePartEstimate).toHaveBeenNthCalledWith(
        call,
        expect.anything(),
        expect.objectContaining({ userLines: batch }),
      )
    }
    act(() => result.current.duplicateLine(`user:${batch[0]!.id}`))
    expect(result.current.state.userLines.filter((line) => line.fromTool === 't1')).toHaveLength(1)
    expect(result.current.state.userLines).toHaveLength(3)
  })
})
