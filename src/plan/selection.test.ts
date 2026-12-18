import { describe, expect, it } from 'vitest'
import type { PlanSetupView } from '@toolpath/plan'
import { treeSelectionOf, withChosen, type SelectedFeature } from './selection'

const up = { x: 0, y: 0, z: 1 }
const folderOf = (id: string, tags: Array<string>): PlanSetupView => ({
  id,
  name: id,
  process: '3axis',
  orientations: [
    {
      id: `${id}:o`,
      direction: up,
      directionIndex: 0,
      features: tags.map((tag) => ({ tag, label: tag })),
    },
  ],
  depth: 0,
  setupId: id,
  parentId: null,
  isFrame: true,
  frames: [],
})
const folders = [folderOf('f1', ['Pocket']), folderOf('f2', ['Hole', 'Pocket'])]
const homeOf = (tag: string) =>
  tag.toLowerCase() === 'pocket' ? { id: 'f1', name: 'f1', tag: 'Pocket' } : null
const feature = (tag: string | null): SelectedFeature => ({
  tag,
  region: null,
  readings: tag ? [tag] : [],
  chosen: false,
  isolated: false,
})

describe('withChosen', () => {
  it('takes the tag as the one meant', () => {
    expect(withChosen(feature('a'), 'b')).toMatchObject({ tag: 'b', chosen: true })
  })
})

describe('treeSelectionOf', () => {
  it('is the feature in the selected folder where it lists it, spelled as the folder does', () => {
    expect(treeSelectionOf({ folder: 'f2', feature: feature('pocket') }, folders, homeOf)).toEqual({
      setupId: 'f2',
      tag: 'Pocket',
    })
  })

  it('else is the folder the feature is pinned in', () => {
    expect(treeSelectionOf({ folder: null, feature: feature('pocket') }, folders, homeOf)).toEqual({
      setupId: 'f1',
      tag: 'Pocket',
    })
    expect(treeSelectionOf({ folder: 'f2', feature: feature('pocket') }, [], homeOf)).toEqual({
      setupId: 'f1',
      tag: 'Pocket',
    })
  })

  it('is nothing for a feature pinned nowhere, a face with no feature, or no feature', () => {
    expect(treeSelectionOf({ folder: 'f1', feature: feature('slot') }, folders, homeOf)).toBeNull()
    expect(treeSelectionOf({ folder: 'f1', feature: feature(null) }, folders, homeOf)).toBeNull()
    expect(treeSelectionOf({ folder: 2, feature: null }, folders, homeOf)).toBeNull()
  })
})
