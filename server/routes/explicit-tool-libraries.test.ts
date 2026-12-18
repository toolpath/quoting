import { Hono } from 'hono'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { registerExplicitToolLibraries } from './explicit-tool-libraries'
import type * as ExplicitToolLibrariesModule from '../lib/explicit-tool-libraries'
import type { ParsedToolLibrary } from '../lib/explicit-tool-libraries'

const mocks = vi.hoisted(() => ({
  workspaceForRequest: vi.fn(),
  list: vi.fn(),
  create:
    vi.fn<
      (
        workspaceId: string,
        name: string,
        filename: string,
        library: ParsedToolLibrary,
      ) => Promise<unknown>
    >(),
  addVersion: vi.fn(),
  rename: vi.fn(),
  remove: vi.fn(),
  slot: vi.fn(),
}))

vi.mock('../lib/authorize', () => ({ workspaceForRequest: mocks.workspaceForRequest }))
vi.mock('../lib/explicit-tool-libraries', async (importOriginal) => ({
  ...(await importOriginal<typeof ExplicitToolLibrariesModule>()),
  listExplicitToolLibraries: mocks.list,
  createExplicitToolLibrary: mocks.create,
  addExplicitToolLibraryVersion: mocks.addVersion,
  renameExplicitToolLibrary: mocks.rename,
  deleteExplicitToolLibrary: mocks.remove,
  withParseSlot: mocks.slot,
}))

const WORKSPACE_ID = '00000000-0000-4000-8000-000000000001'
const LIBRARY_ID = '00000000-0000-4000-8000-0000000000aa'
const FUSION = JSON.stringify({ data: [{ type: 'drill' }, { type: 'flat end mill' }] }, null, 2)

const app = () => {
  const hono = new Hono()
  registerExplicitToolLibraries(hono)
  return hono
}

const form = (fields: { name?: string; file?: string; filename?: string }) => {
  const body = new FormData()
  if (fields.name !== undefined) {
    body.set('name', fields.name)
  }
  if (fields.file !== undefined) {
    body.set('file', new File([fields.file], fields.filename ?? 'shop.json'))
  }
  return body
}

const upload = (fields: Parameters<typeof form>[0]) =>
  app().request('/api/explicit-tool-libraries', { method: 'POST', body: form(fields) })

beforeEach(() => {
  vi.resetAllMocks()
  mocks.workspaceForRequest.mockResolvedValue({ workspace: { id: WORKSPACE_ID }, apiKey: 'key' })
  mocks.slot.mockImplementation((work: () => Promise<unknown>) => work())
  mocks.create.mockImplementation(async (_workspace, name, filename) => ({
    id: LIBRARY_ID,
    name,
    filename,
  }))
})

describe('POST /api/explicit-tool-libraries', () => {
  it('stores a Fusion library under the workspace, minified', async () => {
    const response = await upload({ name: 'Shop tools', file: FUSION })
    expect(response.status).toBe(201)
    const [workspace, name, filename, library] = mocks.create.mock.calls[0]!
    expect([workspace, name, filename]).toEqual([WORKSPACE_ID, 'Shop tools', 'shop.json'])
    expect(new TextDecoder().decode(library.bytes)).toBe(JSON.stringify(JSON.parse(FUSION)))
    expect(library.toolCount).toBe(2)
  })

  it.each([
    ['no name', { file: FUSION }, 'missing_name'],
    ['no file', { name: 'Shop tools' }, 'missing_file'],
    ['an empty file', { name: 'Shop tools', file: '' }, 'missing_file'],
    ['a file that is not JSON', { name: 'Shop tools', file: 'G0 X0' }, 'invalid_tool_library'],
    ['JSON with no tools', { name: 'Shop tools', file: '{"tools":[]}' }, 'invalid_tool_library'],
  ])('refuses %s with a clear 400', async (_label, fields, error) => {
    const response = await upload(fields)
    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ error, message: expect.any(String) })
    expect(mocks.create).not.toHaveBeenCalled()
  })

  it('refuses a body past the upload limit before reading it', async () => {
    const response = await app().request('/api/explicit-tool-libraries', {
      method: 'POST',
      headers: { 'content-length': String(200_000_000), 'content-type': 'multipart/form-data' },
      body: 'x',
    })
    expect(response.status).toBe(413)
    expect(mocks.create).not.toHaveBeenCalled()
  })

  it('answers a name the workspace already has with 409', async () => {
    mocks.create.mockResolvedValue('duplicate_name')
    const response = await upload({ name: 'Default tools', file: FUSION })
    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({ error: 'duplicate_name' })
  })

  it('answers a library too large once minified with 413', async () => {
    const message = 'That library is larger than 67.1 MB.'
    mocks.slot.mockResolvedValue({ refused: 'tool_library_too_large', message, status: 413 })
    const response = await upload({ name: 'Shop tools', file: FUSION })
    expect(response.status).toBe(413)
    expect(await response.json()).toEqual({ error: 'tool_library_too_large', message })
    expect(mocks.create).not.toHaveBeenCalled()
  })

  it('answers 503 busy when no parse slot comes free in time', async () => {
    mocks.slot.mockResolvedValue('busy')
    const response = await upload({ name: 'Shop tools', file: FUSION })
    expect(response.status).toBe(503)
    expect(await response.json()).toEqual({
      error: 'busy',
      message: 'Other tool libraries are uploading. Try again in a minute.',
    })
    expect(mocks.create).not.toHaveBeenCalled()
  })

  it('refuses a request with no workspace', async () => {
    mocks.workspaceForRequest.mockResolvedValue(null)
    expect((await upload({ name: 'Shop tools', file: FUSION })).status).toBe(401)
  })
})

