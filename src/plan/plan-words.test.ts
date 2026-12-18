import type { DraftSetup, FeatureState, Refusal } from '@toolpath/plan'
import { describe, expect, it } from 'vitest'
import {
  PART_BODY_LOST,
  REGION_PLAN_REFUSALS,
  STOCK_BODY_MISFIT,
  STOCK_BODY_REFUSALS,
  STOCK_BODY_UNUSABLE,
} from '@toolpath/quoting/inputs'

import {
  checkText,
  COVERAGE_LABELS,
  joinText,
  plainClause,
  planRefusalClauses,
  refusalClauseText,
  refusalText,
  regionLabel,
  regionsWords,
  specClauseWords,
  stateText,
  type ShownCheck,
} from './plan-words'
import { tiltName } from './direction-name'

/* The Plan page's words for the kinds `@toolpath/plan` gives. */

const UP = { x: 0, y: 0, z: 1 }

describe('refusalText', () => {
  const onEnd = { id: 's1', name: 'On end' }
  const back = { id: 's2', name: 'Back face' }
  const side = { x: 1, y: 0, z: 0 }
  /** Every refusal, by kind: a kind the package adds fails to compile here until it is worded. */
  const said: { [K in Refusal['kind']]: [Extract<Refusal, { kind: K }>, string] } = {
    gone: [{ kind: 'gone' }, 'That setup or frame is no longer in the plan.'],
    tooManyGroups: [
      { kind: 'tooManyGroups', max: 16 },
      'A plan can change machine, tool crib or workholding at most 15 times. Give more setups in a row the same ones.',
    ],
    tooManySetups: [
      { kind: 'tooManySetups', max: 64 },
      'A plan holds at most 64 setups. Remove a setup first.',
    ],
    tooManyFusionLibraries: [
      { kind: 'tooManyFusionLibraries', max: 16 },
      'The setups’ tool cribs hold at most 16 Fusion libraries in all. Remove some first.',
    ],
    idTaken: [{ kind: 'idTaken' }, 'That id is taken: each setup needs an id of its own.'],
    notAnAction: [{ kind: 'notAnAction' }, 'That is not a plan action.'],
    noTool: [{ kind: 'noTool' }, 'No tool can cut that feature, so a pin machines nothing.'],
    needsSaved: [{ kind: 'needsSaved' }, 'This needs the plan as applied.'],
    notEmpty: [{ kind: 'notEmpty' }, 'Start from Toolpath’s plan while the plan holds no setups.'],
    notWholeMove: [{ kind: 'notWholeMove' }, 'A setup moves a whole number of places.'],
    directionTaken: [
      { kind: 'directionTaken', setup: onEnd },
      'On end already holds the part that way, on the same machine, tool crib and workholding. Use it, or change one setup’s workholding.',
    ],
    notByRegion: [
      { kind: 'notByRegion' },
      'Analyzed before regions could make features: analyze it again.',
    ],
    staleFeature: [{ kind: 'staleFeature' }, 'Made on an older analysis: re-create it.'],
    directionsJoined: [
      { kind: 'directionsJoined', setup: onEnd, other: back },
      'On end and Back face would hold the part the same way, one after the other on the same machine, tool crib and workholding. Change one’s direction or workholding first.',
    ],
    tooManyLibraries: [
      { kind: 'tooManyLibraries', max: 16 },
      'A tool crib holds at most 16 libraries. Remove some first.',
    ],
    tooManyFeatures: [
      { kind: 'tooManyFeatures', max: 5000 },
      'A setup holds at most 5000 features. Unpin some first.',
    ],
    machineLacksProcess: [
      { kind: 'machineLacksProcess', process: '3+2' },
      'That machine can’t run 3+2. Change this setup’s process type first.',
    ],
    processNotOnMachine: [
      { kind: 'processNotOnMachine', process: '3+2' },
      'This setup’s machine can’t run 3+2. Pick a process it runs, or change the setup’s machine.',
    ],
    beyondTilt: [{ kind: 'beyondTilt', setup: onEnd, direction: side }, 'On end can’t reach +X.'],
    tiltedFeatures: [
      { kind: 'tiltedFeatures', setup: onEnd },
      'On end has tilted features. Remove them first.',
    ],
    tiltOnVacuumTable: [
      { kind: 'tiltOnVacuumTable', setup: back },
      'Back face is on a vacuum table, which doesn’t tilt. Change its workholding first.',
    ],
  }

  it.each(Object.values(said))('words %o', (refusal, text) => {
    expect(refusalText(refusal)).toBe(text)
  })

  it('names the machine chosen', () => {
    expect(
      refusalText({ kind: 'machineLacksProcess', process: '3+2' }, { machine: 'DMU 50' }),
    ).toBe('DMU 50 can’t run 3+2. Change this setup’s process type first.')
  })

  describe('a feature’s direction its setup doesn’t reach', () => {
    const setupOf = (over: Partial<DraftSetup>): DraftSetup => ({
      id: 's1',
      name: 'On end',
      machineProfileId: 'dmu',
      toolCrib: [],
      workholding: 'syntheticVise',
      process: '3+2',
      direction: UP,
      features: [],
      ...over,
    })
    const tilted = { x: 0, y: 0.5, z: Math.sqrt(3) / 2 }
    const said = (setup: DraftSetup, direction = tilted) =>
      refusalText(
        { kind: 'beyondTilt', setup: onEnd, direction },
        { setups: [setup], maxTiltOf: () => 20 },
      )

    it('says a 3 axis setup is 3 axis', () => {
      expect(said(setupOf({ process: '3axis' }))).toBe(
        'On end is 3 axis. Make it 3+2, or use a setup held that way.',
      )
    })

    it('asks for a machine where a 3+2 setup has none', () => {
      expect(said(setupOf({ machineProfileId: '' }))).toBe('Choose a machine for On end first.')
    })

    it('names the direction once, from the setup, and its machine’s max tilt', () => {
      expect(said(setupOf({}))).toBe(
        'On end can’t reach 30° toward +Y: its machine tilts at most 20°.',
      )
      expect(said(setupOf({}), side)).toBe(
        'On end can’t reach 90° toward +X: its machine tilts at most 20°.',
      )
    })
  })
})

