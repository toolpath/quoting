import { Hono } from 'hono'
import { MAX_ASSEMBLY_COUNT } from '@toolpath/quoting'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { registerAssemblies } from './assemblies'
import { STAGE_REFUSALS } from './http'
import type * as ShapeMarksModule from '../lib/shape-marks'
import type * as ShapeMeshesModule from '../lib/shape-meshes'

const mocks = vi.hoisted(() => ({
  authorize: vi.fn(),
  renameAssembly: vi.fn(),
  setAssemblyDefaults: vi.fn(),
  deleteAssembly: vi.fn(),
  setAssemblyStage: vi.fn(),
  setAssemblyApproval: vi.fn(),
  setAssemblyQuantity: vi.fn(),
  setAssemblyNoQuote: vi.fn(),
  setPartCount: vi.fn(),
  assemblyBodies: vi.fn(),
  shapeMeshUrl: vi.fn(),
  markShapes: vi.fn(),
  unmarkShape: vi.fn(),
}))
vi.mock('../lib/authorize', () => ({ workspaceForRequest: mocks.authorize }))
vi.mock('../lib/assemblies', () => ({
  renameAssembly: mocks.renameAssembly,
  setAssemblyDefaults: mocks.setAssemblyDefaults,
  deleteAssembly: mocks.deleteAssembly,
  setAssemblyStage: mocks.setAssemblyStage,
  setAssemblyApproval: mocks.setAssemblyApproval,
  setAssemblyQuantity: mocks.setAssemblyQuantity,
  setAssemblyNoQuote: mocks.setAssemblyNoQuote,
  setPartCount: mocks.setPartCount,
}))
vi.mock('../lib/stock-bodies', () => ({
  assemblyBodies: mocks.assemblyBodies,
}))
vi.mock('../lib/shape-marks', async (importOriginal) => ({
  NO_SUCH_BODY: (await importOriginal<typeof ShapeMarksModule>()).NO_SUCH_BODY,
  markShapes: mocks.markShapes,
  unmarkShape: mocks.unmarkShape,
}))
vi.mock('../lib/shape-meshes', async (importOriginal) => ({
  NO_SUCH_SHAPE: (await importOriginal<typeof ShapeMeshesModule>()).NO_SUCH_SHAPE,
  shapeMeshUrl: mocks.shapeMeshUrl,
}))

