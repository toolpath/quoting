import { Hono } from 'hono'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { UploadError } from '../lib/engine'
import { registerQuotes } from './quotes'
import type * as EngineModule from '../lib/engine'
import type * as QuoteWritesModule from '../lib/quote-writes'
import type * as PartArtifactsModule from '../lib/part-artifacts'
import type * as ProfilesModule from '../lib/profiles'

const mocks = vi.hoisted(() => ({
  workspaceForRequest: vi.fn(),
  uploadFile: vi.fn(),
  addPart: vi.fn(),
  ruleSets: vi.fn(),
  estimateProfile: vi.fn(),
  fallbackStock: vi.fn(),
  process: vi.fn(),
}))

vi.mock('../lib/authorize', () => ({ workspaceForRequest: mocks.workspaceForRequest }))
vi.mock('../lib/processes', () => ({ processes: { find: mocks.process } }))
vi.mock('../lib/engine', async (original) => ({
  ...(await original<typeof EngineModule>()),
  uploadFile: mocks.uploadFile,
}))
vi.mock('../lib/quote-writes', async (original) => ({
  ...(await original<typeof QuoteWritesModule>()),
  addPart: mocks.addPart,
}))
vi.mock('../lib/part-artifacts', async (original) => ({
  ...(await original<typeof PartArtifactsModule>()),
  storePartArtifact: async () => {},
}))
vi.mock('../lib/profiles', async (original) => ({
  ...(await original<typeof ProfilesModule>()),
  // The workspace has every material, machine and library it is asked about.
  materials: { find: async () => ({ name: 'Aluminium', family: 'N' }) },
  machineProfiles: { find: async () => ({}) },
  implicitToolLibraries: {
    findMany: async (_workspaceId: string, ids: Array<string>) =>
      new Map(ids.map((id) => [id, {}])),
  },
  dfmRuleSets: { findMany: mocks.ruleSets },
  estimateProfiles: { find: mocks.estimateProfile },
  stockProfiles: { find: async () => ({ id: STOCK, settings: { mode: 'automaticFlatBar' } }) },
  // The stock a part sent none takes: its process's, else the default's.
  fallbackStock: mocks.fallbackStock,
  planOptionsFor: async () => ({}),
}))

const WORKSPACE_ID = '00000000-0000-4000-8000-000000000001'
const QUOTE_ID = '00000000-0000-4000-8000-000000000002'
const MATERIAL = '00000000-0000-4000-8000-000000000003'
const MACHINE = '00000000-0000-4000-8000-000000000004'
const LIBRARY = '00000000-0000-4000-8000-000000000005'
const RULE_SET = '00000000-0000-4000-8000-000000000006'
const OTHER_SET = '00000000-0000-4000-8000-000000000008'
const STOCK = '00000000-0000-4000-8000-000000000007'
const RUSH = '00000000-0000-4000-8000-000000000009'
const PROCESS = '00000000-0000-4000-8000-00000000000a'

const upload = (fields: Record<string, string> = {}) => {
  const form = new FormData()
  form.set('file', new File(['solid'], 'bracket.step'))
  form.set('materialId', MATERIAL)
  form.set('machineProfileId', MACHINE)
  form.set('toolCrib', JSON.stringify([{ kind: 'implicit', id: LIBRARY }]))
  for (const [key, value] of Object.entries(fields)) {
    form.set(key, value)
  }
  const api = new Hono()
  registerQuotes(api)
  return api.request(`/api/quotes/${QUOTE_ID}/parts`, { method: 'POST', body: form })
}

beforeEach(() => {
  vi.resetAllMocks()
  mocks.workspaceForRequest.mockResolvedValue({ workspace: { id: WORKSPACE_ID }, apiKey: 'key' })
  mocks.uploadFile.mockResolvedValue({ engineFileId: 'file', inspectJobId: 'inspect' })
  mocks.addPart.mockResolvedValue({ id: 'part' })
  mocks.fallbackStock.mockResolvedValue({
    stockProfileId: STOCK,
    machiningStock: { mode: 'automaticFlatBar' },
  })
  mocks.process.mockResolvedValue(null)
})

