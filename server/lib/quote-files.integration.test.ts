import 'reflect-metadata'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Hono } from 'hono'
import { DataSource } from 'typeorm'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { AppDataSource } from '../data/data-source'
import { connection, withAdmin } from '../data/migration-database'
import { FileSystemObjectStore } from './storage/fs-store'
import type * as DbModule from '../data/db'

/*
  A quote's files through their routes, against a real Postgres with every migration run and a
  filesystem store: what is served how, the links to parts, a revision's copies taking the links,
  what each delete takes with it, and another workspace reaching none of it.
*/

const TEST_DATABASE = 'quoting_quote_files_test'

const state = vi.hoisted(() => ({
  dataSource: null as DataSource | null,
  store: null as FileSystemObjectStore | null,
  workspaceId: '',
}))
vi.mock('../data/db', async (importOriginal) => ({
  ...(await importOriginal<typeof DbModule>()),
  getDb: async () => {
    if (!state.dataSource) {
      throw new Error('The scratch database is not up.')
    }
    return state.dataSource
  },
}))
vi.mock('./storage', () => ({ getObjectStore: () => state.store }))
vi.mock('./authorize', () => ({
  workspaceForRequest: async () => ({ workspace: { id: state.workspaceId }, apiKey: 'key' }),
}))

const { registerQuoteFiles } = await import('../routes/quote-files')
const { createRevision, deleteQuote } = await import('./quote-writes')
const { MAX_QUOTE_FILE_BYTES } = await import('./quote-files')

let dataSource: DataSource
let storeDir: string

const WORKSPACE = randomUUID()
const OTHER_WORKSPACE = randomUUID()
const QUOTE = randomUUID()
const OTHER_QUOTE = randomUUID()
const PART = randomUUID()
const SECOND_PART = randomUUID()
const OTHER_PART = randomUUID()

const api = new Hono()
registerQuoteFiles(api)

const as = (workspaceId: string) => {
  state.workspaceId = workspaceId
}

const upload = (name: string, bytes: Uint8Array<ArrayBuffer>, type = '', quoteId = QUOTE) => {
  const form = new FormData()
  form.set('file', new File([bytes], name, { type }))
  return api.request(`/api/quotes/${quoteId}/files`, { method: 'POST', body: form })
}

interface Listed {
  id: string
  filename: string
  sizeBytes: number
  previewType: string | null
  createdAt: string
  partIds: Array<string>
}

const uploaded = async (
  name: string,
  bytes: Uint8Array<ArrayBuffer>,
  type = '',
): Promise<Listed> => {
  const response = await upload(name, bytes, type)
  expect(response.status).toBe(201)
  return ((await response.json()) as { file: Listed }).file
}

const list = async (quoteId = QUOTE): Promise<Array<Listed>> => {
  const response = await api.request(`/api/quotes/${quoteId}/files`)
  expect(response.status).toBe(200)
  return ((await response.json()) as { files: Array<Listed> }).files
}

const fileUrl = (fileId: string, path = '') => `/api/quotes/${QUOTE}/files/${fileId}${path}`

const link = (fileId: string, partId: string, method: 'PUT' | 'DELETE' = 'PUT') =>
  api.request(fileUrl(fileId, `/parts/${partId}`), { method })

const storageKeyOf = async (fileId: string): Promise<string> => {
  const [row] = (await dataSource.query(`SELECT "storageKey" FROM "quote_files" WHERE "id" = $1`, [
    fileId,
  ])) as Array<{ storageKey: string }>
  return row!.storageKey
}

const sorted = (ids: Array<string>) => [...ids].sort()

const bytesOf = (text: string) => new TextEncoder().encode(text)
const PDF = bytesOf('%PDF-1.7 a drawing')
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3])
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3])
const HTML = bytesOf('<html><script>alert(1)</script></html>')
const SVG = bytesOf('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')

const DOWNLOAD_HEADERS = {
  'content-type': 'application/octet-stream',
  'content-disposition': 'attachment',
  'x-content-type-options': 'nosniff',
  'cache-control': 'private, no-store',
}