const assemblyId = '978dfb11-9bdb-45c9-b80e-c6325c337d27'
const send = (method: string, path: string, body?: unknown) => {
  const app = new Hono()
  registerAssemblies(app)
  return app.request(path, {
    method,
    headers: { 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
}

beforeEach(() => {
  vi.resetAllMocks()
  mocks.authorize.mockResolvedValue({ workspace: { id: 'workspace-1' }, apiKey: 'tp_key' })
})

describe('PATCH /api/assemblies/:id', () => {
  const rename = (body: unknown) => send('PATCH', `/api/assemblies/${assemblyId}`, body)

  it('renames the assembly, trimmed, answering nothing', async () => {
    mocks.renameAssembly.mockResolvedValue(true)
    const response = await rename({ name: '  Bracket  ' })
    expect(response.status).toBe(204)
    expect(mocks.renameAssembly).toHaveBeenCalledWith('workspace-1', assemblyId, 'Bracket', false)
  })

  it('refuses a blank name before asking', async () => {
    const response = await rename({ name: '  ' })
    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ error: 'missing_name' })
    expect(mocks.renameAssembly).not.toHaveBeenCalled()
  })

  it('asks before renaming on a sent quote, and unsends when told to', async () => {
    mocks.renameAssembly.mockResolvedValueOnce('would_unsend')
    const asked = await rename({ name: 'Bracket' })
    expect(asked.status).toBe(409)
    expect(await asked.json()).toMatchObject({ error: 'would_unsend' })
    mocks.renameAssembly.mockResolvedValueOnce(true)
    expect((await rename({ name: 'Bracket', unsend: true })).status).toBe(204)
    expect(mocks.renameAssembly).toHaveBeenLastCalledWith(
      'workspace-1',
      assemblyId,
      'Bracket',
      true,
    )
  })

  it('answers 404 for an assembly that is not the workspace’s, and 409 for a closed revision', async () => {
    mocks.renameAssembly.mockResolvedValueOnce('not_found')
    expect((await rename({ name: 'Bracket' })).status).toBe(404)
    mocks.renameAssembly.mockResolvedValueOnce('locked')
    expect((await rename({ name: 'Bracket' })).status).toBe(409)
  })
})

describe('DELETE /api/assemblies/:id', () => {
  const remove = (body?: unknown) => send('DELETE', `/api/assemblies/${assemblyId}`, body)

  it('deletes the assembly, answering nothing', async () => {
    mocks.deleteAssembly.mockResolvedValue(true)
    expect((await remove()).status).toBe(204)
    expect(mocks.deleteAssembly).toHaveBeenCalledWith('workspace-1', assemblyId, false)
  })

  it('asks before deleting from a sent quote, and unsends when told to', async () => {
    mocks.deleteAssembly.mockResolvedValueOnce('would_unsend')
    const asked = await remove()
    expect(asked.status).toBe(409)
    expect(await asked.json()).toMatchObject({ error: 'would_unsend' })
    mocks.deleteAssembly.mockResolvedValueOnce(true)
    expect((await remove({ unsend: true })).status).toBe(204)
    expect(mocks.deleteAssembly).toHaveBeenLastCalledWith('workspace-1', assemblyId, true)
  })

  it('answers 404 for an assembly that is not the workspace’s, and 409 for a closed revision', async () => {
    mocks.deleteAssembly.mockResolvedValueOnce('not_found')
    expect((await remove()).status).toBe(404)
    mocks.deleteAssembly.mockResolvedValueOnce('locked')
    expect((await remove()).status).toBe(409)
  })
})

describe('PUT /api/assemblies/:id/stage', () => {
  const move = (body: unknown) => send('PUT', `/api/assemblies/${assemblyId}/stage`, body)

  it('moves the assembly, answering nothing', async () => {
    mocks.setAssemblyStage.mockResolvedValue(true)
    expect((await move({ stage: 'review' })).status).toBe(204)
    expect(mocks.setAssemblyStage).toHaveBeenCalledWith('workspace-1', assemblyId, 'review')
  })

  it('refuses a stage it does not know, before asking', async () => {
    const response = await move({ stage: 'plan' })
    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ error: 'invalid_stage' })
    expect(mocks.setAssemblyStage).not.toHaveBeenCalled()
  })

  it('says why a move was refused: not a move, or a part Toolpath has not read', async () => {
    mocks.setAssemblyStage.mockResolvedValueOnce({
      error: 'not_a_move',
      message: 'This assembly is already in Review Plan.',
      status: 409,
    })
    let response = await move({ stage: 'review' })
    expect(response.status).toBe(409)
    expect(await response.json()).toEqual({
      error: 'not_a_move',
      message: 'This assembly is already in Review Plan.',
    })
    mocks.setAssemblyStage.mockResolvedValueOnce({
      error: 'analysis_unavailable',
      message: 'The model is still being read.',
      status: 409,
    })
    response = await move({ stage: 'estimate' })
    expect(response.status).toBe(409)
    expect(await response.json()).toEqual({
      error: 'analysis_unavailable',
      message: 'The model is still being read.',
    })
  })

  it('answers 404 for an assembly that is not the workspace’s, and 409 for a closed revision', async () => {
    mocks.setAssemblyStage.mockResolvedValueOnce('not_found')
    expect((await move({ stage: 'setup' })).status).toBe(404)
    mocks.setAssemblyStage.mockResolvedValueOnce('locked')
    expect((await move({ stage: 'setup' })).status).toBe(409)
  })
})

