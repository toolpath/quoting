import { Hono } from 'hono'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { registerDebug } from './debug'

const mocks = vi.hoisted(() => ({
  workspaceForRequest: vi.fn(),
  findWorkspacePart: vi.fn(),
  partDebug: vi.fn(),
}))
vi.mock('../lib/authorize', () => ({ workspaceForRequest: mocks.workspaceForRequest }))
vi.mock('../lib/workspace-records', () => ({ findWorkspacePart: mocks.findWorkspacePart }))
vi.mock('../lib/part-debug', () => ({ partDebug: mocks.partDebug }))

const WORKSPACE_ID = '00000000-0000-4000-8000-000000000001'
const PART_ID = '00000000-0000-4000-8000-000000000002'

const read = () => {
  const api = new Hono()
  registerDebug(api)
  return api.request(`/api/parts/${PART_ID}/debug`)
}

beforeEach(() => {
  vi.resetAllMocks()
  mocks.workspaceForRequest.mockResolvedValue({ workspace: { id: WORKSPACE_ID }, apiKey: 'key' })
})

describe('GET /api/parts/:id/debug', () => {
  it('answers the part’s debug facts, read fresh for the workspace’s part', async () => {
    const part = { id: PART_ID, stage: 'review' }
    mocks.findWorkspacePart.mockResolvedValue(part)
    mocks.partDebug.mockResolvedValue({ stage: 'review', fingerprints: { current: 'fp-1' } })
    const response = await read()
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ stage: 'review', fingerprints: { current: 'fp-1' } })
    expect(mocks.findWorkspacePart).toHaveBeenCalledWith(WORKSPACE_ID, PART_ID)
    expect(mocks.partDebug).toHaveBeenCalledWith(part)
  })

  it('answers 404 for a part that is not the workspace’s', async () => {
    mocks.findWorkspacePart.mockResolvedValue(null)
    const response = await read()
    expect(response.status).toBe(404)
    expect(mocks.partDebug).not.toHaveBeenCalled()
  })
})
