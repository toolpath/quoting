import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { PartDfm } from '../../src/common/dfm-flags'
import { makeRule, type DfmTimeRule } from '../../src/common/dfm-rule-sets'
import type { DfmTimeAdjustment } from '../../src/common/dfm-time'
import { getFeatureGeometry, getMeasuredDatasheets, UploadError } from './engine'
import type * as Engine from './engine'
import {
  DatasheetsUnread,
  dfmSummaries,
  measuredDatasheet,
  GEOMETRY_VERSION,
  isDfmStale,
  recheckChangedRules,
  storeDfm,
  withAdjustments,
} from './part-dfm'
import type * as RevisionHolds from './revision-holds'
import { log } from '../log'

const FETCHED = new Date('2026-10-01T00:00:00Z')

/** A pass that cuts a feature every rule here flags: any feature, cutting time at or above 0. */
const TIMES = {
  setups: [
    {
      idx: 0,
      actions: [{ actionId: 'a1', idx: 0, toolName: 'T', featureTags: ['F1'], machiningTime: 60 }],
    },
  ],
}

/** The estimate row as a check saves it: its times, with their adjustments, and its flags. */
type SavedEstimate = {
  baseline: { dfmAdjustments?: Record<string, DfmTimeAdjustment> }
  dfm: PartDfm
}

const mocks = vi.hoisted(() => ({
  readPartArtifact: vi.fn(),
  storePartArtifact: vi.fn(),
  done: vi.fn(() => [] as Array<number>),
  ruleSets: vi.fn(),
  /** The part's own rule sets. */
  partSets: vi.fn((): Array<string> => []),
  /** The shop's count for the part as the check starts: none, so its shape's 1. */
  countOverride: vi.fn((): number | null => null),
  /** The shop's count for the part read again under the revision's hold. */
  heldCountOverride: vi.fn((): number | null => null),
  estimates: vi.fn<() => Promise<Array<unknown>>>(),
  estimate: vi.fn<() => Promise<unknown>>(),
  revision: vi.fn<() => Promise<{ sentAt: Date | null }>>(),
  hold: vi.fn(),
  unsend: vi.fn(),
  save: vi.fn<(row: SavedEstimate) => Promise<void>>(),
  withdraw: vi.fn(),
}))

vi.mock('../data/db', () => ({
  getDb: async () => ({
    transaction: async (run: (manager: unknown) => unknown) =>
      run({
        findOneBy: async (entity: { name: string }) =>
          entity.name === 'QuoteRevision'
            ? mocks.revision()
            : entity.name === 'Part'
              ? partRow(mocks.heldCountOverride())
              : mocks.estimate(),
        // The part's assembly: one of it quoted.
        findOneByOrFail: async () => ({ id: 'a', quantity: 1 }),
        save: mocks.save,
        update: mocks.unsend,
      }),
  }),
}))
vi.mock('../data/entities/dfm-rule-set', () => ({ DfmRuleSet: { find: mocks.ruleSets } }))
/** The part's row, with the shop's count. */
const partRow = (countOverride: number | null) => ({
  id: 'p',
  revisionId: 'r',
  assemblyId: 'a',
  shapeCount: 1,
  stockBodiesTaken: 0,
  countOverride,
  unmarked: false,
  enginePartId: 'e',
  directionsVersion: 0,
  materialId: null,
  dfmRuleSetIds: mocks.partSets(),
})

vi.mock('../data/entities/part', () => ({
  Part: { name: 'Part', findOneBy: async () => partRow(mocks.countOverride()) },
}))
vi.mock('../data/entities/part-estimate', () => ({
  PartEstimate: { findOne: async () => mocks.estimate(), find: async () => mocks.estimates() },
}))
vi.mock('../data/entities/quote-revision', () => ({ QuoteRevision: { name: 'QuoteRevision' } }))
vi.mock('../data/entities/part-artifact', () => {
  // No copy of the part on another revision keeps its geometry.
  const query = {
    innerJoin: () => query,
    where: () => query,
    andWhere: () => query,
    getOne: async () => null,
  }
  return { PartArtifact: { createQueryBuilder: () => query } }
})
vi.mock('./engine', async (actual) => ({
  ...(await actual<typeof Engine>()),
  getFeatureGeometry: vi.fn(),
  getMeasuredDatasheets: vi.fn(),
}))
vi.mock('./part-artifacts', () => ({
  readPartArtifact: mocks.readPartArtifact,
  storePartArtifact: mocks.storePartArtifact,
  jsonBytes: (value: unknown) => new TextEncoder().encode(JSON.stringify(value)),
}))
vi.mock('../data/entities/part-plan-draft', () => ({
  PartPlanDraft: { findOne: async () => ({ doneRegions: mocks.done() }) },
}))
vi.mock('./workspace-records', () => ({ findWorkspacePart: vi.fn() }))
vi.mock('./assembly-approvals', () => ({ withdrawApproval: mocks.withdraw }))
// The real unsendForChange, on the mocked manager: a sent revision unsent is an update to it.
vi.mock('./revision-holds', async (importOriginal) => ({
  ...(await importOriginal<typeof RevisionHolds>()),
  holdRevision: mocks.hold,
}))

/** The workspace's rules: one that adds a minute to the pass, or none. */
const rules = (timed: boolean) => [
  {
    id: 'set',
    rules: [
      makeRule('feature', 'any', 'cutTime', 'mm', {
        id: 'slow',
        value: 0,
        ...(timed ? { time: { kind: 'add' as const, seconds: 60 } } : {}),
      }),
    ],
  },
]

/** One set whose rules, each flagging the pass, carry these time adjustments. */
const timed = (...times: Array<DfmTimeRule>) => [
  {
    id: 'set',
    rules: times.map((time, index) =>
      makeRule('feature', 'any', 'cutTime', 'mm', { id: `r${index}`, value: 0, time }),
    ),
  },
]

