import { describe, expect, it, vi } from 'vitest'
import {
  canAdvanceRemoval,
  canFinishRemoval,
  createRemovalBridge,
  subscribeRemovalSeeks,
} from './types'
import { AT_REST, advancePlayback, createPlaybackClock } from '../playback'
describe('removal motion readiness', () => {
  it('pumps paused seeks immediately but leaves acknowledged continuous motion to the canvas', () => {
    const clock = createPlaybackClock(),
      bridge = createRemovalBridge(),
      pump = vi.fn()
    bridge.pump = pump
    bridge.acknowledgedEpoch = bridge.seekEpoch
    clock.actionId = 'a'
    clock.playing = true
    const unsubscribe = subscribeRemovalSeeks(clock, bridge)
    clock.seconds = 3
    clock.publish()
    expect(pump).not.toHaveBeenCalled()
    bridge.seekEpoch++
    clock.publish()
    expect(pump).toHaveBeenLastCalledWith('a', 3)
    bridge.acknowledgedEpoch = bridge.seekEpoch
    clock.playing = false
    clock.seconds = 1
    clock.publish()
    expect(pump).toHaveBeenLastCalledWith('a', 1)
    unsubscribe()
    pump.mockClear()
    clock.publish()
    expect(pump).not.toHaveBeenCalled()
  })
  it('holds a cold/new action until its own attached geometry is acknowledged', () => {
    const bridge = createRemovalBridge()
    bridge.enabled = true
    bridge.actionId = 'a'
    bridge.phase = 'loading'
    expect(canAdvanceRemoval(bridge, 'a', 0, false)).toBe(false)
    bridge.phase = 'ready'
    expect(canAdvanceRemoval(bridge, 'a', 0, false)).toBe(false)
    bridge.acknowledgedEpoch = 0
    bridge.acknowledgedSeconds = 0
    expect(canAdvanceRemoval(bridge, 'a', 0, false)).toBe(true)
    expect(canAdvanceRemoval(bridge, 'b', 0, true)).toBe(false)
  })
  it('gates restart and resume-after-seek without serializing continuous motion', () => {
    const bridge = createRemovalBridge()
    Object.assign(bridge, {
      enabled: true,
      actionId: 'a',
      phase: 'ready',
      acknowledgedEpoch: 0,
      acknowledgedSeconds: 2,
    })
    expect(canAdvanceRemoval(bridge, 'a', 3, true)).toBe(true)
    expect(canAdvanceRemoval(bridge, 'a', 3, false)).toBe(false)
    bridge.seekEpoch++
    expect(canAdvanceRemoval(bridge, 'a', 2, true)).toBe(false)
    bridge.acknowledgedEpoch = 1
    expect(canAdvanceRemoval(bridge, 'a', 2, false)).toBe(true)
    expect(canAdvanceRemoval(bridge, 'a', 0, false)).toBe(false)
  })
  it('preserves play intent but never catches up for time spent preparing', () => {
    const clock = { seconds: 0, playing: true, speed: 10 as const }
    const step = advancePlayback(clock, 20, 30, AT_REST)
    expect(clock.playing).toBe(true)
    expect(step.seconds).toBeLessThan(0.5)
  })
  it('does not gate disabled removal or explicit current-action failure fallback', () => {
    const bridge = createRemovalBridge()
    expect(canAdvanceRemoval(bridge, 'a', 0, false)).toBe(true)
    Object.assign(bridge, { enabled: true, actionId: 'a', phase: 'fallback' })
    expect(canAdvanceRemoval(bridge, 'a', 0, false)).toBe(true)
  })
})
describe('anchored completion handoff', () => {
  it('does not carry autoplay into the next action before its final cutter-driven shell is displayed', () => {
    const bridge = createRemovalBridge()
    bridge.enabled = true
    bridge.actionId = 'a'
    bridge.phase = 'loading'
    expect(canFinishRemoval(bridge, 'a')).toBe(false)
    bridge.phase = 'ready'
    expect(canFinishRemoval(bridge, 'a')).toBe(false)
    bridge.completedActionId = 'a'
    expect(canFinishRemoval(bridge, 'a')).toBe(true)
  })
  it('never blocks the default completed-cut mode or safe fallback', () => {
    const bridge = createRemovalBridge()
    expect(canFinishRemoval(bridge, 'a')).toBe(true)
    bridge.enabled = true
    bridge.actionId = 'a'
    bridge.phase = 'fallback'
    expect(canFinishRemoval(bridge, 'a')).toBe(true)
  })
})
