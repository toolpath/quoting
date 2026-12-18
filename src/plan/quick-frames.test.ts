import { describe, expect, it } from 'vitest'
import {
  dropping,
  stageDrop,
  stageFace,
  stageSetup,
  stagedActions,
  stagedDirection,
  setupBrings,
  type StagedFrame,
} from './quick-frames'
import type { AxisPick } from './region-session'

const up = { x: 0, y: 0, z: 1 }
const side = { x: 1, y: 0, z: 0 }
const pickOf = (region: number, axis = up): AxisPick => ({
  axis,
  from: 'plane',
  flipped: false,
  region,
})

describe('stageFace', () => {
  it('lists a frame facing the face clicked, with no features', () => {
    expect(stageFace([], { direction: up, pick: pickOf(2) })).toEqual([
      { kind: 'face', direction: up, pick: pickOf(2) },
    ])
  })

  it('takes a listed frame off by a click on any face that way', () => {
    const listed = stageFace([], { direction: up, pick: pickOf(2) })
    const both = stageFace(listed, { direction: side, pick: pickOf(4, side) })
    expect(both).toHaveLength(2)
    expect(stageFace(both, { direction: up, pick: pickOf(7) })).toEqual([
      { kind: 'face', direction: side, pick: pickOf(4, side) },
    ])
  })
})

describe('stageSetup', () => {
  it('lists a setup to move in, and a second time takes it off', () => {
    const listed = stageSetup([], 'side')
    expect(listed).toEqual([{ kind: 'setup', setupId: 'side' }])
    expect(stageSetup(listed, 'side')).toEqual([])
  })

  it('faces the way the setup it moves in is held', () => {
    const setup = { id: 'side', direction: side } as Parameters<typeof stagedDirection>[1][number]
    expect(stagedDirection({ kind: 'setup', setupId: 'side' }, [setup])).toEqual(side)
    expect(stagedDirection({ kind: 'setup', setupId: 'gone' }, [setup])).toBeNull()
  })

  it('says what a moved setup brings', () => {
    const setup = { name: 'Setup 1', features: [{ tag: 'a' }, { tag: 'b' }] } as Parameters<
      typeof setupBrings
    >[0]
    expect(setupBrings(setup)).toBe('2 features from Setup 1')
  })
})

describe('stagedActions', () => {
  it('adds an empty frame per face listed and joins each setup listed, in order', () => {
    const staged: Array<StagedFrame> = [
      { kind: 'face', direction: side, pick: pickOf(4, side) },
      { kind: 'setup', setupId: 'other' },
    ]
    expect(stagedActions(staged, 'tilt')).toEqual([
      { kind: 'addFrame', setupId: 'tilt', direction: side },
      { kind: 'joinSetup', id: 'other', setupId: 'tilt' },
    ])
  })
})

describe('stageDrop', () => {
  it('lists a frame it has to go, and a second time keeps it', () => {
    const listed = stageDrop([], side)
    expect(dropping(listed, side)).toBe(true)
    expect(dropping(stageDrop(listed, side), side)).toBe(false)
  })

  it('removes listed frames before it adds any', () => {
    const staged: Array<StagedFrame> = [
      { kind: 'face', direction: up, pick: pickOf(2) },
      { kind: 'drop', direction: side },
    ]
    expect(stagedActions(staged, 'tilt').map((action) => action.kind)).toEqual([
      'remove',
      'addFrame',
    ])
  })
})