describe('PUT /api/assemblies/:id/approval', () => {
  const approve = (body: unknown) => send('PUT', `/api/assemblies/${assemblyId}/approval`, body)

  it('approves the assembly, or takes the approval back', async () => {
    mocks.setAssemblyApproval.mockResolvedValue(true)
    expect((await approve({ approved: true })).status).toBe(204)
    expect((await approve({ approved: false })).status).toBe(204)
    expect(mocks.setAssemblyApproval.mock.calls).toEqual([
      ['workspace-1', assemblyId, true],
      ['workspace-1', assemblyId, false],
    ])
  })

  it('refuses a request that does not say, and an estimate not of its inputs', async () => {
    expect((await approve({ approved: 'yes' })).status).toBe(400)
    expect(mocks.setAssemblyApproval).not.toHaveBeenCalled()
    mocks.setAssemblyApproval.mockResolvedValueOnce('plan_changed')
    const response = await approve({ approved: true })
    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({ error: 'plan_changed' })
  })
})

describe('PUT /api/assemblies/:id/quantity', () => {
  const quantify = (body: unknown) => send('PUT', `/api/assemblies/${assemblyId}/quantity`, body)

  it('sets how many are quoted', async () => {
    mocks.setAssemblyQuantity.mockResolvedValue(true)
    expect((await quantify({ quantity: 3 })).status).toBe(204)
    expect(mocks.setAssemblyQuantity).toHaveBeenCalledWith('workspace-1', assemblyId, 3)
  })

  it('refuses a quantity below 1 or above a million before asking, and one outside Estimate', async () => {
    expect((await quantify({ quantity: 0 })).status).toBe(400)
    const above = await quantify({ quantity: MAX_ASSEMBLY_COUNT + 1 })
    expect(above.status).toBe(400)
    expect(await above.json()).toMatchObject({
      error: 'invalid_quantity',
      message: expect.stringContaining('at most 1,000,000'),
    })
    expect(mocks.setAssemblyQuantity).not.toHaveBeenCalled()
    mocks.setAssemblyQuantity.mockResolvedValueOnce(true)
    expect((await quantify({ quantity: MAX_ASSEMBLY_COUNT })).status).toBe(204)
    expect(mocks.setAssemblyQuantity).toHaveBeenCalledWith(
      'workspace-1',
      assemblyId,
      MAX_ASSEMBLY_COUNT,
    )
    mocks.setAssemblyQuantity.mockResolvedValueOnce('not_in_estimate')
    const response = await quantify({ quantity: 2 })
    expect(response.status).toBe(409)
    expect(await response.json()).toEqual({
      error: 'not_in_estimate',
      message: STAGE_REFUSALS.not_in_estimate,
    })
  })
})

describe('PUT /api/assemblies/:id/no-quote', () => {
  it('leaves the assembly off the quote, refusing a request that does not say', async () => {
    mocks.setAssemblyNoQuote.mockResolvedValue(true)
    const path = `/api/assemblies/${assemblyId}/no-quote`
    expect((await send('PUT', path, { noQuote: true })).status).toBe(204)
    expect(mocks.setAssemblyNoQuote).toHaveBeenCalledExactlyOnceWith(
      'workspace-1',
      assemblyId,
      true,
    )
    expect((await send('PUT', path, {})).status).toBe(400)
  })
})

describe('PUT /api/parts/:id/count', () => {
  const count = (body: unknown) => send('PUT', `/api/parts/${assemblyId}/count`, body)

  it('sets the part’s count, asking before it unsends a sent quote', async () => {
    mocks.setPartCount.mockResolvedValueOnce(true)
    expect((await count({ count: 2 })).status).toBe(204)
    expect(mocks.setPartCount).toHaveBeenCalledWith('workspace-1', 'tp_key', assemblyId, 2, false)
    mocks.setPartCount.mockResolvedValueOnce('would_unsend')
    const asked = await count({ count: 3 })
    expect(asked.status).toBe(409)
    expect(await asked.json()).toMatchObject({ error: 'would_unsend' })
  })

  it('says why a count was refused', async () => {
    mocks.setPartCount.mockResolvedValueOnce({
      error: 'invalid_count',
      message: 'Use No quote.',
      status: 409,
    })
    const response = await count({ count: 0 })
    expect(response.status).toBe(409)
    expect(await response.json()).toEqual({ error: 'invalid_count', message: 'Use No quote.' })
  })
})

