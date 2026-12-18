// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { ExplodeMotion } from '@toolpath/viewer'
import { useExplode } from './use-explode'

/*
  The package's motion as the app reads it: a move waits while pieces hold it, `active` while
  apart or moving, `preparing` while held. The real one comes with three.js and its camera, which
  jsdom cannot install; its easing and timing are the package's to test.
*/
const motions = vi.hoisted(() => {
  type Snapshot = ReturnType<ExplodeMotion['getSnapshot']>
  const create = (initial = 0) => {
    let snapshot: Snapshot = {
      amount: initial,
      mode: 'idle',
      active: initial > 0,
      preparing: false,
    }
    let target = initial
    let holds = 0
    const listeners = new Set<() => void>()
    const publish = (next: Partial<Snapshot>) => {
      const merged = { ...snapshot, ...next }
      snapshot = {
        ...merged,
        active: merged.amount > 0 || merged.mode === 'moving',
        preparing: holds > 0,
      }
      for (const listener of Array.from(listeners)) {
        listener()
      }
    }
    return {
      get value() {
        return snapshot.amount
      },
      subscribe: (listener: () => void) => {
        listeners.add(listener)
        return () => {
          listeners.delete(listener)
        }
      },
      getSnapshot: () => snapshot,
      set: (amount: number) => publish({ amount, mode: 'idle' }),
      moveTo: vi.fn((to: number) => {
        if (to === snapshot.amount && snapshot.mode === 'idle') {
          return
        }
        target = to
        // A move waits a frame for pieces mounted by the same request, and then for their holds.
        publish({ mode: 'waiting' })
      }),
      hold: () => {
        holds += 1
        publish({})
        return () => {
          holds -= 1
          publish(snapshot.mode === 'waiting' && holds === 0 ? { mode: 'moving' } : {})
        }
      },
      /** The move lands where it was going. */
      land: () => publish({ amount: target, mode: 'idle' }),
    }
  }
  return { create }
})
type FakeMotion = ReturnType<typeof motions.create>
vi.mock('@toolpath/viewer', () => ({ createExplodeMotion: motions.create }))

interface Inputs {
  available: boolean
  partId: string
  report: unknown
  plan: unknown
  rules: boolean
  ruleTags: unknown
}
const REPORT = { regions: [] }
const PLAN = { orientations: [] }
const TAGS: Array<string> = []
const inputs: Inputs = {
  available: true,
  partId: 'part',
  report: REPORT,
  plan: PLAN,
  rules: false,
  ruleTags: TAGS,
}
/** Mounted, with the viewer's motion loaded. */
const mount = async (initial: Partial<Inputs> = {}) => {
  const hook = renderHook((props: Inputs) => useExplode(props), {
    initialProps: { ...inputs, ...initial },
  })
  await act(async () => {})
  return hook
}
const motionOf = (hook: Awaited<ReturnType<typeof mount>>) =>
  hook.result.current.motion as unknown as FakeMotion

describe('useExplode', () => {
  it('loads the viewer’s motion only once exploding is available', async () => {
    const hook = await mount({ available: false })
    expect(hook.result.current.motion).toBeNull()
    act(() => hook.result.current.toggle())
    expect(hook.result.current).toMatchObject({ enabled: false, shown: false })
    hook.rerender({ ...inputs })
    await act(async () => {})
    expect(hook.result.current.motion).not.toBeNull()
  })

  it('moves out once pressed, waits for warm pieces, and disposes the scene once collapsed', async () => {
    const hook = await mount()
    const motion = motionOf(hook)
    expect(hook.result.current.shown).toBe(false)
    act(() => hook.result.current.toggle())
    expect(motion.moveTo).toHaveBeenLastCalledWith(1)
    expect(hook.result.current).toMatchObject({ enabled: true, shown: true })
    // The scene's pieces hold the move while they warm.
    let release = () => {}
    act(() => {
      release = motion.hold()
    })
    expect(hook.result.current).toMatchObject({ preparing: true, active: false })
    act(() => release())
    expect(hook.result.current).toMatchObject({ preparing: false, active: true })
    act(() => motion.land())
    expect(motion.value).toBe(1)
    act(() => hook.result.current.toggle())
    expect(motion.moveTo).toHaveBeenLastCalledWith(0)
    expect(hook.result.current).toMatchObject({ enabled: false, shown: true })
    act(() => motion.land())
    expect(hook.result.current).toMatchObject({ active: false, shown: false })
  })

  it('closes at once, and keeps the same close and onProblem across renders', async () => {
    const hook = await mount()
    const { close, onProblem } = hook.result.current
    act(() => hook.result.current.toggle())
    act(() => motionOf(hook).land())
    act(() => close())
    expect(motionOf(hook).getSnapshot()).toMatchObject({ amount: 0, mode: 'idle' })
    expect(hook.result.current.shown).toBe(false)
    hook.rerender({ ...inputs })
    expect(hook.result.current.close).toBe(close)
    expect(hook.result.current.onProblem).toBe(onProblem)
  })

  it('closes on a problem, which holds only while what the scene checked is unchanged', async () => {
    const hook = await mount()
    act(() => hook.result.current.toggle())
    act(() => hook.result.current.onProblem('Too complex'))
    expect(hook.result.current).toMatchObject({
      enabled: false,
      shown: false,
      problem: 'Too complex',
    })
    expect(motionOf(hook).value).toBe(0)
    // A render that changes nothing it checked keeps the problem.
    hook.rerender({ ...inputs })
    expect(hook.result.current.problem).toBe('Too complex')
    hook.rerender({ ...inputs, rules: true })
    expect(hook.result.current.problem).toBeNull()
    // The same inputs again give the same finding.
    hook.rerender({ ...inputs })
    expect(hook.result.current.problem).toBe('Too complex')
    // Pressed again, the scene checks afresh.
    act(() => hook.result.current.toggle())
    expect(hook.result.current.problem).toBeNull()
  })

  it('starts collapsed for another part, a re-read report, or once it is no longer available', async () => {
    for (const change of [{ partId: 'other' }, { report: { ...REPORT } }, { available: false }]) {
      const hook = await mount()
      act(() => hook.result.current.toggle())
      act(() => motionOf(hook).land())
      hook.rerender({ ...inputs, ...change })
      expect(hook.result.current).toMatchObject({ enabled: false, active: false, shown: false })
      expect(motionOf(hook).value).toBe(0)
      hook.unmount()
    }
  })
})
