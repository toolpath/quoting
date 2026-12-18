import { Hono } from 'hono'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { UploadError } from '../lib/engine'
import { DatasheetsUnread } from '../lib/part-dfm'
import { registerDfm } from './dfm'
import type * as EngineModule from '../lib/engine'

const mocks = vi.hoisted(() => ({
  workspaceForRequest: vi.fn(),
  recheckDfm: vi.fn(),
  featureGeometry: vi.fn(),
  getPartEstimate: vi.fn(),
  findWorkspacePart: vi.fn(),
  getFeatureDatasheet: vi.fn(),
  measuredDatasheet: vi.fn(),
}))

vi.mock('../lib/authorize', () => ({ workspaceForRequest: mocks.workspaceForRequest }))
vi.mock('../lib/part-dfm', () => ({
  recheckDfm: mocks.recheckDfm,
  featureGeometry: mocks.featureGeometry,
  measuredDatasheet: mocks.measuredDatasheet,
  DatasheetsUnread: class extends Error {
    readonly reason: unknown

    constructor(reason: unknown) {
      super('unread')
      this.reason = reason
    }
  },
}))
vi.mock('../lib/part-estimates', () => ({ getPartEstimate: mocks.getPartEstimate }))
vi.mock('../lib/workspace-records', () => ({ findWorkspacePart: mocks.findWorkspacePart }))
vi.mock('../lib/engine', async (actual) => ({
  ...(await actual<typeof EngineModule>()),
  getFeatureDatasheet: mocks.getFeatureDatasheet,
}))

const WORKSPACE_ID = '00000000-0000-4000-8000-000000000001'
const PART_ID = '00000000-0000-4000-8000-000000000002'

const recheck = (body?: unknown) => {
  const api = new Hono()
  registerDfm(api)
  return api.request(`/api/parts/${PART_ID}/dfm/recheck`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
}

beforeEach(() => {
  vi.resetAllMocks()
  mocks.workspaceForRequest.mockResolvedValue({ workspace: { id: WORKSPACE_ID }, apiKey: 'key' })
  mocks.recheckDfm.mockResolvedValue(true)
  mocks.getPartEstimate.mockResolvedValue({ quantity: 1, dfm: null })
})

describe('POST /api/parts/:id/dfm/recheck', () => {
  it('rechecks the workspace’s part and answers its estimate as it now stands', async () => {
    const response = await recheck({})

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ quantity: 1, dfm: null })
    // Never unsends unless told to.
    expect(mocks.recheckDfm).toHaveBeenCalledWith(WORKSPACE_ID, 'key', PART_ID, false)
  })

  it('unsends only when the body says so, having asked', async () => {
    mocks.recheckDfm.mockResolvedValueOnce('would_unsend')
    const asked = await recheck({})
    expect(asked.status).toBe(409)
    expect(await asked.json()).toMatchObject({ error: 'would_unsend' })

    await recheck({ unsend: true })
    expect(mocks.recheckDfm).toHaveBeenLastCalledWith(WORKSPACE_ID, 'key', PART_ID, true)
    // Anything but true is no.
    await recheck({ unsend: 'yes' })
    expect(mocks.recheckDfm).toHaveBeenLastCalledWith(WORKSPACE_ID, 'key', PART_ID, false)
  })

  it('answers another workspace’s part as no such part', async () => {
    mocks.recheckDfm.mockResolvedValue('not_found')

    const response = await recheck({})

    expect(response.status).toBe(404)
    expect(mocks.getPartEstimate).not.toHaveBeenCalled()
  })

  it.each([
    ['locked', 'revision_locked'],
    ['no_times', 'no_times'],
    ['moved', 'moved'],
  ])('refuses %s as a conflict', async (refusal, error) => {
    mocks.recheckDfm.mockResolvedValue(refusal)

    const response = await recheck({})

    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({ error })
  })

  it('D-31: says a recheck the datasheets refused, 429 with its wait where Toolpath asked for one', async () => {
    mocks.recheckDfm.mockRejectedValueOnce(
      new DatasheetsUnread(new UploadError('slow down', 429, 30)),
    )
    const throttled = await recheck({})
    expect(throttled.status).toBe(429)
    expect(await throttled.json()).toMatchObject({ error: 'throttled', retryAfter: 30 })

    mocks.recheckDfm.mockRejectedValueOnce(new DatasheetsUnread(new Error('gone')))
    const failed = await recheck({})
    expect(failed.status).toBe(502)
    expect(await failed.json()).toMatchObject({ error: 'sheets_unavailable' })
    expect(mocks.getPartEstimate).not.toHaveBeenCalled()
  })

  it('maps an estimate that cannot be read as the estimate routes do', async () => {
    mocks.getPartEstimate.mockResolvedValue('locked')

    const response = await recheck({})

    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({ error: 'revision_locked' })
  })
})

