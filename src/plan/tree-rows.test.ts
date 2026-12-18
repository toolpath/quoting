import { describe, expect, it } from 'vitest'
import { frameIdOf, type DraftSetup, type PlanPart } from '@toolpath/plan'
import { draftView } from '@toolpath/plan/parts'

import {
  dropRowOf,
  isTopDrop,
  levelOf,
  PART_ROW,
  rowOfFeature,
  setupOfRow,
  treeSummaries,
} from './tree-rows'

describe('a drop’s tree row', () => {
  it('is the part row for a drop at the top of the tree', () => {
    expect(isTopDrop({ zone: 'last' })).toBe(true)
    expect(dropRowOf({ zone: 'first' })).toBe(PART_ROW)
  })

  it('is the row a drop names', () => {
    expect(isTopDrop({ id: 'f1', zone: 'inside' })).toBe(false)
    expect(dropRowOf({ id: 'f1', zone: 'before' })).toBe('f1')
  })
})

const up = { x: 0, y: 0, z: 1 }
const back = { x: 0, y: -1, z: 0 }
const front = { x: 0, y: 1, z: 0 }
const side = { x: 1, y: 0, z: 0 }

/*
  Top on the Haas, 3 axis with two features; On end with no machine, 3+2, a feature from its own
  way and one from the side; Empty, 3+2 with nothing in it; Back face with no machine, 3 axis.
*/
const draftSetups: Array<DraftSetup> = [
  {
    id: 'top',
    name: 'Top',
    machineProfileId: 'haas',
    toolCrib: [],
    workholding: 'syntheticVise',
    process: '3axis',
    direction: up,
    features: [{ tag: 'p1' }, { tag: 'h1' }],
  },
  {
    id: 'end',
    name: 'On end',
    machineProfileId: '',
    toolCrib: [],
    workholding: 'syntheticVise',
    process: '3+2',
    direction: front,
    features: [{ tag: 'h2' }, { tag: 'h3', direction: side }, { tag: 'h4', direction: side }],
  },
  {
    id: 'empty',
    name: 'Empty',
    machineProfileId: '',
    toolCrib: [],
    workholding: 'syntheticVise',
    process: '3+2',
    direction: up,
    features: [],
  },
  {
    id: 'back',
    name: 'Back face',
    machineProfileId: '',
    toolCrib: [],
    workholding: 'vacuumTable',
    process: '3axis',
    direction: back,
    features: [],
  },
]

const part: PlanPart = { directionIndex: () => 0, featureLabel: (tag) => tag }
const tree = draftView({ setups: draftSetups }, part)
const frontFrame = frameIdOf('end', front)
const sideFrame = frameIdOf('end', side)

describe('the tree of setups and frames', () => {
  it('holds the setups, and each 3+2 setup’s frames read from its features, each at its level', () => {
    expect(tree.map((setup) => [setup.id, levelOf(setup), setup.parentId])).toEqual([
      ['top', 'setup', null],
      ['end', 'setup', null],
      ['empty', 'setup', null],
      ['back', 'setup', null],
    ])
    expect(
      tree[1]!.frames.map((frame) => [frame.id, frame.name, levelOf(frame), frame.parentId]),
    ).toEqual([
      [frontFrame, 'Frame 1', 'frame', 'end'],
      [sideFrame, 'Frame 2', 'frame', 'end'],
    ])
  })

  it('shows no frame under a 3 axis setup, nor a 3+2 setup of no features', () => {
    const [top, , empty] = tree
    expect(top!.frames).toEqual([])
    expect(top!.orientations[0]!.features.map((row) => row.tag)).toEqual(['p1', 'h1'])
    expect(empty!.frames).toEqual([])
  })

  it('names the row a setup’s feature sits under, and the setup a row is in', () => {
    expect(rowOfFeature(draftSetups, 'top', { tag: 'p1' })).toBe('top')
    expect(rowOfFeature(draftSetups, 'end', { tag: 'h2' })).toBe(frontFrame)
    expect(rowOfFeature(draftSetups, 'end', { tag: 'H3' })).toBe(sideFrame)
    // Read from the frame that holds it, whatever its direction's last bits.
    const noisy = { x: 1, y: 1e-17, z: 0 }
    const end = { ...draftSetups[1]!, features: [{ tag: 'n1', direction: noisy }] }
    expect(rowOfFeature([end], 'end', { tag: 'n1' })).toBe(frameIdOf('end', noisy))
    expect(setupOfRow(draftSetups, sideFrame)).toBe('end')
    expect(setupOfRow(draftSetups, 'top')).toBe('top')
  })
})

describe('each row’s summary', () => {
  const summaries = treeSummaries(draftSetups, {
    machine: (id) => (id === 'haas' ? 'Haas VF-2' : null),
  })

  it('leads a setup’s with its machine, or No machine, then its workholding, and its process where not 3 axis — not its direction', () => {
    expect(summaries.get('top')).toBe('Haas VF-2 · Vise')
    expect(summaries.get('back')).toBe('No machine · Vacuum table')
    expect(summaries.get('end')).toBe('No machine · Vise · 3+2')
  })

  it('says how many features a frame holds, and no tilt', () => {
    expect(summaries.get(frontFrame)).toBe('1 feature')
    expect(summaries.get(sideFrame)).toBe('2 features')
  })
})
