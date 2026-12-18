import { Hono } from 'hono'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { STAGE_REFUSALS } from './http'
import { registerPlans } from './plans'
import type * as WorkspaceRecordsModule from '../lib/workspace-records'
import type * as PartPlanDraftsModule from '../lib/part-plan-drafts'

const mocks = vi.hoisted(() => ({
  authorize: vi.fn(),
  requestDirections: vi.fn(),
  requestTilt: vi.fn(),
  savePlanDraft: vi.fn(),
  applyAssembly: vi.fn(),
  findWorkspacePart: vi.fn(),
  readEnginePlan: vi.fn(),
}))
vi.mock('../lib/workspace-records', async (original) => ({
  ...(await original<typeof WorkspaceRecordsModule>()),
  findWorkspacePart: mocks.findWorkspacePart,
}))
vi.mock('../lib/authorize', () => ({ workspaceForRequest: mocks.authorize }))
vi.mock('../lib/part-directions', () => ({
  requestDirections: mocks.requestDirections,
  requestTilt: mocks.requestTilt,
}))
vi.mock('../lib/part-plan-drafts', async (original) => ({
  ...(await original<typeof PartPlanDraftsModule>()),
  savePlanDraft: mocks.savePlanDraft,
  applyAssembly: mocks.applyAssembly,
  readEnginePlan: mocks.readEnginePlan,
}))

