import { Hono } from 'hono'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { optionsFromJson } from '../lib/imports'
import { KeyRejected, VerificationUnavailable } from '../lib/verify-key'
import { registerImports } from './imports'
import type * as ImportsModule from '../lib/imports'
import type { ImportOptions } from '../lib/imports'

const mocks = vi.hoisted(() => ({
  workspaceForRequest: vi.fn(),
  importFiles: vi.fn(),
  planImport:
    vi.fn<
      (
        auth: unknown,
        input: { from: string | null; files: ReadonlyArray<File>; options: ImportOptions },
      ) => Promise<unknown>
    >(),
  store: vi.fn(),
  sweep: vi.fn(),
  recent: vi.fn(),
  claim: vi.fn(),
}))
vi.mock('../lib/authorize', () => ({ workspaceForRequest: mocks.workspaceForRequest }))
vi.mock('../lib/imports', async (importOriginal) => ({
  ...(await importOriginal<typeof ImportsModule>()),
  importFiles: mocks.importFiles,
  planImport: mocks.planImport,
}))
vi.mock('../lib/pending-imports', () => ({
  storePendingImport: mocks.store,
  sweepPendingImports: mocks.sweep,
  PENDING_IMPORT_RATE_LIMIT: 600,
  recentPendingImports: mocks.recent,
  claimPendingImport: mocks.claim,
  readPendingImport: vi.fn(),
}))

const AUTH = { workspace: { id: 'workspace' }, apiKey: 'key' }
const QUOTE = '00000000-0000-4000-8000-000000000002'
const PLAN = { into: { quoteId: QUOTE }, files: [] }

const api = new Hono()
registerImports(api)

/** A send from one client, with these files and fields. */
const send = (
  files: Array<File>,
  {
    fields = { from: 'ada@shop.example' },
    headers = {},
    client = '203.0.113.1',
  }: { fields?: Record<string, string>; headers?: Record<string, string>; client?: string } = {},
) => {
  const form = new FormData()
  for (const [key, value] of Object.entries(fields)) {
    form.set(key, value)
  }
  files.forEach((file, index) => form.append(index % 2 === 0 ? 'file' : `attachment${index}`, file))
  return api.request('/api/imports', {
    method: 'POST',
    body: form,
    headers: { 'x-forwarded-for': `198.51.100.9, ${client}`, ...headers },
  })
}

/** A send of these fields and files, each under the field named, in order. */
const sendForm = (entries: Array<[string, string | File]>, keyed: boolean) => {
  const form = new FormData()
  for (const [name, value] of entries) {
    form.append(name, value)
  }
  return api.request('/api/imports', {
    method: 'POST',
    body: form,
    headers: keyed ? { authorization: 'Bearer key' } : {},
  })
}

const step = new File(['ISO-10303-21;'], 'bracket.step')
const pdf = new File(['%PDF-1.7'], 'bracket.pdf', { type: 'application/pdf' })

beforeEach(() => {
  vi.resetAllMocks()
  mocks.workspaceForRequest.mockResolvedValue(AUTH)
  mocks.recent.mockResolvedValue(0)
  mocks.store.mockResolvedValue('pending-id')
  mocks.planImport.mockResolvedValue(PLAN)
  mocks.importFiles.mockResolvedValue({ quoteId: QUOTE, files: [] })
})

