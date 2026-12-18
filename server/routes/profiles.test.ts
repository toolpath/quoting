import { Hono } from 'hono'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_PROFILE_DELIVERIES, PROFILE_LIMITS } from '../../src/quotes/offer'
import { MAX_PROCESSES } from '../lib/process-usage'
import * as profiles from '../lib/profiles'
import { registerProfiles } from './profiles'

const { mocks, store } = vi.hoisted(() => ({
  mocks: {
    workspaceForRequest: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    estimate: { list: vi.fn(), create: vi.fn(), update: vi.fn(), remove: vi.fn() },
  },
  store: () => ({ list: vi.fn(), create: vi.fn(), update: vi.fn(), remove: vi.fn() }),
}))

vi.mock('../lib/authorize', () => ({ workspaceForRequest: mocks.workspaceForRequest }))
vi.mock('../lib/templates', () => ({ findWorkspaceTemplate: vi.fn() }))
vi.mock('../lib/profiles', () => ({
  dfmRuleSets: store(),
  estimateProfiles: mocks.estimate,
  machineProfiles: { ...store(), find: vi.fn() },
  materials: store(),
  stockProfiles: store(),
  implicitToolLibraries: { ...store(), create: mocks.create, update: mocks.update },
}))

const WORKSPACE_ID = '00000000-0000-4000-8000-000000000001'
const TOOLS = { drill: { enabled: true, inch: { enabled: true } } }

const post = (input: unknown) => {
  const app = new Hono()
  registerProfiles(app)
  return app.request('/api/implicit-tool-libraries', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(input),
  })
}

beforeEach(() => {
  vi.resetAllMocks()
  mocks.workspaceForRequest.mockResolvedValue({ workspace: { id: WORKSPACE_ID }, apiKey: 'key' })
  mocks.create.mockImplementation(async (_workspaceId: string, input: Record<string, unknown>) => ({
    id: 'library',
    ...input,
  }))
  mocks.update.mockImplementation(
    async (_workspaceId: string, id: string, input: Record<string, unknown>) => ({ id, ...input }),
  )
})

describe('a DFM rule set', () => {
  it('has no default to set: none is every set, so there is no route for one', async () => {
    const app = new Hono()
    registerProfiles(app)
    const response = await app.request(
      '/api/dfm-rule-sets/00000000-0000-4000-8000-0000000000aa/default',
      {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ isDefault: true }),
      },
    )
    expect(response.status).toBe(404)
  })
})

describe('POST /api/implicit-tool-libraries', () => {
  it('answers 409 for a name the library store refuses, another library of either kind having it', async () => {
    mocks.create.mockResolvedValue('duplicate_name')
    const response = await post({ name: 'Fusion tools', settings: TOOLS })
    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({ error: 'duplicate_name' })
    expect(mocks.create).toHaveBeenCalledWith(
      WORKSPACE_ID,
      expect.objectContaining({ name: 'Fusion tools' }),
    )
  })

  it('keeps a tool list per material, dropping a family no material can be', async () => {
    const aluminium = { drill: { enabled: true, inch: { enabled: true, maxDiameter: 12.7 } } }
    const response = await post({
      name: 'Shop tools',
      settings: TOOLS,
      materialFamilies: [],
      materialSettings: { N: aluminium, Q: TOOLS },
    })
    expect(response.status).toBe(201)
    expect(mocks.create).toHaveBeenCalledWith(WORKSPACE_ID, {
      name: 'Shop tools',
      settings: TOOLS,
      materialFamilies: [],
      materialSettings: { N: aluminium },
    })
  })

  it('drops the list of a material the library is no longer for, even one that does not parse', async () => {
    const aluminium = { drill: { enabled: true, inch: { enabled: true, maxDiameter: 12.7 } } }
    const response = await post({
      name: 'Aluminium tools',
      settings: TOOLS,
      materialFamilies: ['N'],
      materialSettings: {
        N: aluminium,
        P: TOOLS,
        M: { drill: { enabled: true, inch: { enabled: true, maxDiameter: -1 } } },
      },
    })
    expect(response.status).toBe(201)
    expect(mocks.create).toHaveBeenCalledWith(
      WORKSPACE_ID,
      expect.objectContaining({ materialFamilies: ['N'], materialSettings: { N: aluminium } }),
    )
  })

  it('refuses a material’s list that does not parse, naming its material', async () => {
    const response = await post({
      name: 'Broken',
      settings: TOOLS,
      materialFamilies: [],
      materialSettings: {
        P: { drill: { enabled: true, inch: { enabled: true, maxDiameter: -1 } } },
      },
    })
    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({
      error: 'invalid_settings',
      message: expect.stringMatching(/^Steel \(P\): /),
    })
    expect(mocks.create).not.toHaveBeenCalled()
  })

  it('takes a library with no material lists as one with none', async () => {
    await post({ name: 'Shop tools', settings: TOOLS, materialFamilies: [] })
    expect(mocks.create).toHaveBeenCalledWith(
      WORKSPACE_ID,
      expect.objectContaining({ materialSettings: {} }),
    )
  })
})

