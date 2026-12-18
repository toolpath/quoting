import { describeRule, metricsForSubject, ruleWords } from '@toolpath/rules'
import { describe, expect, it } from 'vitest'
import {
  makeRule,
  parseDfmRules,
  partRules,
  rulesFor,
  sameRuleSetIds,
  STANDARD_RULE_SET,
  vocabularyFor,
} from './dfm-rule-sets'

describe('parseDfmRules', () => {
  it('keeps a well-formed rule, defaulting what it leaves out', () => {
    const [rule] = parseDfmRules([
      {
        id: 'a',
        target: 'feature',
        subject: 'hole',
        metric: 'ld',
        value: 8,
        materialIds: ['m1', 'm1'],
      },
    ]) as Array<ReturnType<typeof makeRule>>
    expect(rule).toEqual({
      id: 'a',
      enabled: true,
      target: 'feature',
      subject: 'hole',
      metric: 'ld',
      op: 'gte',
      value: 8,
      color: 'yellow',
      materialIds: ['m1'],
    })
  })

  it('reads an old severity sent without a colour as its rank (D-10)', () => {
    const read = parseDfmRules([
      { target: 'feature', subject: 'hole', metric: 'ld', value: 12, severity: 'critical' },
      { target: 'feature', subject: 'hole', metric: 'ld', value: 8, severity: 'warning' },
    ])
    expect(Array.isArray(read) && read.map((rule) => rule.color)).toEqual(['red', 'yellow'])
  })

  it.each([
    [{}, 'Rules must be a list.'],
    [
      [{ target: 'part', subject: 'any', metric: 'ld', value: 1 }],
      'Rule 1 must flag features, tools or operations.',
    ],
    [
      [{ target: 'tool', subject: 'hole', metric: 'ld', value: 1 }],
      'Rule 1 flags something this set does not know.',
    ],
    [
      [{ target: 'tool', subject: 'drill', metric: 'depthBelowTop', value: 1 }],
      'Rule 1 measures something this set does not know.',
    ],
    [
      [{ target: 'feature', subject: 'any', metric: 'ld', value: -1 }],
      'Rule 1 needs a value it can measure.',
    ],
    [
      [{ target: 'feature', subject: 'pocket', metric: 'diameter', value: 3 }],
      'Rule 1 measures diameter, which pockets do not have.',
    ],
    [
      [
        {
          target: 'feature',
          subject: 'any',
          metric: 'ld',
          value: 5,
          time: { kind: 'multiply', factor: 0 },
        },
      ],
      'Rule 1 needs a time factor above 0, up to 20.',
    ],
  ])('refuses %j', (raw, message) => {
    expect(parseDfmRules(raw)).toBe(message)
  })

  it('takes the standard rules as they are', () => {
    expect(parseDfmRules(STANDARD_RULE_SET.rules)).toEqual(STANDARD_RULE_SET.rules)
  })

  it('starts a shop with deep milled features, deep holes, sharp corners and tools outside the crib', () => {
    expect(
      STANDARD_RULE_SET.rules.map((rule) => [
        describeRule(rule, 'inch', vocabularyFor(rule.target)),
        rule.color,
      ]),
    ).toEqual([
      ['Milled features with L/D to top of part ≥ 8', 'yellow'],
      ['Holes with L/D to top of part ≥ 12', 'yellow'],
      ['Any feature with a sharp inside corner', 'red'],
      ['Any tool made outside the tool crib', 'red'],
    ])
  })

  it('takes every tool and operation measure, Milling tools and End mills, and every intent', () => {
    const read = parseDfmRules([
      { target: 'tool', subject: 'any', metric: 'outsideCrib', value: 0 },
      { target: 'tool', subject: 'endmill', metric: 'ld', value: 6 },
      { target: 'tool', subject: 'milling', metric: 'fluteCount', op: 'lte', value: 2 },
      { target: 'operation', subject: 'AdaptiveRough', metric: 'chipLoad', value: 0.1 },
      { target: 'operation', subject: 'any', metric: 'tilted', value: 0 },
    ])
    expect(Array.isArray(read) && read.map((rule) => `${rule.subject} ${rule.metric}`)).toEqual([
      'any outsideCrib',
      'endmill ld',
      'milling fluteCount',
      'AdaptiveRough chipLoad',
      'any tilted',
    ])
  })

  it('reads a Rough 3D operation rule saved before as Adaptive rough (B-25)', () => {
    const read = parseDfmRules([
      { target: 'operation', subject: 'Rough3d', metric: 'cutTime', value: 600 },
    ])
    expect(Array.isArray(read) && read[0]?.subject).toBe('AdaptiveRough')
  })

  it('offers feature L/D beside L/D to top of part (D-7)', () => {
    const keys = vocabularyFor('feature').metrics.map((metric) => metric.key)
    expect(keys).toContain('ld')
    expect(keys).toContain('featureLd')
  })

  it('keeps a note, and drops an empty one', () => {
    const read = parseDfmRules([
      {
        target: 'feature',
        subject: 'hole',
        metric: 'ld',
        value: 8,
        note: ' Needs the long drill ',
      },
      { target: 'feature', subject: 'hole', metric: 'ld', value: 9, note: '  ' },
    ])
    expect(Array.isArray(read) && read.map((rule) => rule.note)).toEqual([
      'Needs the long drill',
      undefined,
    ])
    expect(Array.isArray(read) && ruleWords(read[0]!, 'mm', vocabularyFor('feature'))).toBe(
      'Needs the long drill',
    )
  })

  it('refuses a measure or subject the checker does not take', () => {
    expect(
      parseDfmRules([{ target: 'feature', subject: 'any', metric: 'operations', value: 4 }]),
    ).toBe('Rule 1 measures something this set does not know.')
    expect(
      parseDfmRules([{ target: 'feature', subject: 'any', metric: 'pinchPoints', value: 4 }]),
    ).toBe('Rule 1 measures something this set does not know.')
  })

  it('gives a rule with a missing or repeated id a fresh one', () => {
    const rules = parseDfmRules([
      { id: 'x', target: 'feature', subject: 'any', metric: 'sharpCorner' },
      { id: 'x', target: 'feature', subject: 'any', metric: 'sharpCorner' },
    ])
    expect(Array.isArray(rules) && rules[0]!.id !== rules[1]!.id).toBe(true)
  })
})

