import { describe, expect, it } from 'vitest'
import { frameIdOf, type DraftSetup } from '@toolpath/plan'
import { dropArrival } from './settle'

const up = { x: 0, y: 0, z: 1 }
const down = { x: 0, y: 0, z: -1 }
const side = { x: 1, y: 0, z: 0 }

// 'p' is assigned in Top's Side frame (Top a 3+2 setup); 'q' in Bottom, a 3 axis setup.
const setups: Array<DraftSetup> = [
  {
    id: 'top',
    name: 'Top',
    machineProfileId: 'mill',
    toolCrib: [],
    workholding: 'syntheticVise',
    process: '3+2',
    direction: up,
    features: [{ tag: 'p', direction: side }],
  },
  {
    id: 'bottom',
    name: 'Bottom',
    machineProfileId: 'mill',
    toolCrib: [],
    workholding: 'syntheticVise',
    process: '3axis',
    direction: down,
    features: [{ tag: 'q' }],
  },
]

/** The frame of the top setup's tilted feature. */
const sideFrame = frameIdOf('top', side)

describe('dropArrival', () => {
  it('opens a moved setup, nothing selected', () => {
    expect(
      dropArrival({ kind: 'folder', id: 'bottom', name: 'Bottom' }, setups, {
        id: 'top',
        zone: 'before',
      }),
    ).toEqual({ target: 'bottom', selection: null })
  })

  it('opens a moved row’s frame where it landed, the row selected', () => {
    expect(
      dropArrival({ kind: 'row', setupId: 'top', tag: 'p', name: 'Hole' }, setups, {
        id: 'top',
        zone: 'inside',
      }),
    ).toEqual({ target: sideFrame, selection: { setupId: sideFrame, tag: 'p' } })
    // Assigned nowhere in what the drop made: the row it was dropped on.
    expect(
      dropArrival({ kind: 'row', setupId: 'top', tag: 'r', name: 'Pocket' }, setups, {
        id: 'bottom',
        zone: 'inside',
      }),
    ).toEqual({ target: 'bottom', selection: { setupId: 'bottom', tag: 'r' } })
  })

  it('opens a 3 axis setup for a row landed there', () => {
    expect(
      dropArrival({ kind: 'row', setupId: sideFrame, tag: 'q', name: 'Slot' }, setups, {
        id: 'bottom',
        zone: 'inside',
      }),
    ).toEqual({ target: 'bottom', selection: { setupId: 'bottom', tag: 'q' } })
  })
})