describe('the rest of a library’s routes', () => {
  it('lists the workspace’s libraries', async () => {
    mocks.list.mockResolvedValue([{ id: LIBRARY_ID }])
    const response = await app().request('/api/explicit-tool-libraries')
    expect(await response.json()).toEqual({ profiles: [{ id: LIBRARY_ID }] })
    expect(mocks.list).toHaveBeenCalledWith(WORKSPACE_ID)
  })

  it('adds a version to the workspace’s library, finding no other workspace’s and no deleted one', async () => {
    mocks.addVersion
      .mockResolvedValueOnce({ id: LIBRARY_ID })
      // Another workspace's library, or one deleted, is not found by the library's lookup.
      .mockResolvedValueOnce('not_found')
    const post = () =>
      app().request(`/api/explicit-tool-libraries/${LIBRARY_ID}/versions`, {
        method: 'POST',
        body: form({ file: FUSION, filename: 'v2.json' }),
      })
    expect((await post()).status).toBe(201)
    expect(mocks.addVersion).toHaveBeenCalledWith(
      WORKSPACE_ID,
      LIBRARY_ID,
      'v2.json',
      expect.anything(),
    )
    expect((await post()).status).toBe(404)
    mocks.addVersion.mockResolvedValueOnce('library_changed')
    const changed = await post()
    expect(changed.status).toBe(409)
    expect(await changed.json()).toMatchObject({ error: 'library_changed' })
    mocks.addVersion.mockResolvedValueOnce('same_file')
    const same = await post()
    expect(same.status).toBe(409)
    expect(await same.json()).toEqual({
      error: 'same_file',
      message: 'That file is the same as the library’s latest version.',
    })
  })

  it('refuses a new version with no file, or not a Fusion library, adding none', async () => {
    const post = (fields: Parameters<typeof form>[0]) =>
      app().request(`/api/explicit-tool-libraries/${LIBRARY_ID}/versions`, {
        method: 'POST',
        body: form(fields),
      })
    expect(await (await post({})).json()).toMatchObject({ error: 'missing_file' })
    expect(await (await post({ file: '{"tools":[]}' })).json()).toMatchObject({
      error: 'invalid_tool_library',
    })
    expect(mocks.addVersion).not.toHaveBeenCalled()
  })

  it('no longer replaces a library’s file in place', async () => {
    const response = await app().request(`/api/explicit-tool-libraries/${LIBRARY_ID}/file`, {
      method: 'PUT',
      body: form({ file: FUSION }),
    })
    expect(response.status).toBe(404)
  })

  it('renames, refusing an empty name, a taken one, and another workspace’s library', async () => {
    mocks.rename.mockResolvedValueOnce({ id: LIBRARY_ID, name: 'Mill tools' })
    const patch = (body: unknown) =>
      app().request(`/api/explicit-tool-libraries/${LIBRARY_ID}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
    expect((await patch({ name: 'Mill tools' })).status).toBe(200)
    expect(mocks.rename).toHaveBeenCalledWith(WORKSPACE_ID, LIBRARY_ID, 'Mill tools')
    expect((await patch({ name: ' ' })).status).toBe(400)
    mocks.rename.mockResolvedValueOnce('duplicate_name')
    const taken = await patch({ name: 'Default tools' })
    expect(taken.status).toBe(409)
    expect(await taken.json()).toMatchObject({ error: 'duplicate_name' })
    mocks.rename.mockResolvedValueOnce('not_found')
    expect((await patch({ name: 'Mine' })).status).toBe(404)
  })

  it('deletes the workspace’s library, answering 404 for one already deleted or another workspace’s', async () => {
    mocks.remove.mockResolvedValueOnce(true).mockResolvedValueOnce('not_found')
    const remove = () =>
      app().request(`/api/explicit-tool-libraries/${LIBRARY_ID}`, { method: 'DELETE' })
    expect((await remove()).status).toBe(204)
    expect(mocks.remove).toHaveBeenCalledWith(WORKSPACE_ID, LIBRARY_ID, [])
    expect((await remove()).status).toBe(404)
  })
})

describe('DELETE an uploaded library processes use', () => {
  it('answers 409 with the processes, then deletes them with it once confirmed', async () => {
    const using = [{ id: 'p1', name: 'Fusion mill', isDefault: false }]
    mocks.remove
      .mockResolvedValueOnce({ usedByProcesses: using })
      .mockResolvedValueOnce({ usedByProcesses: using })
      .mockResolvedValueOnce(true)
    const remove = (input?: unknown) =>
      app().request(`/api/explicit-tool-libraries/${LIBRARY_ID}`, {
        method: 'DELETE',
        ...(input === undefined
          ? {}
          : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(input) }),
      })

    const asked = await remove()
    expect(asked.status).toBe(409)
    expect(await asked.json()).toMatchObject({ error: 'used_by_processes', processes: using })
    expect(mocks.remove).toHaveBeenLastCalledWith(WORKSPACE_ID, LIBRARY_ID, [])

    // `true` confirms nothing: only the ids shown do.
    await remove({ deleteProcesses: true })
    expect(mocks.remove).toHaveBeenLastCalledWith(WORKSPACE_ID, LIBRARY_ID, [])
    expect((await remove({ deleteProcesses: ['p1'] })).status).toBe(204)
    expect(mocks.remove).toHaveBeenLastCalledWith(WORKSPACE_ID, LIBRARY_ID, ['p1'])
    // Longer than any workspace's processes: refused, not read as none confirmed.
    mocks.remove.mockClear()
    const many = Array.from({ length: 101 }, (_, index) => `p${index}`)
    const refused = await remove({ deleteProcesses: many })
    expect(refused.status).toBe(400)
    expect(await refused.json()).toMatchObject({ error: 'invalid_confirmation' })
    expect(mocks.remove).not.toHaveBeenCalled()
  })
})
