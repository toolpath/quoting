import { Hono } from 'hono'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { registerQuotes } from './quotes'

const mocks = vi.hoisted(() => ({ workspaceForRequest: vi.fn(), readPartSource: vi.fn() }))

vi.mock('../lib/authorize', () => ({ workspaceForRequest: mocks.workspaceForRequest }))
vi.mock('../lib/part-source', () => ({ readPartSource: mocks.readPartSource }))

const WORKSPACE_ID = '00000000-0000-4000-8000-000000000001'
const PART_ID = '00000000-0000-4000-8000-000000000002'
const STEP = new TextEncoder().encode('ISO-10303-21;')

const download = () => {
  const api = new Hono()
  registerQuotes(api)
  return api.request(`/api/parts/${PART_ID}/source`)
}

beforeEach(() => {
  vi.resetAllMocks()
  mocks.workspaceForRequest.mockResolvedValue({ workspace: { id: WORKSPACE_ID }, apiKey: 'key' })
  mocks.readPartSource.mockResolvedValue(STEP.buffer)
})

describe('GET /api/parts/:id/source', () => {
  it('serves the workspace’s part’s CAD file as an uncached download of bytes', async () => {
    const response = await download()

    expect(response.status).toBe(200)
    expect(mocks.readPartSource).toHaveBeenCalledWith(WORKSPACE_ID, PART_ID)
    expect(Object.fromEntries(response.headers)).toMatchObject({
      'content-type': 'application/octet-stream',
      'content-disposition': 'attachment',
      'x-content-type-options': 'nosniff',
      'cache-control': 'private, no-store',
    })
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(STEP)
  })

  it.each([
    ['no_copy', 'no_source', 'No copy of this part’s CAD file is stored.'],
    ['not_found', 'not_found', 'No such part.'],
  ])('answers %s as 404 %s', async (result, error, message) => {
    mocks.readPartSource.mockResolvedValue(result)

    const response = await download()

    expect(response.status).toBe(404)
    expect(await response.json()).toEqual({ error, message })
  })

  it('answers 401 without a key, reading nothing', async () => {
    mocks.workspaceForRequest.mockResolvedValue(null)

    expect((await download()).status).toBe(401)
    expect(mocks.readPartSource).not.toHaveBeenCalled()
  })
})