describe('rulesFor', () => {
  const sets = [
    {
      id: 'a',
      rules: [
        makeRule('feature', 'any', 'ld', 'mm', { id: 'all' }),
        makeRule('feature', 'any', 'ld', 'mm', { id: 'alu', materialIds: ['alu'] }),
        makeRule('feature', 'any', 'ld', 'mm', { id: 'off', enabled: false }),
      ],
    },
    {
      id: 'b',
      rules: [makeRule('tool', 'any', 'diameter', 'mm', { id: 'steel', materialIds: ['steel'] })],
    },
  ]

  it('takes every enabled rule tagged with the material, or with none', () => {
    expect(rulesFor(sets, 'alu').map((rule) => rule.id)).toEqual(['all', 'alu'])
    expect(rulesFor(sets, 'steel').map((rule) => rule.id)).toEqual(['all', 'steel'])
  })

  it('names each rule by its set too', () => {
    expect(rulesFor(sets, 'steel').map((rule) => rule.setId)).toEqual(['a', 'b'])
  })

  it('checks a part with no material by the untagged rules only', () => {
    expect(rulesFor(sets, null).map((rule) => rule.id)).toEqual(['all'])
  })

  describe('partRules', () => {
    const WORKSPACE_SETS = [
      ...sets,
      { id: 'c', rules: [makeRule('feature', 'any', 'ld', 'mm', { id: 'c' })] },
    ]
    const ids = (dfmRuleSetIds: Array<string>, materialId = 'steel') =>
      partRules(WORKSPACE_SETS, { materialId, dfmRuleSetIds }).map((rule) => rule.id)

    it('takes every set where the part chose none', () => {
      expect(ids([])).toEqual(['all', 'steel', 'c'])
    })

    it('takes the part’s own sets over every set', () => {
      expect(ids(['a', 'c'])).toEqual(['all', 'c'])
    })

    it('passes over deleted sets, and takes every set where every chosen one is gone', () => {
      expect(ids(['gone', 'c'])).toEqual(['c'])
      expect(ids(['gone'])).toEqual(['all', 'steel', 'c'])
    })

    it('still filters the chosen sets by material', () => {
      expect(ids(['a'], 'alu')).toEqual(['all', 'alu'])
    })
  })

  it('compares choices of sets whatever their order', () => {
    expect(sameRuleSetIds(['a', 'b'], ['b', 'a'])).toBe(true)
    expect(sameRuleSetIds(['a'], ['a', 'b'])).toBe(false)
    expect(sameRuleSetIds([], [])).toBe(true)
  })
})

describe('metricsForSubject', () => {
  it('offers a bore to holes and drilled features, and corners to the rest', () => {
    const keys = (subject: string) =>
      metricsForSubject(subject, vocabularyFor('feature')).map((each) => each.key)
    expect(keys('drilled')).toContain('diameter')
    expect(keys('milled')).toContain('cornerRadius')
    expect(keys('milled')).toContain('threadPitch')
  })

  it('offers a thread, a hole’s or a stud’s, what a hole is offered but its bore', () => {
    const keys = (subject: string) =>
      metricsForSubject(subject, vocabularyFor('feature')).map((each) => each.key)
    expect(keys('thread')).toContain('threadPitch')
    expect(keys('thread')).toContain('cornerRadius')
    expect(keys('thread')).toContain('maxTool')
  })
})
