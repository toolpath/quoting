import { describe, expect, it } from 'vitest'
import type { NotMachinedFeature } from '@toolpath/plan'
import {
  dfmBadge,
  type DfmFlag,
  type DfmHit,
  dfmSummary,
  type FoldedFlag,
  type FoldedHit,
} from '../../common/dfm-flags'
import { makeRule, OUTSIDE_CRIB_RULE } from '../../common/dfm-rule-sets'
import {
  explainHit,
  featureReasons,
  flagName,
  lineEntries,
  reachOf,
  reasonsUnder,
  rowReasons,
  ruleGroups,
  summarizeHits,
  type DfmEntry,
} from './dfm-explain'
import { notMachinedLines, withoutNotMachined } from './not-machined'

/** The standard set's rule about tools made outside the crib. */
const CRIB = { ...OUTSIDE_CRIB_RULE, setId: 's' }

const hit = (overrides: Partial<DfmHit> = {}): DfmHit => ({
  rule: { ...makeRule('feature', 'hole', 'ld', 'mm', { id: 'r', value: 8 }), setId: 's' },
  metric: 'ld',
  value: 10,
  over: 1.25,
  drilling: true,
  ...overrides,
})

describe('hit wording', () => {
  it('says a range hit with both its ends', () => {
    const range = { ...hit().rule, op: 'between' as const, min: 4, max: 8 }
    expect(explainHit(hit({ rule: range, value: 6 }), 'mm')).toBe(
      'L/D to top of part 6 in 4–8 (drilling)',
    )
  })

  it('says how far a strict one-sided hit reaches, as the inclusive one does', () => {
    const strict = (op: 'gt' | 'lt'): DfmHit['rule'] => ({ ...hit().rule, op, value: 8 })
    expect(reachOf(hit({ rule: strict('gt') }), 'mm')).toBe('up to 10')
    expect(reachOf(hit({ rule: strict('lt'), value: 2 }), 'mm')).toBe('down to 2')
  })
})

const FLAGS: Array<DfmFlag> = [
  {
    key: 'Slot1',
    target: 'feature',
    label: 'Slot',
    tag: 'Slot1',
    tags: ['Slot1'],
    color: 'red',
    unmachined: true,
    hits: [
      hit({
        rule: { ...makeRule('feature', 'any', 'sharpCorner', 'mm'), setId: 'builtin' },
        metric: 'unmachined',
      }),
    ],
  },
  {
    key: 'Hole1',
    target: 'feature',
    label: 'Through hole',
    tag: 'Hole1',
    tags: ['Hole1'],
    color: 'yellow',
    hits: [hit()],
  },
]

const LINES = [
  { sourceKey: 'setup:0', type: 'setup', name: 'Setup 1', metadata: { unmachined: ['Slot1'] } },
  { sourceKey: 'action:0:0', type: 'action', name: 'Drill', metadata: { featureTags: ['hole1'] } },
]

describe('lineReasons', () => {
  it('gives an operation the features it cuts, and a setup what it leaves', () => {
    const entries = lineEntries(LINES, FLAGS)
    const reasons = (key: string) => rowReasons(entries.get(key) ?? [], 'mm')
    expect(reasons('action:0:0')[0]!.text).toBe(
      'Through hole · L/D to top of part 10 ≥ 8 (drilling)',
    )
    expect(reasons('setup:0')[0]).toMatchObject({ unmachined: true, tags: ['Slot1'] })
  })
})

describe('a tool’s flag on an operation’s row', () => {
  it('is about the features that operation cuts with it, not every feature the tool cuts', () => {
    const tool: DfmFlag = {
      key: 'tool:T1',
      target: 'tool',
      label: 'T1',
      tags: ['Pocket1', 'Hole1', 'Slot1'],
      color: 'red',
      hits: [hit({ rule: CRIB, metric: 'outsideCrib' })],
    }
    const lines = [
      {
        sourceKey: 'action:0:0',
        type: 'action',
        name: 'Rough',
        metadata: { toolName: 'T1', featureTags: ['hole1'] },
      },
      { sourceKey: 'action:0:1', type: 'action', name: 'Finish', metadata: { toolName: 'T1' } },
    ]
    const entries = lineEntries(lines, [tool])
    expect(entries.get('action:0:0')?.[0]?.tags).toEqual(['Hole1'])
    // A row that names none of them keeps the tool's.
    expect(entries.get('action:0:1')?.[0]?.tags).toEqual(['Pocket1', 'Hole1', 'Slot1'])
  })
})

