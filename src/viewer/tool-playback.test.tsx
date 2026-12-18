import { afterEach, describe, expect, it, vi } from 'vitest'
import type { BufferGeometry } from 'three'
import type { ReactElement } from 'react'
import { SHEETS } from '@toolpath/tool-drawing'
import { sectionMaterial, ToolPlayback } from './tool-playback'
import type { SolidSection } from './tool-solid'
import { createPlaybackClock, FIRST_FRAME_SECONDS, PLAYBACK_SPEEDS } from './playback'
import { createRemovalBridge } from './removal/types'
import { toolpathTimeline } from './toolpath-timeline'
import type { PlaybackPath } from './playback-path'
import type * as ReactModule from 'react'

vi.mock('@toolpath/viewer', () => ({ EXCLUDE_FROM_FRAME: 'viewerExcludeFromFrame' }))

// Drive the component's real frame callback without a DOM/WebGL renderer. React lifecycle and
// visual output still require human verification; these tests guard the extracted frame wiring.
const harness = vi.hoisted(() => ({
  frame: null as ((state: unknown, delta: number) => void) | null,
  invalidate: vi.fn(),
  cleanups: [] as Array<() => void>,
  prepared: null as PlaybackPath | null,
}))
vi.mock('./use-playback-path', () => ({ usePlaybackPath: () => harness.prepared }))
vi.mock('@react-three/fiber', () => ({
  useFrame: (frame: typeof harness.frame) => {
    harness.frame = frame
  },
  useThree: (select: (state: { invalidate: () => void }) => unknown) =>
    select({ invalidate: harness.invalidate }),
}))
vi.mock('react', async (original) => ({
  ...(await original<typeof ReactModule>()),
  useMemo: (build: () => unknown) => build(),
  useRef: (current: unknown) => ({ current }),
  useEffect: (effect: () => (() => void) | undefined) => {
    const cleanup = effect()
    if (cleanup) {
      harness.cleanups.push(cleanup)
    }
  },
}))
const fixture = (prepared = true, clock = createPlaybackClock()) => {
  clock.actionId = 'a'
  clock.total = 10
  const bridge = createRemovalBridge()
  Object.assign(bridge, { enabled: true, phase: 'loading', actionId: 'a' })
  bridge.pump = vi.fn()
  const onEnded = vi.fn()
  const toolpath = {
    points: [0, 0, 0, 10, 0, 0],
    sections: [{ start: 0, end: 2, kind: 'Cutting' }],
  }
  harness.prepared = prepared
    ? { timeline: toolpathTimeline(toolpath, 10), colours: new Float32Array(6) }
    : null
  const element = ToolPlayback({
    actionId: 'a',
    toolpath,
    total: 10,
    tool: null,
    direction: null,
    clock,
    removal: bridge,
    onEnded,
  })
  const children = (
    element.props as { children: Array<ReactElement<{ geometry: BufferGeometry }>> }
  ).children
  const path = children[0]!.props.geometry
  const current = children[1]!.props.geometry
  const frame = (delta = 0.1) => harness.frame!(null, delta)
  const attach = () =>
    Object.assign(bridge, {
      phase: 'ready',
      acknowledgedSeconds: clock.seconds,
      acknowledgedEpoch: bridge.seekEpoch,
    })
  return { clock, bridge, onEnded, path, current, frame, attach }
}
afterEach(() => {
  for (const cleanup of harness.cleanups.splice(0)) {
    cleanup()
  }
  harness.invalidate.mockClear()
  harness.frame = null
  harness.prepared = null
})
describe('extracted tool playback frame wiring', () => {
  it.each(PLAYBACK_SPEEDS)('holds preparation without catch-up on attachment (%s×)', (speed) => {
    const loading = fixture(false)
    loading.clock.speed = speed
    loading.clock.playing = true
    loading.clock.seconds = 3
    loading.attach()
    loading.frame(30)
    expect(loading.clock.seconds).toBe(3)
    expect(loading.path.drawRange.count).toBe(0)
    expect(loading.current.drawRange.count).toBe(0)
    expect(loading.onEnded).not.toHaveBeenCalled()
    const ready = fixture(true, loading.clock)
    ready.attach()
    ready.frame(30)
    expect(ready.clock.seconds).toBeCloseTo(3 + FIRST_FRAME_SECONDS * speed)
  })
  it('opens paused at zero and holds startup/restart motion until matching attached geometry', () => {
    const f = fixture()
    f.frame()
    expect(f.clock.seconds).toBe(0)
    f.clock.playing = true
    f.frame(30)
    expect(f.clock.seconds).toBe(0)
    f.attach()
    f.frame(30)
    expect(f.clock.seconds).toBeCloseTo(FIRST_FRAME_SECONDS)
    f.clock.seconds = 4
    f.bridge.seekEpoch++
    f.frame()
    expect(f.clock.seconds).toBe(4)
    f.attach()
    f.frame(30)
    expect(f.clock.seconds).toBeCloseTo(4 + FIRST_FRAME_SECONDS)
    expect(f.current.getAttribute('position').getX(1)).toBeCloseTo(f.clock.seconds)
  })
  it('reads speed changes immediately, draws paused seeks and ignores frames for another action', () => {
    const f = fixture()
    f.attach()
    f.clock.playing = true
    f.frame(0.01)
    for (const speed of PLAYBACK_SPEEDS) {
      f.clock.speed = speed
      const before = f.clock.seconds
      f.frame(0.01)
      expect(f.clock.seconds).toBeCloseTo(before + 0.01 * speed)
    }
    f.clock.playing = false
    f.clock.seconds = 7
    f.bridge.seekEpoch++
    f.frame()
    expect(f.current.getAttribute('position').getX(1)).toBe(7)
    f.clock.actionId = 'b'
    const calls = vi.mocked(f.bridge.pump!).mock.calls.length
    f.frame()
    expect(f.clock.seconds).toBe(7)
    expect(vi.mocked(f.bridge.pump!).mock.calls).toHaveLength(calls)
    expect(f.onEnded).not.toHaveBeenCalled()
  })
  it.each(PLAYBACK_SPEEDS)(
    'waits for final cutter-driven attachment before autoplay (%s×)',
    (speed) => {
      const f = fixture()
      f.clock.speed = speed
      f.clock.seconds = 9.99
      f.attach()
      f.clock.playing = true
      f.frame()
      expect(f.clock.seconds).toBe(10)
      expect(f.onEnded).not.toHaveBeenCalled()
      f.attach()
      f.bridge.completedActionId = 'a'
      f.frame()
      f.frame()
      expect(f.onEnded).toHaveBeenCalledOnce()
    },
  )
  it('unsubscribes clock notifications and releases component-owned path buffers on unmount', () => {
    const f = fixture()
    const path = vi.spyOn(f.path, 'dispose')
    const current = vi.spyOn(f.current, 'dispose')
    harness.invalidate.mockClear()
    f.clock.publish()
    expect(harness.invalidate).toHaveBeenCalledOnce()
    for (const cleanup of harness.cleanups.splice(0)) {
      cleanup()
    }
    harness.invalidate.mockClear()
    f.clock.publish()
    expect(harness.invalidate).not.toHaveBeenCalled()
    expect(path).toHaveBeenCalledOnce()
    expect(current).toHaveBeenCalledOnce()
  })
})