beforeAll(async () => {
  await withAdmin(async (admin) => {
    await admin.query(`DROP DATABASE IF EXISTS "${TEST_DATABASE}" WITH (FORCE)`)
    await admin.query(`CREATE DATABASE "${TEST_DATABASE}"`)
  })
  dataSource = new DataSource({
    type: 'postgres',
    ...connection,
    database: TEST_DATABASE,
    entities: AppDataSource.options.entities!,
    migrations: AppDataSource.options.migrations!,
    synchronize: false,
  })
  await dataSource.initialize()
  await dataSource.runMigrations()
  state.dataSource = dataSource
  storeDir = await mkdtemp(join(tmpdir(), 'quote-files-'))
  state.store = new FileSystemObjectStore(storeDir)

  const seedQuote = async (workspaceId: string, quoteId: string, partIds: Array<string>) => {
    const customer = randomUUID()
    const revision = randomUUID()
    const assembly = randomUUID()
    await dataSource.query(`INSERT INTO "workspaces" ("id", "lastSeenAt") VALUES ($1, now())`, [
      workspaceId,
    ])
    await dataSource.query(`INSERT INTO "customers" ("id", "workspaceId") VALUES ($1, $2)`, [
      customer,
      workspaceId,
    ])
    await dataSource.query(
      `INSERT INTO "quotes" ("id", "workspaceId", "customerId") VALUES ($1, $2, $3)`,
      [quoteId, workspaceId, customer],
    )
    await dataSource.query(
      `INSERT INTO "quote_revisions" ("id", "quoteId", "number") VALUES ($1, $2, 1)`,
      [revision, quoteId],
    )
    await dataSource.query(
      `INSERT INTO "assemblies" ("id", "revisionId", "name") VALUES ($1, $2, 'bracket.step')`,
      [assembly, revision],
    )
    for (const [position, partId] of partIds.entries()) {
      await dataSource.query(
        `INSERT INTO "parts" ("id", "revisionId", "assemblyId", "name", "position") VALUES ($1, $2, $3, 'Bracket', $4)`,
        [partId, revision, assembly, position],
      )
    }
  }
  await seedQuote(WORKSPACE, QUOTE, [PART, SECOND_PART])
  await seedQuote(OTHER_WORKSPACE, OTHER_QUOTE, [OTHER_PART])
})

afterAll(async () => {
  state.dataSource = null
  // Unset when `beforeAll` failed before it made the scratch database's connection.
  await (dataSource as DataSource | undefined)?.destroy()
  await withAdmin((admin) => admin.query(`DROP DATABASE IF EXISTS "${TEST_DATABASE}" WITH (FORCE)`))
  await rm(storeDir, { recursive: true, force: true })
})