describe('rowReasons', () => {
  /** A tool past the part's libraries, as the server flags it. */
  const outside = (name: string): DfmFlag => ({
    key: `tool:${name}`,
    target: 'tool',
    label: name,
    tags: [],
    color: 'red',
    hits: [hit({ rule: CRIB, metric: 'outsideCrib', reasons: ['StickoutTooLong'] })],
  })
  const entries = (flags: Array<DfmFlag>): Array<DfmEntry> =>
    flags.flatMap((flag) =>
      flag.hits.map((hit) => ({
        hit,
        key: flag.key,
        about: flag.label,
        target: flag.target,
        tags: flag.tags,
      })),
    )

  it('counts a rule’s features and tools as the parts list’s badge does', () => {
    const flags = [outside('T1'), outside('T2'), ...FLAGS.slice(1), { ...FLAGS[1]!, key: 'Hole2' }]
    const reasons = rowReasons(entries(flags), 'mm')
    const badge = dfmBadge(
      dfmSummary({ rulesKey: 'k', checkedAt: '', geometry: true, flags }, 'k'),
      'mm',
    )
    expect(reasons.map((reason) => reason.text)).toEqual([
      '2 tools · not in your tool libraries',
      '2 holes · L/D to top of part ≥ 8 · up to 10',
    ])
    expect(badge?.lines.map((line) => line.count)).toEqual(['2 tools', '2 features'])
    expect(badge?.lines[1]?.rule).toBe('Holes with L/D to top of part ≥ 8')
  })
})