describe('sectionMaterial', () => {
  const section = (part: SolidSection['part'], placeholder = false): SolidSection => ({
    part,
    profile: [],
    placeholder,
  })
  const colour = (part: SolidSection['part']) =>
    `#${sectionMaterial(section(part)).color.getHexString()}`

  it('colours the tool as the 2D preview does, from the drawing’s light sheet', () => {
    expect(colour('tip')).toBe(SHEETS.light.flutes)
    expect(colour('flutes')).toBe(SHEETS.light.flutes)
    expect(colour('shank')).toBe(SHEETS.light.body)
    expect(colour('neck')).toBe(SHEETS.light.body)
    expect(colour('extension')).toBe(SHEETS.light.body)
    expect(colour('nose')).toBe(SHEETS.light.holder)
    expect(colour('body')).toBe(SHEETS.light.holder)
    expect(colour('collet')).toBe(SHEETS.light.holder)
    expect(colour('flange')).toBe(SHEETS.light.connection)
  })

  it('draws a real holder solid, and the stand-in see-through as before', () => {
    for (const part of ['nose', 'body', 'flange'] as const) {
      expect(sectionMaterial(section(part)).opacity).toBe(1)
      expect(sectionMaterial(section(part)).depthWrite).toBe(true)
    }
    const standIn = sectionMaterial(section('nose', true))
    expect(standIn.opacity).toBe(0.3)
    expect(standIn.depthWrite).toBe(false)
    expect(sectionMaterial(section('body', true))).toBe(standIn)
  })

  it('keeps one material per colour', () => {
    expect(sectionMaterial(section('tip'))).toBe(sectionMaterial(section('flutes')))
    expect(sectionMaterial(section('nose'))).toBe(sectionMaterial(section('body')))
  })
})
