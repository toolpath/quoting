import { describe, expect, it } from 'vitest'
import type { PartEstimateResponse } from '../estimate/adapter'
import { toBaselineLines } from '../estimate/adapter'
import { DEFAULT_SETTINGS } from '../estimate/types'
import type { FeatureGeometry } from './dfm-flags'
import { makeRule, type DfmRuleRef, type DfmTimeRule } from './dfm-rule-sets'
import { adjustmentLabel, adjustmentOf, dfmTimeAdjustments, hasEffect } from './dfm-time'

const UP = { x: 0, y: 0, z: 1 }

/** One setup: a drill on two holes, then a finish on a pocket; a slot nothing machines. */
const TIMES: PartEstimateResponse = {
  partId: 'p',
  planId: 'plan',
  setups: [
    {
      idx: 0,
      unmachined: ['Slot1'],
      actions: [
        {
          actionId: 'drill',
          idx: 0,
          planCase: 'Drilling',
          toolName: 'Drill',
          featureTags: ['Hole1', 'Hole2'],
          machiningTime: 100,
        },
        {
          actionId: 'finish',
          idx: 1,
          planCase: 'Finish',
          toolName: 'Mill',
          featureTags: ['Pocket1'],
          machiningTime: 200,
        },
      ],
    },
  ],
}

const GEOMETRY: FeatureGeometry = {
  features: ['Hole1', 'Hole2', 'Pocket1', 'Slot1'].map((tag) => ({
    tag,
    featureType: tag.startsWith('Hole') ? 'through_hole' : 'closed_pocket',
    machiningDirection: UP,
  })),
  sheets: {
    hole1: { kind: 'Hole', zMin: 0, extendedZMax: 30, diameter: 3 },
    hole2: { kind: 'Hole', zMin: 0, extendedZMax: 30, diameter: 3 },
    pocket1: { kind: 'Pocket', zMin: 25, extendedZMax: 30, maxTool: 6 },
  },
}

/** Deep holes, timed: L/D at or above 8. */
const deepHoles = (time: DfmTimeRule, setId = 'a', id = 'deep'): DfmRuleRef => ({
  ...makeRule('feature', 'hole', 'ld', 'mm', { id, value: 8, time }),
  setId,
})

describe('dfmTimeAdjustments', () => {
  it('adjusts a pass once however many of its features break the rule', () => {
    const adjustments = dfmTimeAdjustments(TIMES, GEOMETRY, [
      deepHoles({ kind: 'add', seconds: 60 }),
    ])
    expect(adjustments).toEqual({
      drill: { addSeconds: 60, factor: 1, rules: [expect.objectContaining({ id: 'deep' })] },
    })
  })

  it('adds minutes and multiplies factors, a rule in each of two sets counting twice', () => {
    const adjustments = dfmTimeAdjustments(TIMES, GEOMETRY, [
      deepHoles({ kind: 'multiply', factor: 1.2 }, 'a'),
      deepHoles({ kind: 'multiply', factor: 1.2 }, 'b'),
      deepHoles({ kind: 'add', seconds: 30 }, 'a', 'more'),
    ])
    expect(adjustments.drill!.factor).toBeCloseTo(1.44)
    expect(adjustments.drill!.addSeconds).toBe(30)
  })

  it('adjusts a pass on a trimmed feature by the rules of the one it was cut from, and on one cut from none by none', () => {
    const trimmed = (fromFeatureTag: string | null): PartEstimateResponse => ({
      ...TIMES,
      setups: [
        {
          idx: 0,
          actions: [{ ...TIMES.setups[0]!.actions[0]!, featureTags: ['h1t'] }],
        },
      ],
      trimmedFeatures: [
        {
          featureTag: 'H1T',
          featureType: 'through_hole',
          machiningDirection: UP,
          regionIdxs: [7],
          fromFeatureTag,
        },
      ],
    })
    const rules = [deepHoles({ kind: 'add', seconds: 60 })]
    expect(dfmTimeAdjustments(trimmed('Hole1'), GEOMETRY, rules)).toEqual({
      drill: { addSeconds: 60, factor: 1, rules: [expect.objectContaining({ id: 'deep' })] },
    })
    expect(dfmTimeAdjustments(trimmed(null), GEOMETRY, rules)).toEqual({})
  })

  it('applies a rule once to a pass cutting a feature and what was trimmed of it', () => {
    const times: PartEstimateResponse = {
      ...TIMES,
      setups: [
        { idx: 0, actions: [{ ...TIMES.setups[0]!.actions[0]!, featureTags: ['Hole1', 'h1t'] }] },
      ],
      trimmedFeatures: [
        {
          featureTag: 'h1t',
          featureType: 'through_hole',
          machiningDirection: UP,
          regionIdxs: [7],
          fromFeatureTag: 'Hole1',
        },
      ],
    }
    expect(dfmTimeAdjustments(times, GEOMETRY, [deepHoles({ kind: 'add', seconds: 60 })])).toEqual({
      drill: { addSeconds: 60, factor: 1, rules: [expect.objectContaining({ id: 'deep' })] },
    })
  })

  it('leaves alone what no timed rule touches, and adjusts nothing for unmachined features', () => {
    const untimed = { ...makeRule('feature', 'any', 'cutTime', 'mm', { value: 0 }), setId: 'a' }
    expect(dfmTimeAdjustments(TIMES, GEOMETRY, [untimed])).toEqual({})
    const anything = deepHoles({ kind: 'add', seconds: 5 })
    expect(Object.keys(dfmTimeAdjustments(TIMES, GEOMETRY, [anything]))).toEqual(['drill'])
  })
})