describe('notMachinedLines', () => {
  const feature = (
    tag: string,
    depth: number,
    overrides: Partial<NotMachinedFeature> = {},
  ): NotMachinedFeature => ({
    tag,
    type: 'blind_hole',
    regions: [tag.length],
    area: 2,
    why: { kind: 'leftOut', setup: null },
    hole: { diameter: 3, depth },
    direction: { x: 0, y: 0, z: 1 },
    ...overrides,
  })

  it('names a hole by the thread kept with it, and holes of two threads as two lines', () => {
    const m6 = { basicDiameter: 6, threadPitch: 1, leftHand: false }
    const threaded = (tag: string, thread?: typeof m6) =>
      feature(tag, 12, {
        type: 'threaded_blind_hole',
        hole: { diameter: 5, depth: 12, ...(thread ? { thread } : {}) },
      })
    const [section] = notMachinedLines(
      [
        threaded('t1', m6),
        threaded('t2', m6),
        threaded('t3', { ...m6, threadPitch: 0.75 }),
        // Kept before threads were: its size unknown.
        threaded('t4'),
      ],
      [],
      'mm',
    )
    expect(section!.lines.map((line) => [line.name, line.tags])).toEqual([
      ['M6×1 tapped hole ↧12 mm', ['t1', 't2']],
      ['M6×0.75 tapped hole ↧12 mm', ['t3']],
      ['Threaded blind hole Ø5 mm ↧12 mm', ['t4']],
    ])
  })

  it('groups by reason, reading identical holes left for one reason as one line', () => {
    const sections = notMachinedLines(
      [
        feature('h1', 10),
        feature('h22', 10.3),
        feature('h3', 12),
        feature('h4', 10, { why: { kind: 'planned', setup: 0 } }),
        { tag: null, regions: [9], area: 1, why: { kind: 'noFeature' } },
        feature('h5', 10, { why: { kind: 'notFinished', setup: 0 } }),
      ],
      [],
      'mm',
    )
    expect(
      sections.map((section) => [
        section.reason,
        section.count,
        section.lines.map((line) => [line.name, line.tags, line.area]),
      ]),
    ).toEqual([
      [
        'leftOut',
        3,
        [
          ['Blind hole Ø3 mm ↧10 mm', ['h1', 'h22'], 4],
          ['Blind hole Ø3 mm ↧12 mm', ['h3'], 2],
        ],
      ],
      ['planned', 1, [['Blind hole Ø3 mm ↧10 mm', ['h4'], 2]]],
      ['noFeature', 1, [['Face', [], 1]]],
      ['notFinished', 1, [['Blind hole Ø3 mm ↧10 mm', ['h5'], 2]]],
    ])
    // Its fix said once over the group, where every line is fixed alike.
    expect(sections[1]).toMatchObject({ advice: /^Toolpath planned it/ })
    expect(sections[1]!.lines[0]!.advice).toBeNull()
    expect(sections[2]!.lines[0]!.key).toBe('noFeature:face:9')
  })

  it('reads alike features of any kind as one line, from one direction only', () => {
    const pocket = (tag: string, z: number): NotMachinedFeature => ({
      tag,
      type: 'pocket',
      regions: [tag.length],
      area: 1,
      why: { kind: 'leftOut', setup: null },
      direction: { x: 0, y: 0, z },
    })
    const [left] = notMachinedLines([pocket('p1', 1), pocket('p22', 1), pocket('p3', -1)], [], 'mm')
    expect(left!.lines.map((line) => [line.name, line.tags])).toEqual([
      ['Pocket', ['p1', 'p22']],
      ['Pocket', ['p3']],
    ])
  })

  it('keeps a roughed feature under Not finished whatever its flags say, out of what nothing machines', () => {
    const sections = notMachinedLines(
      [feature('h1', 10, { why: { kind: 'notFinished', setup: 0 } })],
      [
        {
          key: 'h1',
          target: 'feature',
          label: 'Blind hole',
          tag: 'h1',
          tags: ['h1'],
          color: 'red',
          hits: [hit({ metric: 'sharpCorner' })],
        },
      ],
      'mm',
    )
    expect(sections.map((section) => section.reason)).toEqual(['notFinished'])
    expect(sections[0]!.advice).toMatch(/^Allow a smaller or longer finishing tool/)
  })

  it('names the limits no library tool met on the line, the fix over the group', () => {
    const [tools] = notMachinedLines(
      [feature('h1', 10)],
      [
        {
          key: 'h1',
          target: 'feature',
          label: 'Blind hole',
          tag: 'h1',
          tags: ['h1'],
          color: 'red',
          unmachined: true,
          hits: [
            hit({ rule: CRIB, metric: 'outsideCrib', reasons: ['LengthOverDiameterTooHigh'] }),
          ],
        },
      ],
      'mm',
    )
    expect(tools).toMatchObject({ reason: 'library', advice: /^Allow longer tools/ })
    expect(tools!.lines[0]!.detail).toBe('L/D over library')
  })
})

describe('withoutNotMachined', () => {
  it('leaves the table only the rules broken', () => {
    expect(withoutNotMachined(FLAGS).map((flag) => flag.key)).toEqual(['Hole1'])
  })
})

describe('reasonsUnder', () => {
  it('gathers a collapsed setup’s rows into one summary, each hit once', () => {
    const lines = [
      ...LINES,
      {
        sourceKey: 'action:0:1',
        type: 'action',
        name: 'Ream',
        metadata: { featureTags: ['Hole1'] },
      },
    ]
    const children = (key: string) =>
      key === 'setup:0' ? lines.filter((line) => line.type === 'action') : []
    const reasons = reasonsUnder('setup:0', children, lineEntries(lines, FLAGS), 'mm')
    // The slot nothing machines first, then the hole both passes cut, said once.
    expect(reasons.map((reason) => reason.text)).toEqual([
      'Slot · not machined · left out of time and price',
      'Through hole · L/D to top of part 10 ≥ 8 (drilling)',
    ])
  })
})