const read = (path: string) => {
  const api = new Hono()
  registerDfm(api)
  return api.request(`/api/parts/${PART_ID}${path}`)
}

const PART = { id: PART_ID, enginePartId: 'engine-part' }

describe('GET /api/parts/:id/feature-sheets', () => {
  beforeEach(() => {
    mocks.findWorkspacePart.mockResolvedValue(PART)
  })

  it('answers the workspace’s part’s sheets by tag', async () => {
    const sheets = { f1: { kind: 'Pocket', maxTool: 4 } }
    mocks.featureGeometry.mockResolvedValue({ version: 2, features: [], sheets, regions: [] })

    const response = await read('/feature-sheets')

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ sheets })
    expect(mocks.findWorkspacePart).toHaveBeenCalledWith(WORKSPACE_ID, PART_ID)
    expect(mocks.featureGeometry).toHaveBeenCalledWith(WORKSPACE_ID, 'key', PART)
  })

  it('answers another workspace’s part as no such part, reading nothing', async () => {
    mocks.findWorkspacePart.mockResolvedValue(null)

    const response = await read('/feature-sheets')

    expect(response.status).toBe(404)
    expect(await response.json()).toMatchObject({ error: 'not_found' })
    expect(mocks.featureGeometry).not.toHaveBeenCalled()
  })

  it('answers not_analyzed before Toolpath has a report', async () => {
    mocks.featureGeometry.mockResolvedValue(null)

    const response = await read('/feature-sheets')

    expect(response.status).toBe(404)
    expect(await response.json()).toMatchObject({ error: 'not_analyzed' })
  })

  it('passes on how long Toolpath asked us to wait, and answers any other refusal 502', async () => {
    mocks.featureGeometry.mockRejectedValueOnce(new UploadError('wait', 429, 30))
    const throttled = await read('/feature-sheets')
    expect(throttled.status).toBe(429)
    expect(await throttled.json()).toMatchObject({ error: 'throttled', retryAfter: 30 })

    mocks.featureGeometry.mockRejectedValueOnce(new UploadError('down', 503))
    const down = await read('/feature-sheets')
    expect(down.status).toBe(502)
    expect(await down.json()).toMatchObject({ error: 'sheets_unavailable' })
  })
})

