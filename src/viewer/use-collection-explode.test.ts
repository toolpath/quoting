// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { ExplodeMotion } from '@toolpath/viewer'
import { useCollectionExplode } from './use-collection-explode'

/*
  The package's motion as the app reads it: `active` while apart or moving. The real one comes
  with three.js, which stays behind the canvas's lazy boundary; its easing and timing are the
  package's to test.
*/
const motions = vi.hoisted(() => {
  type Snapshot = ReturnType<ExplodeMotion['getSnapshot']>
  const create = (initial = 0) => {
    let snapshot: Snapshot = { amount: initial, mode: 'idle', active: false, preparing: false }
    let target = initial
    const listeners = new Set<() => void>()
    const publish = (next: Partial<Snapshot>) => {
      const merged = { ...snapshot, ...next }
      snapshot = { ...merged, active: merged.amount > 0 || merged.mode === 'moving' }
      // A copy: a listener may subscribe or leave as it runs.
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
        target = to
        publish({ mode: 'moving' })
      }),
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
  source: unknown
}
const IDS = ['bracket', 'bolt', 'bolt:1:1']

/** Mounted, with the viewer's motion loaded. */
const mount = async (initial: Partial<Inputs> = {}) => {
  const hook = renderHook((props: Inputs) => useCollectionExplode(props), {
    initialProps: { available: true, source: IDS, ...initial },
  })
  await act(async () => {})
  return hook
}
const motionOf = (hook: Awaited<ReturnType<typeof mount>>) =>
  hook.result.current.motion as unknown as FakeMotion

describe('useCollectionExplode', () => {
  it('loads the viewer’s motion only once exploding is available, and toggles nothing before', async () => {
    const hook = await mount({ available: false })
    expect(hook.result.current.motion).toBeNull()
    act(() => hook.result.current.toggle())
    expect(hook.result.current).toMatchObject({ enabled: false, shown: false })
    hook.rerender({ available: true, source: IDS })
    await act(async () => {})
    expect(hook.result.current.motion).not.toBeNull()
  })

  it('pulls apart once pressed, and is shown until the way back has landed', async () => {
    const hook = await mount()
    const motion = motionOf(hook)
    expect(hook.result.current.shown).toBe(false)
    act(() => hook.result.current.toggle())
    expect(motion.moveTo).toHaveBeenLastCalledWith(1)
    expect(hook.result.current).toMatchObject({ enabled: true, active: true, shown: true })
    act(() => motion.land())
    act(() => hook.result.current.toggle())
    expect(motion.moveTo).toHaveBeenLastCalledWith(0)
    expect(hook.result.current).toMatchObject({ enabled: false, shown: true })
    act(() => motion.land())
    expect(hook.result.current).toMatchObject({ active: false, shown: false })
  })

  it('closes at once, with the same close across renders', async () => {
    const hook = await mount()
    const { close } = hook.result.current
    act(() => hook.result.current.toggle())
    act(() => motionOf(hook).land())
    act(() => close())
    expect(motionOf(hook).getSnapshot()).toMatchObject({ amount: 0, mode: 'idle' })
    expect(hook.result.current).toMatchObject({ enabled: false, active: false, shown: false })
    hook.rerender({ available: true, source: IDS })
    expect(hook.result.current.close).toBe(close)
  })

  it('closes once it is no longer available, and stays closed when it is again', async () => {
    const hook = await mount()
    act(() => hook.result.current.toggle())
    act(() => motionOf(hook).land())
    hook.rerender({ available: false, source: IDS })
    expect(hook.result.current).toMatchObject({ enabled: false, active: false, shown: false })
    expect(motionOf(hook).value).toBe(0)
    hook.rerender({ available: true, source: IDS })
    expect(hook.result.current.shown).toBe(false)
  })

  it('ends a move in flight as it goes', async () => {
    const hook = await mount()
    const motion = motionOf(hook)
    act(() => hook.result.current.toggle())
    expect(motion.getSnapshot().mode).toBe('moving')
    hook.unmount()
    expect(motion.getSnapshot()).toMatchObject({ amount: 0, mode: 'idle' })
  })

  it('starts collapsed for another source, but not for the same one again', async () => {
    const hook = await mount()
    act(() => hook.result.current.toggle())
    act(() => motionOf(hook).land())
    hook.rerender({ available: true, source: IDS })
    expect(hook.result.current.shown).toBe(true)
    hook.rerender({ available: true, source: [...IDS, 'nut'] })
    expect(hook.result.current).toMatchObject({ enabled: false, active: false, shown: false })
    expect(motionOf(hook).value).toBe(0)
  })
})