/** The estimate as stored: its times, adjusted or not. */
const stored = (adjusted: boolean, patches: Record<string, unknown> = {}) => ({
  baseline: adjusted
    ? { ...TIMES, dfmAdjustments: { a1: { addSeconds: 60, factor: 1, rules: [] } } }
    : TIMES,
  baselineFetchedAt: FETCHED,
  patches,
  userLines: [],
})

beforeEach(() => {
  vi.clearAllMocks()
  // Toolpath keeps no report of the part: checked without datasheets, as nothing refused.
  vi.mocked(getFeatureGeometry).mockResolvedValue(null)
  // Toolpath measured none of the plan's own features.
  vi.mocked(getMeasuredDatasheets).mockImplementation(async (_key, _part, tags) =>
    tags.map((featureTag) => ({ featureTag: featureTag.toLowerCase(), datasheet: null })),
  )
  mocks.hold.mockResolvedValue('open')
  mocks.revision.mockResolvedValue({ sentAt: null })
})

describe('storeDfm', () => {
  it('reprices a recheck that changes the time: approval taken back', async () => {
    mocks.ruleSets.mockResolvedValue(rules(true))
    mocks.estimate.mockResolvedValue(stored(false))
    expect(await storeDfm('o', 'k', 'p', { reason: 'recheck', unsend: false })).toBe(true)
    const [saved] = mocks.save.mock.calls[0]!
    expect(saved.baseline.dfmAdjustments?.a1).toMatchObject({ addSeconds: 60, factor: 1 })
    expect(saved.dfm.flags).toHaveLength(1)
    // Its assembly's approval taken back: one approved into Quote goes back to Estimate.
    expect(mocks.withdraw).toHaveBeenCalledWith(expect.anything(), 'a')
  })

  it('takes nothing back and asks nothing for a part counted 0: no part of what was approved', async () => {
    mocks.countOverride.mockReturnValueOnce(0)
    mocks.heldCountOverride.mockReturnValueOnce(0)
    mocks.ruleSets.mockResolvedValue(rules(true))
    mocks.estimate.mockResolvedValue(stored(false))
    mocks.revision.mockResolvedValue({ sentAt: FETCHED })
    expect(await storeDfm('o', 'k', 'p', { reason: 'recheck', unsend: false })).toBe(true)
    const [saved] = mocks.save.mock.calls[0]!
    expect(saved.baseline.dfmAdjustments?.a1).toMatchObject({ addSeconds: 60 })
    expect(mocks.withdraw).not.toHaveBeenCalled()
    expect(mocks.unsend).not.toHaveBeenCalled()
  })

  it('takes nothing back and asks nothing for a part counted 0 while it was checked', async () => {
    mocks.heldCountOverride.mockReturnValueOnce(0)
    mocks.ruleSets.mockResolvedValue(rules(true))
    mocks.estimate.mockResolvedValue(stored(false))
    mocks.revision.mockResolvedValue({ sentAt: FETCHED })
    expect(await storeDfm('o', 'k', 'p', { reason: 'recheck', unsend: false })).toBe(true)
    expect(mocks.save).toHaveBeenCalled()
    expect(mocks.withdraw).not.toHaveBeenCalled()
    expect(mocks.unsend).not.toHaveBeenCalled()
  })

  it('reprices a part counted again from 0 while it was checked: asked, then approval taken back', async () => {
    // Counted 0 as each check starts.
    mocks.countOverride.mockReturnValueOnce(0).mockReturnValueOnce(0)
    mocks.ruleSets.mockResolvedValue(rules(true))
    mocks.estimate.mockResolvedValue(stored(false))
    mocks.revision.mockResolvedValue({ sentAt: FETCHED })
    expect(await storeDfm('o', 'k', 'p', { reason: 'recheck', unsend: false })).toBe('would_unsend')
    expect(await storeDfm('o', 'k', 'p', { reason: 'recheck', unsend: true })).toBe(true)
    expect(mocks.withdraw).toHaveBeenCalledWith(expect.anything(), 'a')
  })

  it('asks before unsending a sent quote, and unsends when told to', async () => {
    mocks.ruleSets.mockResolvedValue(rules(true))
    mocks.estimate.mockResolvedValue(stored(false))
    mocks.revision.mockResolvedValue({ sentAt: FETCHED })
    expect(await storeDfm('o', 'k', 'p', { reason: 'recheck', unsend: false })).toBe('would_unsend')
    expect(mocks.save).not.toHaveBeenCalled()
    expect(await storeDfm('o', 'k', 'p', { reason: 'recheck', unsend: true })).toBe(true)
    expect(mocks.unsend).toHaveBeenCalledWith(
      expect.anything(),
      { id: 'r' },
      { sentAt: null, outcome: null, wonLines: null },
    )
  })

  it('keeps approval when the time does not change, and on a material change', async () => {
    mocks.ruleSets.mockResolvedValue(rules(true))
    mocks.estimate.mockResolvedValue(stored(true))
    await storeDfm('o', 'k', 'p', { reason: 'recheck', unsend: false })
    expect(mocks.withdraw).not.toHaveBeenCalled()
    mocks.ruleSets.mockResolvedValue(rules(false))
    await storeDfm('o', 'k', 'p', { reason: 'material' })
    const saved = mocks.save.mock.calls[1]![0]
    expect(mocks.withdraw).not.toHaveBeenCalled()
    expect(saved.baseline.dfmAdjustments).toBeUndefined()
  })

  it.each([
    ['a ×1 rule', [{ kind: 'multiply', factor: 1 }]],
    [
      'rules that cancel out',
      [
        { kind: 'add', seconds: 60 },
        { kind: 'add', seconds: -60 },
      ],
    ],
  ] as const)(
    'reprices nothing for %s: approval kept, a sent quote never asked',
    async (_, times) => {
      mocks.ruleSets.mockResolvedValue(timed(...times))
      mocks.estimate.mockResolvedValue(stored(false))
      mocks.revision.mockResolvedValue({ sentAt: FETCHED })

      expect(await storeDfm('o', 'k', 'p', { reason: 'recheck', unsend: false })).toBe(true)
      const [saved] = mocks.save.mock.calls[0]!
      expect(mocks.withdraw).not.toHaveBeenCalled()
      expect(saved.baseline.dfmAdjustments).toBeUndefined()
      expect(mocks.unsend).not.toHaveBeenCalled()
    },
  )

  it.each([
    ['the pass', { 'action:0:0': { durationSeconds: 300 } }],
    ['its setup', { 'setup:0': { durationSeconds: 300 } }],
  ])(
    'reprices nothing when a typed time over %s pins what the pass bills, though the rule changes',
    async (_, patches) => {
      mocks.ruleSets.mockResolvedValue(timed({ kind: 'add', seconds: 120 }))
      mocks.estimate.mockResolvedValue(stored(true, patches))
      mocks.revision.mockResolvedValue({ sentAt: FETCHED })

      expect(await storeDfm('o', 'k', 'p', { reason: 'recheck', unsend: false })).toBe(true)
      expect(mocks.unsend).not.toHaveBeenCalled()
      const [saved] = mocks.save.mock.calls[0]!
      expect(mocks.withdraw).not.toHaveBeenCalled()
      // The new adjustment is kept with the times, for when the typed time is cleared.
      expect(saved.baseline.dfmAdjustments?.a1).toMatchObject({ addSeconds: 120 })
    },
  )

  it('reprices a pass whose added time changes, the factor the same', async () => {
    mocks.ruleSets.mockResolvedValue(timed({ kind: 'add', seconds: 120 }))
    mocks.estimate.mockResolvedValue(stored(true))

    expect(await storeDfm('o', 'k', 'p', { reason: 'recheck', unsend: false })).toBe(true)
    expect(mocks.withdraw).toHaveBeenCalledWith(expect.anything(), 'a')
  })

  it('saves a sent quote’s recheck without asking when the price is the same', async () => {
    mocks.ruleSets.mockResolvedValue(rules(true))
    mocks.estimate.mockResolvedValue(stored(true))
    mocks.revision.mockResolvedValue({ sentAt: FETCHED })

    expect(await storeDfm('o', 'k', 'p', { reason: 'recheck', unsend: false })).toBe(true)
    expect(mocks.unsend).not.toHaveBeenCalled()
    expect(mocks.withdraw).not.toHaveBeenCalled()
  })

  it('never unsends or un-approves on a material change, though the price moves', async () => {
    mocks.ruleSets.mockResolvedValue(rules(true))
    mocks.estimate.mockResolvedValue(stored(false))
    mocks.revision.mockResolvedValue({ sentAt: FETCHED })

    expect(await storeDfm('o', 'k', 'p', { reason: 'material' })).toBe(true)
    expect(mocks.unsend).not.toHaveBeenCalled()
    const [saved] = mocks.save.mock.calls[0]!
    expect(mocks.withdraw).not.toHaveBeenCalled()
    expect(saved.baseline.dfmAdjustments?.a1).toMatchObject({ addSeconds: 60 })
  })

  it('stores nothing when new times landed while it checked, or the revision closed', async () => {
    mocks.ruleSets.mockResolvedValue(rules(true))
    mocks.estimate
      .mockResolvedValueOnce(stored(false))
      .mockResolvedValueOnce({ ...stored(false), baselineFetchedAt: new Date() })
    expect(await storeDfm('o', 'k', 'p', { reason: 'recheck', unsend: false })).toBe('moved')
    mocks.estimate.mockResolvedValue(stored(false))
    mocks.hold.mockResolvedValue('locked')
    expect(await storeDfm('o', 'k', 'p', { reason: 'recheck', unsend: false })).toBe('locked')
    expect(mocks.save).not.toHaveBeenCalled()
  })

  it('D-31: keeps the flags it has, still stale, where a recheck cannot read the datasheets', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const previous = { rulesKey: 'old', checkedAt: '', geometry: true, flags: [{ key: 'F1' }] }
    mocks.ruleSets.mockResolvedValue(rules(true))
    mocks.estimate.mockResolvedValue({ ...stored(false), dfm: previous })
    for (const refusal of [new UploadError('slow down', 429, 30), new Error('no answer')]) {
      vi.mocked(getFeatureGeometry).mockRejectedValueOnce(refusal)
      const thrown = await storeDfm('o', 'k', 'p', { reason: 'recheck', unsend: false }).catch(
        (error: unknown) => error,
      )
      expect(thrown).toBeInstanceOf(DatasheetsUnread)
      expect((thrown as DatasheetsUnread).reason).toBe(refusal)
    }
    // Rechecked for changed rules, it says so in the log and stores nothing either.
    vi.mocked(getFeatureGeometry).mockRejectedValueOnce(new Error('no answer'))
    await recheckChangedRules('o', 'k', 'p')
    expect(mocks.save).not.toHaveBeenCalled()
  })

  it('D-31: checks a part never checked without the datasheets, rather than leave it unchecked', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    mocks.ruleSets.mockResolvedValue(rules(true))
    mocks.estimate.mockResolvedValue({ ...stored(false), dfm: null })
    vi.mocked(getFeatureGeometry).mockRejectedValueOnce(new UploadError('slow down', 429, 30))
    expect(await storeDfm('o', 'k', 'p', { reason: 'recheck', unsend: false })).toBe(true)
    expect(mocks.save.mock.calls[0]?.[0].dfm).toMatchObject({ geometry: false })
  })

  it('checks a part whose stored times are an old payload with no setups, as times with none', async () => {
    mocks.ruleSets.mockResolvedValue(rules(true))
    const { setups: _setups, ...withoutSetups } = TIMES
    mocks.estimate.mockResolvedValue({ ...stored(false), baseline: withoutSetups })
    expect(await storeDfm('o', 'k', 'p', { reason: 'recheck', unsend: false })).toBe(true)
    expect(mocks.save.mock.calls[0]?.[0].dfm.flags).toEqual([])
  })

  it('says in the log where a recheck of changed rules found the times moved', async () => {
    const warn = vi.spyOn(log, 'warn').mockImplementation(() => undefined)
    mocks.ruleSets.mockResolvedValue(rules(true))
    mocks.estimate
      .mockResolvedValueOnce(stored(false))
      .mockResolvedValueOnce({ ...stored(false), baselineFetchedAt: new Date() })
    await recheckChangedRules('o', 'k', 'p')
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('moved'), { partId: 'p' })
    expect(mocks.save).not.toHaveBeenCalled()
    warn.mockRestore()
  })
})

