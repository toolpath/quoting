import { describe, expect, it } from 'vitest'
import { tiltReachOf, withAdded } from './tilt-reach-of'

const up = { x: 0, y: 0, z: 1 }
const side = { x: 1, y: 0, z: 0 }
const setup = { process: '3+2' as const, direction: up, machineProfileId: 'dmu' }
const rules = {
  maxTiltOf: (id: string) => (id === 'dmu' ? 110 : 0),
  colorOf: (direction: { x: number }) => (direction.x === 0 ? 0x123456 : 0x654321),
}

describe('a 3+2 setup’s reach', () => {
  it('is a cap round its direction, as wide as its machine tilts, in its direction’s colour', () => {
    expect(tiltReachOf(setup, [], rules)).toEqual({
      direction: up,
      maxTiltDeg: 110,
      color: 0x123456,
      frames: [],
      open: null,
      alone: false,
      picking: false,
    })
  })

  it('is picked on, where asked: drawn whatever the toolbar’s Arrows says', () => {
    expect(tiltReachOf(setup, [], { ...rules, picking: true })?.picking).toBe(true)
  })

  const frames = [
    { id: 'f1', name: 'Frame 1', direction: up },
    { id: 'f3', name: 'Frame 3', direction: side },
  ]

  it('marks each frame by the number it is named with, a gap kept, in its own direction’s colour', () => {
    expect(tiltReachOf(setup, frames, rules)?.frames).toEqual([
      { direction: up, label: '1', color: 0x123456 },
      { direction: side, label: '3', color: 0x654321 },
    ])
  })

  it('names the open frame by its marker’s place, none with the setup open', () => {
    expect(tiltReachOf(setup, frames, { ...rules, open: 'f3' })?.open).toBe(1)
    expect(tiltReachOf(setup, frames, { ...rules, open: null })?.open).toBeNull()
    expect(tiltReachOf(setup, frames, { ...rules, open: 'gone' })?.open).toBeNull()
  })

  it('draws the open frame alone, where asked; every frame with the setup open', () => {
    expect(tiltReachOf(setup, frames, { ...rules, open: 'f3', alone: true })).toMatchObject({
      frames: [{ direction: side, label: '3', color: 0x654321 }],
      open: 0,
      alone: true,
    })
    expect(tiltReachOf(setup, frames, { ...rules, open: 'f3' })).toMatchObject({
      open: 1,
      alone: false,
    })
    const setupOpen = tiltReachOf(setup, frames, { ...rules, open: null, alone: true })
    expect(setupOpen?.frames).toHaveLength(2)
    expect(setupOpen?.alone).toBe(false)
  })

  it('tilts none with no machine', () => {
    expect(tiltReachOf({ ...setup, machineProfileId: '' }, [], rules)?.maxTiltDeg).toBe(0)
  })

  it('is none for a 3 axis setup, or no setup', () => {
    expect(tiltReachOf({ ...setup, process: '3axis' }, [], rules)).toBeNull()
    expect(tiltReachOf(undefined, [], rules)).toBeNull()
  })
})

describe('frames not added yet, drawn as if added', () => {
  const tilted = { x: 0, y: 0.5, z: 0.866 }
  const frames = [
    { id: 'f1', name: 'Frame 1', direction: up },
    { id: 'f2', name: 'Frame 2', direction: side },
  ]

  it('follow the frames there, a new one at the end', () => {
    expect(withAdded(frames, [{ id: 'aim', name: 'Frame 3', direction: tilted }])).toEqual([
      ...frames,
      { id: 'aim', name: 'Frame 3', direction: tilted },
    ])
  })

  it('take the place of a frame turned, by its id', () => {
    expect(withAdded(frames, [{ id: 'f2', name: 'Frame 2', direction: tilted }])).toEqual([
      frames[0],
      { id: 'f2', name: 'Frame 2', direction: tilted },
    ])
  })

  it('are numbered on the reach as the frames added are', () => {
    const reach = tiltReachOf(
      setup,
      withAdded(frames, [{ id: 'aim', name: 'Frame 3', direction: tilted }]),
      rules,
    )
    expect(reach?.frames.map(({ label }) => label)).toEqual(['1', '2', '3'])
  })
})