describe('POST /api/imports with a key', () => {
  it('imports every file, in the order sent, and links the quote', async () => {
    mocks.importFiles.mockResolvedValue({
      quoteId: QUOTE,
      files: [
        { name: 'bracket.step', kind: 'part' },
        { name: 'bracket.pdf', kind: 'file' },
      ],
    })

    const response = await send([step, pdf], { headers: { authorization: 'Bearer key' } })

    expect(response.status).toBe(201)
    expect(await response.json()).toEqual({
      quoteId: QUOTE,
      url: `http://localhost/quotes/${QUOTE}`,
      files: [
        { name: 'bracket.step', kind: 'part' },
        { name: 'bracket.pdf', kind: 'file' },
      ],
    })
    const [auth, input] = mocks.planImport.mock.calls[0]!
    expect(auth).toBe(AUTH)
    expect(input).toMatchObject({ from: 'ada@shop.example', options: { tagIds: [] } })
    expect(input.options.files).toEqual(new Map())
    expect(input.files.map((file: File) => file.name)).toEqual(['bracket.step', 'bracket.pdf'])
    expect(mocks.importFiles).toHaveBeenCalledWith(AUTH, PLAN, input.files)
    expect(mocks.store).not.toHaveBeenCalled()
  })

  it('reads a file’s own fields by its field’s name, making it a part', async () => {
    await sendForm(
      [
        ['drawing', pdf],
        ['bracket', step],
        ['bracket.quantity', '25'],
        ['quoteId', QUOTE],
      ],
      true,
    )

    const { options } = mocks.planImport.mock.calls[0]![1]
    expect(options).toMatchObject({ quoteId: QUOTE })
    expect(options.files).toEqual(new Map([[1, { kind: 'part', quantity: 25 }]]))
  })

  it.each<[string, Array<[string, string | File]>, string]>([
    ['the old options', [['options', '{}']], 'unknown_field'],
    ['a subject', [['subject', 'RFQ']], 'unknown_field'],
    ['a file field it doesn’t take', [['file.finish', 'anodized']], 'unknown_field'],
    [
      'a field sent twice',
      [
        ['reference', 'A'],
        ['reference', 'B'],
      ],
      'invalid_field',
    ],
    [
      'a quote with a reference',
      [
        ['quoteId', QUOTE],
        ['reference', 'RFQ'],
      ],
      'invalid_field',
    ],
    [
      'a quote with a due date',
      [
        ['quoteId', QUOTE],
        ['dueAt', '2026-12-01'],
      ],
      'invalid_field',
    ],
    ['a due date that is not one', [['dueAt', 'next week']], 'invalid_field'],
    ['a quantity of 0', [['file.quantity', '0']], 'invalid_quantity'],
    ['a quantity that is not whole', [['file.quantity', '1.5']], 'invalid_quantity'],
    ['a file’s field for no file sent', [['bracket.quantity', '2']], 'invalid_field'],
    [
      'a file’s field for two files sent under one name',
      [
        ['file', step],
        ['file.quantity', '2'],
      ],
      'invalid_field',
    ],
  ])('refuses %s, importing nothing', async (_, fields, error) => {
    const response = await sendForm([['file', step], ...fields], true)

    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ error })
    expect(mocks.planImport).not.toHaveBeenCalled()
    expect(mocks.importFiles).not.toHaveBeenCalled()
  })

  it('answers a refused plan with its status, importing nothing', async () => {
    mocks.planImport.mockResolvedValue({
      status: 404,
      error: 'not_found',
      message: 'No such quote.',
    })

    const response = await send([step], { headers: { authorization: 'Bearer key' } })

    expect(response.status).toBe(404)
    expect(await response.json()).toEqual({ error: 'not_found', message: 'No such quote.' })
    expect(mocks.importFiles).not.toHaveBeenCalled()
  })

  it('answers 401 to a key it does not know, never holding the files', async () => {
    mocks.workspaceForRequest.mockResolvedValue(null)

    const response = await send([step], { headers: { authorization: 'Bearer nope' } })

    expect(response.status).toBe(401)
    expect(mocks.importFiles).not.toHaveBeenCalled()
    expect(mocks.store).not.toHaveBeenCalled()
  })

  it('answers a revoked key 401 with its status, never holding the files', async () => {
    mocks.workspaceForRequest.mockRejectedValue(new KeyRejected('revoked'))

    const response = await send([step], { headers: { authorization: 'Bearer tp_dead' } })

    expect(response.status).toBe(401)
    expect(await response.json()).toMatchObject({ error: 'invalid_api_key', status: 'revoked' })
    expect(mocks.importFiles).not.toHaveBeenCalled()
    expect(mocks.store).not.toHaveBeenCalled()
  })

  it('answers 503 where Toolpath could not check the key, never holding the files', async () => {
    mocks.workspaceForRequest.mockRejectedValue(new VerificationUnavailable())

    const response = await send([step], { headers: { authorization: 'Bearer key' } })

    expect(response.status).toBe(503)
    expect(await response.json()).toMatchObject({ error: 'verification_unavailable' })
    expect(mocks.importFiles).not.toHaveBeenCalled()
    expect(mocks.store).not.toHaveBeenCalled()
  })
})