describe('coverage', () => {
  /** The part's kept geometry: F1 (the pass's feature) covers faces 1 and 2; F2, face 3; face 4, none. */
  const geometry = {
    version: GEOMETRY_VERSION,
    features: [
      {
        tag: 'F1',
        featureType: 'pocket',
        machiningDirection: { x: 0, y: 0, z: 1 },
        regionIdxs: [1, 2],
      },
      { tag: 'F2', featureType: 'hole', machiningDirection: { x: 0, y: 0, z: 1 }, regionIdxs: [3] },
    ],
    sheets: {},
    regions: [1, 2, 3, 4].map((idx) => ({ idx, area: 10 * idx, shapeKind: 'Plane' })),
  }

  it('stores how much of the surface the plan machines, done faces counting as machined', async () => {
    mocks.ruleSets.mockResolvedValue([])
    mocks.estimate.mockResolvedValue(stored(false))
    mocks.readPartArtifact.mockResolvedValue({
      body: new TextEncoder().encode(JSON.stringify(geometry)).buffer,
    })
    mocks.done.mockReturnValue([4])

    await storeDfm('o', 'k', 'p', { reason: 'material' })

    expect(mocks.save.mock.calls[0]![0].dfm.coverage).toMatchObject({
      faces: 4,
      total: 100,
      cut: 70,
      gaps: [3],
    })
  })

  it.each([
    ['prepared as the report was: at shape, no gap', 'prep-1', { cut: 100, gaps: [] }],
    [
      'prepared otherwise: its indices aren’t the report’s, a gap',
      'prep-2',
      { cut: 70, gaps: [3] },
    ],
  ])('reads the faces a stock body leaves at shape from a plan %s', async (_, plan, covered) => {
    mocks.ruleSets.mockResolvedValue([])
    const body = { mode: 'body', bodyIndex: 1 }
    mocks.estimate.mockResolvedValue({
      ...stored(false),
      baseline: {
        ...TIMES,
        stock: { input: body, resolved: { shape: 'body', bodyIndex: 1, materialFreeRegions: [3] } },
        preparationId: plan,
      },
    })
    mocks.readPartArtifact.mockResolvedValue({
      body: new TextEncoder().encode(JSON.stringify({ ...geometry, preparationId: 'prep-1' }))
        .buffer,
    })
    mocks.done.mockReturnValue([4])

    await storeDfm('o', 'k', 'p', { reason: 'material' })

    expect(mocks.save.mock.calls[0]![0].dfm.coverage).toMatchObject({
      faces: 4,
      total: 100,
      ...covered,
    })
  })

  it('counts the faces of a trimmed feature a pass cuts as machined', async () => {
    mocks.ruleSets.mockResolvedValue([])
    mocks.estimate.mockResolvedValue({
      ...stored(false),
      baseline: {
        setups: [
          {
            idx: 0,
            actions: [
              {
                actionId: 'a1',
                idx: 0,
                toolName: 'T',
                featureTags: ['F1', 'f2t'],
                machiningTime: 60,
              },
            ],
          },
        ],
        trimmedFeatures: [
          {
            featureTag: 'F2T',
            featureType: 'hole',
            machiningDirection: { x: 0, y: 0, z: 1 },
            regionIdxs: [3],
            fromFeatureTag: 'F2',
          },
        ],
      },
    })
    mocks.readPartArtifact.mockResolvedValue({
      body: new TextEncoder().encode(JSON.stringify(geometry)).buffer,
    })
    mocks.done.mockReturnValue([4])

    await storeDfm('o', 'k', 'p', { reason: 'material' })

    const coverage = mocks.save.mock.calls[0]![0].dfm.coverage!
    expect(coverage).toMatchObject({ total: 100, cut: 100, gaps: [] })
    expect(coverage.notMachined).toEqual([])
  })

  it('lists what is not machined as plan mode does, and flags it, though no setup took it on', async () => {
    mocks.ruleSets.mockResolvedValue([])
    mocks.estimate.mockResolvedValue(stored(false))
    mocks.readPartArtifact.mockResolvedValue({
      body: new TextEncoder().encode(JSON.stringify(geometry)).buffer,
    })
    mocks.done.mockReturnValue([4])

    await storeDfm('o', 'k', 'p', { reason: 'material' })

    const { dfm } = mocks.save.mock.calls[0]![0]
    expect(dfm.coverage!.notMachined).toEqual([
      {
        tag: 'F2',
        type: 'hole',
        regions: [3],
        area: 30,
        why: { kind: 'leftOut', setup: null },
        direction: { x: 0, y: 0, z: 1 },
      },
    ])
    expect(dfm.coverage!.notFinished).toEqual([])
    expect(dfm.flags.find((flag: { tag?: string }) => flag.tag === 'F2')).toMatchObject({
      unmachined: true,
    })
  })

  it('reads the faces a trimmed feature of the plan owns as machined, as the Plan page does', async () => {
    // A pass cuts T, trimmed from F2: no report lists it, and it holds F2's face 3. Trimmed U,
    // which no pass cuts, holds face 4.
    const trimmed = (featureTag: string, regionIdxs: Array<number>) => ({
      featureTag,
      featureType: 'hole',
      machiningDirection: { x: 0, y: 0, z: 1 },
      regionIdxs,
      fromFeatureTag: 'F2',
    })
    mocks.ruleSets.mockResolvedValue([])
    mocks.estimate.mockResolvedValue({
      ...stored(false),
      baseline: {
        setups: [
          {
            idx: 0,
            actions: [
              { actionId: 'a1', idx: 0, toolName: 'T', featureTags: ['F1'], machiningTime: 60 },
              { actionId: 'a2', idx: 1, toolName: 'D', featureTags: ['T'], machiningTime: 30 },
            ],
          },
        ],
        trimmedFeatures: [trimmed('T', [3]), trimmed('U', [4])],
      },
    })
    mocks.readPartArtifact.mockResolvedValue({
      body: new TextEncoder().encode(JSON.stringify(geometry)).buffer,
    })
    mocks.done.mockReturnValue([])

    await storeDfm('o', 'k', 'p', { reason: 'material' })

    const coverage = mocks.save.mock.calls[0]![0].dfm.coverage!
    expect(coverage).toMatchObject({ faces: 4, total: 100, cut: 60, gaps: [4] })
    expect(coverage.notMachined).toEqual([
      expect.objectContaining({ tag: 'U', type: 'hole', regions: [4], area: 40 }),
    ])
  })
})

