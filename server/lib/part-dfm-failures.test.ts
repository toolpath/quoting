import { beforeEach, describe, expect, it, vi } from 'vitest'
import { checkPartOrNull, featureGeometry, GEOMETRY_VERSION } from './part-dfm'
import { log } from '../log'

/** A part's times: one pass cutting one feature. */
const TIMES = {
  setups: [
    {
      idx: 0,
      actions: [{ actionId: 'a1', idx: 0, toolName: 'T', featureTags: ['F1'], machiningTime: 60 }],
    },
  ],
}

const mocks = vi.hoisted(() => ({
  ruleSets: vi.fn(),
  readPartArtifact: vi.fn(),
  storePartArtifact: vi.fn(),
  getFeatureGeometry: vi.fn(),
}))

vi.mock('../data/db', () => ({ getDb: async () => ({}) }))
vi.mock('../data/entities/dfm-rule-set', () => ({ DfmRuleSet: { find: mocks.ruleSets } }))
vi.mock('../data/entities/part', () => ({ Part: {} }))
vi.mock('../data/entities/part-estimate', () => ({ PartEstimate: {} }))
vi.mock('../data/entities/part-plan-draft', () => ({
  PartPlanDraft: { findOne: async () => null },
}))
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
vi.mock('./engine', () => ({ getFeatureGeometry: mocks.getFeatureGeometry }))
vi.mock('./part-artifacts', () => ({
  jsonBytes: (value: unknown) => new TextEncoder().encode(JSON.stringify(value)),
  readPartArtifact: mocks.readPartArtifact,
  storePartArtifact: mocks.storePartArtifact,
}))
vi.mock('./workspace-records', () => ({ findWorkspacePart: vi.fn() }))
vi.mock('./revision-holds', () => ({ holdRevision: vi.fn() }))

const PART = {
  id: 'p',
  enginePartId: 'e',
  materialId: null,
  dfmRuleSetIds: [],
  directionsVersion: 0,
}

beforeEach(() => {
  vi.resetAllMocks()
  mocks.ruleSets.mockResolvedValue([])
  mocks.getFeatureGeometry.mockResolvedValue({ features: [], sheets: {} })
})

/** The part keeps this copy of its feature geometry. */
const keep = (kept: object) =>
  mocks.readPartArtifact.mockResolvedValue({ body: new TextEncoder().encode(JSON.stringify(kept)) })

/** What was stored, as JSON. */
const stored = () =>
  (mocks.storePartArtifact.mock.calls as Array<Array<unknown>>).map(
    ([, , , bytes]) => JSON.parse(new TextDecoder().decode(bytes as Uint8Array)) as unknown,
  )

describe('checkPartOrNull', () => {
  it('answers null, not a throw, when the check fails — so the times still land', async () => {
    mocks.ruleSets.mockRejectedValue(new Error('database gone'))
    vi.spyOn(log, 'error').mockImplementation(() => {})

    expect(await checkPartOrNull('o', 'k', PART, TIMES)).toBeNull()
  })

  it('reads the features again when the kept copy cannot be read or is damaged', async () => {
    vi.spyOn(log, 'error').mockImplementation(() => {})
    for (const kept of [
      () => mocks.readPartArtifact.mockRejectedValue(new Error('S3 down')),
      () => mocks.readPartArtifact.mockResolvedValue({ body: new TextEncoder().encode('{nope') }),
    ]) {
      mocks.getFeatureGeometry.mockClear()
      kept()

      const checked = await checkPartOrNull('o', 'k', PART, TIMES)

      expect(checked?.dfm).toMatchObject({ geometry: true, flags: [] })
      expect(mocks.getFeatureGeometry).toHaveBeenCalledWith('k', 'e')
    }
  })

  it('keeps its copy while no directions analysis has ended since it was read', async () => {
    keep({ version: GEOMETRY_VERSION, features: [], sheets: {}, regions: [], directionsVersion: 1 })

    const checked = await checkPartOrNull('o', 'k', { ...PART, directionsVersion: 1 }, TIMES)

    expect(mocks.getFeatureGeometry).not.toHaveBeenCalled()
    expect(checked?.dfm).toMatchObject({ geometry: true })
  })

  it('keeps a copy without a directions version for a part no directions analysis has changed', async () => {
    keep({ version: GEOMETRY_VERSION, features: [], sheets: {}, regions: [] })

    const checked = await checkPartOrNull('o', 'k', PART, TIMES)

    expect(mocks.getFeatureGeometry).not.toHaveBeenCalled()
    expect(checked?.dfm).toMatchObject({ geometry: true })
  })

  it('reads the features again once a directions analysis has ended, and keeps the new version', async () => {
    keep({ version: GEOMETRY_VERSION, features: [], sheets: {}, regions: [], directionsVersion: 0 })

    await checkPartOrNull('o', 'k', { ...PART, directionsVersion: 1 }, TIMES)

    expect(mocks.getFeatureGeometry).toHaveBeenCalledWith('k', 'e')
    expect(stored()).toEqual([
      expect.objectContaining({ version: GEOMETRY_VERSION, directionsVersion: 1 }),
    ])
  })
})