describe('GET /api/parts/:id/features/:tag/datasheet', () => {
  const GEOMETRY = {
    version: 2,
    features: [
      { tag: 'F1', featureId: 'feature-1', featureType: 'pocket', machiningDirection: {} },
      { tag: 'OLD', featureType: 'pocket', machiningDirection: {} },
    ],
    tiltFeatures: [
      { tag: 'T1', featureId: 'tilt-1', featureType: 'pocket', machiningDirection: {} },
    ],
    sheets: {},
    regions: [],
  }

  beforeEach(() => {
    mocks.findWorkspacePart.mockResolvedValue(PART)
    mocks.featureGeometry.mockResolvedValue(GEOMETRY)
  })

  it('answers the feature’s datasheet, asked for by the id kept for its tag', async () => {
    const datasheet = { facts: { kind: 'Pocket' } }
    mocks.getFeatureDatasheet.mockResolvedValue({ datasheet })

    const response = await read('/features/f1/datasheet')

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ datasheet })
    expect(mocks.featureGeometry).toHaveBeenCalledWith(WORKSPACE_ID, 'key', PART)
    expect(mocks.getFeatureDatasheet).toHaveBeenCalledWith('key', 'engine-part', 'feature-1')
  })

  it('answers a tilt feature’s datasheet, asked for by its id', async () => {
    const datasheet = { facts: { kind: 'Pocket' } }
    mocks.getFeatureDatasheet.mockResolvedValue({ datasheet })

    const response = await read('/features/t1/datasheet')

    expect(await response.json()).toEqual({ datasheet })
    expect(mocks.getFeatureDatasheet).toHaveBeenCalledWith('key', 'engine-part', 'tilt-1')
  })

  it('answers a tilt feature of a report read before Toolpath measured them as no datasheet', async () => {
    mocks.getFeatureDatasheet.mockResolvedValue({ datasheet: null })

    const response = await read('/features/T1/datasheet')

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ datasheet: null })
  })

  it('answers a tag the report does not list with what was measured of it, as the check reads it', async () => {
    const datasheet = { facts: { kind: 'Hole' } }
    mocks.measuredDatasheet.mockResolvedValue(datasheet)

    const response = await read('/features/A9/datasheet')

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ datasheet })
    expect(mocks.measuredDatasheet).toHaveBeenCalledWith(WORKSPACE_ID, 'key', PART, GEOMETRY, 'a9')
    expect(mocks.getFeatureDatasheet).not.toHaveBeenCalled()
  })

  it('passes on a measured read Toolpath refused, rather than answer none', async () => {
    mocks.measuredDatasheet.mockRejectedValue(
      new DatasheetsUnread(new UploadError('wait', 429, 12)),
    )

    const response = await read('/features/A9/datasheet')

    expect(response.status).toBe(429)
    expect(await response.json()).toMatchObject({ retryAfter: 12 })
  })

  it.each([
    ['a plan made before Toolpath measured its features', 'F9'],
    ['a feature Toolpath refused', 'B2'],
    ['a feature kept without its id', 'OLD'],
  ])('answers %s as no datasheet, not as an error', async (_, tag) => {
    mocks.measuredDatasheet.mockResolvedValue(null)

    const response = await read(`/features/${tag}/datasheet`)

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ datasheet: null })
    expect(mocks.getFeatureDatasheet).not.toHaveBeenCalled()
  })

  it('refuses a tag longer than any feature’s before looking anything up', async () => {
    const response = await read(`/features/${'x'.repeat(65)}/datasheet`)

    expect(response.status).toBe(400)
    expect(mocks.findWorkspacePart).not.toHaveBeenCalled()
  })

  it.each([
    [
      'another workspace’s part',
      () => mocks.findWorkspacePart.mockResolvedValue(null),
      'F1',
      'not_found',
    ],
    [
      'a part with no report',
      () => mocks.featureGeometry.mockResolvedValue(null),
      'F1',
      'not_analyzed',
    ],
  ])('answers %s as 404, asking Toolpath for nothing', async (_, given, tag, error) => {
    given()

    const response = await read(`/features/${tag}/datasheet`)

    expect(response.status).toBe(404)
    expect(await response.json()).toMatchObject({ error })
    expect(mocks.getFeatureDatasheet).not.toHaveBeenCalled()
    expect(mocks.measuredDatasheet).not.toHaveBeenCalled()
  })

  it('answers not_analyzed once Toolpath has dropped the part’s report', async () => {
    mocks.getFeatureDatasheet.mockResolvedValue(null)

    const response = await read('/features/F1/datasheet')

    expect(response.status).toBe(404)
    expect(await response.json()).toMatchObject({ error: 'not_analyzed' })
  })

  it('passes on how long Toolpath asked us to wait', async () => {
    mocks.getFeatureDatasheet.mockRejectedValue(new UploadError('wait', 429, 12))

    const response = await read('/features/F1/datasheet')

    expect(response.status).toBe(429)
    expect(await response.json()).toMatchObject({ error: 'throttled', retryAfter: 12 })
  })
})