describe('PUT /api/parts/:id/stock-body', () => {
  it('is gone: a stock body is held with the plan and saved by its Apply, as any stock', async () => {
    const response = await send('PUT', `/api/parts/${assemblyId}/stock-body`, { bodyIndex: 2 })
    expect(response.status).toBe(404)
  })
})

describe('GET /api/assemblies/:id/bodies', () => {
  it('lists the file’s bodies, or says why they could not be read', async () => {
    const bodies = [
      {
        index: 0,
        name: 'Plate',
        shapeIndex: 0,
        partId: 'p',
        ownPartId: 'p',
        stockFor: [],
        placements: [
          {
            location: { x: 27, y: 30, z: -3 },
            axis: { x: -1, y: 0, z: 0 },
            refDirection: { x: 0, y: -1, z: 0 },
          },
        ],
      },
    ]
    mocks.assemblyBodies.mockResolvedValueOnce(bodies)
    const listed = await send('GET', `/api/assemblies/${assemblyId}/bodies`)
    expect(listed.status).toBe(200)
    expect(await listed.json()).toEqual({ bodies })
    expect(mocks.assemblyBodies).toHaveBeenCalledWith('workspace-1', 'tp_key', assemblyId)
    mocks.assemblyBodies.mockResolvedValueOnce({
      error: 'bodies_unavailable',
      message: 'Could not reach Toolpath for the file read.',
      status: 502,
    })
    expect((await send('GET', `/api/assemblies/${assemblyId}/bodies`)).status).toBe(502)
    mocks.assemblyBodies.mockResolvedValueOnce('not_found')
    expect((await send('GET', `/api/assemblies/${assemblyId}/bodies`)).status).toBe(404)
  })
})

describe('GET /api/assemblies/:id/shapes/:shapeIndex/mesh', () => {
  const mesh = (shapeIndex: string) =>
    send('GET', `/api/assemblies/${assemblyId}/shapes/${shapeIndex}/mesh`)

  it('answers where a shape’s display mesh is, asked of the workspace’s assembly', async () => {
    const displayMesh = {
      meshGlbUrl: 'https://storage.example/mesh.glb',
      meshPointCount: 8,
      meshTriangleCount: 12,
      faceTriangleCounts: [2, 2, 2, 2, 2, 2],
    }
    mocks.shapeMeshUrl.mockResolvedValue(displayMesh)
    const response = await mesh('2')
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual(displayMesh)
    expect(mocks.shapeMeshUrl).toHaveBeenCalledWith('workspace-1', 'tp_key', assemblyId, 2)
  })

  it('answers 404 for no mesh yet, or no such shape, and Toolpath’s status where it failed', async () => {
    mocks.shapeMeshUrl.mockResolvedValueOnce({
      error: 'not_meshed',
      message: 'This body has no display mesh yet.',
      status: 404,
    })
    const unmeshed = await mesh('0')
    expect(unmeshed.status).toBe(404)
    expect(await unmeshed.json()).toEqual({
      error: 'not_meshed',
      message: 'This body has no display mesh yet.',
    })
    mocks.shapeMeshUrl.mockResolvedValueOnce({
      error: 'mesh_unavailable',
      message: 'Could not read this body’s mesh.',
      status: 410,
    })
    expect((await mesh('0')).status).toBe(410)
  })

  it('finds no shape at an index that is not one, asking nothing', async () => {
    for (const index of ['-1', '1.5', 'first']) {
      const response = await mesh(index)
      expect(response.status).toBe(404)
      expect(await response.json()).toMatchObject({ error: 'not_found' })
    }
    expect(mocks.shapeMeshUrl).not.toHaveBeenCalled()
  })
})

