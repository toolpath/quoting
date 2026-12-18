import { describe, expect, it } from 'vitest'
import type { PartModel, PartModelFeature } from '@toolpath/viewer'
import { planPiecesOf, rulePiecesOf } from './layout'
import { featureByTag, modelHighlights, modelTags } from './features'
import type { ExplodePlan } from './input'

const feature = (tag: string, regionIdxs: Array<number>, x = 1): PartModelFeature => ({
  tag,
  regionIdxs,
  featureType: 'wall',
  axis: null,
  machiningDirection: { x, y: 0, z: 0 },
})
const modelOf = (features: Array<PartModelFeature>) => ({ features }) as unknown as PartModel
const plan: ExplodePlan = {
  key: 'plan/run',
  orientations: [
    {
      id: 'setup/hold',
      direction: { x: -1, y: 0, z: 0 },
      featureTags: ['A', 'a', 'missing'],
      color: 0xff0000,
    },
    { id: 'setup/tilt', direction: { x: 0, y: 0, z: 1 }, featureTags: ['a'], color: 0x00ff00 },
  ],
}

describe('the calculated plan’s pieces', () => {
  it('has none without a calculated orientation, never a candidate approach', () => {
    const model = modelOf([feature('a', [0]), feature('b', [1], -1)])
    expect(planPiecesOf(featureByTag(model), { key: 'plan/run', orientations: [] })).toEqual([])
  })

  it('makes a piece per feature each orientation machines, in the model’s spelling', () => {
    const model = modelOf([feature('a', [0]), feature('unplanned', [1])])
    const pieces = planPiecesOf(featureByTag(model), plan)
    expect(pieces).toEqual([
      {
        id: 'plan:setup/hold:a',
        regionIdxs: [0],
        direction: { x: -1, y: 0, z: 0 },
        color: 0xff0000,
        featureTags: ['a'],
      },
      {
        id: 'plan:setup/tilt:a',
        regionIdxs: [0],
        direction: { x: 0, y: 0, z: 1 },
        color: 0x00ff00,
        featureTags: ['a'],
      },
    ])
  })
})

describe('the Rules pieces', () => {
  it('are the violated planned pieces along their plan directions, and unmachined ones in place', () => {
    const model = modelOf([
      feature('a', [0]),
      feature('unflagged', [0], -1),
      feature('Unassigned', [1], -1),
    ])
    const planned = planPiecesOf(featureByTag(model), {
      ...plan,
      orientations: [{ ...plan.orientations[0]!, featureTags: ['a', 'unflagged'] }],
    })
    const { violated, unassigned } = rulePiecesOf(model, planned, ['A', 'unassigned'])
    // Plan's own piece, so Rules keeps its place.
    expect(violated).toEqual([planned[0]])
    expect(violated[0]).toBe(planned[0])
    // A violation with no machining assignment stays at its source, with no invented approach.
    expect(unassigned).toEqual([
      {
        id: 'unassigned:unassigned',
        regionIdxs: [1],
        direction: null,
        color: 0xffffff,
        featureTags: ['Unassigned'],
      },
    ])
    expect(rulePiecesOf(model, planned, [])).toEqual({ violated: [], unassigned: [] })
  })
})

describe('tags as the viewer looks them up', () => {
  it('spells selection and paint as the model does, and drops what it lacks', () => {
    const byTag = featureByTag(modelOf([feature('Pocket1', [0])]))
    expect(modelTags(byTag, ['pocket1', 'missing'])).toEqual(['Pocket1'])
    expect(
      modelHighlights(byTag, [
        { tag: 'POCKET1', color: 0xff0000, weight: 0.85 },
        { tag: 'missing', color: 0x00ff00 },
      ]),
    ).toEqual([{ tag: 'Pocket1', color: 0xff0000, weight: 0.85 }])
  })
})
