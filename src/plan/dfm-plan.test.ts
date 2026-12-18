import { describe, expect, it } from 'vitest'
import type { PlanSetupView } from '@toolpath/plan'
import { type DfmFlag, UNMACHINED_METRIC } from '../common/dfm-flags'
import { dfmPaint, featureHomes, notMachinedPaint, paintColor, splitDfmPaint } from './dfm-plan'

/** The viewer's colours of the palette ids these tests use. */
const RED = 0xb91c1c
const ORANGE = 0xea580c
const YELLOW = 0xfde047

/** A setup or frame listing `tags` from one direction — none, a 3+2 setup's — and its frames. */
const view = (
  id: string,
  name: string,
  parentId: string | null,
  directionIndex: number,
  tags: Array<string>,
  frames: Array<PlanSetupView> = [],
): PlanSetupView => ({
  id,
  name,
  process: '3axis',
  orientations:
    tags.length > 0
      ? [
          {
            id: `${id}-o`,
            direction: { x: 0, y: 0, z: 1 },
            directionIndex,
            features: tags.map((tag) => ({ tag, label: 'Hole' })),
          },
        ]
      : [],
  depth: parentId ? 1 : 0,
  setupId: parentId ?? id,
  parentId,
  isFrame: parentId !== null,
  frames,
})

/** A 3 axis setup `a` and a 3+2 setup `b` of two frames. */
const SETUPS = [
  view('a', 'A', null, 2, ['H1', 'H2']),
  {
    ...view(
      'b',
      'B',
      null,
      4,
      [],
      [view('b1', 'Frame 1', 'b', 4, ['H2', 'P1']), view('b2', 'Frame 2', 'b', 1, ['N1'])],
    ),
    process: '3+2' as const,
  },
]

const flag = (key: string, overrides: Partial<DfmFlag> = {}): DfmFlag => ({
  key,
  target: 'feature',
  label: 'Hole',
  tag: key,
  tags: [key],
  color: 'yellow',
  hits: [],
  ...overrides,
})

describe('featureHomes', () => {
  it('finds the first place a feature is assigned, and none for one assigned nowhere', () => {
    const homes = featureHomes(SETUPS)
    // With the tag as the plan spells it, which the report may spell otherwise.
    expect(homes.get('h2')).toEqual({ id: 'a', name: 'A', tag: 'H2' })
    expect(homes.get('p1')?.id).toBe('b1')
    expect(homes.has('x9')).toBe(false)
  })

  it('names a 3 axis setup by its name, and a 3+2 setup’s frame by its path', () => {
    const homes = featureHomes(SETUPS)
    expect(homes.get('h1')).toEqual({ id: 'a', name: 'A', tag: 'H1' })
    expect(homes.get('n1')).toEqual({ id: 'b2', name: 'B › Frame 2', tag: 'N1' })
  })
})

