import { describe, expect, it } from 'vitest'
import type { PartSummary } from '../api'
import { debugSnapshot, type PlanUiState } from './plan-debug'

const part = {
  id: 'p1',
  name: 'Bracket',
  stage: 'review',
  state: { kind: 'priced', review: 'new', edited: false },
  plan: 'available',
  estimate: 'pending',
  planned: true,
  directionsPending: false,
  stockVersion: 2,
  extra: 'not shown',
} as unknown as PartSummary
const ui: PlanUiState = {
  view: 'results',
  openId: 'part',
  openFolder: null,
  heldId: null,
  selected: {
    folder: 0,
    feature: {
      tag: 'pocket',
      region: 3,
      readings: ['pocket', 'floor'],
      chosen: false,
      isolated: false,
    },
  },
  picked: [],
  frame: null,
  hoveredReading: null,
  notMachined: { open: false, index: null },
  ignoreOpen: false,
  aiming: false,
  tilting: null,
  viewMode: 'selected',
  viewDirection: { x: 0, y: 0, z: 1 },
  activeDirection: 0,
  openSetup: { idx: 0, name: 'Folder 1' },
  unsaved: false,
  canUndo: false,
  canRedo: false,
  historyLength: 0,
  planSpec: {
    preparationId: 'prep-1',
    setups: [{ direction: { x: 0, y: 0, z: 1 }, workholding: 'syntheticVise' }],
  },
  applying: false,
  saveError: null,
  movedTo: null,
  locked: false,
  lockedTip: null,
  closed: false,
}

describe('debugSnapshot', () => {
  it('picks what the quote reads of the part, carries the server’s facts and the page’s state whole', () => {
    const snapshot = debugSnapshot(part, null, ui)
    expect(snapshot.part).toEqual({
      id: 'p1',
      stage: 'review',
      state: { kind: 'priced', review: 'new', edited: false },
      plan: 'available',
      estimate: 'pending',
      planned: true,
      directionsPending: false,
      stockVersion: 2,
    })
    expect(snapshot.server).toBeNull()
    expect(snapshot.ui).toBe(ui)
    expect(debugSnapshot(part, { error: 'Offline' }, ui).server).toEqual({ error: 'Offline' })
    // Plain data: it goes to the clipboard as it is listed.
    expect(JSON.parse(JSON.stringify(snapshot))).toEqual(snapshot)
  })
})
