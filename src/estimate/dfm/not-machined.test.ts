import { describe, expect, it } from 'vitest'
import {
  causesOf,
  groupNotMachined,
  notMachinedAdvice,
  notMachinedDetail,
  notMachinedReason,
  featureName,
} from './not-machined'

describe('featureName', () => {
  it('names a hole as the Kennametal Tool Finder does, with its depth', () => {
    const sheet = { diameter: 6.35, zMin: 0, zMax: 12.04 }
    expect(featureName('blind_hole', sheet, 'mm')).toBe('Blind hole Ø6.35 mm ↧12.04 mm')
    expect(featureName('through_hole', { diameter: 25.4, zMin: 0, zMax: 50.8 }, 'in')).toBe(
      'Through hole Ø1 in ↧2 in',
    )
    expect(
      featureName(
        'threaded_blind_hole',
        { ...sheet, threading: { basicDiameter: 6, threadPitch: 1 } },
        'mm',
      ),
    ).toBe('M6×1 tapped hole ↧12.04 mm')
  })

  it('names any other round feature by its width and depth, and anything else by its type', () => {
    expect(featureName('boss', { diameter: 6, zMin: 0, zMax: 4 }, 'mm')).toBe(
      'Boss ⌀6 mm, 4 mm deep',
    )
    expect(featureName('open_pocket', { zMin: 0, zMax: 4 }, 'mm')).toBe('Open pocket')
    expect(featureName('blind_hole', undefined, 'mm')).toBe('Blind hole')
  })
})

describe('why a feature is left: its reason and its own words', () => {
  const outOfPlay = (
    featureTag: string,
    cause: string,
    owed: Array<string>,
    rejections: Array<string>,
  ) => [
    {
      kind: 'OutOfPlay',
      area: 20,
      regionCount: 2,
      features: [{ featureTag, cause, owed, rejections }],
    },
  ]
  const leftOut = { kind: 'leftOut', setup: null } as const
  const flag = (metric: string, reasons?: Array<string>) => ({
    hits: [
      {
        // The crib's rule is about tools: one folded into the feature it cuts.
        rule: {
          setId: 's',
          id: 'r',
          target: metric === 'outsideCrib' ? 'tool' : 'feature',
          color: 'red',
        } as never,
        metric,
        value: 1,
        over: 1,
        ...(reasons ? { reasons } : {}),
      },
    ],
  })
  const said = (
    why: Parameters<typeof notMachinedReason>[0]['why'],
    causes: ReturnType<typeof causesOf> = [],
    of?: Parameters<typeof notMachinedReason>[0]['flag'],
  ) => {
    const reason = notMachinedReason({ why, flag: of, causes })
    return { reason, detail: notMachinedDetail({ reason, why, flag: of, causes }) }
  }

  it('reads Toolpath’s cause of the exact tag: the limit no tool met, not the passes', () => {
    const issues = outOfPlay('AB', 'ToolsRefused', ['Finish'], ['ClearanceAtSharpCorner'])
    expect(said(leftOut, causesOf('ab', issues))).toEqual({
      reason: 'library',
      detail: 'sharp corner too tight',
    })
    expect(
      said(leftOut, causesOf('ab', outOfPlay('ab', 'ToolsRefused', ['Rough', 'Finish'], []))),
    ).toEqual({ reason: 'library', detail: null })
    // A trimmed feature has a tag of its own: its origin's cause is not its.
    expect(causesOf('cd', issues)).toEqual([])
    expect(causesOf(null, issues)).toEqual([])
  })

  it.each([
    ['MeasurementFailed', 'unmeasured', null],
    ['Unmeasured', 'unmeasured', null],
    ['RefusesEveryTool', 'noRoom', null],
    ['Revoked', 'withPocket', null],
    ['FallbackNotNeeded', 'leftOut', 'only a fallback tool cuts it'],
    ['FutureCause', 'leftOut', 'Toolpath says “future cause”'],
  ])('groups %s by its own reason, with no tool cause guessed', (cause, reason, detail) => {
    expect(said(leftOut, causesOf('a', outOfPlay('a', cause, [], [])))).toEqual({ reason, detail })
  })

  it('leads with the cause only for a feature left out of every setup', () => {
    const causes = causesOf('a', outOfPlay('a', 'Revoked', [], []))
    // Toolpath gives no cause for one planned but not cut, or roughed and not finished.
    expect(said({ kind: 'notFinished', setup: 0 }, causes).reason).toBe('notFinished')
    expect(said({ kind: 'planned', setup: 0 }, causes).reason).toBe('planned')
  })

  it('else says what the flag holds of the tool or the corner, else what the plan did', () => {
    expect(said(leftOut, [], flag('outsideCrib', ['LengthOverDiameterTooHigh']))).toEqual({
      reason: 'library',
      detail: 'L/D over library',
    })
    expect(said({ kind: 'planned', setup: 0 }, [], flag('sharpCorner'))).toEqual({
      reason: 'sharpCorner',
      detail: null,
    })
    expect(said(leftOut)).toEqual({ reason: 'leftOut', detail: null })
    expect(said({ kind: 'noFeature' })).toEqual({ reason: 'noFeature', detail: null })
    expect(said(leftOut, causesOf('a', [{ kind: 'Incomplete', area: 1, regionCount: 1 }]))).toEqual(
      { reason: 'leftOut', detail: null },
    )
  })
})