describe('a feature whose geometry is invalid', () => {
  const up = { x: 0, y: 0, z: 1 }
  const check = async (kept: Record<string, unknown>, baseline: unknown = TIMES) => {
    mocks.ruleSets.mockResolvedValue([])
    mocks.estimate.mockResolvedValue({ ...stored(false), baseline })
    mocks.readPartArtifact.mockResolvedValue({
      body: new TextEncoder().encode(JSON.stringify(kept)).buffer,
    })
    mocks.done.mockReturnValue([])
    await storeDfm('o', 'k', 'p', { reason: 'material' })
    return mocks.save.mock.calls[0]![0].dfm
  }
  /** F1, the pass's, cuts face 1. BAD, flagged invalid, holds faces 2 and 3; F2 shares face 3. */
  const geometry = {
    version: GEOMETRY_VERSION,
    features: [
      { tag: 'F1', featureType: 'pocket', machiningDirection: up, regionIdxs: [1] },
      { tag: 'BaD', featureType: 't_slot', machiningDirection: up, regionIdxs: [2, 3] },
      { tag: 'F2', featureType: 'hole', machiningDirection: up, regionIdxs: [3] },
    ],
    sheets: { bad: { invalidGeometry: true, unplannable: true } },
    regions: [1, 2, 3].map((idx) => ({ idx, area: 10 * idx, shapeKind: 'Plane' })),
  }

  it('is left out of the check: no flag, its faces bare or their other owner’s', async () => {
    const dfm = await check(geometry)
    expect(dfm.flags.map((flag: { key: string }) => flag.key)).not.toContain('BaD')
    expect(dfm.coverage!.notMachined!.map((each: { tag: string | null }) => each.tag)).toEqual([
      'F2',
      null,
    ])
    expect(dfm.coverage!.notMachined![1]).toMatchObject({
      regions: [2],
      area: 20,
      why: { kind: 'noFeature' },
    })
    // The surface is what it was: leaving the feature out cuts none of it.
    expect(dfm.coverage).toMatchObject({ faces: 3, total: 60, cut: 10, gaps: [3, 2] })
  })

  it('gets no flag where the faces weren’t read and the setups name it unmachined', async () => {
    const { regions: _regions, ...noFaces } = geometry
    const dfm = await check(noFaces, {
      ...TIMES,
      setups: [{ ...TIMES.setups[0], unmachined: ['BaD'] }],
    })
    expect(dfm.coverage).toBeUndefined()
    expect(dfm.flags.map((flag: { key: string }) => flag.key)).not.toContain('BaD')
  })

  it('leaves the part’s other features flagged', async () => {
    const dfm = await check(geometry)
    expect(dfm.flags.find((flag: { tag?: string }) => flag.tag === 'F2')).toMatchObject({
      unmachined: true,
    })
  })
})

