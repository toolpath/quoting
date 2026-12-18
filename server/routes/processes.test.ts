import { Hono } from 'hono'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { registerProcesses } from './processes'
import type * as ProcessesModule from '../lib/processes'

const { mocks, owned } = vi.hoisted(() => ({
  mocks: {
    workspaceForRequest: vi.fn(),
    list: vi.fn(),
    find: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    remove: vi.fn(),
    setDefault: vi.fn(),
    libraries: vi.fn(),
    versions: vi.fn(),
    ruleSets: vi.fn(),
  },
  /** Ids the workspace's lookups find: anything else is another workspace's, or never made. */
  owned: new Set<string>(),
}))

vi.mock('../lib/authorize', () => ({ workspaceForRequest: mocks.workspaceForRequest }))
vi.mock('../lib/templates', () => ({ findWorkspaceTemplate: vi.fn() }))
vi.mock('../lib/processes', async (original) => ({
  // The refusals as they are; the store mocked.
  settingGone: (await original<typeof ProcessesModule>()).settingGone,
  processes: {
    list: mocks.list,
    find: mocks.find,
    create: mocks.create,
    update: mocks.update,
    remove: mocks.remove,
  },
  setProcessDefault: mocks.setDefault,
}))
vi.mock('../lib/profiles', () => {
  // The workspace's alone: asked under any other workspace, it finds nothing.
  const find = async (workspaceId: string, id: string) =>
    workspaceId === WORKSPACE_ID && owned.has(id) ? { id } : null
  return {
    materials: { find },
    machineProfiles: { find },
    stockProfiles: { find },
    estimateProfiles: {},
    dfmRuleSets: { findMany: mocks.ruleSets },
    implicitToolLibraries: { findMany: mocks.libraries },
    ensureFallbackImplicitToolLibrary: vi.fn(),
  }
})
vi.mock('../lib/explicit-tool-libraries', () => ({ cribVersions: mocks.versions }))

const WORKSPACE_ID = '00000000-0000-4000-8000-000000000001'
const PROCESS = '00000000-0000-4000-8000-0000000000a1'
const MATERIAL = '00000000-0000-4000-8000-0000000000b1'
const MACHINE = '00000000-0000-4000-8000-0000000000b2'
const STOCK = '00000000-0000-4000-8000-0000000000b3'
const TOOLS = '00000000-0000-4000-8000-0000000000c1'
const FUSION_V1 = '00000000-0000-4000-8000-0000000000c2'
const RULES_A = '00000000-0000-4000-8000-0000000000d1'
const RULES_B = '00000000-0000-4000-8000-0000000000d2'
/** Another workspace's id: the workspace's lookups find nothing by it. */
const THEIRS = '00000000-0000-4000-8000-0000000000ee'

const request = (method: string, path: string, input?: unknown) => {
  const app = new Hono()
  registerProcesses(app)
  return app.request(path, {
    method,
    headers: { 'content-type': 'application/json' },
    ...(input === undefined ? {} : { body: JSON.stringify(input) }),
  })
}

const VALID = {
  name: ' 3-axis aluminium ',
  isDefault: true,
  materialId: MATERIAL,
  machineProfileId: MACHINE,
  stockProfileId: STOCK,
  toolCrib: [
    { kind: 'implicit', id: TOOLS },
    { kind: 'explicit', id: FUSION_V1 },
  ],
  dfmRuleSetIds: [RULES_B, RULES_A],
}

