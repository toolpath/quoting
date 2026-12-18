import { featureIs, featureSheet } from '@toolpath/dfm/model'
import { describe, expect, it } from 'vitest'
import type { PartEstimateResponse, SyntheticTool } from '../estimate/adapter'
import {
  dfmBadge,
  dfmFlags,
  dfmSummary,
  machinedLabel,
  operationKinds,
  notMachinedLabel,
  outsideLibraryShort,
  reasonOf,
  ruleCounts,
  rulesTagOf,
  unmachinedTags,
  partSharpCorners,
  sharpCornerFeatures,
  toolFamilyOf,
  withToolsOnFeatures,
  type DfmFlag,
  type DfmSummary,
  type FeatureGeometry,
  type PartDfm,
} from './dfm-flags'
import { dfmTimeAdjustments } from './dfm-time'
import {
  makeRule,
  OUTSIDE_CRIB_RULE,
  rulesFor,
  STANDARD_RULES,
  type DfmRule,
  type DfmRuleRef,
} from './dfm-rule-sets'

const UP = { x: 0, y: 0, z: 1 }

/** Two setups: a drill and an endmill on the first, a rougher on the second that leaves a slot. */
const TIMES: PartEstimateResponse = {
  partId: 'p',
  planId: 'plan',
  tools: {
    drill: { name: 'Drill 3mm', key: 'drill', kind: 'DrillBit', diameter: 3, fluteLength: 40 },
    mill: {
      name: 'Endmill 6mm',
      key: 'mill',
      kind: 'FlatEndmill',
      diameter: 6,
      fluteLength: 20,
      stickout: 48,
    },
  },
  setups: [
    {
      idx: 1,
      unmachined: ['Slot1'],
      actions: [
        {
          actionId: 'rough',
          idx: 0,
          intent: 'Rough',
          toolName: 'Endmill 6mm',
          toolKey: 'mill',
          featureTags: [],
          machiningTime: 900,
          feedSpeed: { spindleSpeed: 8000, cuttingFeedRate: 1200, stepdown: 6 },
        },
      ],
    },
    {
      idx: 0,
      actions: [
        {
          actionId: 'drill',
          idx: 0,
          planCase: 'Drilling',
          toolName: 'Drill 3mm',
          toolKey: 'drill',
          featureTags: ['Hole1'],
          machiningTime: 120,
        },
        {
          actionId: 'pocket',
          idx: 1,
          planCase: 'Finish',
          toolName: 'Endmill 6mm',
          toolKey: 'mill',
          featureTags: ['Pocket1', 'Hole1'],
          machiningTime: 600,
        },
      ],
    },
  ],
}

const GEOMETRY: FeatureGeometry = {
  features: [
    { tag: 'Hole1', featureType: 'through_hole', machiningDirection: UP },
    { tag: 'Pocket1', featureType: 'closed_pocket', machiningDirection: UP },
    { tag: 'Unplanned1', featureType: 'closed_pocket', machiningDirection: UP },
  ],
  sheets: {
    hole1: { kind: 'Hole', zMin: 0, zMax: 30, extendedZMax: 30, diameter: 3, maxTool: 3 },
    pocket1: {
      kind: 'Pocket',
      zMin: 20,
      zMax: 30,
      extendedZMax: 30,
      maxTool: 4,
      sharpCorners: [{ x: 0, y: 0 }],
    },
    unplanned1: { kind: 'Pocket', zMin: 0, zMax: 30, extendedZMax: 30, maxTool: 1 },
  },
}

const ref = (rule: DfmRule, setId = 'set'): DfmRuleRef => ({ ...rule, setId })