describe('a quote’s files', () => {
  it('keeps a file of any type, named safely, as a download only', async () => {
    as(WORKSPACE)
    const file = await uploaded('C:\\drawings\\bracket rev A.dwg', bytesOf('AC1032 not a pdf'))

    expect(file).toMatchObject({
      filename: 'bracket_rev_A.dwg',
      sizeBytes: 16,
      previewType: null,
      partIds: [],
    })
    expect(await list()).toEqual([file])
    expect(await storageKeyOf(file.id)).toBe(`orgs/${WORKSPACE}/quotes/${QUOTE}/files/${file.id}`)
  })

  it.each([
    ['one byte over the limit', MAX_QUOTE_FILE_BYTES + 1],
    ['past the body limit', MAX_QUOTE_FILE_BYTES + 128 * 1024],
  ])('refuses a file %s, keeping nothing', async (_, size) => {
    as(WORKSPACE)
    const before = await list()

    const response = await upload('scan.pdf', new Uint8Array(size))

    expect(response.status).toBe(413)
    expect(await response.json()).toEqual({
      error: 'file_too_large',
      message: 'Choose a file no larger than 10 MB.',
    })
    expect(await list()).toEqual(before)
  })

  it('refuses an empty file and a form without one', async () => {
    as(WORKSPACE)
    expect((await upload('empty.txt', new Uint8Array(0))).status).toBe(400)
    const noFile = await api.request(`/api/quotes/${QUOTE}/files`, {
      method: 'POST',
      body: new FormData(),
    })
    expect(noFile.status).toBe(400)
  })

  it.each([
    [
      'a .pdf-named file of other bytes',
      'drawing.pdf',
      bytesOf('not a pdf at all'),
      'application/pdf',
    ],
    ['HTML', 'page.html', HTML, 'text/html'],
    ['SVG', 'logo.svg', SVG, 'image/svg+xml'],
  ])('serves %s only as an attachment of bytes, never inline', async (_, name, bytes, type) => {
    as(WORKSPACE)
    const file = await uploaded(name, bytes, type)
    expect(file.previewType).toBeNull()

    const download = await api.request(fileUrl(file.id))
    expect(download.status).toBe(200)
    expect(Object.fromEntries(download.headers)).toMatchObject(DOWNLOAD_HEADERS)
    expect(new Uint8Array(await download.arrayBuffer())).toEqual(bytes)

    const preview = await api.request(fileUrl(file.id, '/preview'))
    expect(preview.status).toBe(409)
    expect(await preview.json()).toMatchObject({ error: 'not_previewable' })
  })

  it.each([
    ['PDF', PDF, 'application/pdf'],
    ['PNG', PNG, 'image/png'],
    ['JPEG', JPEG, 'image/jpeg'],
  ])('previews a %s, by its bytes, as its verified type inline', async (_, bytes, previewType) => {
    as(WORKSPACE)
    // Named and typed as something else: neither counts.
    const file = await uploaded('notes.txt', bytes, 'text/html')
    expect(file.previewType).toBe(previewType)

    const preview = await api.request(fileUrl(file.id, '/preview'))
    expect(preview.status).toBe(200)
    expect(Object.fromEntries(preview.headers)).toMatchObject({
      'content-type': previewType,
      'content-disposition': 'inline',
      'x-content-type-options': 'nosniff',
      'cache-control': 'private, no-store',
    })
    expect(new Uint8Array(await preview.arrayBuffer())).toEqual(bytes)

    const download = await api.request(fileUrl(file.id))
    expect(Object.fromEntries(download.headers)).toMatchObject(DOWNLOAD_HEADERS)
  })

  it('links a file to its quote’s parts, twice as once, and unlinks it', async () => {
    as(WORKSPACE)
    const file = await uploaded('drawing.pdf', PDF)

    expect((await link(file.id, PART)).status).toBe(204)
    expect((await link(file.id, PART)).status).toBe(204)
    expect((await list()).find((each) => each.id === file.id)?.partIds).toEqual([PART])

    expect((await link(file.id, PART, 'DELETE')).status).toBe(204)
    expect((await link(file.id, PART, 'DELETE')).status).toBe(204)
    expect((await list()).find((each) => each.id === file.id)?.partIds).toEqual([])
  })

  it('refuses a link to another quote’s part', async () => {
    as(WORKSPACE)
    const file = await uploaded('drawing.pdf', PDF)

    const response = await link(file.id, OTHER_PART)

    expect(response.status).toBe(404)
    expect(
      await dataSource.query(`SELECT 1 FROM "quote_file_parts" WHERE "fileId" = $1`, [file.id]),
    ).toEqual([])
  })

  it('carries links to a revision’s copies, files not copied, and links on the locked revision too', async () => {
    as(WORKSPACE)
    const file = await uploaded('revised.pdf', PDF)
    await link(file.id, PART)
    const before = await list()

    const next = await createRevision(WORKSPACE, QUOTE)
    if (typeof next === 'string') {
      throw new Error(next)
    }
    const copies = (await dataSource.query(
      `SELECT "id" FROM "parts" WHERE "revisionId" = $1 ORDER BY "position"`,
      [next.id],
    )) as Array<{ id: string }>
    const [partCopy, secondCopy] = copies.map((row) => row.id) as [string, string]

    const after = await list()
    expect(after.map((each) => each.id)).toEqual(before.map((each) => each.id))
    expect(sorted(after.find((each) => each.id === file.id)?.partIds ?? [])).toEqual(
      sorted([PART, partCopy]),
    )
    // The old revision is locked now; a file is the quote's and still links to its parts.
    expect((await link(file.id, SECOND_PART)).status).toBe(204)
    expect((await link(file.id, secondCopy)).status).toBe(204)

    // Deleting a part takes only its own links.
    await dataSource.query(`DELETE FROM "parts" WHERE "id" = $1`, [secondCopy])
    expect(sorted((await list()).find((each) => each.id === file.id)?.partIds ?? [])).toEqual(
      sorted([PART, partCopy, SECOND_PART]),
    )
  })

  it('links an upload to the marked parts of the latest revision named for it', async () => {
    as(WORKSPACE)
    // After the revise above: revision 1 is locked, revision 2 holds a copy of each `Bracket`.
    const [latest] = (await dataSource.query(
      `SELECT r."id", p."assemblyId" FROM "quote_revisions" r JOIN "parts" p ON p."revisionId" = r."id"
       WHERE r."quoteId" = $1 AND r."lockedAt" IS NULL LIMIT 1`,
      [QUOTE],
    )) as [{ id: string; assemblyId: string }]
    const addPart = async (name: string, unmarked = false) => {
      const id = randomUUID()
      await dataSource.query(
        `INSERT INTO "parts" ("id", "revisionId", "assemblyId", "name", "position", "unmarked") VALUES ($1, $2, $3, $4, 9, $5)`,
        [id, latest.id, latest.assemblyId, name, unmarked],
      )
      return id
    }
    const named = await addPart('bracket.step')
    await addPart('bracket', true)
    await addPart('bracket-drawing')
    const copies = (await dataSource.query(
      `SELECT "id" FROM "parts" WHERE "revisionId" = $1 AND "name" = 'Bracket'`,
      [latest.id],
    )) as Array<{ id: string }>
    expect(copies).not.toHaveLength(0)

    const file = await uploaded('C:\\drawings\\BRACKET.PDF', PDF)

    const expected = sorted([named, ...copies.map((row) => row.id)])
    expect(sorted(file.partIds)).toEqual(expected)
    expect(sorted((await list()).find((each) => each.id === file.id)?.partIds ?? [])).toEqual(
      expected,
    )
  })

  it('deletes a file with its bytes and links', async () => {
    as(WORKSPACE)
    const file = await uploaded('gone.pdf', PDF)
    await link(file.id, PART)
    const key = await storageKeyOf(file.id)

    expect((await api.request(fileUrl(file.id), { method: 'DELETE' })).status).toBe(204)

    expect((await list()).some((each) => each.id === file.id)).toBe(false)
    expect(await state.store!.exists(key)).toBe(false)
    expect(
      await dataSource.query(`SELECT 1 FROM "quote_file_parts" WHERE "fileId" = $1`, [file.id]),
    ).toEqual([])
    expect((await api.request(fileUrl(file.id), { method: 'DELETE' })).status).toBe(404)
  })

  it('answers another workspace 404 to every route, changing nothing', async () => {
    as(WORKSPACE)
    const file = await uploaded('private.pdf', PDF)
    await link(file.id, PART)
    const before = await list()

    as(OTHER_WORKSPACE)
    const answers = [
      await api.request(`/api/quotes/${QUOTE}/files`),
      await upload('mine.pdf', PDF),
      await api.request(fileUrl(file.id)),
      await api.request(fileUrl(file.id, '/preview')),
      await link(file.id, PART),
      await link(file.id, PART, 'DELETE'),
      await api.request(fileUrl(file.id), { method: 'DELETE' }),
      // Its own part, on a file that is not its own.
      await link(file.id, OTHER_PART),
    ]
    expect(answers.map((response) => response.status)).toEqual(Array(answers.length).fill(404))
    expect(await list(OTHER_QUOTE)).toEqual([])

    as(WORKSPACE)
    expect(await list()).toEqual(before)
    expect(await state.store!.exists(await storageKeyOf(file.id))).toBe(true)
  })

  it('goes with its quote: rows, links and bytes', async () => {
    as(WORKSPACE)
    const keys = (
      await dataSource.query<Array<{ storageKey: string }>>(
        `SELECT "storageKey" FROM "quote_files" WHERE "quoteId" = $1`,
        [QUOTE],
      )
    ).map((row) => row.storageKey)
    expect(keys.length).toBeGreaterThan(0)

    expect(await deleteQuote(WORKSPACE, QUOTE)).toBe('deleted')

    expect(await dataSource.query(`SELECT 1 FROM "quote_files"`)).toEqual([])
    expect(await dataSource.query(`SELECT 1 FROM "quote_file_parts"`)).toEqual([])
    for (const key of keys) {
      expect(await state.store!.exists(key)).toBe(false)
    }
  })
})