beforeEach(() => {
  vi.resetAllMocks()
  owned.clear()
  for (const id of [MATERIAL, MACHINE, STOCK, TOOLS, FUSION_V1, RULES_A, RULES_B]) {
    owned.add(id)
  }
  mocks.workspaceForRequest.mockResolvedValue({ workspace: { id: WORKSPACE_ID }, apiKey: 'key' })
  mocks.create.mockImplementation(async (_workspaceId: string, input: Record<string, unknown>) => ({
    id: PROCESS,
    ...input,
  }))
  mocks.update.mockImplementation(
    async (_workspaceId: string, id: string, input: Record<string, unknown>) => ({ id, ...input }),
  )
  mocks.find.mockResolvedValue(null)
  const ownedOf = (ids: Array<string>) =>
    new Map(ids.filter((id) => owned.has(id)).map((id) => [id, { id }]))
  mocks.libraries.mockImplementation(async (_workspaceId, ids: Array<string>) =>
    ownedOf(ids.filter((id) => id !== FUSION_V1)),
  )
  mocks.ruleSets.mockImplementation(async (_workspaceId, ids: Array<string>) => ownedOf(ids))
  mocks.versions.mockImplementation(
    async (_workspaceId, ids: Array<string>) =>
      new Map(
        ids
          .filter((id) => id === FUSION_V1 && owned.has(id))
          .map((id) => [id, { id, libraryId: 'fusion', deleted: false }]),
      ),
  )
})

describe('GET /api/processes', () => {
  it('lists the workspace’s processes', async () => {
    mocks.list.mockResolvedValue([{ id: PROCESS }])
    const response = await request('GET', '/api/processes')
    expect(await response.json()).toEqual({ profiles: [{ id: PROCESS }] })
    expect(mocks.list).toHaveBeenCalledWith(WORKSPACE_ID)
  })
})

describe('POST /api/processes', () => {
  it('makes a process of the workspace’s settings, its crib explicit first and its rule sets sorted', async () => {
    const response = await request('POST', '/api/processes', VALID)
    expect(response.status).toBe(201)
    expect(mocks.create).toHaveBeenCalledWith(WORKSPACE_ID, {
      name: '3-axis aluminium',
      isDefault: true,
      materialId: MATERIAL,
      machineProfileId: MACHINE,
      stockProfileId: STOCK,
      toolCrib: [
        { kind: 'explicit', id: FUSION_V1 },
        { kind: 'implicit', id: TOOLS },
      ],
      dfmRuleSetIds: [RULES_A, RULES_B],
    })
  })

  it('takes a process that leaves every setting unset', async () => {
    const response = await request('POST', '/api/processes', {
      name: 'Bare',
      materialId: null,
    })
    expect(response.status).toBe(201)
    expect(mocks.create).toHaveBeenCalledWith(WORKSPACE_ID, {
      name: 'Bare',
      isDefault: false,
      materialId: null,
      machineProfileId: null,
      stockProfileId: null,
      toolCrib: [],
      dfmRuleSetIds: [],
    })
  })

  it.each([
    ['materialId', 'unknown_material'],
    ['machineProfileId', 'unknown_machine'],
    ['stockProfileId', 'unknown_stock'],
  ])('refuses a %s that is not the workspace’s', async (key, error) => {
    const response = await request('POST', '/api/processes', { ...VALID, [key]: THEIRS })
    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ error })
    expect(mocks.create).not.toHaveBeenCalled()
  })

  it('refuses a crib or rule sets naming what is not the workspace’s, and a process with no name', async () => {
    for (const [input, error] of [
      [{ ...VALID, toolCrib: [{ kind: 'implicit', id: THEIRS }] }, 'unknown_tool_library'],
      [{ ...VALID, toolCrib: [{ kind: 'explicit', id: THEIRS }] }, 'unknown_tool_library'],
      [{ ...VALID, toolCrib: [{ kind: 'nonsense', id: TOOLS }] }, 'unknown_tool_library'],
      [{ ...VALID, dfmRuleSetIds: [THEIRS] }, 'unknown_dfm_rule_set'],
      [{ ...VALID, name: '  ' }, 'missing_name'],
    ] as const) {
      const response = await request('POST', '/api/processes', input)
      expect(response.status).toBe(400)
      expect(await response.json()).toMatchObject({ error })
    }
    expect(mocks.create).not.toHaveBeenCalled()
    const unnamed = await request('POST', '/api/processes', { ...VALID, name: '' })
    expect(await unnamed.json()).toEqual({
      error: 'missing_name',
      message: 'Give the process a name.',
    })
  })

  it('answers 409 for a name taken, and for a default made at the same moment', async () => {
    mocks.create.mockResolvedValueOnce('duplicate_name')
    const taken = await request('POST', '/api/processes', VALID)
    expect(taken.status).toBe(409)
    expect(await taken.json()).toEqual({
      error: 'duplicate_name',
      message: 'A process with that name already exists.',
    })

    mocks.create.mockResolvedValueOnce('default_changed')
    const raced = await request('POST', '/api/processes', VALID)
    expect(raced.status).toBe(409)
    expect(await raced.json()).toMatchObject({ error: 'default_changed' })
  })

  it('answers 400 where the workspace has its most processes, in the store’s words', async () => {
    const message = 'An organization has at most 100 processes. Delete one before adding another.'
    mocks.create.mockResolvedValueOnce({ refused: 'too_many_processes', message })
    const response = await request('POST', '/api/processes', VALID)
    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({ error: 'too_many_processes', message })
  })
})