const partId = '978dfb11-9bdb-45c9-b80e-c6325c337d27'
const side = { x: 1, y: 0, z: 0 }
const request = (body: unknown) => {
  const app = new Hono()
  registerPlans(app)
  return app.request(`/api/parts/${partId}/directions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

beforeEach(() => {
  vi.resetAllMocks()
  mocks.authorize.mockResolvedValue({ workspace: { id: 'workspace-1' }, apiKey: 'tp_key' })
})

describe('GET /api/parts/:id/engine-plan', () => {
  const read = () => {
    const app = new Hono()
    registerPlans(app)
    return app.request(`/api/parts/${partId}/engine-plan`)
  }

  it('reads the plan for the session’s workspace, its libraries read back to that workspace’s', async () => {
    const part = { id: partId, planId: 'plan-1' }
    const plan = {
      planId: 'plan-1',
      setups: [],
      toolLibraries: [
        { name: 'Shop tools', version: 2, used: 1, deleted: false, newerVersion: null },
      ],
    }
    mocks.findWorkspacePart.mockResolvedValue(part)
    mocks.readEnginePlan.mockResolvedValue(plan)
    const response = await read()
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual(plan)
    expect(mocks.findWorkspacePart).toHaveBeenCalledWith('workspace-1', partId)
    expect(mocks.readEnginePlan).toHaveBeenCalledExactlyOnceWith('workspace-1', part, 'tp_key')
  })

  it('answers 404 not_planned while there is no plan', async () => {
    mocks.findWorkspacePart.mockResolvedValue({ id: partId, planId: null })
    mocks.readEnginePlan.mockResolvedValue(null)
    const response = await read()
    expect(response.status).toBe(404)
    expect(await response.json()).toMatchObject({ error: 'not_planned' })
  })
})

describe('POST /api/parts/:id/directions', () => {
  it('asks for the directions, and answers 202 while Toolpath analyzes them', async () => {
    mocks.requestDirections.mockResolvedValue({ directionsPending: true })
    const response = await request({ directions: [side] })
    expect(response.status).toBe(202)
    expect(await response.json()).toEqual({ directionsPending: true })
    expect(mocks.requestDirections).toHaveBeenCalledWith('workspace-1', partId, 'tp_key', [side])
  })

  it('answers 200 when there was nothing left to analyze', async () => {
    mocks.requestDirections.mockResolvedValue({ directionsPending: false })
    const response = await request({ directions: [side] })
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ directionsPending: false })
  })

  it('refuses a part past Plan as every plan edit is', async () => {
    mocks.requestDirections.mockResolvedValue('not_in_plan')
    const response = await request({ directions: [side] })
    expect(response.status).toBe(409)
    expect(await response.json()).toEqual({
      error: 'not_in_plan',
      message: STAGE_REFUSALS.not_in_plan,
    })
  })

  it('refuses a part Toolpath has', async () => {
    mocks.requestDirections.mockResolvedValue('busy')
    const response = await request({ directions: [side] })
    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({ error: 'busy' })
  })

  it.each([
    ['not_unit', 'A direction must be a unit vector.'],
    ['near_known', 'Toolpath already has that direction: use its own, exactly as served.'],
  ])('refuses a direction Toolpath would not take: %s', async (error, message) => {
    mocks.requestDirections.mockResolvedValue(error)
    const response = await request({ directions: [side] })
    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({ error, message })
  })

  it.each([{}, { directions: [] }, { directions: [{ x: 1, y: 0 }] }])(
    'refuses a request that does not say which directions, before asking: %j',
    async (body) => {
      const response = await request(body)
      expect(response.status).toBe(400)
      expect(await response.json()).toMatchObject({ error: 'invalid_directions' })
      expect(mocks.requestDirections).not.toHaveBeenCalled()
    },
  )
})

describe('PUT /api/parts/:id/stage', () => {
  it('is gone: a part moves with its assembly, at PUT /api/assemblies/:id/stage', async () => {
    const app = new Hono()
    registerPlans(app)
    const response = await app.request(`/api/parts/${partId}/stage`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ stage: 'review' }),
    })
    expect(response.status).toBe(404)
  })
})

describe('PUT /api/parts/:id/plan', () => {
  const apply = (body: unknown) => {
    const app = new Hono()
    registerPlans(app)
    return app.request(`/api/parts/${partId}/plan`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
  }
  const inputs = {
    materialId: null,
    machineProfileId: null,
    toolCrib: [],
    stock: { policy: null, profileId: null },
  }
  const plan = { setups: [], mayAddSetups: false }

  it('hands the plan and the inputs held to the save', async () => {
    mocks.savePlanDraft.mockResolvedValue({ ...plan, version: 1, stage: 'review' })
    const response = await apply({ ...plan, version: 0, inputs })
    expect(response.status).toBe(200)
    expect(mocks.savePlanDraft).toHaveBeenCalledWith(
      'workspace-1',
      'tp_key',
      partId,
      expect.objectContaining({ ...plan, version: 0, inputs }),
    )
  })

  it('refuses a plan it can’t read with 400', async () => {
    mocks.savePlanDraft.mockResolvedValue({ invalid: 'A setup needs a direction.' })
    const response = await apply({ ...plan, version: 0, inputs })
    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({
      error: 'invalid_plan',
      message: 'A setup needs a direction.',
    })
  })

  it('refuses inputs the workspace does not have with 400, naming the input', async () => {
    mocks.savePlanDraft.mockResolvedValue({
      refused: 'missing_machine',
      message: 'Choose the machine.',
      field: 'machine',
    })
    const response = await apply({ ...plan, version: 0, inputs })
    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({
      error: 'missing_machine',
      message: 'Choose the machine.',
      field: 'machine',
    })
  })

  it('refuses setups their machine can’t take with 400, naming those setups', async () => {
    const setups = [{ id: 's2', name: 'Setup 2' }]
    for (const error of ['unknown_machine', 'machine_lacks_process'] as const) {
      mocks.savePlanDraft.mockResolvedValueOnce({ error, message: 'Not that machine.', setups })
      const response = await apply({ ...plan, version: 0, inputs })
      expect(response.status).toBe(400)
      expect(await response.json()).toEqual({ error, message: 'Not that machine.', setups })
    }
  })

  it('refuses a stock body at its own status, about the stock', async () => {
    for (const [error, status] of [
      ['stock_body_taken', 409],
      ['own_body', 400],
      ['bodies_unavailable', 502],
    ] as const) {
      mocks.savePlanDraft.mockResolvedValueOnce({ error, message: 'Not that body.', status })
      const response = await apply({ ...plan, version: 0, inputs })
      expect(response.status).toBe(status)
      expect(await response.json()).toEqual({ error, message: 'Not that body.', field: 'stock' })
    }
  })
})

describe('POST /api/assemblies/:id/apply', () => {
  const assemblyId = '6b1c1d0e-3f4a-4c55-8b9e-2f1a7d3c9e10'
  const apply = (body: unknown) => {
    const app = new Hono()
    registerPlans(app)
    return app.request(`/api/assemblies/${assemblyId}/apply`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
  }
  const parts = [{ partId, setups: [], mayAddSetups: true, version: 0 }]

  it('hands every part’s plan and the unsend answer to the apply, and answers the stage after', async () => {
    const applied = {
      stage: 'review',
      parts: [{ partId, setups: [], mayAddSetups: true, version: 1 }],
    }
    mocks.applyAssembly.mockResolvedValue(applied)
    const response = await apply({ parts, unsend: true })
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual(applied)
    expect(mocks.applyAssembly).toHaveBeenCalledWith('workspace-1', 'tp_key', assemblyId, {
      parts,
      unsend: true,
    })
  })

  it('answers a part’s refusal as its own Apply would, naming the part', async () => {
    mocks.applyAssembly.mockResolvedValue({ refusal: 'stale', partId })
    mocks.findWorkspacePart.mockResolvedValue({ id: partId, name: 'Bolt' })
    const response = await apply({ parts })
    expect(response.status).toBe(409)
    expect(await response.json()).toEqual({
      error: 'stale_plan',
      message: 'Bolt: This plan was changed somewhere else. Reload it to see the latest.',
      partId,
    })
  })

  it('asks once about unsending, for the quote rather than a part', async () => {
    mocks.applyAssembly.mockResolvedValue({ refusal: 'would_unsend', partId })
    const response = await apply({ parts })
    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({ error: 'would_unsend' })
    expect(mocks.findWorkspacePart).toHaveBeenCalledOnce()
  })

  it('refuses a request naming no part with 400', async () => {
    mocks.applyAssembly.mockResolvedValue({
      refusal: { invalid: 'Send each part’s plan once.' },
      partId: null,
    })
    const response = await apply({ parts: [] })
    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({
      error: 'invalid_plan',
      message: 'Send each part’s plan once.',
      partId: null,
    })
  })
})

describe('POST /api/parts/:id/tilt', () => {
  const MILL = '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d'
  const ask = (body: unknown) => {
    const app = new Hono()
    registerPlans(app)
    return app.request(`/api/parts/${partId}/tilt`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
  }
  const answer = { maxTiltDeg: 60, covered: false, directionsPending: true }

  it('answers 202 with the tilt resolved where an analysis was sent', async () => {
    mocks.requestTilt.mockResolvedValue({ ...answer, sent: true })
    const response = await ask({ machineProfileIds: [MILL] })
    expect(response.status).toBe(202)
    expect(await response.json()).toEqual({ ...answer, sent: true })
    expect(mocks.requestTilt).toHaveBeenCalledWith('workspace-1', partId, 'tp_key', [MILL])
  })

  it('answers 200 where nothing was sent: the report answers, or another analysis is pending', async () => {
    mocks.requestTilt.mockResolvedValue({ ...answer, sent: false })
    expect((await ask({ machineProfileIds: [MILL] })).status).toBe(200)
    mocks.requestTilt.mockResolvedValue({
      maxTiltDeg: 60,
      covered: true,
      sent: false,
      directionsPending: false,
    })
    expect((await ask({ machineProfileIds: [MILL] })).status).toBe(200)
  })

  it.each([{}, { machineProfileIds: [] }, { machineProfileIds: [7] }, { machineProfileIds: 'x' }])(
    'refuses a request that does not say which machines, before asking: %j',
    async (body) => {
      const response = await ask(body)
      expect(response.status).toBe(400)
      expect(await response.json()).toMatchObject({ error: 'invalid_machines' })
      expect(mocks.requestTilt).not.toHaveBeenCalled()
    },
  )

  it('refuses machines none of which runs 3+2', async () => {
    mocks.requestTilt.mockResolvedValue('no_tilt')
    const response = await ask({ machineProfileIds: [MILL] })
    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({
      error: 'no_tilt',
      message: 'None of these machines runs 3+2.',
    })
  })

  it.each([
    ['not_found', 404],
    ['locked', 409],
    ['busy', 409],
    ['not_in_plan', 409],
    ['not_analyzed', 409],
  ] as const)('answers %s as a directions ask does, %i', async (refusal, status) => {
    mocks.requestTilt.mockResolvedValue(refusal)
    const response = await ask({ machineProfileIds: [MILL] })
    expect(response.status).toBe(status)
    expect(await response.json()).toMatchObject({ error: refusal })
  })

  it('passes on Toolpath’s refusal: a 4xx as it is, else 502', async () => {
    mocks.requestTilt.mockResolvedValue({
      error: 'analysis_unavailable',
      status: 429,
      message: 'Slow down',
    })
    expect((await ask({ machineProfileIds: [MILL] })).status).toBe(429)
    mocks.requestTilt.mockResolvedValue({
      error: 'analysis_unavailable',
      status: 503,
      message: 'x',
    })
    expect((await ask({ machineProfileIds: [MILL] })).status).toBe(502)
  })
})