describe('joinText', () => {
  const up = { x: 0, y: 0, z: 1 }
  const side = { x: 1, y: 0, z: 0 }
  const front = { x: 0, y: 1, z: 0 }
  /** On end, 3+2 held +Z, stating `features`. */
  const onEnd = (features: DraftSetup['features']): DraftSetup => ({
    id: 's',
    name: 'On end',
    machineProfileId: 'dmu',
    toolCrib: [],
    workholding: 'syntheticVise',
    process: '3+2',
    direction: up,
    features,
  })
  const before = onEnd([{ tag: 'a' }, { tag: 'b', direction: side }])

  it('names the one frame a drop adds, or the run of them', () => {
    expect(joinText(before, onEnd([...before.features, { tag: 'c', direction: front }]))).toBe(
      'Add as Frame 3',
    )
    expect(
      joinText(
        before,
        onEnd([
          ...before.features,
          { tag: 'c', direction: front },
          { tag: 'd', direction: { x: -1, y: 0, z: 0 } },
        ]),
      ),
    ).toBe('Add as Frames 3–4')
  })

  it('names the one frame a drop adds to, else its setup', () => {
    expect(joinText(before, onEnd([...before.features, { tag: 'c', direction: side }]))).toBe(
      'Add to Frame 2',
    )
    expect(
      joinText(before, onEnd([...before.features, { tag: 'c' }, { tag: 'd', direction: side }])),
    ).toBe('Add to On end')
  })
})

describe('tiltName', () => {
  it('names a setup’s own direction plainly, and any other by its tilt from it', () => {
    expect(tiltName(UP, UP)).toBe('+Z')
    expect(tiltName({ x: 0, y: 1, z: 0 }, { x: 0.5, y: Math.sqrt(3) / 2, z: 0 })).toBe(
      '30° toward +X',
    )
    expect(tiltName(UP, { x: 0, y: -1, z: 0 })).toBe('90° toward −Y')
  })
})