describe('POST /api/imports without a key', () => {
  it('holds the files and answers with the page that claims them', async () => {
    const response = await send([step, pdf], {
      fields: { from: '"Ada" <ada@shop.example>' },
    })

    expect(response.status).toBe(201)
    expect(await response.json()).toEqual({
      id: 'pending-id',
      url: 'http://localhost/import/pending-id',
    })
    expect(mocks.sweep).toHaveBeenCalled()
    expect(mocks.store).toHaveBeenCalledWith({
      client: '203.0.113.1',
      from: '"Ada" <ada@shop.example>',
      files: [expect.any(File), expect.any(File)],
    })
    expect(mocks.workspaceForRequest).not.toHaveBeenCalled()
  })

  it.each([
    ['no files', [], { from: 'ada@shop.example' }, 'no_files'],
    [
      'more than 20 files',
      Array.from({ length: 21 }, () => step),
      { from: 'ada@shop.example' },
      'too_many_files',
    ],
    ['no sender', [step], {}, 'missing_from'],
    ['the old options', [step], { from: 'ada@shop.example', options: '{}' }, 'unknown_field'],
    ['a reference', [step], { from: 'ada@shop.example', reference: 'x' }, 'needs_key'],
    ['a tag', [step], { from: 'ada@shop.example', tag: 'Expedite' }, 'needs_key'],
    ['a file’s field', [step], { from: 'ada@shop.example', 'file.quantity': '2' }, 'needs_key'],
  ])('refuses %s, holding nothing', async (_, files, fields, error) => {
    const response = await send(files, { fields })

    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ error })
    expect(mocks.store).not.toHaveBeenCalled()
  })

  it('names every field a key is needed for', async () => {
    const response = await send([step], {
      fields: { from: 'ada@shop.example', reference: 'x', dueAt: '2026-12-01' },
    })

    expect(await response.json()).toEqual({
      error: 'needs_key',
      message: 'Send a key to use reference, dueAt.',
    })
  })

  it('refuses a body over the limit before reading it', async () => {
    const response = await send([step], { headers: { 'content-length': String(31 * 1024 * 1024) } })

    expect(response.status).toBe(413)
    expect(mocks.store).not.toHaveBeenCalled()
  })

  it('refuses files over 30 MB in all', async () => {
    const big = new File([new Uint8Array(16 * 1024 * 1024)], 'big.step')

    const response = await send([big, big], { client: '203.0.113.30' })

    expect(response.status).toBe(413)
    expect(mocks.store).not.toHaveBeenCalled()
  })

  it('answers 503 while the files held would pass the ceiling', async () => {
    mocks.store.mockResolvedValue({
      status: 503,
      error: 'imports_full',
      message: 'Too many imports are waiting. Try again later.',
    })

    const response = await send([step])

    expect(response.status).toBe(503)
    expect(mocks.sweep).toHaveBeenCalled()
    expect(mocks.store).toHaveBeenCalledOnce()
  })

  it('limits each client to 600 held a minute, by the address its proxy saw', async () => {
    mocks.recent.mockResolvedValue(599)
    expect((await send([step], { client: '203.0.113.60' })).status).toBe(201)

    mocks.recent.mockResolvedValue(600)
    const response = await send([step], { client: '203.0.113.60' })

    expect(response.status).toBe(429)
    expect(await response.json()).toMatchObject({ error: 'rate_limited' })
    expect(mocks.recent).toHaveBeenLastCalledWith('203.0.113.60')
    expect(mocks.store).toHaveBeenCalledTimes(1)
    expect(
      (await send([step], { client: '203.0.113.60', headers: { authorization: 'Bearer key' } }))
        .status,
    ).not.toBe(429)
  })
})

describe('POST /api/imports/:id/claim', () => {
  it('answers 401 without a key', async () => {
    mocks.workspaceForRequest.mockResolvedValue(null)

    const response = await api.request('/api/imports/some-id/claim', { method: 'POST' })

    expect(response.status).toBe(401)
    expect(mocks.claim).not.toHaveBeenCalled()
  })

  it.each([
    ['no body as no options', undefined, {}],
    ['a body as the options', '{"quoteId":"q"}', { quoteId: 'q' }],
    ['a body that is not JSON as none to read', '{', null],
  ])('claims with %s', async (_, body, options) => {
    mocks.claim.mockResolvedValue({ quoteId: QUOTE, files: [] })

    await api.request('/api/imports/some-id/claim', {
      method: 'POST',
      ...(body === undefined ? {} : { body }),
    })

    expect(mocks.claim).toHaveBeenCalledWith(AUTH, 'some-id', options)
  })
})

describe('an import’s options', () => {
  const files = [{ name: 'bracket.step' }]

  it('take a file’s process by id, none as null, and the default where left out', () => {
    for (const processId of ['three-axis', null, undefined]) {
      const options = optionsFromJson({ files: [{ index: 0, processId }] }, files)
      expect('files' in options && options.files.get(0)?.processId).toBe(processId)
    }
  })

  it('refuse a process that is not an id, or an empty one', () => {
    for (const processId of [7, '']) {
      expect(optionsFromJson({ files: [{ index: 0, processId }] }, files)).toMatchObject({
        status: 400,
      })
    }
  })

  it('read a process id in any case as Postgres prints it', () => {
    const options = optionsFromJson(
      { files: [{ index: 0, processId: '7A1C2D3E-4A5B-4C6D-8E7F-9A0B1C2D3E4F' }] },
      files,
    )
    expect('files' in options && options.files.get(0)?.processId).toBe(
      '7a1c2d3e-4a5b-4c6d-8e7f-9a0b1c2d3e4f',
    )
  })
})