describe('groupNotMachined', () => {
  const entry = (
    item: string,
    reason: Parameters<typeof groupNotMachined>[0][number]['reason'],
    advice: string,
    detail: string | null = null,
  ) => ({ item, reason, detail, advice })
  const alike = (a: string, b: string) => a.startsWith('h') && b.startsWith('h')

  it('groups by reason in the reasons’ order, a fix all share said once', () => {
    const groups = groupNotMachined(
      [
        entry('p1', 'leftOut', 'Pin it to Folder 1.'),
        entry('h1', 'library', 'Allow longer tools.'),
        entry('p2', 'leftOut', 'Pin it to Folder 2.'),
        entry('h2', 'library', 'Allow longer tools.'),
      ],
      alike,
    )
    expect(groups.map((group) => [group.reason, group.count])).toEqual([
      ['library', 2],
      ['leftOut', 2],
    ])
    const [tools, left] = groups
    expect(tools).toMatchObject({ advice: 'Allow longer tools.' })
    // Alike, with nothing of their own: one line.
    expect(tools!.lines).toEqual([{ items: ['h1', 'h2'], detail: null, advice: null }])
    // Fixed apart: the group says nothing over them, and each line its own fix.
    expect(left).toMatchObject({ advice: null })
    expect(left!.lines.map((line) => [line.items, line.advice])).toEqual([
      [['p1'], 'Pin it to Folder 1.'],
      [['p2'], 'Pin it to Folder 2.'],
    ])
  })

  it('keeps alike features apart where their own words or fixes differ', () => {
    const [tools] = groupNotMachined(
      [
        entry('h1', 'library', 'Allow longer tools.', 'L/D over library'),
        entry('h2', 'library', 'Allow longer tools.', 'sharp corner too tight'),
      ],
      alike,
    )
    expect(tools!.lines).toHaveLength(2)
    const [left] = groupNotMachined(
      [
        entry('h1', 'leftOut', 'Pin it to Folder 1.'),
        entry('h2', 'leftOut', 'Pin it to Folder 2.'),
      ],
      alike,
    )
    expect(left!.lines).toHaveLength(2)
  })
})

describe('notMachinedAdvice', () => {
  const base = {
    tag: 'a',
    flag: undefined,
    causes: [],
    directionName: 'Top',
    folderFacing: null,
    mayAddFolders: true,
  }
  const leftOut = { kind: 'leftOut', setup: null } as const
  const cause = (code: string, owed: Array<string> = [], rejections: Array<string> = []) => [
    { featureTag: 'a', cause: code, owed, rejections },
  ]

  it('says what to change for the tool the libraries could not make', () => {
    expect(
      notMachinedAdvice({
        ...base,
        why: leftOut,
        causes: cause('ToolsRefused', ['Finish'], ['ClearanceAtSharpCorner']),
      }),
    ).toMatch(/^Round its inside corners in the CAD model/)
    expect(
      notMachinedAdvice({
        ...base,
        why: leftOut,
        causes: cause('ToolsRefused', [], ['StickoutTooLong']),
      }),
    ).toMatch(/^Allow longer tools/)
  })

  it('says to ignore faces Toolpath could not measure, or no feature covers, that need no machining', () => {
    expect(notMachinedAdvice({ ...base, why: leftOut, causes: cause('Unmeasured') })).toMatch(
      /ignore its faces if they need no machining/,
    )
    expect(notMachinedAdvice({ ...base, tag: null, why: { kind: 'noFeature' } })).toMatch(
      /custom feature/,
    )
  })

  it('says where to machine a feature left out from: the folder facing it, or its direction', () => {
    expect(notMachinedAdvice({ ...base, why: leftOut, folderFacing: 'Folder 2' })).toBe(
      'Folder 2 faces its way: pin it there to plan it.',
    )
    expect(notMachinedAdvice({ ...base, why: leftOut, mayAddFolders: false })).toBe(
      'No frame faces Top, and Toolpath may only use your setups: add a setup facing Top, or turn on Toolpath may add setups.',
    )
    expect(notMachinedAdvice({ ...base, why: leftOut })).toBe(
      'Toolpath could machine it from Top but left it out: pin it there to plan it.',
    )
  })

  it('says roughed-not-finished and planned-not-cut apart, Toolpath giving no cause for either', () => {
    expect(notMachinedAdvice({ ...base, why: { kind: 'notFinished', setup: 0 } })).toMatch(
      /^Allow a smaller or longer finishing tool/,
    )
    expect(notMachinedAdvice({ ...base, why: { kind: 'planned', setup: 0 } })).toMatch(
      /^Try machining it from another direction/,
    )
  })
})
