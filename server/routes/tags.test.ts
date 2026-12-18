import { Hono } from 'hono'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { registerTags } from './tags'

const { mocks } = vi.hoisted(() => ({
  mocks: {
    workspaceForRequest: vi.fn(),
    listTags: vi.fn(),
    createTag: vi.fn(),
    updateTag: vi.fn(),
    deleteTag: vi.fn(),
    reorderTags: vi.fn(),
    setQuoteTag: vi.fn(),
  },
}))

vi.mock('../lib/authorize', () => ({ workspaceForRequest: mocks.workspaceForRequest }))
vi.mock('../lib/tags', () => ({
  listTags: mocks.listTags,
  createTag: mocks.createTag,
  updateTag: mocks.updateTag,
  deleteTag: mocks.deleteTag,
  reorderTags: mocks.reorderTags,
  setQuoteTag: mocks.setQuoteTag,
}))

const WORKSPACE_ID = '00000000-0000-4000-8000-000000000001'
const TAG = '00000000-0000-4000-8000-0000000000aa'
const OTHER = '00000000-0000-4000-8000-0000000000bb'
const QUOTE = '00000000-0000-4000-8000-0000000000cc'

const send = (method: string, path: string, input?: unknown) => {
  const app = new Hono()
  registerTags(app)
  return app.request(path, {
    method,
    headers: { 'content-type': 'application/json' },
    ...(input === undefined ? {} : { body: JSON.stringify(input) }),
  })
}

beforeEach(() => {
  vi.resetAllMocks()
  mocks.workspaceForRequest.mockResolvedValue({ workspace: { id: WORKSPACE_ID }, apiKey: 'key' })
})

describe('the workspace’s tags', () => {
  it('lists the workspace’s own', async () => {
    mocks.listTags.mockResolvedValue([])
    expect((await send('GET', '/api/tags')).status).toBe(200)
    expect(mocks.listTags).toHaveBeenCalledWith(WORKSPACE_ID)
  })

  it('creates one with a name and a colour, plain when none is given', async () => {
    mocks.createTag.mockImplementation(
      async (_workspace: string, input: Record<string, unknown>) => ({ id: TAG, ...input }),
    )
    const created = await send('POST', '/api/tags', { name: '  Rush ', color: 'red' })
    expect(created.status).toBe(201)
    expect(mocks.createTag).toHaveBeenCalledWith(WORKSPACE_ID, { name: 'Rush', color: 'red' })
    await send('POST', '/api/tags', { name: 'Aero' })
    expect(mocks.createTag).toHaveBeenLastCalledWith(WORKSPACE_ID, {
      name: 'Aero',
      color: 'default',
    })
  })

  it('refuses a blank name, a colour it does not have, and a name the workspace already has', async () => {
    expect((await send('POST', '/api/tags', { name: ' ', color: 'red' })).status).toBe(400)
    expect((await send('POST', '/api/tags', { name: 'Rush', color: 'teal' })).status).toBe(400)
    expect(mocks.createTag).not.toHaveBeenCalled()
    mocks.createTag.mockResolvedValue('duplicate_name')
    const duplicate = await send('POST', '/api/tags', { name: 'rush', color: 'red' })
    expect(duplicate.status).toBe(409)
    expect(await duplicate.json()).toMatchObject({ error: 'duplicate_name' })
  })

  it('renames and recolours one of the workspace’s, and 404s another workspace’s', async () => {
    mocks.updateTag.mockResolvedValue('saved')
    expect(
      (await send('PUT', `/api/tags/${TAG}`, { name: 'Urgent', color: 'orange' })).status,
    ).toBe(200)
    expect(mocks.updateTag).toHaveBeenCalledWith(WORKSPACE_ID, TAG, {
      name: 'Urgent',
      color: 'orange',
    })
    mocks.updateTag.mockResolvedValue('not_found')
    expect((await send('PUT', `/api/tags/${OTHER}`, { name: 'X', color: 'red' })).status).toBe(404)
  })

  it('deletes one of the workspace’s, and 404s another workspace’s', async () => {
    mocks.deleteTag.mockResolvedValue(true)
    expect((await send('DELETE', `/api/tags/${TAG}`)).status).toBe(200)
    expect(mocks.deleteTag).toHaveBeenCalledWith(WORKSPACE_ID, TAG)
    mocks.deleteTag.mockResolvedValue(false)
    expect((await send('DELETE', `/api/tags/${OTHER}`)).status).toBe(404)
  })

  it('reorders them, refusing a list that is not ids and one the page is out of date for', async () => {
    mocks.reorderTags.mockResolvedValue('saved')
    expect((await send('PUT', '/api/tags/order', { ids: [OTHER, TAG] })).status).toBe(200)
    expect(mocks.reorderTags).toHaveBeenCalledWith(WORKSPACE_ID, [OTHER, TAG])
    expect((await send('PUT', '/api/tags/order', { ids: ['rush'] })).status).toBe(400)
    expect((await send('PUT', '/api/tags/order', {})).status).toBe(400)
    mocks.reorderTags.mockResolvedValue('stale')
    const stale = await send('PUT', '/api/tags/order', { ids: [TAG] })
    expect(stale.status).toBe(409)
    expect(await stale.json()).toMatchObject({ error: 'tags_changed' })
  })

  it('is 401 without a workspace, before reading anything', async () => {
    mocks.workspaceForRequest.mockResolvedValue(null)
    expect((await send('GET', '/api/tags')).status).toBe(401)
    expect(mocks.listTags).not.toHaveBeenCalled()
  })
})

describe('a quote’s tags', () => {
  it('puts one on and takes one off, answering the quote’s tags', async () => {
    mocks.setQuoteTag.mockResolvedValue([{ id: TAG, name: 'Rush', color: 'red' }])
    const on = await send('PUT', `/api/quotes/${QUOTE}/tags/${TAG}`)
    expect(await on.json()).toEqual({ tags: [{ id: TAG, name: 'Rush', color: 'red' }] })
    expect(mocks.setQuoteTag).toHaveBeenCalledWith(WORKSPACE_ID, QUOTE, TAG, true)
    await send('DELETE', `/api/quotes/${QUOTE}/tags/${TAG}`)
    expect(mocks.setQuoteTag).toHaveBeenLastCalledWith(WORKSPACE_ID, QUOTE, TAG, false)
  })

  it('404s another workspace’s quote or tag, and a tag that is not an id without looking', async () => {
    mocks.setQuoteTag.mockResolvedValue('not_found')
    expect((await send('PUT', `/api/quotes/${QUOTE}/tags/${TAG}`)).status).toBe(404)
    mocks.setQuoteTag.mockResolvedValue('unknown_tag')
    expect((await send('PUT', `/api/quotes/${QUOTE}/tags/${OTHER}`)).status).toBe(404)
    mocks.setQuoteTag.mockClear()
    expect((await send('PUT', `/api/quotes/${QUOTE}/tags/rush`)).status).toBe(404)
    expect(mocks.setQuoteTag).not.toHaveBeenCalled()
  })
})
