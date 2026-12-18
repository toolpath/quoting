import { expect, it } from 'vitest'
import { explodePlanOf, ruleFeatureTagsOf } from './explode-plan'
import type { EnginePlan } from '@toolpath/plan'
import { resultsView } from '@toolpath/plan/parts'

it('takes membership from evaluated violations, including tool and operation feature tags', () => {
  expect(
    ruleFeatureTagsOf([
      { tags: ['FeatureA'] },
      { tags: ['FEATUREA', 'ToolFeature'] },
      { tags: ['OperationFeature'] },
      { tags: [] },
    ]),
  ).toEqual(['featurea', 'toolfeature', 'operationfeature'])
  expect(ruleFeatureTagsOf([])).toEqual([])
})

it('uses calculated setups, excluding unmachined intent and preserving indexed orientations', () => {
  const plan: EnginePlan = {
    planId: 'plan',
    jobId: 'job',
    level: 'planned',
    kernelVersion: 'kernel',
    issues: [],
    setups: [
      {
        idx: 0,
        direction: { x: 0, y: 0, z: 1 },
        unmachined: ['uncut'],
        actions: [{ idx: 0, toolName: 'tool', featureTags: ['cut', 'tilted'] }],
      },
    ],
    setupPlan: {
      setups: [
        {
          orientations: [
            { direction: { x: 0, y: 0, z: 1 }, features: ['cut', 'uncut'] },
            { direction: { x: 1, y: 0, z: 1 }, features: ['tilted'] },
          ],
        },
      ],
    },
  }
  const results = resultsView({
    plan,
    constraints: null,
    part: {
      featureLabel: (tag) => tag,
      directionIndex: (direction) => (direction.x === 0 ? 0 : 1),
    },
  })
  const input = explodePlanOf(
    plan,
    results.setups,
    (orientation) => orientation.directionIndex + 1,
  )!
  expect(input.key).toBe('plan/job')
  expect(input.orientations.map((orientation) => orientation.featureTags)).toEqual([
    ['cut'],
    ['tilted'],
  ])
  expect(input.orientations.map((orientation) => orientation.color)).toEqual([1, 2])
  expect(input.orientations[1]!.direction).toEqual({ x: 1, y: 0, z: 1 })
  expect(explodePlanOf(null, [], () => 0)).toBeNull()
})