describe('dfmFlags', () => {
  it('flags a feature nothing machines first, in rank-1 red, whatever the rules', () => {
    const [first] = dfmFlags(TIMES, GEOMETRY, [])
    expect(first).toMatchObject({ key: 'Slot1', color: 'red', unmachined: true })
  })

  it('flags as not machined what coverage finds, in place of the setups’ own lists', () => {
    const flags = dfmFlags(TIMES, GEOMETRY, [], { notMachined: ['Pocket1'] })
    expect(flags.find((flag) => flag.key === 'Pocket1')).toMatchObject({ unmachined: true })
    expect(flags.find((flag) => flag.key === 'Slot1')?.unmachined).toBeUndefined()
  })

  it('measures a hole’s L/D against its bore, and only features the plan machines', () => {
    const rule = ref(makeRule('feature', 'hole', 'ld', 'mm', { id: 'deep', value: 8 }))
    const flags = dfmFlags(TIMES, GEOMETRY, [rule])
    const hole = flags.find((flag) => flag.key === 'Hole1')
    expect(hole?.hits[0]).toMatchObject({ metric: 'ld', value: 10, drilling: true })
    expect(flags.some((flag) => flag.key === 'Unplanned1')).toBe(false)
  })

  it('reads a sharp corner and labels the feature by its type', () => {
    const rule = ref(makeRule('feature', 'any', 'sharpCorner', 'mm', { color: 'red' }))
    const pocket = dfmFlags(TIMES, GEOMETRY, [rule]).find((flag) => flag.key === 'Pocket1')
    expect(pocket).toMatchObject({ label: 'Closed pocket', color: 'red' })
  })

  it('reads a corner’s radius from the sheet, not from the widest tool, and a sharp one as 0', () => {
    const rule = ref(makeRule('feature', 'any', 'cornerRadius', 'mm', { value: 2.5 }))
    const geometry: FeatureGeometry = {
      ...GEOMETRY,
      sheets: { ...GEOMETRY.sheets, pocket1: { ...GEOMETRY.sheets.pocket1, cornerRadius: 0 } },
    }
    const flags = dfmFlags(TIMES, geometry, [rule])
    expect(flags.find((flag) => flag.key === 'Pocket1')?.hits[0]).toMatchObject({ value: 0 })
    // Hole1 reaches a 3 mm tool, but the sheet gives it no corner radius: nothing to measure.
    expect(flags.some((flag) => flag.key === 'Hole1')).toBe(false)
  })

  it('measures a milled feature’s L/D as the package does: over its pinch, else its corner', () => {
    const rule = ref(makeRule('feature', 'any', 'ld', 'mm', { value: 1 }))
    const pocketLd = (pocket: Record<string, unknown>) => {
      const { maxTool: _, sharpCorners: __, ...rest } = GEOMETRY.sheets.pocket1!
      const geometry: FeatureGeometry = {
        ...GEOMETRY,
        sheets: { ...GEOMETRY.sheets, pocket1: { ...rest, ...pocket } },
      }
      return dfmFlags(TIMES, geometry, [rule]).find((flag) => flag.key === 'Pocket1')?.hits[0]
    }
    // 10 mm below the top of the part.
    expect(pocketLd({ pinchDiameter: 4, cornerRadius: 1 })).toMatchObject({
      value: 2.5,
      drilling: false,
    })
    expect(pocketLd({ cornerRadius: 1 })).toMatchObject({ value: 5 })
    // A sharp corner has no clearance to measure against; the widest tool is no longer read.
    expect(
      pocketLd({ cornerRadius: 0, sharpCorners: [{ x: 0, y: 0 }], maxTool: 4 }),
    ).toBeUndefined()
  })

  it('reads a flat-bottomed hole as milled, not drilled', () => {
    const rule = ref(makeRule('feature', 'hole', 'ld', 'mm', { value: 1 }))
    const geometry: FeatureGeometry = {
      ...GEOMETRY,
      sheets: { ...GEOMETRY.sheets, hole1: { ...GEOMETRY.sheets.hole1, tipAngle: 180 } },
    }
    const hole = dfmFlags(TIMES, geometry, [rule]).find((flag) => flag.key === 'Hole1')
    expect(hole?.hits[0]).toMatchObject({ value: 10, drilling: false })
  })

  it('reads a sharp inside corner, not a feature no tool fits', () => {
    const rule = ref(makeRule('feature', 'any', 'sharpCorner', 'mm', { color: 'red' }))
    const { sharpCorners: _, ...rest } = GEOMETRY.sheets.pocket1!
    const geometry: FeatureGeometry = {
      ...GEOMETRY,
      sheets: { ...GEOMETRY.sheets, pocket1: { ...rest, noToolFits: true } },
    }
    expect(dfmFlags(TIMES, geometry, [rule]).some((flag) => flag.key === 'Pocket1')).toBe(false)
  })

  it('checks tools by family and passes by the intent the API sends', () => {
    const tool = ref(makeRule('tool', 'flatEndmill', 'ld', 'mm', { value: 6 }))
    const pass = ref(makeRule('operation', 'roughing', 'cutTime', 'mm', { value: 600 }))
    const flags = dfmFlags(TIMES, GEOMETRY, [tool, pass])
    expect(flags.find((flag) => flag.key === 'tool:Endmill 6mm')?.hits[0]!.value).toBe(8)
    expect(flags.find((flag) => flag.key === 'op:rough')).toMatchObject({
      actionId: 'rough',
      label: 'Setup 2 · Op 1 — Rough',
    })
  })

  it('without datasheets still checks cutting time, shared among a pass’s features', () => {
    const rule = ref(makeRule('feature', 'any', 'cutTime', 'mm', { value: 300 }))
    const flags = dfmFlags(TIMES, null, [rule])
    // Hole1: the drill's 120 s and half the finish's 600 s.
    expect(flags.find((flag) => flag.key === 'Hole1')?.hits[0]!.value).toBe(420)
  })

  it('lists each rule once: two sets’ copies of one rule are one line, unless time adjustments ask', () => {
    const rules = [
      ref(makeRule('feature', 'hole', 'ld', 'mm', { id: 'r', value: 5 }), 'a'),
      ref(makeRule('feature', 'hole', 'ld', 'mm', { id: 'r', value: 8 }), 'b'),
      ref(makeRule('feature', 'hole', 'ld', 'mm', { id: 'r', value: 8 }), 'c'),
    ]
    const hole = (everyRule: boolean) =>
      dfmFlags(TIMES, GEOMETRY, rules, { everyRule }).find((flag) => flag.key === 'Hole1')
    expect(hole(false)?.hits.map((hit) => hit.rule.setId)).toEqual(['a', 'b'])
    expect(hole(true)?.hits.map((hit) => hit.rule.setId)).toEqual(['a', 'b', 'c'])
  })

  it('B-2: a hole breaking both standard L/D rules lists both, higher rank first, then rule order', () => {
    // Hole1 is milled and a hole, L/D 10: the standard hole rule brought down to reach it.
    const [milled, hole] = STANDARD_RULES.filter((rule) => rule.metric === 'ld').map((rule) =>
      ref(rule.subject === 'hole' ? ({ ...rule, value: 10 } as DfmRule) : rule),
    )
    const flagged = (rules: Array<DfmRuleRef>) =>
      dfmFlags(TIMES, GEOMETRY, rules).find((flag) => flag.key === 'Hole1')
    const sameColor = flagged([milled!, hole!])
    expect(sameColor?.hits.map((hit) => hit.rule.subject)).toEqual(['milled', 'hole'])
    expect(sameColor?.color).toBe('yellow')
    const holeRed = flagged([milled!, { ...hole!, color: 'red' }])
    expect(holeRed?.hits.map((hit) => hit.rule.subject)).toEqual(['hole', 'milled'])
    expect(holeRed?.color).toBe('red')
    // Counted once against each rule.
    expect(ruleCounts(holeRed ? [holeRed] : []).map((each) => each.rule.subject)).toEqual([
      'hole',
      'milled',
    ])
  })

  it('flags a trimmed feature as itself, measured as the one it was cut from; one cut from none by no rule', () => {
    const rule = ref(makeRule('feature', 'hole', 'ld', 'mm', { id: 'deep', value: 8 }))
    const trimmed = (fromFeatureTag: string | null): PartEstimateResponse => ({
      ...TIMES,
      setups: [{ idx: 0, actions: [{ ...TIMES.setups[1]!.actions[0]!, featureTags: ['h1t'] }] }],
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
    const features = (times: PartEstimateResponse) =>
      dfmFlags(times, GEOMETRY, [rule]).filter((flag) => flag.target === 'feature')
    expect(features(trimmed('Hole1'))).toEqual([
      expect.objectContaining({
        key: 'h1t',
        tag: 'h1t',
        tags: ['h1t'],
        label: 'Through hole (custom)',
        hits: [expect.objectContaining({ value: 10 })],
      }),
    ])
    expect(features(trimmed(null))).toEqual([])
  })

  it('measures a trimmed feature whose type the trimming changed by its own type, with no datasheet', () => {
    const times = (featureType: string): PartEstimateResponse => ({
      ...TIMES,
      setups: [{ idx: 0, actions: [{ ...TIMES.setups[1]!.actions[0]!, featureTags: ['h1t'] }] }],
      trimmedFeatures: [
        {
          featureTag: 'H1T',
          featureType,
          machiningDirection: UP,
          regionIdxs: [7],
          fromFeatureTag: 'Hole1',
        },
      ],
    })
    const deep = ref(makeRule('feature', 'hole', 'ld', 'mm', { id: 'deep', value: 8 }))
    const walls = ref(makeRule('feature', 'wall', 'cutTime', 'mm', { id: 'walls', value: 1 }))
    const flagged = (featureType: string) =>
      dfmFlags(times(featureType), GEOMETRY, [deep, walls]).filter(
        (flag) => flag.target === 'feature',
      )
    // A wall cut from a hole: no hole rule reads it, and Hole1's bore is not its own.
    expect(flagged('wall')).toEqual([
      expect.objectContaining({
        key: 'h1t',
        label: 'Through hole (custom)',
        hits: [expect.objectContaining({ metric: 'cutTime', value: 120 })],
      }),
    ])
    // Kept a hole, it is measured by Hole1's sheet: deep, and no wall.
    expect(flagged('through_hole')).toEqual([
      expect.objectContaining({ key: 'h1t', hits: [expect.objectContaining({ value: 10 })] }),
    ])
  })

  it('keeps a trimmed feature cut from none in its pass, so its share of the time stays its own', () => {
    const rule = ref(makeRule('feature', 'any', 'cutTime', 'mm', { value: 1 }))
    const times: PartEstimateResponse = {
      ...TIMES,
      setups: [
        {
          idx: 0,
          actions: [{ ...TIMES.setups[1]!.actions[0]!, featureTags: ['Hole1', 'b1'] }],
        },
      ],
      trimmedFeatures: [
        {
          featureTag: 'b1',
          featureType: 'wall',
          machiningDirection: UP,
          regionIdxs: [7],
          fromFeatureTag: null,
        },
      ],
    }
    const flags = dfmFlags(times, GEOMETRY, [rule])
    // The drill's 120 s, shared with the trimmed feature: Hole1 gets half.
    expect(flags.find((flag) => flag.key === 'Hole1')?.hits[0]!.value).toBe(60)
    expect(flags.some((flag) => flag.key === 'b1')).toBe(false)
  })

  it('survives being stored as JSON, unmachined first', () => {
    const flags = dfmFlags(TIMES, GEOMETRY, [
      ref(makeRule('feature', 'any', 'sharpCorner', 'mm', { color: 'red' })),
    ])
    expect(JSON.parse(JSON.stringify(flags))).toEqual(flags)
  })
})

describe('rulesTagOf', () => {
  const trimmed = {
    featureTag: 'A1',
    featureType: 'wall',
    machiningDirection: UP,
    regionIdxs: [1],
    fromFeatureTag: 'Pocket1',
  }

  it('reads a trimmed tag as its origin where its type is the origin’s, whatever its case, and one with none as nothing', () => {
    const read = rulesTagOf(
      {
        trimmedFeatures: [
          { ...trimmed, featureTag: 'C1', featureType: 'closed_pocket' },
          { ...trimmed, featureTag: 'b1', fromFeatureTag: null },
        ],
      },
      GEOMETRY,
    )
    expect(read('c1')).toBe('Pocket1')
    expect(read('B1')).toBeNull()
    expect(read('Hole1')).toBe('Hole1')
  })

  it('reads a trimmed tag as itself where the trimming changed its type, or its origin is gone', () => {
    const read = rulesTagOf(
      { trimmedFeatures: [trimmed, { ...trimmed, featureTag: 'g1', fromFeatureTag: 'Gone1' }] },
      GEOMETRY,
    )
    // A wall cut from Pocket1, a closed pocket: measured as a wall, not by Pocket1's sheet.
    expect(read('A1')).toBe('A1')
    expect(read('g1')).toBe('g1')
  })

  it('reads a trimmed tag Toolpath measured as itself, by its own sheet, whatever it was cut from', () => {
    const read = rulesTagOf(
      {
        trimmedFeatures: [
          { ...trimmed, featureTag: 'C1', featureType: 'closed_pocket' },
          { ...trimmed, featureTag: 'B1', fromFeatureTag: null },
        ],
      },
      { ...GEOMETRY, sheets: { ...GEOMETRY.sheets, c1: { kind: 'Pocket' }, b1: { kind: 'Wall' } } },
    )
    expect(read('C1')).toBe('C1')
    expect(read('b1')).toBe('b1')
  })

  it('reads a tag the report lists as the report’s feature', () => {
    const read = rulesTagOf({ trimmedFeatures: [{ ...trimmed, featureTag: 'hole1' }] }, GEOMETRY)
    expect(read('Hole1')).toBe('Hole1')
  })

  it('lists a trimmed feature left unmachined as itself, whatever it was cut from', () => {
    const times: PartEstimateResponse = {
      ...TIMES,
      setups: [{ idx: 0, unmachined: ['a1', 'b1', 'Slot1'], actions: [] }],
      trimmedFeatures: [trimmed, { ...trimmed, featureTag: 'B1', fromFeatureTag: null }],
    }
    expect(unmachinedTags(times)).toEqual(['a1', 'b1', 'Slot1'])
    const flags = dfmFlags(times, GEOMETRY, [])
    expect(flags.find((flag) => flag.key === 'a1')).toMatchObject({
      unmachined: true,
      tags: ['a1'],
      label: 'Closed pocket (custom)',
    })
    expect(flags.find((flag) => flag.key === 'b1')).toMatchObject({
      unmachined: true,
      label: 'Wall (custom)',
      hits: [expect.objectContaining({ metric: 'unmachined' })],
    })
  })

  it('names a trimmed feature by its own type where the report lacks the one it was cut from', () => {
    const times: PartEstimateResponse = {
      ...TIMES,
      setups: [{ idx: 0, unmachined: ['a1'], actions: [] }],
      trimmedFeatures: [{ ...trimmed, fromFeatureTag: 'Gone1' }],
    }
    expect(dfmFlags(times, GEOMETRY, []).find((flag) => flag.key === 'a1')).toMatchObject({
      label: 'Wall (custom)',
    })
  })

  it('reads every tag as itself from a baseline cached before trimmed features', () => {
    expect(rulesTagOf({}, GEOMETRY)('a1')).toBe('a1')
    expect(rulesTagOf({ trimmedFeatures: null }, null)('a1')).toBe('a1')
  })
})

describe('a tool outside the tool libraries', () => {
  /** The drill made past the crib: its passes, and the features they cut, are flagged. */
  const OUTSIDE: PartEstimateResponse = {
    ...TIMES,
    tools: {
      ...TIMES.tools,
      drill: {
        ...TIMES.tools!.drill!,
        outsideCrib: { reasons: ['LengthOverDiameterTooHigh'] },
      },
    },
  }
  const CRIB = ref(OUTSIDE_CRIB_RULE)

  it('B-14: is flagged by its rule, red by default, on every feature it cuts, with why', () => {
    const flag = dfmFlags(OUTSIDE, GEOMETRY, [CRIB]).find((each) => each.key === 'tool:Drill 3mm')
    expect(flag).toMatchObject({ target: 'tool', color: 'red', tags: ['Hole1'] })
    expect(flag?.hits).toEqual([
      expect.objectContaining({ metric: 'outsideCrib', reasons: ['LengthOverDiameterTooHigh'] }),
    ])
    expect(flag?.unmachined).toBeUndefined()
  })

  it('B-14: takes any colour the shop picks', () => {
    const orange = ref({ ...OUTSIDE_CRIB_RULE, color: 'orange' })
    const flag = dfmFlags(OUTSIDE, GEOMETRY, [orange]).find((each) => each.key === 'tool:Drill 3mm')
    expect(flag?.color).toBe('orange')
  })

  it('B-15: is not flagged with its rule off, or with no such rule: nothing is built in', () => {
    const off = { ...CRIB, enabled: false }
    for (const rules of [[], rulesFor([{ id: 'set', rules: [off] }], null)]) {
      expect(dfmFlags(OUTSIDE, GEOMETRY, rules).some((each) => each.target === 'tool')).toBe(false)
    }
  })

  it('D-11: flags a tool once, even under two sets that both hold the rule', () => {
    const twice = [CRIB, ref(OUTSIDE_CRIB_RULE, 'other')]
    const flags = dfmFlags(OUTSIDE, GEOMETRY, twice).filter((each) => each.key === 'tool:Drill 3mm')
    expect(flags).toHaveLength(1)
    expect(flags[0]?.hits).toHaveLength(1)
  })

  it('does not flag a tool made from the crib', () => {
    expect(dfmFlags(TIMES, GEOMETRY, [CRIB]).some((each) => each.target === 'tool')).toBe(false)
  })

  it('names its features as the report spells them, however the plan spells them', () => {
    const shouting: PartEstimateResponse = {
      ...OUTSIDE,
      setups: OUTSIDE.setups.map((setup) => ({
        ...setup,
        actions: setup.actions.map((action) => ({
          ...action,
          featureTags: (action.featureTags ?? []).map((tag) => tag.toUpperCase()),
        })),
      })),
    }
    const flag = dfmFlags(shouting, GEOMETRY, [CRIB]).find((each) => each.key === 'tool:Drill 3mm')
    expect(flag?.tags).toEqual(['Hole1'])
  })

  it('counts under its colour, not as unmachined', () => {
    const dfm: PartDfm = {
      rulesKey: 'k',
      checkedAt: '',
      geometry: true,
      flags: dfmFlags(OUTSIDE, GEOMETRY, [CRIB]),
    }
    expect(dfmSummary(dfm, 'k')).toMatchObject({
      unmachined: 1,
      byColor: [{ color: 'red', count: 1 }],
    })
  })

  it('adjusts no time unless its rule has a time', () => {
    const timed = ref(
      makeRule('feature', 'hole', 'ld', 'mm', { value: 100, time: { kind: 'add', seconds: 60 } }),
    )
    expect(dfmTimeAdjustments(OUTSIDE, GEOMETRY, [timed, CRIB])).toEqual({})
  })

  it('says why in a few words, for a not-machined line', () => {
    expect(outsideLibraryShort(['LengthOverDiameterTooHigh', 'ToolTypeExcluded'])).toBe(
      'L/D over library · tool type not in library',
    )
    expect(outsideLibraryShort([])).toBe('no library tool fits')
  })
})

describe('sharpCornerFeatures', () => {
  it('names the features a sharp-corner rule flags, and no others', () => {
    const sharp = ref(makeRule('feature', 'any', 'sharpCorner', 'mm', { color: 'red' }))
    const deep = ref(makeRule('feature', 'hole', 'ld', 'mm', { id: 'deep', value: 8 }))
    expect(sharpCornerFeatures(dfmFlags(TIMES, GEOMETRY, [sharp, deep]))).toEqual(['Pocket1'])
  })

  it('says nothing of a part whose check read no datasheets', () => {
    const dfm: PartDfm = { rulesKey: 'k', checkedAt: 'now', geometry: false, flags: [] }
    expect(partSharpCorners(dfm)).toBeNull()
    expect(partSharpCorners(null)).toBeNull()
    expect(partSharpCorners({ ...dfm, geometry: true })).toEqual([])
  })

  it('names none where no sharp-corner rule is checked', () => {
    const deep = ref(makeRule('feature', 'hole', 'ld', 'mm', { id: 'deep', value: 8 }))
    expect(sharpCornerFeatures(dfmFlags(TIMES, GEOMETRY, [deep]))).toEqual([])
  })
})

describe('machinedLabel', () => {
  it('rounds down, and never says 100% while a face is left', () => {
    expect(machinedLabel(0.926, 3)).toBe('92% machined')
    expect(machinedLabel(0.9996, 1)).toBe('99% machined')
    expect(machinedLabel(1, 0)).toBe('100% machined')
  })

  it('says the rest as not machined, never 0% while a face is left', () => {
    expect(notMachinedLabel(0.926, 3)).toBe('8% not machined')
    expect(notMachinedLabel(0.9996, 1)).toBe('1% not machined')
  })
})

/** The built-in rule every part is held to: a feature nothing machines. */
const UNMACHINED: DfmRuleRef = {
  ...ref(makeRule('feature', 'any', 'sharpCorner', 'mm')),
  setId: 'builtin',
  id: 'unmachined',
  metric: 'unmachined',
  color: 'red',
}

/** A feature that breaks one rule, as `ruleCounts` reads it. */
const flag = (key: string, rule: DfmRuleRef, metric: string): DfmFlag => ({
  key,
  target: 'feature',
  label: key,
  tags: [key],
  color: rule.color,
  hits: [{ rule, metric, value: 1, over: 1 }],
})

describe('dfmSummary', () => {
  it('D-33: counts unmachined apart, the rest by colour worst first, and says when the rules moved on', () => {
    const dfm: PartDfm = {
      rulesKey: 'k',
      checkedAt: '',
      geometry: true,
      flags: dfmFlags(TIMES, GEOMETRY, [
        ref(makeRule('feature', 'any', 'sharpCorner', 'mm', { color: 'red' })),
        ref(makeRule('feature', 'hole', 'ld', 'mm', { value: 8 })),
      ]),
    }
    expect(dfmSummary(dfm, 'k')).toEqual({
      unmachined: 1,
      byColor: [
        { color: 'red', count: 1 },
        { color: 'yellow', count: 1 },
      ],
      stale: false,
      machined: null,
      unmachinedFaces: 0,
      // What each rule counts, and in what order, is `ruleCounts`'s, pinned below.
      rules: ruleCounts(dfm.flags),
    })
    const covered = { ...dfm, coverage: { faces: 4, total: 200, cut: 150, gaps: [2, 3] } }
    expect(dfmSummary(covered, 'k')).toMatchObject({ machined: 0.75, unmachinedFaces: 2 })
    expect(dfmSummary(dfm, 'other').stale).toBe(true)
    // D-31: flags kept from before the part's latest times read stale under the same rules.
    expect(dfmSummary({ ...dfm, timesChanged: true }, 'k').stale).toBe(true)
  })

  it('counts what breaks each rule, worst first: unmachined, then by colour', () => {
    const dfm: PartDfm = {
      rulesKey: 'k',
      checkedAt: '',
      geometry: true,
      flags: dfmFlags(TIMES, GEOMETRY, [
        ref(makeRule('feature', 'hole', 'ld', 'mm', { value: 8 })),
        ref(makeRule('feature', 'any', 'sharpCorner', 'mm', { color: 'red' })),
      ]),
    }
    expect(
      dfmSummary(dfm, 'k').rules.map(({ rule, count }) => [rule.metric, rule.color, count]),
    ).toEqual([
      ['unmachined', 'red', 1],
      ['sharpCorner', 'red', 1],
      ['ld', 'yellow', 1],
    ])
  })

  it('D-4: counts a rule once per feature it stands on, in the flags’ order within a colour', () => {
    const deep = ref(makeRule('feature', 'pocket', 'depth', 'mm'))
    const long = ref(makeRule('feature', 'hole', 'ld', 'mm'))
    expect(
      ruleCounts([flag('a', long, 'ld'), flag('b', deep, 'depth'), flag('c', deep, 'depth')]).map(
        ({ rule, count }) => [rule.metric, count],
      ),
    ).toEqual([
      ['ld', 1],
      ['depth', 2],
    ])
  })

  it('puts unmachined first, then by colour rank, whatever the counts and order given', () => {
    const corner = ref(makeRule('feature', 'any', 'sharpCorner', 'mm', { color: 'red' }))
    const long = ref(makeRule('feature', 'hole', 'ld', 'mm', { color: 'yellow' }))
    expect(
      ruleCounts([
        flag('a', long, 'ld'),
        flag('b', long, 'ld'),
        flag('c', long, 'ld'),
        flag('d', corner, 'sharpCorner'),
        flag('e', corner, 'sharpCorner'),
        flag('f', UNMACHINED, 'unmachined'),
      ]).map(({ rule, count }) => [rule.metric, rule.color, count]),
    ).toEqual([
      ['unmachined', 'red', 1],
      ['sharpCorner', 'red', 2],
      ['ld', 'yellow', 3],
    ])
  })
})

describe('dfmBadge', () => {
  const summary = (overrides: Partial<DfmSummary>): DfmSummary => ({
    unmachined: 0,
    byColor: [],
    stale: false,
    machined: null,
    unmachinedFaces: 0,
    rules: [],
    ...overrides,
  })
  const corner = ref(makeRule('feature', 'any', 'sharpCorner', 'mm', { color: 'red' }))
  const long = ref(makeRule('feature', 'hole', 'ld', 'mm', { value: 8 }))

  it('shows nothing for a part that breaks no rule, even one checked under old rules', () => {
    expect(dfmBadge(null, 'mm')).toBeNull()
    expect(dfmBadge(summary({ stale: true }), 'mm')).toBeNull()
  })

  it('D-9, D-29: counts not machined first, then a count per colour, and says rule words and counts', () => {
    const badge = dfmBadge(
      summary({
        unmachined: 2,
        byColor: [
          { color: 'red', count: 1 },
          { color: 'yellow', count: 3 },
        ],
        rules: [
          { rule: UNMACHINED, count: 2 },
          { rule: corner, count: 1 },
          { rule: long, count: 3 },
        ],
      }),
      'mm',
    )
    expect(badge).toEqual({
      unmachined: 2,
      colors: [
        { color: 'red', count: 1 },
        { color: 'yellow', count: 3 },
      ],
      stale: false,
      lines: [
        {
          key: 'builtin:unmachined|unmachined|feature',
          rule: 'Not machined',
          count: '2 features',
          total: 2,
          color: 'red',
          unmachined: true,
        },
        {
          key: `set:${corner.id}|sharpCorner|feature`,
          rule: 'Any feature with a sharp inside corner',
          count: '1 feature',
          total: 1,
          color: 'red',
        },
        {
          key: `set:${long.id}|ld|feature`,
          rule: 'Holes with L/D to top of part ≥ 8',
          count: '3 features',
          total: 3,
          color: 'yellow',
        },
      ],
      label:
        'Rules: 2 · Not machined; 1 · Any feature with a sharp inside corner; ' +
        '3 · Holes with L/D to top of part ≥ 8',
    })
    expect(badge?.label).not.toMatch(/critical|warning|red|yellow/i)
  })

  it('D-21: names a rule by its note where it has one', () => {
    const noted = { ...long, note: 'Needs the long drill' }
    const badge = dfmBadge(summary({ rules: [{ rule: noted, count: 2 }] }), 'mm')
    expect(badge?.label).toBe('Rules: 2 · Needs the long drill')
  })

  it('counts tools and operations as what they are, in the units the page shows', () => {
    const small = ref(makeRule('tool', 'any', 'diameter', 'mm', { value: 3.175 }))
    const slow = ref(makeRule('operation', 'any', 'cutTime', 'mm', { value: 600 }))
    const badge = dfmBadge(
      summary({
        stale: true,
        rules: [
          { rule: small, count: 1 },
          { rule: slow, count: 2 },
        ],
      }),
      'in',
    )
    expect(badge?.lines.map(({ rule, count }) => [rule, count])).toEqual([
      ['Any tool with diameter ≤ 0.125"', '1 tool'],
      ['Any operation with cutting time ≥ 10m', '2 operations'],
    ])
    expect(badge?.stale).toBe(true)
  })
})

describe('a tool’s flag', () => {
  it('carries what a machinist calls the tool', () => {
    const tool = ref(makeRule('tool', 'flatEndmill', 'ld', 'mm', { value: 6 }))
    const flag = dfmFlags(TIMES, GEOMETRY, [tool]).find((each) => each.key === 'tool:Endmill 6mm')
    expect(flag?.tool).toEqual({ kind: 'FlatEndmill', diameter: 6 })
  })
})

describe('withToolsOnFeatures', () => {
  const OUTSIDE: PartEstimateResponse = {
    ...TIMES,
    tools: {
      ...TIMES.tools,
      drill: { ...TIMES.tools!.drill!, outsideCrib: { reasons: [] } },
    },
  }
  const deep = ref(makeRule('feature', 'hole', 'ld', 'mm', { value: 8 }))
  const crib = ref(OUTSIDE_CRIB_RULE)

  it('folds a tool into the features it cuts when every one is flagged, taking the worse', () => {
    const folded = withToolsOnFeatures(dfmFlags(OUTSIDE, GEOMETRY, [deep, crib]))
    expect(folded.some((flag) => flag.key === 'tool:Drill 3mm')).toBe(false)
    const hole = folded.find((flag) => flag.key === 'Hole1')
    expect(hole?.color).toBe('red')
    expect(hole?.hits.map((hit) => hit.metric)).toEqual(['outsideCrib', 'ld'])
    expect(hole?.hits[0]?.fromTool?.key).toBe('tool:Drill 3mm')
    // Made red by its drill, the hole moves up past every yellow flag.
    const unmachined = folded.filter((flag) => flag.unmachined).length
    expect(folded[unmachined]?.key).toBe('Hole1')
  })

  it('leaves a tool that cuts anything unflagged its own flag', () => {
    const flags = dfmFlags(OUTSIDE, GEOMETRY, [crib])
    expect(withToolsOnFeatures(flags).map((flag) => flag.key)).toEqual(
      flags.map((flag) => flag.key),
    )
  })

  it('leaves a tool that cuts a flagged and an unflagged feature its own flag', () => {
    // The endmill cuts Hole1, which is flagged, and Pocket1, which is not.
    const reach = ref(makeRule('tool', 'flatEndmill', 'ld', 'mm', { value: 6 }))
    const folded = withToolsOnFeatures(dfmFlags(TIMES, GEOMETRY, [deep, reach]))
    expect(folded.some((flag) => flag.key === 'tool:Endmill 6mm')).toBe(true)
    expect(folded.find((flag) => flag.key === 'Hole1')?.hits.map((hit) => hit.metric)).toEqual([
      'ld',
    ])
  })

  it('counts a deep hole and the drill outside the libraries that cuts it once', () => {
    const dfm: PartDfm = {
      rulesKey: 'k',
      checkedAt: '',
      geometry: true,
      flags: dfmFlags(OUTSIDE, GEOMETRY, [deep, crib]),
    }
    const summary = dfmSummary(dfm, 'k')
    expect(summary.byColor).toEqual([{ color: 'red', count: 1 }])
    // The badge's lines still name the drill's own rule beside the hole's.
    expect(
      summary.rules.map(({ rule, count }) => `${rule.target}:${rule.metric}:${count}`),
    ).toEqual(expect.arrayContaining(['tool:outsideCrib:1', 'feature:ld:1']))
  })
})

describe('why a feature is not machined', () => {
  it('leads with the tool or the corner, else what the plan did', () => {
    const library = { hits: [{ metric: 'outsideCrib', rule: { target: 'tool' } }] } as Parameters<
      typeof reasonOf
    >[1]
    const corner = { hits: [{ metric: 'sharpCorner' }] } as Parameters<typeof reasonOf>[1]
    expect(reasonOf({ kind: 'planned', setup: 0 }, library)).toBe('library')
    expect(reasonOf({ kind: 'planned', setup: 0 }, corner)).toBe('sharpCorner')
    expect(reasonOf({ kind: 'leftOut', setup: null }, undefined)).toBe('leftOut')
  })

  it('keeps a feature roughed but not finished as that, whatever its flags say', () => {
    const corner = { hits: [{ metric: 'sharpCorner' }] } as Parameters<typeof reasonOf>[1]
    const library = { hits: [{ metric: 'outsideCrib', rule: { target: 'tool' } }] } as Parameters<
      typeof reasonOf
    >[1]
    expect(reasonOf({ kind: 'notFinished', setup: 0 }, corner)).toBe('notFinished')
    expect(reasonOf({ kind: 'notFinished', setup: 0 }, library)).toBe('notFinished')
    expect(reasonOf({ kind: 'noFeature' }, corner)).toBe('noFeature')
  })
})

describe('featureIs: a thread', () => {
  /** Sheets as the server reads them from the datasheets Toolpath sends. */
  const tapped = featureSheet({
    facts: {
      kind: 'Hole',
      diameter: 6.8,
      fullConeDeg: 118,
      threading: { spec: { side: 'Internal', basicDiameter: 8, threadPitch: 1.25 } },
    },
  })
  const stud = (threading?: unknown) =>
    featureSheet({
      facts: { kind: 'CircularWall', cd: {}, diameter: 10, standsOnAFloor: true, threading },
    })
  const threaded = stud({ spec: { side: 'External', basicDiameter: 10, threadPitch: 1.5 } })

  it('names a tapped hole a threaded hole and a thread, and a threaded stud a thread only', () => {
    expect(featureIs('threadedHole', 'threaded_blind_hole', tapped)).toBe(true)
    expect(featureIs('thread', 'threaded_blind_hole', tapped)).toBe(true)
    expect(featureIs('threadedHole', 'circular_wall', threaded)).toBe(false)
    expect(featureIs('thread', 'circular_wall', threaded)).toBe(true)
    expect(featureIs('thread', 'circular_wall', stud())).toBe(false)
  })
})

describe('featureIs: a drilled hole', () => {
  const hole = featureSheet({ facts: { kind: 'Hole', diameter: 6.8, fullConeDeg: 118 } })

  // A chamfer tool only breaks the edge: the hole stays drilled, not milled.
  it('B-11: is not milled once a chamfer tool finishes it; hole and drilled rules still read it', () => {
    expect(featureIs('milled', 'blind_hole', hole, new Set(['drill']))).toBe(false)
    expect(featureIs('milled', 'blind_hole', hole, new Set(['drill', 'chamfer']))).toBe(false)
    expect(featureIs('drilled', 'blind_hole', hole, new Set(['drill', 'chamfer']))).toBe(true)
    expect(featureIs('hole', 'blind_hole', hole, new Set(['drill', 'chamfer']))).toBe(true)
  })

  it('B-12: is milled and a hole once an end mill cuts it', () => {
    expect(featureIs('milled', 'blind_hole', hole, new Set(['drill', 'flatEndmill']))).toBe(true)
    expect(featureIs('hole', 'blind_hole', hole, new Set(['drill', 'flatEndmill']))).toBe(true)
  })

  it('B-13: with no pass, is read by its tip angle', () => {
    expect(featureIs('drilled', 'blind_hole', hole)).toBe(true)
    expect(featureIs('milled', 'blind_hole', hole)).toBe(false)
  })
})

describe('featureIs: a circular wall', () => {
  /** Its sheet as the server reads it from the datasheet Toolpath sends. */
  const sheetOf = (standsOnAFloor: boolean) =>
    featureSheet({
      facts: { kind: 'CircularWall', cd: {}, diameter: 8, standsOnAFloor },
    })

  it('is a wall where it does not stand on a floor, and not where it does', () => {
    expect(featureIs('wall', 'circular_wall', sheetOf(false))).toBe(true)
    // A stud or round boss: machined as a boss, as one was when it read as a `boss`.
    expect(featureIs('wall', 'circular_wall', sheetOf(true))).toBe(false)
    // With no datasheet to say, it is a wall, as its name reads.
    expect(featureIs('wall', 'circular_wall', undefined)).toBe(true)
    expect(featureIs('wall', 'wall', { kind: 'Wall' })).toBe(true)
  })

  // A guard on dfm's `featureSheet`, which leaves the cylinder's diameter off the sheet: there it
  // would read as a bore, and every stud as drilled.
  it('stays milled, its sheet carrying no bore', () => {
    for (const standing of [true, false]) {
      expect(featureIs('milled', 'circular_wall', sheetOf(standing))).toBe(true)
      expect(featureIs('drilled', 'circular_wall', sheetOf(standing))).toBe(false)
    }
  })
})

describe('flag order (D-4)', () => {
  it('B-1, B-2: a flag takes its highest-ranked rule’s colour, hits by rank then rule order', () => {
    const rules = [
      ref(makeRule('feature', 'hole', 'ld', 'mm', { id: 'yellow', value: 8, color: 'yellow' })),
      ref(makeRule('feature', 'hole', 'diameter', 'mm', { id: 'amber', value: 5, color: 'amber' })),
      ref(
        makeRule('feature', 'hole', 'depthBelowTop', 'mm', {
          id: 'orange',
          value: 20,
          color: 'orange',
        }),
      ),
      ref(
        makeRule('feature', 'hole', 'maxTool', 'mm', {
          id: 'amber2',
          op: 'lte',
          value: 5,
          color: 'amber',
        }),
      ),
    ]
    const hole = dfmFlags(TIMES, GEOMETRY, rules).find((flag) => flag.key === 'Hole1')
    expect(hole?.color).toBe('orange')
    expect(hole?.hits.map((hit) => hit.rule.id)).toEqual(['orange', 'amber', 'amber2', 'yellow'])
  })

  it('puts not machined first, then flags by colour, then by their rule’s order, not by how far past', () => {
    const rules = [
      ref(
        makeRule('tool', 'any', 'diameter', 'mm', {
          id: 'tool',
          op: 'lte',
          value: 3,
          color: 'brown',
        }),
      ),
      ref(
        makeRule('feature', 'pocket', 'depthBelowTop', 'mm', {
          id: 'first',
          value: 5,
          color: 'yellow',
        }),
      ),
      ref(makeRule('feature', 'hole', 'ld', 'mm', { id: 'second', value: 1, color: 'yellow' })),
    ]
    const flags = dfmFlags(TIMES, GEOMETRY, rules)
    expect(flags.map((flag) => [flag.key, flag.color])).toEqual([
      ['Slot1', 'red'],
      // Hole1 is planned first and ten times past its line, Pocket1 only twice: rule order decides.
      ['Pocket1', 'yellow'],
      ['Hole1', 'yellow'],
      ['tool:Drill 3mm', 'brown'],
    ])
  })
})

describe('comparisons through the package (B-10, D-26)', () => {
  const holeFlagged = (rule: DfmRuleRef) =>
    dfmFlags(TIMES, GEOMETRY, [rule]).some((flag) => flag.key === 'Hole1')
  // Hole1's L/D is 10, its bore 3 mm.
  it.each([
    ['gt', 10, false],
    ['gt', 9.9, true],
    ['lt', 10, false],
    ['lt', 10.1, true],
    ['ne', 10, false],
    ['ne', 8, true],
    ['eq', 10, true],
  ] as const)('L/D %s %d flags it: %s', (op, value, flagged) => {
    expect(holeFlagged(ref(makeRule('feature', 'hole', 'ld', 'mm', { op, value })))).toBe(flagged)
  })

  it('B-10: a range 4 ≤ L/D < 8 flags L/D 4 but not L/D 8', () => {
    const range = ref({
      ...makeRule('feature', 'hole', 'ld', 'mm'),
      op: 'between',
      min: 4,
      max: 8,
    })
    // Hole1 is 30 mm below the top of the part: a bore of 7.5 mm is L/D 4, of 3.75 mm L/D 8.
    const hitAt = (diameter: number, rule: DfmRuleRef = range) =>
      dfmFlags(
        TIMES,
        {
          ...GEOMETRY,
          sheets: {
            ...GEOMETRY.sheets,
            hole1: { ...GEOMETRY.sheets.hole1, diameter, maxTool: diameter },
          },
        },
        [rule],
      ).find((flag) => flag.key === 'Hole1')?.hits[0]
    expect(hitAt(7.5)).toMatchObject({ metric: 'ld', value: 4 })
    expect(hitAt(3.75)).toBeUndefined()
    // Measured as 8 all the same: it breaks L/D ≥ 8.
    expect(hitAt(3.75, ref(makeRule('feature', 'hole', 'ld', 'mm', { value: 8 })))).toMatchObject({
      value: 8,
    })
  })
})

describe('milled or drilled from the plan (D-8)', () => {
  /** Hole1 drilled, then chamfered: no end mill touches it. */
  const CHAMFERED: PartEstimateResponse = {
    ...TIMES,
    tools: {
      ...TIMES.tools,
      chamfer: {
        name: 'Chamfer 6mm',
        key: 'chamfer',
        kind: 'ChamferEndmill',
        diameter: 6,
        fluteLength: 5,
      },
    },
    setups: [
      {
        idx: 0,
        actions: [
          {
            actionId: 'drill',
            idx: 0,
            toolName: 'Drill 3mm',
            toolKey: 'drill',
            featureTags: ['Hole1'],
            machiningTime: 60,
          },
          {
            actionId: 'edge',
            idx: 1,
            toolName: 'Chamfer 6mm',
            toolKey: 'chamfer',
            featureTags: ['Hole1'],
            machiningTime: 30,
          },
        ],
      },
    ],
  }
  const deepMilled = ref(makeRule('feature', 'milled', 'ld', 'mm', { id: 'milled', value: 8 }))
  const deepHole = ref(makeRule('feature', 'hole', 'ld', 'mm', { id: 'hole', value: 8 }))
  const deepDrilled = ref(makeRule('feature', 'drilled', 'ld', 'mm', { id: 'drilled', value: 8 }))

  it('B-11: a drilled hole then chamfered breaks hole and drilled rules, not milled ones', () => {
    const hole = dfmFlags(CHAMFERED, GEOMETRY, [deepMilled, deepHole, deepDrilled]).find(
      (flag) => flag.key === 'Hole1',
    )
    expect(hole?.hits.map((hit) => hit.rule.id)).toEqual(['hole', 'drilled'])
  })

  it('B-12: a hole an end mill cuts breaks milled and hole rules both', () => {
    const hole = dfmFlags(TIMES, GEOMETRY, [deepMilled, deepHole]).find(
      (flag) => flag.key === 'Hole1',
    )
    expect(hole?.hits.map((hit) => hit.rule.id)).toEqual(['milled', 'hole'])
  })
})

describe('feature L/D (D-7)', () => {
  it('flags a feature by its own depth over its clearance', () => {
    // Pocket1 is 10 mm deep, its sharp corners leave no clearance: no reading. Hole1 is 30 over 3.
    const rule = ref(makeRule('feature', 'hole', 'featureLd', 'mm', { value: 9 }))
    const hole = dfmFlags(TIMES, GEOMETRY, [rule]).find((flag) => flag.key === 'Hole1')
    expect(hole?.hits[0]).toMatchObject({ metric: 'featureLd', value: 10, drilling: true })
  })
})

describe('tool and operation measures (B-24, B-25)', () => {
  const TOOL: SyntheticTool = {
    name: 'Bull 6mm',
    key: 'bull',
    kind: 'BullNoseEndmill',
    diameter: 6,
    fluteLength: 18,
    fluteCount: 4,
    stickout: 30,
    cornerRadius: 0.5,
    roundingRadius: 2,
    tipAngleDeg: 140,
    threadPitch: 1.25,
    undercutReach: 3,
    library: { name: 'Shop', version: 1 },
  }
  const PLAN: PartEstimateResponse = {
    partId: 'p',
    planId: 'plan',
    tools: { bull: TOOL },
    setups: [
      {
        idx: 0,
        direction: { x: 0, y: 0.7071, z: 0.7071 },
        actions: [
          {
            actionId: 'a1',
            idx: 0,
            intent: 'Rough3d',
            toolName: 'Bull 6mm',
            toolKey: 'bull',
            featureTags: ['Pocket1', 'Hole1'],
            machiningTime: 300,
            pathLength: 5000,
            cuttingLength: 4000,
            feedSpeed: { spindleSpeed: 10000, cuttingFeedRate: 2000, stepdown: 3, stepover: 1.5 },
          },
          {
            actionId: 'a2',
            idx: 1,
            intent: 'Finish',
            toolName: 'Bull 6mm',
            toolKey: 'bull',
            featureTags: [],
            machiningTime: 120,
          },
        ],
      },
    ],
  }
  const measured = (target: 'tool' | 'operation', subject: string, metric: string) => {
    const rule = ref(makeRule(target, subject, metric, 'mm', { op: 'gte', value: 0 }))
    return dfmFlags(PLAN, null, [rule])
      .filter((flag) => flag.target === target)
      .map((flag) => [flag.key, flag.hits[0]?.value])
  }

  it.each([
    ['diameter', 6],
    ['fluteLength', 18],
    ['fluteCount', 4],
    ['cornerRadius', 0.5],
    ['roundingRadius', 2],
    ['tipAngle', 140],
    ['threadPitch', 1.25],
    ['undercutReach', 3],
    ['ld', 5],
    ['stickout', 30],
    ['fromLibrary', 1],
    ['passes', 2],
    ['cutTime', 420],
  ])('reads a tool’s %s', (metric, value) => {
    expect(measured('tool', 'any', metric)).toEqual([['tool:Bull 6mm', value]])
  })

  it('reads nothing a tool’s plan does not say', () => {
    const { fluteCount: _fluteCount, stickout: _stickout, ...bareTool } = TOOL
    const bare: PartEstimateResponse = {
      ...PLAN,
      tools: { bull: bareTool },
    }
    for (const metric of ['fluteCount', 'stickout', 'ld']) {
      const rule = ref(makeRule('tool', 'any', metric, 'mm', { op: 'gte', value: 0 }))
      expect(dfmFlags(bare, null, [rule]).some((flag) => flag.target === 'tool')).toBe(false)
    }
  })

  it('matches End mills and Milling tools to the families they take in, and not others', () => {
    expect(measured('tool', 'endmill', 'diameter')).toHaveLength(1)
    expect(measured('tool', 'milling', 'diameter')).toHaveLength(1)
    expect(measured('tool', 'drill', 'diameter')).toHaveLength(0)
  })

  it.each([
    ['cutTime', 300],
    ['pathLength', 5000],
    ['cuttingLength', 4000],
    ['airLength', 1000],
    ['feedRate', 2000],
    ['spindleSpeed', 10000],
    ['stepdown', 3],
    ['stepover', 1.5],
    ['stepdownPercent', 50],
    ['stepoverPercent', 25],
    ['chipLoad', 0.05],
    ['featureCount', 2],
    ['tilted', 1],
  ])('reads an operation’s %s', (metric, value) => {
    const [first] = measured('operation', 'AdaptiveRough', metric)
    expect(first?.[0]).toBe('op:a1')
    expect(first?.[1]).toBeCloseTo(value)
  })

  it('reads surface speed in m/min', () => {
    const [first] = measured('operation', 'AdaptiveRough', 'surfaceSpeed')
    expect(first?.[1]).toBeCloseTo((Math.PI * 6 * 10000) / 1000)
  })

  it('reads nothing an operation’s plan does not say: no feeds, no features named', () => {
    for (const metric of ['feedRate', 'chipLoad', 'featureCount', 'pathLength']) {
      expect(measured('operation', 'any', metric).map(([key]) => key)).not.toContain('op:a2')
    }
  })

  it('B-25: reads a pass the plan once called Rough 3D as Adaptive rough, named in sentence case (D-24)', () => {
    const rule = ref(makeRule('operation', 'AdaptiveRough', 'cutTime', 'mm', { value: 60 }))
    const flags = dfmFlags(PLAN, null, [rule])
    expect(flags.map((flag) => flag.label)).toEqual(['Setup 1 · Op 1 — Rough3d'])
    const adaptive: PartEstimateResponse = {
      ...PLAN,
      setups: PLAN.setups.map((setup) => ({
        ...setup,
        actions: setup.actions.map((action) => ({ ...action, intent: 'AdaptiveRough' })),
      })),
    }
    expect(dfmFlags(adaptive, null, [rule]).map((flag) => flag.label)).toEqual([
      'Setup 1 · Op 1 — Adaptive rough',
      'Setup 1 · Op 2 — Adaptive rough',
    ])
  })
})

describe('toolFamilyOf', () => {
  it.each([
    ['FlatEndmill', 'flatEndmill'],
    ['FaceEndmill', 'faceMill'],
    ['BallEndmill', 'ballEndmill'],
    ['RadiusEndmill', 'bullNose'],
    ['DrillBit', 'drill'],
    ['FormingTap', 'tap'],
    ['ThreadMill', 'tap'],
    ['ChamferEndmill', 'chamfer'],
    ['KeyseatCutter', 'keyseat'],
    ['CornerRoundingMill', 'cornerRounding'],
  ])('%s is a %s', (kind, family) => {
    expect(toolFamilyOf(kind)).toBe(family)
  })

  it.each([
    ['DrillBit', 'drill'],
    ['FormingTap', 'tap'],
    ['Reamer', 'drill'],
    ['BoringDrill', 'drill'],
    ['Counterbore', 'flatEndmill'],
  ])('D-8: %s drills or not as the spec lists (%s)', (kind, family) => {
    expect(toolFamilyOf(kind)).toBe(family)
  })
})

describe('operationKinds', () => {
  it.each([
    ['WholePartRoughing', undefined, ['roughing']],
    ['Rough', undefined, ['roughing']],
    ['FinishFacing', undefined, ['facing', 'finishing']],
    ['Chamfer2d', undefined, ['chamfering', 'finishing']],
    ['Pocket', 'drill', ['drilling', 'finishing']],
    ['Hole', 'tap', ['threading', 'finishing']],
    ['Contour', undefined, ['finishing']],
  ])('%s (tool %s) is %j', (name, family, kinds) => {
    expect([...operationKinds(name, family)].sort()).toEqual([...kinds].sort())
  })
})