describe('featureGeometry', () => {
  /** What Toolpath sends, and the copy kept of it at this version for a part at directions 0. */
  const SENT = {
    features: [],
    sheets: { f1: { kind: 'Pocket', maxTool: 0, noToolFits: true } },
    regions: [],
  }
  const FRESH = { ...SENT, version: GEOMETRY_VERSION, directionsVersion: 0 }
  /** As main kept it before the version: a corner no cutter reaches was `sharpCorner`. */
  const OLD = {
    features: [],
    sheets: { f1: { kind: 'Pocket', maxTool: 0, sharpCorner: true }, f2: { kind: 'Hole' } },
    regions: [],
  }
  const OLD_SHEETS = { f1: { kind: 'Pocket', maxTool: 0, noToolFits: true }, f2: { kind: 'Hole' } }

  it('answers a copy kept at this version without asking Toolpath', async () => {
    keep(FRESH)

    expect(await featureGeometry('o', 'k', PART)).toEqual(FRESH)
    expect(mocks.getFeatureGeometry).not.toHaveBeenCalled()
  })

  it('reads a copy of an older version again, and keeps what Toolpath sends at this one', async () => {
    keep(OLD)
    mocks.getFeatureGeometry.mockResolvedValue(SENT)

    expect(await featureGeometry('o', 'k', PART)).toEqual(FRESH)
    expect(stored()).toEqual([FRESH])
  })

  // Every numbered version before this one: each lacks something a sheet now carries.
  const OLDER = Array.from({ length: GEOMETRY_VERSION - 2 }, (_, index) => index + 2)

  it.each(OLDER)('reads a version %i copy again', async (version) => {
    keep({ ...SENT, version, directionsVersion: 0 })
    mocks.getFeatureGeometry.mockResolvedValue(SENT)

    expect(await featureGeometry('o', 'k', PART)).toEqual(FRESH)
    expect(mocks.getFeatureGeometry).toHaveBeenCalledOnce()
  })

  it('keeps an older copy as this version once Toolpath has dropped the report', async () => {
    keep(OLD)
    mocks.getFeatureGeometry.mockResolvedValue(null)

    const geometry = await featureGeometry('o', 'k', PART)

    expect(geometry).toMatchObject({ version: GEOMETRY_VERSION, sheets: OLD_SHEETS })
    // Not asked for again: a dropped report does not come back.
    expect(stored()).toEqual([geometry])
  })

  it('answers an older copy as it is when Toolpath refuses, to be read again next time', async () => {
    vi.spyOn(log, 'error').mockImplementation(() => {})
    keep(OLD)
    mocks.getFeatureGeometry.mockRejectedValue(new Error('429'))

    const geometry = await featureGeometry('o', 'k', PART)

    expect(geometry?.sheets).toEqual(OLD_SHEETS)
    expect(geometry?.version).toBeUndefined()
    expect(mocks.storePartArtifact).not.toHaveBeenCalled()
  })

  it('answers an older copy as it is while Toolpath analyses the part again', async () => {
    keep(OLD)
    mocks.getFeatureGeometry.mockResolvedValue('analyzing')

    const geometry = await featureGeometry('o', 'k', PART)

    expect(geometry?.sheets).toEqual(OLD_SHEETS)
    expect(geometry?.version).toBeUndefined()
    expect(mocks.storePartArtifact).not.toHaveBeenCalled()
  })

  it('still answers what Toolpath sent when keeping it fails', async () => {
    vi.spyOn(log, 'error').mockImplementation(() => {})
    mocks.readPartArtifact.mockResolvedValue(null)
    mocks.getFeatureGeometry.mockResolvedValue(SENT)
    mocks.storePartArtifact.mockRejectedValue(new Error('S3 down'))

    expect(await featureGeometry('o', 'k', PART)).toEqual(FRESH)
  })

  it('throws Toolpath’s refusal when nothing is kept, which the check reads as no geometry', async () => {
    vi.spyOn(log, 'error').mockImplementation(() => {})
    mocks.readPartArtifact.mockResolvedValue(null)
    const refusal = new Error('throttled')
    mocks.getFeatureGeometry.mockRejectedValue(refusal)

    await expect(featureGeometry('o', 'k', PART)).rejects.toBe(refusal)
    const checked = await checkPartOrNull('o', 'k', PART, TIMES)
    expect(checked?.dfm).toMatchObject({ geometry: false })
  })
})