describe('rules on tools and passes', () => {
  /**
   * Two drill passes and a rough and a finish with one endmill in the first setup, which leaves the
   * slot; a second setup cuts the slot with another endmill.
   */
  const PASSES: PartEstimateResponse = {
    partId: 'p',
    planId: 'plan',
    setups: [
      {
        idx: 0,
        unmachined: ['Slot1'],
        actions: [
          {
            actionId: 'drill1',
            idx: 0,
            planCase: 'Drilling',
            toolName: 'Drill',
            featureTags: ['Hole1'],
            machiningTime: 60,
          },
          {
            actionId: 'drill2',
            idx: 1,
            planCase: 'Drilling',
            toolName: 'Drill',
            featureTags: ['Hole2'],
            machiningTime: 60,
          },
          {
            actionId: 'rough',
            idx: 2,
            planCase: 'Rough',
            toolName: 'Mill',
            featureTags: ['Pocket1'],
            machiningTime: 60,
          },
          {
            actionId: 'finish',
            idx: 3,
            planCase: 'Finish',
            toolName: 'Mill',
            featureTags: ['Pocket1'],
            machiningTime: 60,
          },
        ],
      },
      {
        idx: 1,
        actions: [
          {
            actionId: 'slot',
            idx: 0,
            planCase: 'Finish',
            toolName: 'Slotter',
            featureTags: ['Slot1'],
            machiningTime: 60,
          },
        ],
      },
    ],
  }
  const rule = (
    target: 'tool' | 'operation' | 'feature',
    subject: string,
    time: DfmTimeRule,
    id = target,
  ) => ({
    ...makeRule(target, subject, 'cutTime', 'mm', { id, value: 0, time }),
    setId: 's',
  })

  it('adjusts every pass that runs a flagged tool, and only those', () => {
    const adjustments = dfmTimeAdjustments(PASSES, null, [
      rule('tool', 'drill', { kind: 'multiply', factor: 2 }),
    ])
    expect(Object.keys(adjustments).sort()).toEqual(['drill1', 'drill2'])
    expect(adjustments.drill1).toMatchObject({ factor: 2, addSeconds: 0 })
  })

  it('adjusts only the pass an operation rule flags', () => {
    const adjustments = dfmTimeAdjustments(PASSES, null, [
      rule('operation', 'roughing', { kind: 'add', seconds: 60 }),
    ])
    expect(Object.keys(adjustments)).toEqual(['rough'])
  })

  it('stacks a tool rule with a feature rule on the same pass', () => {
    const adjustments = dfmTimeAdjustments(PASSES, null, [
      rule('tool', 'drill', { kind: 'multiply', factor: 2 }),
      rule('feature', 'drilled', { kind: 'add', seconds: 30 }),
    ])
    expect(adjustments.drill1).toMatchObject({ factor: 2, addSeconds: 30 })
    expect(adjustments.drill1!.rules.map((each) => each.id).sort()).toEqual(['feature', 'tool'])
  })

  it('takes no rule from a feature’s being unmachined in one setup, where another cuts it', () => {
    const adjustments = dfmTimeAdjustments(PASSES, null, [
      rule('feature', 'any', { kind: 'add', seconds: 30 }),
    ])
    expect(adjustments.slot!.rules.map((each) => each.id)).toEqual(['feature'])
  })
})

describe('what an adjustment does', () => {
  it('is nothing at ×1 and +0, and none is kept', () => {
    expect(hasEffect({ factor: 1, addSeconds: 0 })).toBe(false)
    expect(hasEffect({ factor: 1, addSeconds: -5 })).toBe(true)
    expect(adjustmentOf({ dfmAdjustment: { factor: 1, addSeconds: 0, rules: [] } })).toBeNull()
    expect(adjustmentOf(undefined)).toBeNull()
  })

  it('says itself as its chip does', () => {
    expect(adjustmentLabel({ factor: 1.2, addSeconds: 120, rules: [] })).toBe('×1.2 +2m')
    expect(adjustmentLabel({ factor: 1, addSeconds: -30, rules: [] })).toBe('−0.5m')
  })
})

describe('adjusted times in the estimate', () => {
  const lines = (dfmAdjustments: NonNullable<PartEstimateResponse['dfmAdjustments']>) =>
    toBaselineLines(
      { ...TIMES, dfmAdjustments },
      { ...DEFAULT_SETTINGS, toolChangeSeconds: 10 },
    ).filter((line) => line.type === 'action')

  it('applies time × factor + minutes to the cut, not the tool change, never below nothing', () => {
    const [drill, finish] = lines({
      drill: { addSeconds: 60, factor: 1.5, rules: [] },
      finish: { addSeconds: -1000, factor: 1, rules: [] },
    })
    expect(drill!.durationSeconds).toBe(100 * 1.5 + 60 + 10)
    expect(finish!.durationSeconds).toBe(0 + 10)
    expect(drill!.metadata?.dfmAdjustment).toMatchObject({ factor: 1.5 })
  })
})