describe('plainClause and specClauseWords', () => {
  const beyond =
    "is machined from direction [1, 0, 0], which is not one its setup, along [0, 0, 1], machines: beyond its machine's `maxTiltDeg`, or on a vacuum table, which does not tilt"

  it('says the Engine’s refusal of a feature its setup doesn’t reach without its field names', () => {
    const said = plainClause(`setup 0: feature 2 ${beyond}`)
    expect(said).toBe(
      'setup 0: feature 2 is cut from +X, which its setup doesn’t reach: beyond its machine’s max tilt, or on a vacuum table',
    )
    expect(said).not.toMatch(/maxTiltDeg|\[/)
  })

  it('names the setup and feature of such a clause by their rows', () => {
    const words = specClauseWords(
      { text: `setup 0: feature 2 ${beyond}`, setup: 0, feature: 2 },
      () => 'On end',
      'Pocket',
    )
    expect(words.text).toBe(
      'On end: Pocket is cut from +X, which its setup doesn’t reach: beyond its machine’s max tilt, or on a vacuum table',
    )
    expect(words.text).not.toMatch(/maxTiltDeg/)
  })

  it('says it as a clause of the Results banner too', () => {
    expect(refusalClauseText({ kind: 'clause', text: `Top ${beyond}` })).not.toMatch(/maxTiltDeg/)
  })
})

describe('refusalClauseText', () => {
  it.each([
    [
      { kind: 'staleRegions' } as const,
      'Toolpath was updated since this part was analyzed. Try again to analyze it again.',
    ],
    [
      { kind: 'unknownRegions' } as const,
      'Some ignored faces are not on this part’s current analysis. Clear them, then ignore them again.',
    ],
    [
      { kind: 'notOffered', text: 'Top: feature Pocket' } as const,
      'Top: feature Pocket could not be measured, so Toolpath cannot plan it — unpin it, or pin its faces as another feature',
    ],
    [
      { kind: 'clause', text: 'Top: the direction was already listed' } as const,
      'Top: the direction was already listed',
    ],
  ])('words %o', (clause, said) => {
    expect(refusalClauseText(clause)).toBe(said)
  })
})

describe('checkText', () => {
  const wall = { id: 's1', name: 'Wall' }
  const show = { kind: 'notMachined' } as const
  /**
   * Every check that found something, by kind, each way it is worded: a kind the package adds fails
   * to compile here until it is worded. One that passed is not said.
   */
  const said: {
    [K in ShownCheck['kind']]: Array<[Extract<ShownCheck, { kind: K }>, string]>
  } = {
    unknownFeature: [
      [
        { kind: 'unknownFeature', severity: 'blocking', setup: wall, tag: '2a' },
        'A feature pinned in Wall is not one of this part’s. Unpin it.',
      ],
    ],
    notAnalyzed: [
      [
        {
          kind: 'notAnalyzed',
          severity: 'blocking',
          setup: wall,
          direction: UP,
          analysis: 'undetected',
        },
        'Wall faces a direction Toolpath could not analyze. Open Wall and retry, or delete it.',
      ],
      [
        {
          kind: 'notAnalyzed',
          severity: 'warning',
          setup: wall,
          direction: UP,
          analysis: 'analyzing',
        },
        'Wall’s direction is still being analyzed. Its features arrive when it is done.',
      ],
      [
        {
          kind: 'notAnalyzed',
          severity: 'blocking',
          setup: wall,
          direction: UP,
          analysis: 'unanalyzed',
        },
        'Wall’s direction is not analyzed. Open Wall and analyze it.',
      ],
    ],
    otherWay: [
      [
        {
          kind: 'otherWay',
          severity: 'blocking',
          setup: wall,
          feature: { tag: '2a', label: 'Pocket 2' },
        },
        'Pocket 2 is pinned in Wall from another direction than it is read from. Pin it again, or unpin it.',
      ],
    ],
    kernelMoved: [
      [
        { kind: 'kernelMoved', severity: 'warning' },
        'Features pinned before Toolpath’s last update may be refused: pin them again.',
      ],
    ],
    changed: [[{ kind: 'changed', severity: 'info' }, 'Constraints changed since these results.']],
    notMachined: [
      [{ kind: 'notMachined', severity: 'warning', count: 1, show }, '1 feature nothing machines.'],
      [
        { kind: 'notMachined', severity: 'warning', count: 3, show },
        '3 features nothing machines.',
      ],
    ],
    notFinished: [
      [
        { kind: 'notFinished', severity: 'warning', count: 1, show },
        '1 feature not finished: Toolpath roughs it, but no pass finishes it.',
      ],
      [
        { kind: 'notFinished', severity: 'warning', count: 2, show },
        '2 features not finished: Toolpath roughs them, but no pass finishes them.',
      ],
    ],
    cannotCut: [
      [
        { kind: 'cannotCut', severity: 'warning', count: 1, show },
        '1 feature can’t be cut as planned.',
      ],
      [
        { kind: 'cannotCut', severity: 'warning', count: 2, show },
        '2 features can’t be cut as planned.',
      ],
    ],
    emptySetups: [
      [
        { kind: 'emptySetups', severity: 'warning', count: 1, show: { kind: 'setup', id: 's1' } },
        '1 setup has nothing in it.',
      ],
      [
        { kind: 'emptySetups', severity: 'warning', count: 3, show: { kind: 'setup', id: 's1' } },
        '3 setups have nothing in them.',
      ],
    ],
  }

  it.each(Object.values(said).flat())('words %o', (check, text) => {
    expect(checkText(check)).toBe(text)
  })
})

describe('stateText', () => {
  const f = (n: number) => ({ id: `f${n}`, name: `Frame ${n}` })
  const pocket = { tag: 'pocket', label: 'POCKET' }
  const text = (state: FeatureState) => stateText(state, 'f1')

  it('says where a feature is in the glossary’s words, from the open frame', () => {
    expect(text({ kind: 'open', places: [] })).toBe('Toolpath Decides')
    expect(text({ kind: 'done', places: [] })).toBe('Ignored')
    // Pinned in the open folder: it is not named.
    expect(text({ kind: 'assigned', places: [f(1)] })).toBe('Pinned')
    expect(text({ kind: 'assigned', places: [f(2)] })).toBe('Pinned in Frame 2')
  })

  it('says a feature inside another is part of it, and names the first of several frames', () => {
    expect(text({ kind: 'partOf', whole: pocket, places: [f(3)] })).toBe(
      'Part of POCKET in Frame 3',
    )
    expect(text({ kind: 'partOf', whole: pocket, places: [f(2), f(3)] })).toBe(
      'Part of POCKET in Frame 2 +1',
    )
    expect(text({ kind: 'partOf', whole: pocket, places: [f(2), f(3), f(4)] })).toBe(
      'Part of POCKET in Frame 2 +2',
    )
  })
})

describe('planRefusalClauses', () => {
  it('says a stock body’s refusal, and a part outside its stock body, as they are', () => {
    expect(planRefusalClauses(STOCK_BODY_MISFIT)).toEqual([
      { kind: 'clause', text: STOCK_BODY_MISFIT },
    ])
    expect(planRefusalClauses(STOCK_BODY_REFUSALS.unknown_body!)).toEqual([
      { kind: 'clause', text: STOCK_BODY_REFUSALS.unknown_body },
    ])
  })

  it.each(Object.entries(REGION_PLAN_REFUSALS))(
    'says the server’s refusal to state a plan by region (%s) as one clause',
    (_, words) => {
      expect(planRefusalClauses(words)).toEqual([{ kind: 'clause', text: words }])
    },
  )

  it('says a failure no run gets past, in its words, as one clause', () => {
    for (const words of [PART_BODY_LOST, STOCK_BODY_UNUSABLE]) {
      expect(planRefusalClauses(words)).toEqual([{ kind: 'clause', text: words }])
    }
  })

  it('reads any other failure as the plan package does', () => {
    expect(planRefusalClauses('unknown_regions: 4012')).toEqual([{ kind: 'unknownRegions' }])
    expect(planRefusalClauses('geometry: the part could not be read')).toBeNull()
    expect(planRefusalClauses(null)).toBeNull()
  })
})

describe('the coverage labels and notes', () => {
  it('names each coverage kind in the app’s words', () => {
    expect(COVERAGE_LABELS).toEqual({
      assigned: 'Pinned',
      atShape: 'At shape in stock',
      done: 'Ignored',
      open: 'Toolpath Decides',
      machined: 'Machined',
      notMachined: 'Not machined',
    })
  })

  it('names regions in order, one or many', () => {
    expect(regionLabel([7])).toBe('Region 7')
    expect(regionLabel([9, 2])).toBe('Regions 2, 9')
  })
})

describe('regionsWords', () => {
  it('names one region, and runs of consecutive ones joined', () => {
    expect(regionsWords([41])).toBe('region 41')
    expect(regionsWords([47, 41, 42, 43])).toBe('regions 41–43, 47')
    expect(regionsWords([2, 5])).toBe('regions 2, 5')
  })
})