describe('PATCH /api/processes/:id', () => {
  it('lets go of a library and stands by a rule set the process holds though deleted since', async () => {
    mocks.find.mockResolvedValue({
      id: PROCESS,
      toolCrib: [
        { kind: 'implicit', id: TOOLS },
        { kind: 'implicit', id: THEIRS },
      ],
      dfmRuleSetIds: [THEIRS],
    })
    const response = await request('PATCH', `/api/processes/${PROCESS}`, {
      ...VALID,
      toolCrib: [
        { kind: 'implicit', id: TOOLS },
        { kind: 'implicit', id: THEIRS },
      ],
      dfmRuleSetIds: [THEIRS],
    })
    expect(response.status).toBe(200)
    expect(mocks.find).toHaveBeenCalledWith(WORKSPACE_ID, PROCESS)
    expect(mocks.update).toHaveBeenCalledWith(
      WORKSPACE_ID,
      PROCESS,
      expect.objectContaining({
        toolCrib: [{ kind: 'implicit', id: TOOLS }],
        dfmRuleSetIds: [THEIRS],
      }),
    )
  })

  it('answers 404 for a process that is not the workspace’s, calling it a process', async () => {
    mocks.update.mockResolvedValue('not_found')
    const response = await request('PATCH', `/api/processes/${THEIRS}`, VALID)
    expect(response.status).toBe(404)
    expect(await response.json()).toEqual({ error: 'not_found', message: 'No such process.' })
  })

  const SAVED = {
    id: PROCESS,
    name: 'Saved',
    materialId: MATERIAL,
    machineProfileId: MACHINE,
    stockProfileId: STOCK,
    toolCrib: [{ kind: 'implicit', id: TOOLS }],
    dfmRuleSetIds: [RULES_A],
  }

  it.each([true, false])(
    'keeps whether it is the default (%s) where the body leaves it out',
    async (isDefault) => {
      mocks.find.mockResolvedValue({ ...SAVED, isDefault })
      const { isDefault: _left, ...sent } = VALID
      expect((await request('PATCH', `/api/processes/${PROCESS}`, sent)).status).toBe(200)
      expect(mocks.update).toHaveBeenCalledWith(
        WORKSPACE_ID,
        PROCESS,
        expect.objectContaining({ isDefault }),
      )
    },
  )

  it('keeps the name as saved where the body leaves it out, and refuses one sent empty', async () => {
    mocks.find.mockResolvedValue({ ...SAVED, isDefault: false })
    expect((await request('PATCH', `/api/processes/${PROCESS}`, { materialId: null })).status).toBe(
      200,
    )
    expect(mocks.update).toHaveBeenLastCalledWith(
      WORKSPACE_ID,
      PROCESS,
      expect.objectContaining({ name: 'Saved', materialId: null }),
    )
    const emptied = await request('PATCH', `/api/processes/${PROCESS}`, { name: '' })
    expect(emptied.status).toBe(400)
    expect(await emptied.json()).toMatchObject({ error: 'missing_name' })
    // A new process has no name to keep.
    expect((await request('POST', '/api/processes', { materialId: null })).status).toBe(400)
  })

  it('keeps every setting the body leaves out as saved, and clears one sent null or empty', async () => {
    mocks.find.mockResolvedValue({ ...SAVED, isDefault: true })
    await request('PATCH', `/api/processes/${PROCESS}`, { name: 'Renamed' })
    expect(mocks.update).toHaveBeenLastCalledWith(WORKSPACE_ID, PROCESS, {
      name: 'Renamed',
      isDefault: true,
      materialId: MATERIAL,
      machineProfileId: MACHINE,
      stockProfileId: STOCK,
      toolCrib: [{ kind: 'implicit', id: TOOLS }],
      dfmRuleSetIds: [RULES_A],
    })

    await request('PATCH', `/api/processes/${PROCESS}`, {
      name: 'Renamed',
      isDefault: false,
      materialId: null,
      machineProfileId: null,
      stockProfileId: null,
      toolCrib: [],
      dfmRuleSetIds: [],
    })
    expect(mocks.update).toHaveBeenLastCalledWith(WORKSPACE_ID, PROCESS, {
      name: 'Renamed',
      isDefault: false,
      materialId: null,
      machineProfileId: null,
      stockProfileId: null,
      toolCrib: [],
      dfmRuleSetIds: [],
    })
  })

  it('refuses a setting the store found deleted meanwhile, as a 400', async () => {
    mocks.find.mockResolvedValue({ ...SAVED, isDefault: false })
    mocks.update.mockResolvedValue({
      refused: 'unknown_material',
      message: 'That material no longer exists.',
      field: 'material',
    })
    const response = await request('PATCH', `/api/processes/${PROCESS}`, VALID)
    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({
      error: 'unknown_material',
      message: 'That material no longer exists.',
    })
  })
})