describe('what is not machined', () => {
  it('lists features largest first, holes by bore and depth, bare faces last', async () => {
    mocks.ruleSets.mockResolvedValue([])
    mocks.estimate.mockResolvedValue({
      ...stored(false),
      baseline: {
        setups: [{ idx: 0, direction: { x: 0, y: 0, z: 1 }, unmachined: ['P1'], actions: [] }],
      },
    })
    mocks.readPartArtifact.mockResolvedValue({
      body: new TextEncoder().encode(
        JSON.stringify({
          version: GEOMETRY_VERSION,
          features: [
            {
              tag: 'H1',
              featureType: 'blind_hole',
              machiningDirection: { x: 0, y: 0, z: -1 },
              regionIdxs: [1],
            },
            {
              tag: 'P1',
              featureType: 'pocket',
              machiningDirection: { x: 0, y: 0, z: 1 },
              regionIdxs: [2],
            },
          ],
          sheets: {
            h1: {
              diameter: 3,
              zMin: 0,
              zMax: 5,
              threading: { basicDiameter: 4, threadPitch: 0.7 },
            },
          },
          regions: [1, 2, 3].map((idx) => ({ idx, area: idx, shapeKind: 'Plane' })),
        }),
      ).buffer,
    })
    mocks.done.mockReturnValue([])

    await storeDfm('o', 'k', 'p', { reason: 'material' })

    const notMachined = mocks.save.mock.calls[0]![0].dfm.coverage!.notMachined!
    expect(
      notMachined.map((each: { tag: string | null; why: unknown }) => [each.tag, each.why]),
    ).toEqual([
      ['P1', { kind: 'planned', setup: 0 }],
      ['H1', { kind: 'leftOut', setup: null }],
      [null, { kind: 'noFeature' }],
    ])
    // The thread the model draws, kept so every page names the hole by it.
    expect(notMachined[1]).toMatchObject({
      type: 'blind_hole',
      hole: {
        diameter: 3,
        depth: 5,
        thread: { basicDiameter: 4, threadPitch: 0.7, leftHand: false },
      },
    })
    expect(notMachined[2]).toEqual({
      tag: null,
      regions: [3],
      area: 3,
      why: { kind: 'noFeature' },
    })
  })
})