describe('PATCH /api/implicit-tool-libraries/:id', () => {
  const ID = '00000000-0000-4000-8000-0000000000bb'
  const patch = (input: unknown) => {
    const app = new Hono()
    registerProfiles(app)
    return app.request(`/api/implicit-tool-libraries/${ID}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(input),
    })
  }

  it('renames through the library store, answering 409 for a name it refuses', async () => {
    expect((await patch({ name: 'Shop tools', settings: TOOLS })).status).toBe(200)
    expect(mocks.update).toHaveBeenCalledWith(
      WORKSPACE_ID,
      ID,
      expect.objectContaining({ name: 'Shop tools' }),
    )
    mocks.update.mockResolvedValue('duplicate_name')
    const response = await patch({ name: 'Fusion tools', settings: TOOLS })
    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({ error: 'duplicate_name' })
  })
})

describe('an estimate profile’s NRE and delivery options', () => {
  const PROFILE = '00000000-0000-4000-8000-0000000000bb'
  const RATES = { name: 'Rates', machiningRatePerHour: 120, nre: 75.5, setupCost: 90 }
  const option = (id: string, fields: Record<string, unknown> = {}) => ({
    id,
    name: `Delivery ${id}`,
    businessDays: 7,
    markupPercent: 10,
    onNewQuotes: false,
    ...fields,
  })
  const send = (method: 'POST' | 'PATCH', input: unknown) => {
    const app = new Hono()
    registerProfiles(app)
    const path = method === 'POST' ? '/api/estimate-profiles' : `/api/estimate-profiles/${PROFILE}`
    return app.request(path, {
      method,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(input),
    })
  }

  beforeEach(() => {
    mocks.estimate.create.mockImplementation(
      async (_workspaceId: string, input: Record<string, unknown>) => ({
        id: PROFILE,
        deliveries: DEFAULT_PROFILE_DELIVERIES,
        ...input,
      }),
    )
    mocks.estimate.update.mockImplementation(
      async (_workspaceId: string, id: string, input: Record<string, unknown>) => ({
        id,
        ...input,
      }),
    )
  })

  it.each([0.1, 3, '0.8334'])('accepts feed override %s', async (feedOverride) => {
    const sent = { ...RATES, feedOverride }
    for (const method of ['POST', 'PATCH'] as const) {
      const response = await send(method, sent)
      expect(response.status).toBe(method === 'POST' ? 201 : 200)
      expect(await response.json()).toMatchObject({
        feedOverride: typeof feedOverride === 'string' ? 0.833 : feedOverride,
      })
    }
  })

  it.each([null, 0, 0.099, 3.001, 'Infinity', '85%', {}])(
    'rejects feed override %j',
    async (feedOverride) => {
      const response = await send('PATCH', { ...RATES, feedOverride })
      expect(response.status).toBe(400)
      expect(await response.json()).toMatchObject({ error: 'invalid_feed_override' })
      expect(mocks.estimate.update).not.toHaveBeenCalled()
    },
  )

  it('lists each profile with its NRE and its delivery options', async () => {
    const profile = {
      id: PROFILE,
      ...RATES,
      templateId: null,
      deliveries: DEFAULT_PROFILE_DELIVERIES,
    }
    mocks.estimate.list.mockResolvedValue([profile])
    const app = new Hono()
    registerProfiles(app)
    const response = await app.request('/api/estimate-profiles')
    expect(await response.json()).toEqual({ profiles: [profile] })
  })

  it('writes the delivery options and the switch as sent, names trimmed', async () => {
    const deliveries = {
      useDefaults: false,
      options: [option('a', { name: ' Weekend ', onNewQuotes: true }), option('b')],
    }
    const stored = {
      useDefaults: false,
      options: [option('a', { name: 'Weekend', onNewQuotes: true }), option('b')],
    }
    const response = await send('PATCH', { ...RATES, deliveries })
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      id: PROFILE,
      ...RATES,
      templateId: null,
      deliveries: stored,
    })
    expect(mocks.estimate.update).toHaveBeenCalledExactlyOnceWith(WORKSPACE_ID, PROFILE, {
      ...RATES,
      templateId: null,
      deliveries: stored,
    })
  })

  it('sends no delivery options for a body without them: a new profile takes the defaults, a saved one keeps its own', async () => {
    const created = await send('POST', RATES)
    expect(created.status).toBe(201)
    expect(await created.json()).toMatchObject({
      nre: 75.5,
      deliveries: DEFAULT_PROFILE_DELIVERIES,
    })
    expect((await send('PATCH', RATES)).status).toBe(200)
    for (const store of [mocks.estimate.create, mocks.estimate.update]) {
      expect(store.mock.lastCall?.at(-1)).toEqual({ ...RATES, templateId: null })
    }
  })

  it('validates and stores default line items, and distinguishes omission from clearing them', async () => {
    const item = { id: crypto.randomUUID(), name: ' Inspection ', amount: 25.126, scope: 'quote' }
    const bad = [[item, item], [{ ...item, amount: -1 }], [{ ...item, scope: 'assembly' }]]
    for (const defaultLineItems of bad) {
      const response = await send('PATCH', { ...RATES, defaultLineItems })
      expect(response.status).toBe(400)
      expect(await response.json()).toMatchObject({ error: 'invalid_default_line_items' })
    }
    expect(mocks.estimate.update).not.toHaveBeenCalled()

    expect((await send('POST', { ...RATES, defaultLineItems: [item] })).status).toBe(201)
    expect(mocks.estimate.create.mock.lastCall?.at(-1)).toMatchObject({
      defaultLineItems: [{ ...item, name: 'Inspection', amount: 25.13 }],
    })
    expect((await send('PATCH', RATES)).status).toBe(200)
    expect(mocks.estimate.update.mock.lastCall?.at(-1)).not.toHaveProperty('defaultLineItems')
    expect((await send('PATCH', { ...RATES, defaultLineItems: [] })).status).toBe(200)
    expect(mocks.estimate.update.mock.lastCall?.at(-1)).toMatchObject({ defaultLineItems: [] })
  })

  it('refuses a 9th option, a 7th tick and a name used twice, storing nothing', async () => {
    const options = (count: number, fields: Record<string, unknown> = {}) =>
      Array.from({ length: count }, (_, at) => option(`o${at}`, fields))
    expect(PROFILE_LIMITS).toMatchObject({ options: 8, onNewQuotes: 6 })
    const refused = [
      options(9),
      options(7, { onNewQuotes: true }),
      [option('a', { name: 'Weekend' }), option('b', { name: 'weekend' })],
      [option('a', { businessDays: 0 })],
    ]
    for (const tooMany of refused) {
      for (const method of ['POST', 'PATCH'] as const) {
        const response = await send(method, {
          ...RATES,
          deliveries: { useDefaults: true, options: tooMany },
        })
        expect(response.status).toBe(400)
        expect(await response.json()).toMatchObject({ error: 'invalid_deliveries' })
      }
    }
    // The limits themselves are taken.
    expect(
      (await send('PATCH', { ...RATES, deliveries: { useDefaults: true, options: options(8) } }))
        .status,
    ).toBe(200)
    expect(mocks.estimate.create).not.toHaveBeenCalled()
    expect(mocks.estimate.update).toHaveBeenCalledOnce()
  })
})

describe('DELETE a setting processes use', () => {
  const PROFILE = '00000000-0000-4000-8000-0000000000bb'
  const USING = [
    { id: 'p1', name: '3-axis aluminium', isDefault: true },
    { id: 'p2', name: 'Prototype', isDefault: false },
  ]
  const remove = (path: string, input?: unknown) => {
    const app = new Hono()
    registerProfiles(app)
    return app.request(`${path}/${PROFILE}`, {
      method: 'DELETE',
      ...(input === undefined
        ? {}
        : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(input) }),
    })
  }

  it.each([
    ['/api/materials', profiles.materials],
    ['/api/machine-profiles', profiles.machineProfiles],
    ['/api/stock-profiles', profiles.stockProfiles],
    ['/api/implicit-tool-libraries', profiles.implicitToolLibraries],
    ['/api/dfm-rule-sets', profiles.dfmRuleSets],
  ])(
    '%s answers 409 with the processes, then deletes them with it once confirmed',
    async (path, store) => {
      const removeStore = vi.mocked(store.remove)
      removeStore.mockResolvedValueOnce({ usedByProcesses: USING }).mockResolvedValueOnce(true)

      const asked = await remove(path)
      expect(asked.status).toBe(409)
      expect(await asked.json()).toMatchObject({ error: 'used_by_processes', processes: USING })
      expect(removeStore).toHaveBeenLastCalledWith(WORKSPACE_ID, PROFILE, [])

      expect((await remove(path, { deleteProcesses: ['p1', 'p2'] })).status).toBe(204)
      expect(removeStore).toHaveBeenLastCalledWith(WORKSPACE_ID, PROFILE, ['p1', 'p2'])
    },
  )

  it('confirms no process by anything but a list of ids, `true` included', async () => {
    const removeStore = vi.mocked(profiles.materials.remove)
    removeStore.mockResolvedValue(true)
    for (const deleteProcesses of [true, 'yes', 'p1']) {
      await remove('/api/materials', { deleteProcesses })
      expect(removeStore).toHaveBeenLastCalledWith(WORKSPACE_ID, PROFILE, [])
    }
    await remove('/api/materials', { deleteProcesses: ['p1', 7] })
    expect(removeStore).toHaveBeenLastCalledWith(WORKSPACE_ID, PROFILE, ['p1'])
    // As many as a workspace may have are read.
    const many = Array.from({ length: MAX_PROCESSES + 1 }, (_, index) => `p${index}`)
    await remove('/api/materials', { deleteProcesses: many.slice(0, MAX_PROCESSES) })
    expect(removeStore).toHaveBeenLastCalledWith(
      WORKSPACE_ID,
      PROFILE,
      many.slice(0, MAX_PROCESSES),
    )
  })

  it('refuses a confirmation longer than any workspace’s processes, deleting nothing', async () => {
    const removeStore = vi.mocked(profiles.materials.remove)
    const many = Array.from({ length: MAX_PROCESSES + 1 }, (_, index) => `p${index}`)
    const response = await remove('/api/materials', { deleteProcesses: many })
    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({
      error: 'invalid_confirmation',
      message: `A delete confirms at most ${MAX_PROCESSES} processes, as many as an organization has.`,
    })
    expect(removeStore).not.toHaveBeenCalled()
  })

  it('still calls an unknown one a profile', async () => {
    vi.mocked(profiles.materials.remove).mockResolvedValue('not_found')
    expect(await (await remove('/api/materials')).json()).toEqual({
      error: 'not_found',
      message: 'No such profile.',
    })
  })
})

describe('a machine’s processes and tilt', () => {
  const send = (method: 'POST' | 'PATCH', input: unknown) => {
    const app = new Hono()
    registerProfiles(app)
    return app.request(`/api/machine-profiles${method === 'PATCH' ? `/${PROFILE_ID}` : ''}`, {
      method,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(input),
    })
  }
  const PROFILE_ID = '00000000-0000-4000-8000-0000000000bb'
  const machine = { name: 'Lathe', maxRpm: 4000, toolChangeSeconds: 2 }

  beforeEach(() => {
    vi.mocked(profiles.machineProfiles.create).mockImplementation(async (_workspace, input) => ({
      id: 'made',
      processes: ['3axis'],
      maxTiltDeg: null,
      ...input,
    }))
    vi.mocked(profiles.machineProfiles.update).mockImplementation(
      async (_workspace, id, input) => ({
        id,
        processes: ['3axis'],
        maxTiltDeg: null,
        ...input,
      }),
    )
    vi.mocked(profiles.machineProfiles.find).mockResolvedValue(null)
  })
  /** The machine as saved, read by an edit sending only one of processes and tilt. */
  const saved = (processes: Array<string>, maxTiltDeg: number | null) =>
    vi
      .mocked(profiles.machineProfiles.find)
      .mockResolvedValue({ processes, maxTiltDeg } as Awaited<
        ReturnType<typeof profiles.machineProfiles.find>
      >)

  it('keeps the processes sent, each once, in their own order', async () => {
    const response = await send('POST', { ...machine, processes: ['3+2', '3axis'], maxTiltDeg: 30 })
    expect(response.status).toBe(201)
    expect(profiles.machineProfiles.create).toHaveBeenCalledWith(WORKSPACE_ID, {
      ...machine,
      processes: ['3axis', '3+2'],
      maxTiltDeg: 30,
    })
  })

  it('runs 3 axis and 3+2 tilting 90° on a new machine that names neither; a saved one keeps its own', async () => {
    await send('POST', machine)
    expect(profiles.machineProfiles.create).toHaveBeenCalledWith(WORKSPACE_ID, {
      ...machine,
      processes: ['3axis', '3+2'],
      maxTiltDeg: 90,
    })
    await send('PATCH', machine)
    expect(profiles.machineProfiles.update).toHaveBeenCalledWith(WORKSPACE_ID, PROFILE_ID, machine)
    expect(profiles.machineProfiles.find).not.toHaveBeenCalled()
  })

  it('stores no tilt for a machine without 3+2, whatever is sent', async () => {
    await send('POST', { ...machine, processes: ['3axis'], maxTiltDeg: 45 })
    expect(profiles.machineProfiles.create).toHaveBeenCalledWith(WORKSPACE_ID, {
      ...machine,
      processes: ['3axis'],
      maxTiltDeg: null,
    })
  })

  it('reads the one left out of an edit from the machine as saved', async () => {
    saved(['3axis', '3+2'], 60)
    await send('PATCH', { ...machine, maxTiltDeg: 45 })
    expect(profiles.machineProfiles.update).toHaveBeenLastCalledWith(WORKSPACE_ID, PROFILE_ID, {
      ...machine,
      processes: ['3axis', '3+2'],
      maxTiltDeg: 45,
    })
    await send('PATCH', { ...machine, processes: ['3axis', '3+2'] })
    expect(profiles.machineProfiles.update).toHaveBeenLastCalledWith(WORKSPACE_ID, PROFILE_ID, {
      ...machine,
      processes: ['3axis', '3+2'],
      maxTiltDeg: 60,
    })
    // Turning 3+2 on a machine that had none needs its tilt.
    saved(['3axis'], null)
    const response = await send('PATCH', { ...machine, processes: ['3axis', '3+2'] })
    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ error: 'invalid_tilt' })
  })

  it.each([[0], [-5], [181], ['far'], [null]])(
    'refuses a 3+2 machine tilting %j: above 0 and at most 180',
    async (maxTiltDeg) => {
      const response = await send('POST', { ...machine, processes: ['3+2'], maxTiltDeg })
      expect(response.status).toBe(400)
      expect(await response.json()).toMatchObject({ error: 'invalid_tilt' })
      expect(profiles.machineProfiles.create).not.toHaveBeenCalled()
    },
  )

  it('refuses a new 3+2 machine naming no tilt', async () => {
    const response = await send('POST', { ...machine, processes: ['3+2'] })
    expect(await response.json()).toMatchObject({ error: 'invalid_tilt' })
  })

  it.each([[[]], [['3axis', '3axis']], [['5axis']], [['turning']], [['3+1']], ['3axis'], [null]])(
    'refuses %j: at least one, each once, of those Toolpath names',
    async (processes) => {
      const response = await send('POST', { ...machine, processes })
      expect(response.status).toBe(400)
      expect(await response.json()).toMatchObject({ error: 'invalid_processes' })
      expect(profiles.machineProfiles.create).not.toHaveBeenCalled()
    },
  )
})