describe('DELETE /api/processes/:id', () => {
  it('deletes any of the workspace’s processes, and answers 404 for another workspace’s', async () => {
    mocks.remove.mockResolvedValueOnce(true)
    expect((await request('DELETE', `/api/processes/${PROCESS}`)).status).toBe(204)
    expect(mocks.remove).toHaveBeenCalledWith(WORKSPACE_ID, PROCESS, [])
    mocks.remove.mockResolvedValueOnce('not_found')
    expect((await request('DELETE', `/api/processes/${THEIRS}`)).status).toBe(404)
  })
})

describe('PUT /api/processes/:id/default', () => {
  const put = (id: string, input: unknown) => request('PUT', `/api/processes/${id}/default`, input)

  it('makes one of the workspace’s processes the default, or unmarks it, answering with it', async () => {
    mocks.setDefault.mockImplementation(async (_workspaceId, id, isDefault) => ({ id, isDefault }))
    const marked = await put(PROCESS, { isDefault: true })
    expect(marked.status).toBe(200)
    expect(await marked.json()).toEqual({ id: PROCESS, isDefault: true })
    expect(mocks.setDefault).toHaveBeenCalledWith(WORKSPACE_ID, PROCESS, true)
    expect((await put(PROCESS, { isDefault: false })).status).toBe(200)
    expect(mocks.setDefault).toHaveBeenLastCalledWith(WORKSPACE_ID, PROCESS, false)
  })

  it('refuses another workspace’s process, a body that says neither, and answers a race with 409', async () => {
    mocks.setDefault.mockResolvedValueOnce('not_found')
    expect((await put(THEIRS, { isDefault: true })).status).toBe(404)
    expect((await put(PROCESS, { isDefault: 'yes' })).status).toBe(400)
    mocks.setDefault.mockResolvedValueOnce('default_changed')
    expect((await put(PROCESS, { isDefault: true })).status).toBe(409)
    expect(mocks.setDefault).toHaveBeenCalledTimes(2)
  })
})
