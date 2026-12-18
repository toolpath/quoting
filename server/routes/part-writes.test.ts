import { Hono } from 'hono'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { registerQuotes } from './quotes'
import type * as PartEstimatesModule from '../lib/part-estimates'
import type * as ProfilesModule from '../lib/profiles'

const mocks = vi.hoisted(() => ({
  authorize: vi.fn(),
  renamePart: vi.fn(),
  savePartEstimate: vi.fn(),
  setRowColor: vi.fn(),
  storedDirectionColors: vi.fn(),
  findProfile: vi.fn(),
}))
vi.mock('../lib/authorize', () => ({ workspaceForRequest: mocks.authorize }))
vi.mock('../lib/part-estimates', async (original) => ({
  ...(await original<typeof PartEstimatesModule>()),
  renamePart: mocks.renamePart,
  savePartEstimate: mocks.savePartEstimate,
  setRowColor: mocks.setRowColor,
  storedDirectionColors: mocks.storedDirectionColors,
}))
vi.mock('../lib/profiles', async (original) => {
  const profiles = await original<typeof ProfilesModule>()
  return {
    ...profiles,
    estimateProfiles: { ...profiles.estimateProfiles, find: mocks.findProfile },
  }
})

const partId = '978dfb11-9bdb-45c9-b80e-c6325c337d27'
const send = (method: string, path: string, body: unknown) => {
  const app = new Hono()
  registerQuotes(app)
  return app.request(path, {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

beforeEach(() => {
  vi.resetAllMocks()
  mocks.authorize.mockResolvedValue({ workspace: { id: 'workspace-1' }, apiKey: 'tp_key' })
})

/*
  A part's stage, No quote, quantity and approval are its assembly's, written at
  `/api/assemblies/:id/…` (`server/routes/assemblies.ts`). The part routes that used to pass them
  on do not take them any more.
*/
describe('part writes that were its assembly’s', () => {
  it('PATCH /api/parts/:id renames the part, and No quote is not taken', async () => {
    mocks.renamePart.mockResolvedValue(true)
    const renamed = await send('PATCH', `/api/parts/${partId}`, { name: ' Bracket ' })
    expect(renamed.status).toBe(200)
    expect(await renamed.json()).toEqual({ name: 'Bracket' })
    expect(mocks.renamePart).toHaveBeenCalledExactlyOnceWith('workspace-1', partId, 'Bracket')

    const noQuote = await send('PATCH', `/api/parts/${partId}`, { noQuote: true })
    expect(noQuote.status).toBe(400)
    expect(await noQuote.json()).toMatchObject({ error: 'missing_name' })
    expect(mocks.renamePart).toHaveBeenCalledOnce()
  })

  it('PUT /api/parts/:id/estimate saves the lines alone, never a quantity or an approval', async () => {
    mocks.savePartEstimate.mockResolvedValue({ quantity: 1 })
    const response = await send('PUT', `/api/parts/${partId}/estimate`, {
      patches: { action: { total: 10 } },
      userLines: [],
      assemblyQuantity: 4,
      completed: true,
    })
    expect(response.status).toBe(200)
    expect(mocks.savePartEstimate).toHaveBeenCalledExactlyOnceWith('workspace-1', partId, {
      patches: { action: { total: 10 } },
      userLines: [],
    })
  })
})

describe('PUT /api/parts/:id/estimate with an estimate profile of the part’s own', () => {
  const ours = '0b7a2a52-3f0e-4a8e-9a43-6a3c2d9c8e11'
  const theirs = '5f1c0a8e-2b6d-4c7e-8f90-1a2b3c4d5e6f'

  beforeEach(() => {
    mocks.savePartEstimate.mockResolvedValue({ quantity: 1 })
    // One of the workspace's; any other id, another workspace's or none, is not found for it.
    mocks.findProfile.mockImplementation(async (workspaceId: string, id: string) =>
      workspaceId === 'workspace-1' && id === ours ? { id } : null,
    )
  })

  it('saves one of the workspace’s, and null to follow the quote’s again', async () => {
    expect(
      (await send('PUT', `/api/parts/${partId}/estimate`, { estimateProfileId: ours })).status,
    ).toBe(200)
    expect(mocks.savePartEstimate).toHaveBeenLastCalledWith('workspace-1', partId, {
      estimateProfileId: ours,
    })
    expect(
      (await send('PUT', `/api/parts/${partId}/estimate`, { estimateProfileId: null })).status,
    ).toBe(200)
    expect(mocks.savePartEstimate).toHaveBeenLastCalledWith('workspace-1', partId, {
      estimateProfileId: null,
    })
  })

  it.each([theirs, 'not-an-id'])(
    'refuses %s, as the quote’s own profile route does',
    async (id) => {
      const response = await send('PUT', `/api/parts/${partId}/estimate`, { estimateProfileId: id })
      expect(response.status).toBe(400)
      expect(await response.json()).toMatchObject({ error: 'missing_estimate_profile' })
      expect(mocks.savePartEstimate).not.toHaveBeenCalled()
    },
  )
})

describe('part feed override', () => {
  it.each([0.1, 3, '0.7236', null, undefined])(
    'saves %s with omission and reset distinct',
    async (feedOverride) => {
      mocks.savePartEstimate.mockResolvedValue({})
      const response = await send('PUT', `/api/parts/${partId}/estimate`, { feedOverride })
      expect(response.status).toBe(200)
      expect(mocks.savePartEstimate).toHaveBeenCalledExactlyOnceWith(
        'workspace-1',
        partId,
        feedOverride === undefined
          ? {}
          : { feedOverride: typeof feedOverride === 'string' ? 0.724 : feedOverride },
      )
    },
  )

  it.each([0, 0.0999, 3.001, 'Infinity', '', '80%', '0.9rpm', []])(
    'rejects %j before a write',
    async (feedOverride) => {
      const response = await send('PUT', `/api/parts/${partId}/estimate`, { feedOverride })
      expect(response.status).toBe(400)
      expect(await response.json()).toMatchObject({ error: 'invalid_feed_override' })
      expect(mocks.savePartEstimate).not.toHaveBeenCalled()
    },
  )
})

describe('PUT /api/parts/:id/row-color', () => {
  const frame = JSON.stringify(['s1', 1, 0, 0])

  it('picks a row’s colour in the workspace’s part, answering every row colour', async () => {
    const colors = [{ row: frame, color: 0x00ff00 }]
    mocks.setRowColor.mockResolvedValue(colors)
    const response = await send('PUT', `/api/parts/${partId}/row-color`, {
      row: frame,
      color: 0x00ff00,
    })
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ rowColors: colors })
    expect(mocks.setRowColor).toHaveBeenCalledExactlyOnceWith(
      'workspace-1',
      partId,
      frame,
      0x00ff00,
      undefined,
    )
  })

  it('takes a row back to its own colour with null', async () => {
    mocks.setRowColor.mockResolvedValue([])
    const response = await send('PUT', `/api/parts/${partId}/row-color`, { row: 's1', color: null })
    expect(response.status).toBe(200)
    expect(mocks.setRowColor).toHaveBeenCalledExactlyOnceWith(
      'workspace-1',
      partId,
      's1',
      null,
      undefined,
    )
  })

  it('moves a turned frame’s colour in one write, the row it was named', async () => {
    mocks.setRowColor.mockResolvedValue([{ row: frame, color: 9 }])
    const turned = JSON.stringify(['s1', 0, -1, 0])
    const response = await send('PUT', `/api/parts/${partId}/row-color`, {
      row: turned,
      color: 9,
      from: frame,
    })
    expect(response.status).toBe(200)
    expect(mocks.setRowColor).toHaveBeenCalledExactlyOnceWith(
      'workspace-1',
      partId,
      turned,
      9,
      frame,
    )
  })

  it('refuses what is not a row and a colour, or none, asking nothing', async () => {
    for (const sent of [
      { row: '', color: 1 },
      { row: 'x'.repeat(257), color: 1 },
      { row: 7, color: 1 },
      { row: 's\u0000', color: 1 },
      { row: 's1', color: 0x1000000 },
      { row: 's1', color: 1.5 },
      { row: 's1' },
      { row: 's1', color: 1, from: '' },
      { row: 's1', color: 1, from: 'a\nb' },
    ]) {
      const response = await send('PUT', `/api/parts/${partId}/row-color`, sent)
      expect(response.status).toBe(400)
      expect(await response.json()).toMatchObject({ error: 'invalid_color' })
    }
    expect(mocks.setRowColor).not.toHaveBeenCalled()
  })

  it('refuses a locked revision and a part not the workspace’s', async () => {
    mocks.setRowColor.mockResolvedValueOnce('locked')
    expect(
      (await send('PUT', `/api/parts/${partId}/row-color`, { row: 's1', color: 1 })).status,
    ).toBe(409)
    mocks.setRowColor.mockResolvedValueOnce('not_found')
    expect(
      (await send('PUT', `/api/parts/${partId}/row-color`, { row: 's1', color: 1 })).status,
    ).toBe(404)
  })
})

describe('PUT /api/parts/:id/direction-color, for tabs of the previous release', () => {
  const up = { x: 0, y: 0, z: 1 }

  it('takes a direction’s colour and saves nothing, answering the part’s stored ones', async () => {
    mocks.storedDirectionColors.mockResolvedValue([{ direction: up, color: 2 }])
    const response = await send('PUT', `/api/parts/${partId}/direction-color`, {
      direction: up,
      color: 7,
    })
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ directionColors: [{ direction: up, color: 2 }] })
    expect(mocks.storedDirectionColors).toHaveBeenCalledExactlyOnceWith('workspace-1', partId)
    expect(mocks.setRowColor).not.toHaveBeenCalled()
  })

  it('refuses what that release refused, and a part not the workspace’s or locked', async () => {
    const bad = await send('PUT', `/api/parts/${partId}/direction-color`, {
      direction: 1,
      color: 1,
    })
    expect(bad.status).toBe(400)
    expect(mocks.storedDirectionColors).not.toHaveBeenCalled()
    mocks.storedDirectionColors.mockResolvedValueOnce('not_found')
    expect(
      (await send('PUT', `/api/parts/${partId}/direction-color`, { direction: up, color: 1 }))
        .status,
    ).toBe(404)
    mocks.storedDirectionColors.mockResolvedValueOnce('locked')
    expect(
      (await send('PUT', `/api/parts/${partId}/direction-color`, { direction: up, color: null }))
        .status,
    ).toBe(409)
  })
})