describe('dfmPaint', () => {
  const flags = [
    flag('S1', { unmachined: true, color: 'red' }),
    flag('P1', { color: 'red' }),
    flag('H1'),
  ]

  it('B-1: paints each flag in its rule’s colour, the worst painted last', () => {
    expect(dfmPaint(flags, null)).toEqual([
      { tag: 'H1', color: YELLOW, weight: 0.85 },
      { tag: 'P1', color: RED, weight: 0.85 },
    ])
  })

  it('B-2: paints a feature breaking rules of two colours in the higher rank', () => {
    const shared = [
      flag('A', { color: 'orange', tags: ['X'] }),
      flag('B', { color: 'amber', tags: ['X'] }),
    ]
    expect(dfmPaint(shared, null).at(-1)).toEqual({ tag: 'X', color: ORANGE, weight: 0.85 })
    expect(dfmPaint([...shared].reverse(), null).at(-1)).toEqual({
      tag: 'X',
      color: ORANGE,
      weight: 0.85,
    })
  })

  it('reads a palette id as the viewer’s colour', () => {
    expect(paintColor('red')).toBe(RED)
    expect(paintColor('brown')).toBe(0x854d0e)
  })

  it('B-3: leaves a feature that is only not machined to its faces, and paints one that breaks a rule too in the rule’s colour', () => {
    const hit = (metric: string, color: string) =>
      ({ metric, rule: { color } }) as unknown as DfmFlag['hits'][number]
    const uncut = hit(UNMACHINED_METRIC.key, 'red')
    const both = (key: string, color: string) =>
      flag(key, { unmachined: true, color: 'red', hits: [uncut, hit('ld', color)] })
    expect(dfmPaint([flag('S1', { unmachined: true, hits: [uncut] })], null)).toEqual([])
    expect(dfmPaint([both('W1', 'yellow')], null)).toEqual([
      { tag: 'W1', color: YELLOW, weight: 0.85 },
    ])
    expect(dfmPaint([both('C1', 'orange')], null)).toEqual([
      { tag: 'C1', color: ORANGE, weight: 0.85 },
    ])
    // First in the list as not machined, it still paints under a worse rule on the same feature.
    const worse = { ...flag('tool:t', { color: 'red' }), tags: ['W1'] }
    expect(dfmPaint([both('W1', 'yellow'), worse], null).at(-1)?.color).toBe(RED)
  })

  it('B-6: fades the rest while one is picked, and paints it last', () => {
    const painted = dfmPaint(flags, flags[2]!)
    expect(painted.at(-1)).toEqual({ tag: 'H1', color: YELLOW, weight: 0.85 })
    expect(painted.slice(0, -1).every((each) => each.weight === 0.25)).toBe(true)
  })

  it('paints a picked flag that is not among them, as a tool folded into its features', () => {
    const tool = {
      ...flag('tool:t', { color: 'red' }),
      target: 'tool' as const,
      tags: ['H1'],
    }
    const painted = dfmPaint(flags, tool)
    expect(painted).toHaveLength(3)
    expect(painted.at(-1)).toEqual({ tag: 'H1', color: RED, weight: 0.85 })
  })
})

describe('notMachinedPaint', () => {
  const face = (region: number, ...owners: Array<string>) => ({ region, area: 1, owners })
  const faces = [face(1, 'P1'), face(2, 'P1', 'F1'), face(3, 'S1'), face(4)]

  it('B-3: paints each face left in rank-1 red, in full', () => {
    expect(notMachinedPaint(faces, null)).toEqual(
      [1, 2, 3, 4].map((region) => ({ region, color: RED, weight: 0.85 })),
    )
  })

  it('fades all but the faces of a picked flag’s features, however the flag spells the tag', () => {
    const painted = notMachinedPaint(faces, flag('p1'))
    expect(painted.map((each) => each.weight)).toEqual([0.85, 0.85, 0.25, 0.25])
    expect(notMachinedPaint([face(1, 'p1')], flag('P1'))[0]?.weight).toBe(0.85)
  })
})

describe('splitDfmPaint', () => {
  // T1 is a trimmed feature the plan cuts, on faces 7 and 8, flagged red; H1 is the report's,
  // flagged yellow.
  const flags = [flag('T1', { color: 'red' }), flag('H1')]
  const isTrimmed = (tag: string) => tag.toLowerCase() === 't1'
  const regionsOf = (tag: string) => (isTrimmed(tag) ? [7, 8] : [1])
  const split = (picked: DfmFlag | null) =>
    splitDfmPaint(dfmPaint(flags, picked), isTrimmed, regionsOf)

  it('paints a trimmed feature’s flag on its own faces, in its colour, and the rest by tag', () => {
    expect(split(null)).toEqual({
      byTag: [{ tag: 'H1', color: YELLOW, weight: 0.85 }],
      byFace: [
        { region: 7, color: RED, weight: 0.85 },
        { region: 8, color: RED, weight: 0.85 },
      ],
    })
  })

  it('keeps a picked trimmed flag in full and fades it when another is picked', () => {
    expect(split(flags[0]!)).toEqual({
      byTag: [{ tag: 'H1', color: YELLOW, weight: 0.25 }],
      byFace: [
        { region: 7, color: RED, weight: 0.85 },
        { region: 8, color: RED, weight: 0.85 },
      ],
    })
    expect(split(flags[1]!).byFace).toEqual([
      { region: 7, color: RED, weight: 0.25 },
      { region: 8, color: RED, weight: 0.25 },
    ])
  })

  it('paints nothing by face with no trimmed feature flagged', () => {
    expect(splitDfmPaint(dfmPaint([flag('H1')], null), isTrimmed, regionsOf).byFace).toEqual([])
  })
})