describe('marking shapes', () => {
  const mark = (shape: string, body?: unknown) =>
    send('POST', `/api/assemblies/${assemblyId}/shapes/${shape}/mark`, body)
  const unmark = (shape: string, body?: unknown) =>
    send('POST', `/api/assemblies/${assemblyId}/shapes/${shape}/unmark`, body)
  const markAll = (body?: unknown) =>
    send('POST', `/api/assemblies/${assemblyId}/shapes/mark-all`, body)

  it('marks a shape, every shape, or unmarks one, answering nothing', async () => {
    mocks.markShapes.mockResolvedValue(true)
    mocks.unmarkShape.mockResolvedValue(true)
    expect((await mark('2')).status).toBe(204)
    expect(mocks.markShapes).toHaveBeenLastCalledWith('workspace-1', 'tp_key', assemblyId, 2, false)
    expect((await markAll({ unsend: true })).status).toBe(204)
    expect(mocks.markShapes).toHaveBeenLastCalledWith(
      'workspace-1',
      'tp_key',
      assemblyId,
      'all',
      true,
    )
    expect((await unmark('0', { unsend: true })).status).toBe(204)
    expect(mocks.unmarkShape).toHaveBeenLastCalledWith('workspace-1', 'tp_key', assemblyId, 0, true)
  })

  it('asks before changing a sent quote, and refuses past Plan Part', async () => {
    mocks.unmarkShape.mockResolvedValueOnce('would_unsend').mockResolvedValueOnce('not_in_plan')
    const asked = await unmark('1')
    expect(asked.status).toBe(409)
    expect(await asked.json()).toMatchObject({ error: 'would_unsend' })
    const refused = await unmark('1')
    expect(refused.status).toBe(409)
    expect(await refused.json()).toEqual({
      error: 'not_in_plan',
      message: STAGE_REFUSALS.not_in_plan,
    })
  })

  it('says why a shape can’t be marked, and finds none at an index that is not one', async () => {
    mocks.markShapes.mockResolvedValueOnce({
      error: 'not_made',
      message: 'Toolpath has not made this body a part yet, so it can’t be marked.',
      status: 409,
    })
    const refused = await mark('3')
    expect(refused.status).toBe(409)
    expect(await refused.json()).toMatchObject({ error: 'not_made' })
    for (const shape of ['-1', '1.5', 'x']) {
      const response = await mark(shape)
      expect(response.status).toBe(404)
      expect(await response.json()).toMatchObject({ error: 'not_found' })
    }
    expect(mocks.markShapes).toHaveBeenCalledOnce()
    mocks.markShapes.mockResolvedValueOnce('locked').mockResolvedValueOnce('not_found')
    expect((await markAll()).status).toBe(409)
    expect((await markAll()).status).toBe(404)
  })
})

describe('PUT /api/assemblies/:id/defaults', () => {
  const defaults = {
    machineProfileId: '9c3e4f5a-6b7c-4d8e-9f0a-1b2c3d4e5f6a',
    toolCrib: [{ kind: 'implicit', id: 'lib' }],
    workholding: 'vacuumTable',
  }
  const put = (body: unknown) => send('PUT', `/api/assemblies/${assemblyId}/defaults`, body)

  it('sets the assembly’s defaults for the session’s workspace, answering nothing', async () => {
    mocks.setAssemblyDefaults.mockResolvedValue(true)
    const response = await put(defaults)
    expect(response.status).toBe(204)
    expect(mocks.setAssemblyDefaults).toHaveBeenCalledWith('workspace-1', assemblyId, defaults)
  })

  it('answers 404 for an assembly the workspace does not have, and 409 on a closed revision', async () => {
    mocks.setAssemblyDefaults.mockResolvedValueOnce('not_found').mockResolvedValueOnce('locked')
    expect((await put(defaults)).status).toBe(404)
    expect((await put(defaults)).status).toBe(409)
  })

  it('refuses a machine or crib the workspace does not have with 400, naming the input', async () => {
    mocks.setAssemblyDefaults.mockResolvedValue({
      refused: 'unknown_machine',
      message: 'That machine no longer exists.',
      field: 'machine',
    })
    const response = await put(defaults)
    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({
      error: 'unknown_machine',
      message: 'That machine no longer exists.',
      field: 'machine',
    })
  })
})