describe('summarizeHits', () => {
  const entry = (key: string, overrides: Partial<DfmEntry> = {}): DfmEntry => ({
    hit: hit(),
    key,
    about: key,
    target: 'feature',
    tags: [key],
    ...overrides,
  })

  it('says one rule many features break in a line, by the rule’s subject', () => {
    const holes = summarizeHits(
      [
        entry('h1', { hit: hit({ value: 9, over: 1.1 }) }),
        entry('h2', { hit: hit({ value: 15.7, over: 2 }) }),
      ],
      'mm',
    )
    expect(holes.map((reason) => reason.text)).toEqual([
      '2 holes · L/D to top of part ≥ 8 · up to 15.7',
    ])
    const milled = {
      ...makeRule('feature', 'milled', 'ld', 'mm', { id: 'm', value: 5 }),
      setId: 's',
    }
    const walls = summarizeHits(
      [entry('w1', { hit: hit({ rule: milled }) }), entry('w2', { hit: hit({ rule: milled }) })],
      'mm',
    )
    expect(walls[0]!.text).toBe('2 milled features · L/D to top of part ≥ 5 · up to 10')
  })

  it('says a length and its limit in one inch style, at the same precision', () => {
    const small = {
      ...makeRule('feature', 'hole', 'diameter', 'in', { id: 'd', value: 1.5875, op: 'lte' }),
      setId: 's',
    }
    const lines = summarizeHits(
      [
        entry('h1', { hit: hit({ rule: small, metric: 'diameter', value: 1.5875, over: 1 }) }),
        entry('h2', { hit: hit({ rule: small, metric: 'diameter', value: 0.79375, over: 2 }) }),
      ],
      'in',
    )
    expect(lines[0]!.text).toBe('2 holes · diameter ≤ 0.0625" · down to 0.0313"')
  })

  it('states no range for a rule asking for one value', () => {
    const pitch = {
      ...makeRule('feature', 'hole', 'threadPitch', 'mm', { id: 't', value: 1.25, op: 'eq' }),
      setId: 's',
    }
    const lines = summarizeHits(
      [
        entry('h1', { hit: hit({ rule: pitch, metric: 'threadPitch', value: 1.25, over: 1 }) }),
        entry('h2', { hit: hit({ rule: pitch, metric: 'threadPitch', value: 1.25, over: 1 }) }),
      ],
      'mm',
    )
    expect(lines[0]!.text).not.toMatch(/up to|down to/)
  })

  it('names a tool outside the libraries by its type and size, with the kernel’s reason', () => {
    const outside = hit({
      rule: CRIB,
      metric: 'outsideCrib',
      reasons: ['LengthOverDiameterTooHigh'],
    })
    const tool = {
      name: 'FlatSynth d2.38',
      key: 'k',
      kind: 'FlatEndmill',
      diameter: 2.38125,
      fluteLength: 9,
    }
    const [reason] = summarizeHits(
      [
        entry('tool:FlatSynth d2.38', {
          hit: outside,
          about: 'Tool FlatSynth d2.38',
          target: 'tool',
          tool,
        }),
      ],
      'in',
    )
    expect(reason!.text).toBe(
      'Flat endmill · Ø0.0938" · not in your tool libraries · L/D over library',
    )
  })
})

describe('reasonsUnder, by flag', () => {
  it('keeps two tools of one type and size apart', () => {
    const rule = {
      ...makeRule('tool', 'any', 'stickout', 'mm', { id: 't', value: 30 }),
      setId: 's',
    }
    const toolFlag = (name: string): DfmFlag => ({
      key: `tool:${name}`,
      target: 'tool',
      label: name,
      tags: [],
      color: 'yellow',
      hits: [hit({ rule, metric: 'stickout', value: 40 })],
      tool: { kind: 'FlatEndmill', diameter: 6 },
    })
    const lines = [
      { sourceKey: 'setup:0', type: 'setup', metadata: {} },
      { sourceKey: 'action:0:0', type: 'action', metadata: { toolName: 'a' } },
      { sourceKey: 'action:0:1', type: 'action', metadata: { toolName: 'b' } },
    ]
    const children = (key: string) => (key === 'setup:0' ? lines.slice(1) : [])
    const entries = lineEntries(lines, [toolFlag('a'), toolFlag('b')])
    const reasons = reasonsUnder('setup:0', children, entries, 'mm')
    expect(reasons.map((reason) => reason.text)).toEqual([
      '2 tools · stickout ≥ 30 mm · up to 40 mm',
    ])
  })
})