describe('a trimmed feature a setup left', () => {
  it('stores the faces of one a setup took on and left as planned there, not left out', async () => {
    mocks.ruleSets.mockResolvedValue([])
    mocks.estimate.mockResolvedValue({
      ...stored(false),
      baseline: {
        setups: [{ idx: 0, direction: { x: 0, y: 0, z: 1 }, unmachined: ['T1'], actions: [] }],
        trimmedFeatures: [
          {
            featureTag: 'T1',
            featureType: 'wall',
            machiningDirection: { x: 0, y: 0, z: 1 },
            regionIdxs: [1, 2],
            fromFeatureTag: 'P1',
          },
        ],
      },
    })
    mocks.readPartArtifact.mockResolvedValue({
      body: new TextEncoder().encode(
        JSON.stringify({
          version: GEOMETRY_VERSION,
          features: [
            {
              tag: 'P1',
              featureType: 'pocket',
              machiningDirection: { x: 0, y: 0, z: 1 },
              regionIdxs: [1, 2, 3],
            },
          ],
          sheets: {},
          regions: [1, 2, 3].map((idx) => ({ idx, area: idx, shapeKind: 'Plane' })),
        }),
      ).buffer,
    })
    // Face 3 ignored: what is left of the pocket is the wall Toolpath trimmed from it.
    mocks.done.mockReturnValue([3])

    await storeDfm('o', 'k', 'p', { reason: 'material' })

    // Gathered under the report's pocket, whose faces they are: Toolpath named the wall it trimmed.
    const notMachined = mocks.save.mock.calls[0]![0].dfm.coverage!.notMachined!
    expect(
      notMachined.find((each: { regions: Array<number> }) => each.regions.includes(2)),
    ).toMatchObject({
      tag: 'P1',
      why: { kind: 'planned', setup: 0 },
    })
  })
})