describe('POST /api/quotes/:id/parts', () => {
  /** The workspace's sets: those it is asked about, but for another workspace's. */
  const workspaceSets = (...theirs: Array<string>) =>
    mocks.ruleSets.mockImplementation(
      async (_workspaceId: string, ids: Array<string>) =>
        new Map(ids.filter((id) => !theirs.includes(id)).map((id) => [id, { id }])),
    )

  it('stores the chosen DFM rule sets on the new part, sorted, looked up within the workspace', async () => {
    workspaceSets()

    const response = await upload({ dfmRuleSetIds: JSON.stringify([OTHER_SET, RULE_SET]) })

    expect(response.status).toBe(201)
    expect(mocks.ruleSets).toHaveBeenCalledWith(WORKSPACE_ID, [RULE_SET, OTHER_SET])
    expect(mocks.addPart).toHaveBeenCalledWith(
      WORKSPACE_ID,
      QUOTE_ID,
      expect.objectContaining({ dfmRuleSetIds: [RULE_SET, OTHER_SET] }),
    )
  })

  it('checks against every set where the form sends none', async () => {
    expect((await upload()).status).toBe(201)
    expect(mocks.ruleSets).not.toHaveBeenCalled()
    expect(mocks.addPart).toHaveBeenCalledWith(
      WORKSPACE_ID,
      QUOTE_ID,
      expect.objectContaining({ dfmRuleSetIds: [] }),
    )
  })

  it('refuses another workspace’s rule set, malformed rule sets, and too many, before anything goes to Toolpath', async () => {
    workspaceSets(OTHER_SET)

    for (const [dfmRuleSetIds, error, message] of [
      [
        JSON.stringify([RULE_SET, OTHER_SET]),
        'unknown_dfm_rule_set',
        'One of those rule sets no longer exists.',
      ],
      // Not JSON, and JSON that is not a list.
      [`[${RULE_SET}`, 'invalid_dfm_rule_sets', 'Choose rule sets from the list.'],
      [JSON.stringify(RULE_SET), 'invalid_dfm_rule_sets', 'Choose rule sets from the list.'],
      [
        JSON.stringify(Array(101).fill(RULE_SET)),
        'too_many_dfm_rule_sets',
        'Choose at most 100 rule sets.',
      ],
    ] as const) {
      const response = await upload({ dfmRuleSetIds })

      expect(response.status).toBe(400)
      expect(await response.json()).toEqual({ error, message })
    }
    expect(mocks.uploadFile).not.toHaveBeenCalled()
    expect(mocks.addPart).not.toHaveBeenCalled()
  })

  it('stores the workspace’s estimate profile chosen, and none where none is sent, to follow the quote’s', async () => {
    mocks.estimateProfile.mockResolvedValue({ id: RUSH })

    expect((await upload({ estimateProfileId: RUSH })).status).toBe(201)
    expect(mocks.addPart).toHaveBeenLastCalledWith(
      WORKSPACE_ID,
      QUOTE_ID,
      expect.objectContaining({ estimateProfileId: RUSH }),
    )

    expect((await upload()).status).toBe(201)
    expect(mocks.estimateProfile).toHaveBeenCalledExactlyOnceWith(WORKSPACE_ID, RUSH)
    expect(mocks.addPart.mock.lastCall![2]).not.toHaveProperty('estimateProfileId')
  })

  it('refuses another workspace’s estimate profile before anything goes to Toolpath', async () => {
    mocks.estimateProfile.mockResolvedValue(null)

    const response = await upload({ estimateProfileId: RUSH })

    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({
      error: 'unknown_estimate_profile',
      message: 'That estimate profile no longer exists.',
    })
    expect(mocks.uploadFile).not.toHaveBeenCalled()
    expect(mocks.addPart).not.toHaveBeenCalled()
  })

  it('stores the workspace’s process a part was started from, and its stock where it sends none', async () => {
    mocks.process.mockResolvedValue({ id: PROCESS })

    expect((await upload({ processId: PROCESS })).status).toBe(201)
    expect(mocks.process).toHaveBeenCalledWith(WORKSPACE_ID, PROCESS)
    expect(mocks.fallbackStock).toHaveBeenCalledWith(WORKSPACE_ID, PROCESS)
    expect(mocks.addPart).toHaveBeenLastCalledWith(
      WORKSPACE_ID,
      QUOTE_ID,
      expect.objectContaining({
        processId: PROCESS,
        // The values the form sent, not read from the process.
        materialId: MATERIAL,
        machineProfileId: MACHINE,
        stockProfileId: STOCK,
      }),
    )

    expect((await upload()).status).toBe(201)
    expect(mocks.addPart.mock.lastCall![2]).not.toHaveProperty('processId')
    expect(mocks.fallbackStock).toHaveBeenLastCalledWith(WORKSPACE_ID, undefined)
  })

  it('refuses another workspace’s process before anything goes to Toolpath', async () => {
    const response = await upload({ processId: PROCESS })

    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({
      error: 'unknown_process',
      message: 'That process no longer exists.',
    })
    expect(mocks.uploadFile).not.toHaveBeenCalled()
    expect(mocks.addPart).not.toHaveBeenCalled()
  })

  it('uploads the file and stores a part waiting on its inspection, with no Toolpath part yet', async () => {
    const response = await upload()

    expect(response.status).toBe(201)
    expect(await response.json()).toEqual({
      id: 'part',
      engineFileId: 'file',
      inspectJobId: 'inspect',
    })
    expect(mocks.uploadFile).toHaveBeenCalledWith('key', expect.any(File))
    const [, , part] = mocks.addPart.mock.calls[0] as [string, string, Record<string, unknown>]
    expect(part).toMatchObject({
      name: 'bracket',
      sourceFilename: 'bracket.step',
      engineFileId: 'file',
      inspectJobId: 'inspect',
      materialId: MATERIAL,
      machineProfileId: MACHINE,
    })
    expect(part).not.toHaveProperty('enginePartId')
  })

  it('stores nothing when the upload fails, answering with Toolpath’s words', async () => {
    mocks.uploadFile.mockRejectedValue(new UploadError('This key may only read.', 403))

    const response = await upload()

    expect(response.status).toBe(403)
    expect(await response.json()).toEqual({
      error: 'upload_failed',
      message: 'This key may only read.',
    })
    expect(mocks.addPart).not.toHaveBeenCalled()
  })

  it('answers Toolpath being unavailable as a bad gateway, storing nothing', async () => {
    mocks.uploadFile.mockRejectedValue(new UploadError('Could not reach Toolpath.', 503))

    expect((await upload()).status).toBe(502)
    expect(mocks.addPart).not.toHaveBeenCalled()
  })
})