describe('ruleGroups', () => {
  const deep = hit({
    rule: { ...makeRule('feature', 'hole', 'depth', 'mm', { id: 'deep', value: 20 }), setId: 's' },
    metric: 'depth',
    value: 30,
    over: 1.5,
  })
  const feature = (key: string, hits: Array<FoldedHit>): FoldedFlag => ({
    key,
    target: 'feature',
    label: key,
    tag: key,
    tags: [key],
    color: 'yellow',
    hits,
  })

  it('puts each flag under every rule it breaks, worst rule first and furthest past it first', () => {
    const groups = ruleGroups([
      FLAGS[0]!,
      feature('HoleA', [hit({ over: 1.25 }), deep]),
      feature('HoleB', [hit({ value: 16, over: 2 })]),
    ])
    expect(groups.map((group) => group.rows.map((row) => row.flag.key))).toEqual([
      ['Slot1'],
      ['HoleB', 'HoleA'],
      ['HoleA'],
    ])
    expect(groups[1]!.key).toBe('s:r|ld|feature')
    expect(groups[2]!.rows[0]!.hit).toBe(deep)
    expect(groups[1]!.rows.find((row) => row.flag.key === 'HoleA')?.others).toEqual([deep])
  })

  const outside = hit({ rule: CRIB, metric: 'outsideCrib', over: 2 })
  const tool = (key: string, hits: Array<DfmHit>): DfmFlag => ({
    ...feature(key, hits),
    target: 'tool',
  })

  it('lists the tools under a rule about tools, each once, though they are folded into features', () => {
    const a = tool('tool:a', [outside])
    const b = tool('tool:b', [outside])
    const groups = ruleGroups([
      feature('Pocket1', [
        { ...outside, fromTool: a },
        { ...outside, fromTool: b },
      ]),
      feature('Pocket2', [{ ...outside, fromTool: a }]),
    ])
    expect(groups).toHaveLength(1)
    // As the parts list's badge counts it: two tools, not three features.
    expect(groups[0]!.rows.map((row) => row.flag.key)).toEqual(['tool:a', 'tool:b'])
    expect(groups[0]!.rows[0]!.hit).toBe(outside)
    expect(groups[0]!.rows[0]!.others).toEqual([])
  })

  it('names a folded tool’s rule among a feature’s other rules', () => {
    const drill = tool('tool:drill', [outside])
    const folded = { ...outside, fromTool: drill }
    const groups = ruleGroups([feature('HoleA', [folded, hit({ over: 1.25 })])])
    expect(groups.map((group) => group.rows.map((row) => row.flag.key))).toEqual([
      ['tool:drill'],
      ['HoleA'],
    ])
    expect(groups[1]!.rows[0]!.others).toEqual([folded])
  })

  it('D-4: lists rules of one colour in the flags’ order, a tool once however many features it cuts', () => {
    const toolRule = {
      ...makeRule('tool', 'any', 'stickout', 'mm', { id: 'stickout', value: 50 }),
      setId: 's',
    }
    const stickout = hit({ rule: toolRule, metric: 'stickout', value: 60, over: 1.2 })
    const endmill = tool('tool:e', [stickout])
    const groups = ruleGroups([
      ...['A', 'B', 'C'].map((key) => feature(key, [{ ...stickout, fromTool: endmill }])),
      feature('D', [hit({ over: 1.1 })]),
      feature('E', [hit({ over: 1.2 })]),
    ])
    // Both yellow: the endmill's rule, listed first, stays first, with one row for three features.
    expect(groups.map((group) => group.rows.length)).toEqual([1, 2])
  })
})

describe('flagName', () => {
  it('names a tool by its type and size, and anything else as before', () => {
    const tool: DfmFlag = {
      key: 'tool:FlatSynth d2.38',
      target: 'tool',
      label: 'FlatSynth d2.38',
      tags: [],
      color: 'red',
      hits: [],
      tool: { kind: 'FlatEndmill', diameter: 2.38125 },
    }
    expect(flagName(tool, 'in')).toBe('Flat endmill · Ø0.0938"')
    const { tool: _tool, ...unnamed } = tool
    expect(flagName(unnamed, 'in')).toBe('Tool FlatSynth d2.38')
    expect(flagName(FLAGS[1]!, 'mm')).toBe('Through hole')
  })
})