describe('not finished (DM-7)', () => {
  it('lists what a setup leaves short yet a pass cuts apart, as not finished, not as not machined', async () => {
    mocks.ruleSets.mockResolvedValue([])
    mocks.estimate.mockResolvedValue({
      ...stored(false),
      baseline: { setups: [{ ...TIMES.setups[0], unmachined: ['F1'] }] },
    })
    mocks.readPartArtifact.mockResolvedValue({
      body: new TextEncoder().encode(
        JSON.stringify({
          version: GEOMETRY_VERSION,
          features: [
            {
              tag: 'F1',
              featureType: 'pocket',
              machiningDirection: { x: 0, y: 0, z: 1 },
              regionIdxs: [1, 2],
            },
          ],
          sheets: {},
          regions: [1, 2].map((idx) => ({ idx, area: 10 * idx, shapeKind: 'Plane' })),
        }),
      ).buffer,
    })
    mocks.done.mockReturnValue([])

    await storeDfm('o', 'k', 'p', { reason: 'material' })

    const { dfm } = mocks.save.mock.calls[0]![0]
    expect(dfm.coverage!.notMachined).toEqual([])
    expect(dfm.coverage!.notFinished).toEqual([
      {
        tag: 'F1',
        type: 'pocket',
        regions: [1, 2],
        area: 30,
        why: { kind: 'notFinished', setup: 0 },
        direction: { x: 0, y: 0, z: 1 },
      },
    ])
    expect(dfm.flags.some((flag: { unmachined?: boolean }) => flag.unmachined)).toBe(false)
  })

  /**
   * F1 (faces 1, 2), face 1 ignored, and what that left of it, a1 (face 2), under a setup's tags;
   * both pockets and F1 without a datasheet unless given one and a1's type.
   */
  const trimmedPart = async (
    actionTags: Array<string>,
    trim: { featureType: string; sheet: object } | null = null,
    estimate: object = {},
  ) => {
    mocks.ruleSets.mockResolvedValue([])
    mocks.estimate.mockResolvedValue({
      ...stored(false),
      ...estimate,
      baseline: {
        planId: 'plan-1',
        setups: [
          {
            idx: 0,
            unmachined: ['a1'],
            actions: [
              { actionId: 'a1', idx: 0, toolName: 'T', featureTags: actionTags, machiningTime: 60 },
            ],
          },
        ],
        trimmedFeatures: [
          {
            featureTag: 'a1',
            featureType: trim?.featureType ?? 'pocket',
            machiningDirection: { x: 0, y: 0, z: 1 },
            regionIdxs: [2],
            fromFeatureTag: 'F1',
          },
        ],
      },
    })
    mocks.readPartArtifact.mockResolvedValue({
      body: new TextEncoder().encode(
        JSON.stringify({
          version: GEOMETRY_VERSION,
          features: [
            {
              tag: 'F1',
              featureType: 'pocket',
              machiningDirection: { x: 0, y: 0, z: 1 },
              regionIdxs: [1, 2],
            },
          ],
          sheets: trim ? { f1: trim.sheet } : {},
          regions: [1, 2].map((idx) => ({ idx, area: 10 * idx, shapeKind: 'Plane' })),
        }),
      ).buffer,
    })
    mocks.done.mockReturnValue([1])
    await storeDfm('o', 'k', 'p', { reason: 'material' })
    return mocks.save.mock.calls[0]![0].dfm.coverage!
  }

  it('lists a trimmed feature a setup took on and left as itself, planned in that setup', async () => {
    const coverage = await trimmedPart(['F1x'])
    expect(coverage.notMachined).toEqual([
      {
        tag: 'a1',
        type: 'pocket',
        regions: [2],
        area: 20,
        why: { kind: 'planned', setup: 0 },
        direction: { x: 0, y: 0, z: 1 },
      },
    ])
  })

  it('lists a trimmed feature a setup roughs and never finishes as not finished, on its own faces', async () => {
    const coverage = await trimmedPart(['a1'])
    expect(coverage.notMachined).toEqual([])
    expect(coverage.notFinished).toEqual([
      {
        tag: 'a1',
        type: 'pocket',
        regions: [2],
        area: 20,
        why: { kind: 'notFinished', setup: 0 },
        direction: { x: 0, y: 0, z: 1 },
      },
    ])
  })

  const bore = { diameter: 3, zMin: 0, zMax: 5 }

  it("gives a trimmed feature its origin's bore where trimming kept its type", async () => {
    const coverage = await trimmedPart(['a1'], { featureType: 'pocket', sheet: bore })
    expect(coverage.notFinished).toMatchObject([
      { tag: 'a1', type: 'pocket', hole: { diameter: 3, depth: 5 } },
    ])
  })

  it("gives a trimmed feature no bore where trimming changed its origin's type", async () => {
    const coverage = await trimmedPart(['a1'], { featureType: 'wall', sheet: bore })
    expect(coverage.notFinished).toMatchObject([{ tag: 'a1', type: 'wall' }])
    expect(coverage.notFinished![0]).not.toHaveProperty('hole')
  })

  it('gives a trimmed feature Toolpath measured its own bore, and keeps its sheet', async () => {
    vi.mocked(getMeasuredDatasheets).mockResolvedValue([
      { featureTag: 'a1', datasheet: { zMin: 1, zMax: 3, facts: { kind: 'Hole', diameter: 4 } } },
    ])
    const coverage = await trimmedPart(['a1'], { featureType: 'wall', sheet: bore })
    expect(coverage.notFinished).toMatchObject([
      { tag: 'a1', type: 'wall', hole: { diameter: 4, depth: 2 } },
    ])
    expect(getMeasuredDatasheets).toHaveBeenCalledWith('k', 'e', ['a1'])
    const [, , kind, bytes] = mocks.storePartArtifact.mock.calls[0]!
    expect(kind).toBe('features')
    const kept = JSON.parse(new TextDecoder().decode(bytes as Uint8Array)) as {
      sheets: Record<string, unknown>
    }
    expect(Object.keys(kept.sheets).sort()).toEqual(['a1', 'f1'])
  })

  it('asks Toolpath only for a trimmed feature with no sheet kept', async () => {
    mocks.ruleSets.mockResolvedValue([])
    await trimmedPart(['a1'], { featureType: 'pocket', sheet: bore })
    vi.mocked(getMeasuredDatasheets).mockClear()
    mocks.save.mockClear()
    mocks.readPartArtifact.mockResolvedValue({
      body: new TextEncoder().encode(
        JSON.stringify({ version: GEOMETRY_VERSION, features: [], sheets: { a1: bore } }),
      ).buffer,
    })

    await storeDfm('o', 'k', 'p', { reason: 'material' })

    expect(getMeasuredDatasheets).not.toHaveBeenCalled()
  })

  /** The geometry the check last kept. */
  const lastKept = () => {
    const [, , , bytes] = mocks.storePartArtifact.mock.calls.at(-1)!
    return JSON.parse(new TextDecoder().decode(bytes as Uint8Array)) as {
      sheets: Record<string, unknown>
      datasheets?: Record<string, unknown>
      noSheet?: { planId: string; tags: Array<string> }
    }
  }

  it('keeps a tag Toolpath measured none of as none for its plan, and asks it again of another', async () => {
    await trimmedPart(['a1'])
    expect(getMeasuredDatasheets).toHaveBeenCalledTimes(1)
    const kept = lastKept()
    expect(kept.noSheet).toEqual({ planId: 'plan-1', tags: ['a1'] })

    vi.mocked(getMeasuredDatasheets).mockClear()
    mocks.readPartArtifact.mockResolvedValue({
      body: new TextEncoder().encode(JSON.stringify(kept)).buffer,
    })
    await storeDfm('o', 'k', 'p', { reason: 'material' })
    expect(getMeasuredDatasheets).not.toHaveBeenCalled()

    // Planned again: asked again.
    mocks.estimate.mockResolvedValue({
      ...stored(false),
      baseline: {
        planId: 'plan-2',
        setups: [],
        trimmedFeatures: [
          {
            featureTag: 'a1',
            featureType: 'pocket',
            machiningDirection: { x: 0, y: 0, z: 1 },
            regionIdxs: [2],
            fromFeatureTag: 'F1',
          },
        ],
      },
    })
    await storeDfm('o', 'k', 'p', { reason: 'material' })
    expect(getMeasuredDatasheets).toHaveBeenCalledWith('k', 'e', ['a1'])
  })

  it('keeps nothing of a measured read that failed, and keeps the flags it has, as an unread report', async () => {
    vi.mocked(getMeasuredDatasheets).mockRejectedValue(new UploadError('slow down', 429, 30))
    const checked = { rulesKey: 'old', checkedAt: '', geometry: true, flags: [{ key: 'F1' }] }

    await expect(trimmedPart(['a1'], null, { dfm: checked })).rejects.toBeInstanceOf(
      DatasheetsUnread,
    )
    expect(mocks.save).not.toHaveBeenCalled()
    expect(mocks.storePartArtifact).not.toHaveBeenCalled()
  })

  it('checks a part never checked though its measured read failed, keeping nothing of it', async () => {
    vi.mocked(getMeasuredDatasheets).mockRejectedValue(new Error('no answer'))

    await trimmedPart(['a1'])

    expect(mocks.save).toHaveBeenCalled()
    expect(mocks.storePartArtifact).not.toHaveBeenCalled()
  })
})