describe('featureReasons', () => {
  const STICK = {
    ...makeRule('tool', 'any', 'stickout', 'mm', { id: 'st', value: 30 }),
    setId: 's',
  }
  const toolFlag = (name: string, value: number, tags: Array<string>): DfmFlag => ({
    key: `tool:${name}`,
    target: 'tool',
    label: name,
    tags,
    color: 'yellow',
    hits: [hit({ rule: STICK, metric: 'stickout', value, over: value / 30 })],
    tool: { kind: 'FlatEndmill', diameter: name === 'a' ? 6 : 8 },
  })
  const slow = {
    ...makeRule('operation', 'any', 'cutTime', 'mm', { id: 'slow', value: 600, color: 'orange' }),
    setId: 's',
  }
  const pass: DfmFlag = {
    key: 'op:a1',
    target: 'operation',
    label: 'Setup 1 · Op 2 — Adaptive rough',
    tags: ['Pocket1'],
    color: 'orange',
    hits: [hit({ rule: slow, metric: 'cutTime', value: 900, over: 1.5 })],
    actionId: 'a1',
  }

  it('B-26, D-19: says a rule two tools break on a feature in one line, with how far', () => {
    const reasons = featureReasons(
      [toolFlag('a', 40, ['Pocket1']), toolFlag('b', 30.162, ['pocket1'])],
      'Pocket1',
      'mm',
    )
    expect(reasons).toEqual([{ color: 'yellow', text: '2 tools · stickout ≥ 30 mm · up to 40 mm' }])
  })

  it('B-26: names the one tool or operation that breaks a rule', () => {
    const reasons = featureReasons([toolFlag('a', 40, ['Pocket1'])], 'Pocket1', 'mm')
    expect(reasons.map((reason) => reason.text)).toEqual([
      'Flat endmill · Ø6 mm · stickout 40 mm ≥ 30 mm',
    ])
  })

  it('D-20: gives a feature with no flag of its own its tools’ and operations’ rules, worst first', () => {
    const reasons = featureReasons(
      [FLAGS[1]!, toolFlag('a', 40, ['Pocket1']), pass],
      'Pocket1',
      'mm',
    )
    expect(reasons.map((reason) => [reason.color, reason.text])).toEqual([
      ['orange', 'Setup 1 · Op 2 — Adaptive rough · cutting time 15m ≥ 10m'],
      ['yellow', 'Flat endmill · Ø6 mm · stickout 40 mm ≥ 30 mm'],
    ])
  })

  it('says a feature’s own rules first within a colour, and leaves not machined to its own line', () => {
    const own: DfmFlag = { ...FLAGS[1]!, unmachined: true, hits: [FLAGS[0]!.hits[0]!, hit()] }
    const reasons = featureReasons([own, toolFlag('a', 40, ['Hole1'])], 'hole1', 'mm')
    expect(reasons.map((reason) => reason.text)).toEqual([
      'L/D to top of part 10 ≥ 8 (drilling)',
      'Flat endmill · Ø6 mm · stickout 40 mm ≥ 30 mm',
    ])
  })
})

describe('notes (D-21)', () => {
  const noted = (note: string, overrides: Partial<DfmHit> = {}) =>
    hit({ ...overrides, rule: { ...(overrides.rule ?? hit().rule), note } })

  it('B-27: says the note in place of the rule’s words, the figure kept in brackets', () => {
    expect(explainHit(noted('Needs the long drill'), 'mm')).toBe(
      'Needs the long drill (L/D to top of part 10, drilling)',
    )
  })

  it('B-28: says a yes/no rule’s note alone', () => {
    const sharp = { ...makeRule('feature', 'any', 'sharpCorner', 'mm'), setId: 's' }
    expect(
      explainHit(noted('Ask for a radius', { rule: sharp, metric: 'sharpCorner' }), 'mm'),
    ).toBe('Ask for a radius')
    expect(
      explainHit(noted('Find a special tool', { rule: CRIB, metric: 'outsideCrib' }), 'mm'),
    ).toBe('Find a special tool')
  })

  it('B-27: says the note in place of the limit when a rule is summed up', () => {
    const entry = (key: string): DfmEntry => ({
      hit: noted('Needs the long drill'),
      key,
      about: key,
      target: 'feature',
      tags: [key],
    })
    expect(summarizeHits([entry('h1'), entry('h2')], 'mm')[0]!.text).toBe(
      '2 holes · Needs the long drill · up to 10',
    )
  })
})