describe('measuredDatasheet', () => {
  const datasheet = { zMin: 0, zMax: 2, facts: { kind: 'Hole', diameter: 3 } }
  const GEOMETRY = { version: GEOMETRY_VERSION, features: [], sheets: {} }
  const landed = { id: 'p', enginePartId: 'e', planId: 'plan-1', pipelineJobId: null }

  it('answers the datasheet kept for the tag, asking Toolpath nothing', async () => {
    expect(
      await measuredDatasheet(
        'o',
        'k',
        landed,
        { ...GEOMETRY, datasheets: { a1: datasheet } },
        'A1',
      ),
    ).toEqual(datasheet)
    expect(getMeasuredDatasheets).not.toHaveBeenCalled()
  })

  it('reads one not kept from Toolpath, and keeps it', async () => {
    vi.mocked(getMeasuredDatasheets).mockResolvedValue([{ featureTag: 'a1', datasheet }])

    expect(await measuredDatasheet('o', 'k', landed, GEOMETRY, 'a1')).toEqual(datasheet)
    expect(mocks.storePartArtifact).toHaveBeenCalled()
  })

  it('asks no tag again that Toolpath had none for, for the plan that has landed', async () => {
    const kept = { ...GEOMETRY, noSheet: { planId: 'plan-1', tags: ['a1'] } }

    expect(await measuredDatasheet('o', 'k', landed, kept, 'a1')).toBeNull()
    expect(getMeasuredDatasheets).not.toHaveBeenCalled()
  })

  it('keeps nothing as none while the part waits on a run: its plan may not be measured yet', async () => {
    expect(
      await measuredDatasheet('o', 'k', { ...landed, pipelineJobId: 'job' }, GEOMETRY, 'a1'),
    ).toBeNull()
    expect(getMeasuredDatasheets).toHaveBeenCalled()
    expect(mocks.storePartArtifact).not.toHaveBeenCalled()
  })

  it('throws the reason a read failed, keeping nothing', async () => {
    const refusal = new UploadError('slow down', 429, 30)
    vi.mocked(getMeasuredDatasheets).mockRejectedValue(refusal)

    await expect(measuredDatasheet('o', 'k', landed, GEOMETRY, 'a1')).rejects.toMatchObject({
      reason: refusal,
    })
    expect(mocks.storePartArtifact).not.toHaveBeenCalled()
  })
})

describe('which rule sets a part is checked against', () => {
  /** Three sets, each one rule flagging the pass, told apart by their ids. */
  const sets = ['deep', 'fine', 'thin'].map((id) => ({
    id,
    rules: [makeRule('feature', 'any', 'cutTime', 'mm', { id, value: 0 })],
  }))

  /** The workspace's sets: these three, and any more given. */
  const workspaceHas = (...more: Array<string>) =>
    mocks.ruleSets.mockResolvedValue([
      ...sets,
      ...more.map((id) => ({
        id,
        rules: [makeRule('feature', 'any', 'cutTime', 'mm', { id, value: 0 })],
      })),
    ])

  /** The sets the stored check counted, by the set ids its flags name. */
  const checkedSets = async () => {
    mocks.estimate.mockResolvedValue(stored(false))
    await storeDfm('o', 'k', 'p', { reason: 'recheck', unsend: true })
    const [saved] = mocks.save.mock.calls.at(-1)!
    return saved.dfm.checked!.sets
  }

  beforeEach(() => {
    workspaceHas()
    mocks.partSets.mockReturnValue([])
  })

  it('checks every set where the part chose none', async () => {
    expect(await checkedSets()).toBe(3)
  })

  it('checks the part’s own sets over every set', async () => {
    expect(await checkedSets()).toBe(3)
    const [everySet] = mocks.save.mock.calls.at(-1)!
    mocks.partSets.mockReturnValue(['fine', 'thin'])
    expect(await checkedSets()).toBe(2)
    const [byPart] = mocks.save.mock.calls.at(-1)!
    expect(byPart.dfm.rulesKey).not.toBe(everySet.dfm.rulesKey)
  })

  it('passes over a deleted set, and checks every set where every chosen one is gone', async () => {
    expect(await checkedSets()).toBe(3)
    const [everySet] = mocks.save.mock.calls.at(-1)!
    mocks.partSets.mockReturnValue(['gone'])
    expect(await checkedSets()).toBe(3)
    const [allGone] = mocks.save.mock.calls.at(-1)!
    expect(allGone.dfm.rulesKey).toBe(everySet.dfm.rulesKey)
    mocks.partSets.mockReturnValue(['fine', 'gone'])
    expect(await checkedSets()).toBe(1)
    const [oneGone] = mocks.save.mock.calls.at(-1)!
    expect(oneGone.dfm.rulesKey).not.toBe(everySet.dfm.rulesKey)
  })

  it('reads as stale once the workspace’s sets or the part’s change, and not before', async () => {
    mocks.estimate.mockResolvedValue(stored(false))
    await storeDfm('o', 'k', 'p', { reason: 'recheck', unsend: true })
    const [{ dfm }] = mocks.save.mock.calls.at(-1)!
    const part = { id: 'p', materialId: null, dfmRuleSetIds: [] }
    mocks.estimates.mockResolvedValue([{ partId: 'p', dfm }])
    expect(await isDfmStale('o', part, dfm)).toBe(false)
    expect((await dfmSummaries('o', [part])).get('p')?.stale).toBe(false)
    // D-31: kept from before the part's latest times, they read stale under the same rules.
    expect(await isDfmStale('o', part, { ...dfm, timesChanged: true })).toBe(true)
    // A set added is among every set a part that chose none is checked against.
    workspaceHas('extra')
    expect(await isDfmStale('o', part, dfm)).toBe(true)
    expect((await dfmSummaries('o', [part])).get('p')?.stale).toBe(true)
    workspaceHas()
    expect(await isDfmStale('o', { ...part, dfmRuleSetIds: ['fine'] }, dfm)).toBe(true)
    // Every set chosen is the same rules as none chosen, in whatever order.
    expect(await isDfmStale('o', { ...part, dfmRuleSetIds: ['thin', 'deep', 'fine'] }, dfm)).toBe(
      false,
    )
    // Parts on different sets in one list are each read against their own.
    mocks.estimates.mockResolvedValue([
      { partId: 'p', dfm },
      { partId: 'q', dfm },
    ])
    const both = await dfmSummaries('o', [part, { ...part, id: 'q', dfmRuleSetIds: ['fine'] }])
    expect(both.get('p')?.stale).toBe(false)
    expect(both.get('q')?.stale).toBe(true)
  })
})

describe('withAdjustments', () => {
  it('replaces the adjustments, and none leaves none', () => {
    const adjusted = withAdjustments(
      { a: 1, dfmAdjustments: { x: 1 } },
      { y: { addSeconds: 1, factor: 1, rules: [] } },
    )
    expect(adjusted).toEqual({
      a: 1,
      dfmAdjustments: { y: { addSeconds: 1, factor: 1, rules: [] } },
    })
    expect(withAdjustments({ a: 1, dfmAdjustments: { x: 1 } }, {})).toEqual({ a: 1 })
  })
})
