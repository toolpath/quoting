import 'reflect-metadata'
import { createHash, randomUUID } from 'node:crypto'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Hono } from 'hono'
import { DataSource, type EntitySubscriberInterface } from 'typeorm'
import { config } from '../config'
import { PendingImport } from '../data/entities/pending-import'
import { QuoteFile } from '../data/entities/quote-file'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { AppDataSource } from '../data/data-source'
import { connection, withAdmin } from '../data/migration-database'
import { FileSystemObjectStore } from './storage/fs-store'
import type * as DbModule from '../data/db'
import type * as EngineModule from './engine'

/*
  Imports through their routes against a real Postgres with every migration run and a filesystem
  store, Toolpath's upload stubbed: a keyed import into a new quote or an existing one, the sender
  matched to a customer, a keyless import held and claimed once, by one workspace, within a day, and
  the sweep of those nobody claimed.
*/

const TEST_DATABASE = 'quoting_imports_test'

const state = vi.hoisted(() => ({
  dataSource: null as DataSource | null,
  store: null as FileSystemObjectStore | null,
  workspaceId: '' as string | null,
  uploads: 0,
  beforeUpload: null as (() => Promise<void>) | null,
}))
vi.mock('../data/db', async (importOriginal) => {
  const scratch = () => {
    if (!state.dataSource) {
      throw new Error('The scratch database is not up.')
    }
    return state.dataSource
  }
  type Db = typeof DbModule
  // As the module's own, against the scratch database: its `getDb` is not the one mocked here.
  const insertUnlessAny: Db['insertUnlessAny'] = async (entity, where, values) => {
    const db = scratch()
    if (!(await db.manager.existsBy(entity, where))) {
      await db.createQueryBuilder().insert().into(entity).values(values).orIgnore().execute()
    }
  }
  return {
    ...(await importOriginal<Db>()),
    getDb: async () => scratch(),
    insertUnlessAny,
  }
})
vi.mock('./storage', () => ({ getObjectStore: () => state.store }))
vi.mock('./authorize', () => ({
  workspaceForRequest: async () =>
    state.workspaceId ? { workspace: { id: state.workspaceId }, apiKey: 'key' } : null,
}))
vi.mock('./engine', async (importOriginal) => ({
  ...(await importOriginal<typeof EngineModule>()),
  uploadFile: async () => {
    state.uploads += 1
    await state.beforeUpload?.()
    return { engineFileId: randomUUID(), inspectJobId: randomUUID() }
  },
}))

const { registerImports } = await import('../routes/imports')
const { ensureDefaultProfiles } = await import('./profiles')
const { seedTags } = await import('./tags')

let dataSource: DataSource
let storeDir: string

const WORKSPACE = randomUUID()
const OTHER_WORKSPACE = randomUUID()

const api = new Hono()
registerImports(api)

const as = (workspaceId: string | null) => {
  state.workspaceId = workspaceId
}

const step = () => new File(['ISO-10303-21;'], 'bracket.step')
const pdf = () => new File(['%PDF-1.7 a drawing'], 'bracket.pdf', { type: 'application/pdf' })

const send = (files: Array<File>, fields: Record<string, string>, keyed: boolean) => {
  const form = new FormData()
  for (const [key, value] of Object.entries(fields)) {
    form.set(key, value)
  }
  for (const file of files) {
    form.append('file', file)
  }
  return api.request('/api/imports', {
    method: 'POST',
    body: form,
    headers: {
      'x-forwarded-for': '203.0.113.7',
      ...(keyed ? { authorization: 'Bearer key' } : {}),
    },
  })
}

/** A keyed send of these fields and files, each under the field named, in order. */
const sendForm = (entries: Array<[string, string | File]>) => {
  const form = new FormData()
  for (const [name, value] of entries) {
    form.append(name, value)
  }
  return api.request('/api/imports', {
    method: 'POST',
    body: form,
    headers: { 'x-forwarded-for': '203.0.113.7', authorization: 'Bearer key' },
  })
}

interface Imported {
  quoteId: string
  url: string
  files: Array<{ name: string; kind: string; error?: string }>
}

const imported = async (response: Response): Promise<Imported> => {
  expect(response.status).toBeLessThan(300)
  return (await response.json()) as Imported
}

/** Hold files without a key; the id. */
const held = async (from = '"Grace Hopper" <grace@navy.example>'): Promise<string> => {
  as(null)
  const response = await send([pdf(), step()], { from }, false)
  expect(response.status).toBe(201)
  return ((await response.json()) as { id: string }).id
}

const claim = (id: string, workspaceId: string, options?: unknown) => {
  as(workspaceId)
  return api.request(`/api/imports/${id}/claim`, {
    method: 'POST',
    ...(options === undefined ? {} : { body: JSON.stringify(options) }),
  })
}

const read = (id: string, workspaceId: string) => {
  as(workspaceId)
  return api.request(`/api/imports/${id}`)
}

/** The workspace's steel, which is not the default material. */
const steelOf = async (workspaceId: string): Promise<string> => {
  const [steel] = (await dataSource.query(
    `SELECT "id" FROM "materials" WHERE "workspaceId" = $1 AND "family" = 'P'`,
    [workspaceId],
  )) as Array<{ id: string }>
  return steel!.id
}

const tagOf = async (workspaceId: string): Promise<string> => {
  const [tag] = (await dataSource.query(
    `SELECT "id" FROM "tags" WHERE "workspaceId" = $1 LIMIT 1`,
    [workspaceId],
  )) as Array<{ id: string }>
  return tag!.id
}

const quoteOf = async (quoteId: string) => {
  const [quote] = (await dataSource.query(
    `SELECT q."workspaceId", q."reference", q."dueAt", c."firstName", c."lastName", c."companyName",
            c."email", c."id" AS "customerId"
       FROM "quotes" q JOIN "customers" c ON c."id" = q."customerId" WHERE q."id" = $1`,
    [quoteId],
  )) as Array<Record<string, unknown>>
  const parts = (await dataSource.query(
    `SELECT p."id", p."name", p."materialId", p."machineProfileId", p."toolCrib", p."estimateProfileId"
       FROM "parts" p JOIN "quote_revisions" r ON r."id" = p."revisionId" WHERE r."quoteId" = $1`,
    [quoteId],
  )) as Array<{ id: string; name: string; materialId: string; machineProfileId: string }>
  const files = (await dataSource.query(
    `SELECT f."filename", array_remove(array_agg(l."partId"), NULL) AS "partIds"
       FROM "quote_files" f LEFT JOIN "quote_file_parts" l ON l."fileId" = f."id"
      WHERE f."quoteId" = $1 GROUP BY f."id"`,
    [quoteId],
  )) as Array<{ filename: string; partIds: Array<string> }>
  return { quote: quote!, parts, files }
}

const pendingRow = async (id: string) =>
  (
    await dataSource.query<Array<Record<string, unknown>>>(
      `SELECT * FROM "pending_imports" WHERE "id" = $1`,
      [id],
    )
  )[0]

const storedUnder = async (id: string): Promise<Array<string>> =>
  readdir(join(storeDir, 'imports', id)).catch(() => [])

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
  storeDir = await mkdtemp(join(tmpdir(), 'imports-'))
  state.store = new FileSystemObjectStore(storeDir)
  for (const workspaceId of [WORKSPACE, OTHER_WORKSPACE]) {
    await dataSource.query(`INSERT INTO "workspaces" ("id", "lastSeenAt") VALUES ($1, now())`, [
      workspaceId,
    ])
    await ensureDefaultProfiles(workspaceId)
    await seedTags(workspaceId)
  }
})

afterAll(async () => {
  state.dataSource = null
  // Unset when `beforeAll` failed before it made the scratch database's connection.
  await (dataSource as DataSource | undefined)?.destroy()
  await withAdmin((admin) => admin.query(`DROP DATABASE IF EXISTS "${TEST_DATABASE}" WITH (FORCE)`))
  await rm(storeDir, { recursive: true, force: true })
})

beforeEach(() => {
  state.uploads = 0
  state.beforeUpload = null
})

describe('an import with a key', () => {
  it('makes a quote for a new sender, the CAD file a part on the defaults and the rest files', async () => {
    as(WORKSPACE)
    const result = await imported(
      await send([pdf(), step()], { from: '"Ada King Lovelace" <Ada@Shop.example>' }, true),
    )

    expect(result.url).toBe(`http://localhost/quotes/${result.quoteId}`)
    expect(result.files).toEqual([
      { name: 'bracket.pdf', kind: 'file' },
      { name: 'bracket.step', kind: 'part' },
    ])
    const { quote, parts, files } = await quoteOf(result.quoteId)
    expect(quote).toMatchObject({
      workspaceId: WORKSPACE,
      firstName: 'Ada',
      lastName: 'King Lovelace',
      companyName: null,
      email: 'Ada@Shop.example',
    })
    // The upload dialog's defaults: aluminium, the first machine.
    const [aluminium] = (await dataSource.query(
      `SELECT "id" FROM "materials" WHERE "workspaceId" = $1 AND "family" = 'N'`,
      [WORKSPACE],
    )) as Array<{ id: string }>
    expect(parts).toHaveLength(1)
    expect(parts[0]).toMatchObject({
      name: 'bracket',
      materialId: aluminium!.id,
      estimateProfileId: null,
    })
    expect(parts[0]!.machineProfileId).toEqual(expect.any(String))
    // The drawing, sent before the part, is still linked to it.
    expect(files).toEqual([{ filename: 'bracket.pdf', partIds: [parts[0]!.id] }])
  })

  it('quotes a sender on file as that customer, in any case, and names one without a name by address', async () => {
    as(WORKSPACE)
    const first = await imported(await send([step()], { from: 'Ada@Shop.example' }, true))
    const again = await imported(await send([pdf()], { from: 'ada@shop.EXAMPLE' }, true))
    const bare = await imported(await send([pdf()], { from: '<bare@shop.example>' }, true))

    expect(first.quoteId).not.toBe(again.quoteId)
    expect((await quoteOf(again.quoteId)).quote.customerId).toBe(
      (await quoteOf(first.quoteId)).quote.customerId,
    )
    expect((await quoteOf(bare.quoteId)).quote).toMatchObject({
      firstName: null,
      lastName: null,
      companyName: 'bare@shop.example',
      email: 'bare@shop.example',
    })
  })

  it('adds to a quote it names, and to no other workspace’s', async () => {
    as(WORKSPACE)
    const { quoteId } = await imported(await send([step()], { from: 'ada@shop.example' }, true))

    const added = await imported(await send([pdf()], { quoteId }, true))
    expect(added.quoteId).toBe(quoteId)
    expect((await quoteOf(quoteId)).files.map((file) => file.filename)).toContain('bracket.pdf')

    as(OTHER_WORKSPACE)
    expect((await send([pdf()], { quoteId }, true)).status).toBe(404)
  })

  it('reports a file it could not take and imports the rest', async () => {
    as(WORKSPACE)
    const result = await imported(
      await send([new File([], 'empty.pdf'), step()], { from: 'ada@shop.example' }, true),
    )

    expect(result.files).toEqual([
      { name: 'empty.pdf', kind: 'file', error: 'Choose a file that is not empty.' },
      { name: 'bracket.step', kind: 'part' },
    ])
  })
})

describe('an import with a key and fields', () => {
  /** The workspace's first row of `table` that `where` picks. */
  const named = async (table: string, where: string, workspaceId = WORKSPACE) =>
    (
      await dataSource.query<Array<{ id: string; name: string }>>(
        `SELECT "id", "name" FROM "${table}" WHERE "workspaceId" = $1 ${where}`,
        [workspaceId],
      )
    )[0]!

  const quoteCount = async (): Promise<number> =>
    Number(
      (
        await dataSource.query<Array<{ count: string }>>(
          `SELECT COUNT(*) AS "count" FROM "quotes" WHERE "workspaceId" = $1`,
          [WORKSPACE],
        )
      )[0]!.count,
    )

  it('opens a quote as the fields say, each name in any case', async () => {
    as(WORKSPACE)
    const steel = await named('materials', `AND "family" = 'P'`)
    const [machine] = (await dataSource.query(
      `INSERT INTO "machine_profiles" ("workspaceId", "name", "maxRpm") VALUES ($1, 'Haas VF-2', 12000)
       RETURNING "id"`,
      [WORKSPACE],
    )) as [{ id: string }]
    const [rush] = (await dataSource.query(
      `INSERT INTO "estimate_profiles" ("workspaceId", "name", "machiningRatePerHour", "nre", "setupCost")
       VALUES ($1, 'Rush', 150, 0, 0) RETURNING "id"`,
      [WORKSPACE],
    )) as Array<{ id: string }>

    const response = await sendForm([
      ['from', '"Charles Babbage" <charles@engines.example>'],
      ['drawing', pdf()],
      ['bracket', step()],
      ['bracket.quantity', '25'],
      ['bracket.material', steel.name.toUpperCase()],
      ['bracket.machine', 'haas vf-2'],
      ['reference', 'RFQ-FIELDS'],
      ['dueAt', '2026-12-01'],
      ['company', 'Difference Engines Ltd'],
      ['phone', '+44 20 7946 0000'],
      ['address', '1 Dorset Street, London'],
      ['tag', 'needs REVIEW'],
      ['tag', 'Expedite'],
      ['estimateProfile', 'rush'],
      ['customerNote', 'Prices include anodizing.'],
    ])

    expect(response.status).toBe(201)
    const result = (await response.json()) as Imported
    expect(result.files).toEqual([
      { name: 'bracket.pdf', kind: 'file' },
      { name: 'bracket.step', kind: 'part' },
    ])
    const { quote, parts } = await quoteOf(result.quoteId)
    expect(quote).toMatchObject({
      reference: 'RFQ-FIELDS',
      dueAt: new Date('2026-12-01'),
      firstName: 'Charles',
      lastName: 'Babbage',
      companyName: 'Difference Engines Ltd',
      email: 'charles@engines.example',
    })
    expect(parts).toEqual([
      expect.objectContaining({ materialId: steel.id, machineProfileId: machine.id }),
    ])
    const [details] = (await dataSource.query(
      `SELECT c."phone", c."address", r."customerNote", r."estimateProfileId", a."quantity",
              (SELECT array_agg(t."name" ORDER BY t."name") FROM "quote_tags" qt
                 JOIN "tags" t ON t."id" = qt."tagId" WHERE qt."quoteId" = q."id") AS "tags"
         FROM "quotes" q
         JOIN "customers" c ON c."id" = q."customerId"
         JOIN "quote_revisions" r ON r."quoteId" = q."id"
         JOIN "assemblies" a ON a."revisionId" = r."id"
        WHERE q."id" = $1`,
      [result.quoteId],
    )) as Array<Record<string, unknown>>
    expect(details).toEqual({
      phone: '+44 20 7946 0000',
      address: '1 Dorset Street, London',
      customerNote: 'Prices include anodizing.',
      estimateProfileId: rush!.id,
      quantity: 25,
      tags: ['Expedite', 'Needs review'],
    })
  })

  it('gives a customer on file nothing of the company, phone or address sent', async () => {
    as(WORKSPACE)
    const first = await imported(await send([pdf()], { from: 'mary@somerville.example' }, true))
    const again = await imported(
      await send(
        [pdf()],
        { from: 'Mary@Somerville.example', company: 'Other', phone: '1', address: 'Elsewhere' },
        true,
      ),
    )

    const customerId = (await quoteOf(first.quoteId)).quote.customerId
    expect((await quoteOf(again.quoteId)).quote.customerId).toBe(customerId)
    expect(
      await dataSource.query(
        `SELECT "companyName", "phone", "address" FROM "customers" WHERE "id" = $1`,
        [customerId],
      ),
    ).toEqual([{ companyName: 'mary@somerville.example', phone: null, address: null }])
  })

  it('tags a quote it names', async () => {
    as(WORKSPACE)
    const { quoteId } = await imported(await send([pdf()], { from: 'ada@shop.example' }, true))

    await imported(await send([pdf()], { quoteId, tag: 'expedite' }, true))

    expect(
      await dataSource.query(
        `SELECT t."name" FROM "quote_tags" qt JOIN "tags" t ON t."id" = qt."tagId"
          WHERE qt."quoteId" = $1`,
        [quoteId],
      ),
    ).toEqual([{ name: 'Expedite' }])
  })

  it('refuses a send into a quote the customer has ordered, importing nothing', async () => {
    as(WORKSPACE)
    const { quoteId } = await imported(await send([pdf()], { from: 'ada@shop.example' }, true))
    await dataSource.query(
      `INSERT INTO "quote_purchase_orders"
         ("revisionId", "storageKey", "filename", "sizeBytes", "currency", "confirmedAt")
       SELECT "id", 'po', 'po.pdf', 1, 'USD', now() FROM "quote_revisions" WHERE "quoteId" = $1`,
      [quoteId],
    )

    const response = await send([step(), pdf()], { quoteId }, true)

    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({ error: 'revision_ordered' })
    expect(state.uploads).toBe(0)
    expect((await quoteOf(quoteId)).files).toHaveLength(1)
  })

  it.each([
    ['a tag', { tag: 'Urgent' }, 'unknown_tag'],
    ['an estimate profile', { estimateProfile: 'Nope' }, 'unknown_estimate_profile'],
    ['a material', { 'file.material': 'Unobtainium' }, 'unknown_material'],
    ['a machine', { 'file.machine': 'Nope' }, 'unknown_machine'],
  ])(
    'refuses %s the workspace has none of by that name, opening no quote',
    async (_, fields, error) => {
      as(WORKSPACE)
      const before = await quoteCount()

      const response = await send([step()], { from: 'ada@shop.example', ...fields }, true)

      expect(response.status).toBe(400)
      expect(await response.json()).toMatchObject({ error })
      expect(await quoteCount()).toBe(before)
      expect(state.uploads).toBe(0)
    },
  )

  it('refuses a name two of the workspace’s machines share in any case', async () => {
    as(WORKSPACE)
    await dataSource.query(
      `INSERT INTO "machine_profiles" ("workspaceId", "name", "maxRpm")
       VALUES ($1, 'Twin mill', 12000), ($1, 'TWIN MILL', 12000)`,
      [WORKSPACE],
    )

    const response = await send(
      [step()],
      { from: 'ada@shop.example', 'file.machine': 'twin mill' },
      true,
    )

    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({
      error: 'unknown_machine',
      message: 'bracket.step: More than one machine is called “twin mill”.',
    })
  })

  it('refuses a file’s own fields on a file that is not CAD', async () => {
    as(WORKSPACE)
    const response = await send([pdf()], { from: 'ada@shop.example', 'file.quantity': '2' }, true)

    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ error: 'not_cad_file' })
  })

  it.each([
    ['reference', { reference: 'RFQ-X' }],
    ['dueAt', { dueAt: '2026-12-01' }],
  ])('refuses a quoteId with a %s', async (_, fields) => {
    as(WORKSPACE)
    const { quoteId } = await imported(await send([pdf()], { from: 'ada@shop.example' }, true))

    const response = await send([pdf()], { quoteId, ...fields }, true)

    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ error: 'invalid_field' })
    expect((await quoteOf(quoteId)).files).toHaveLength(1)
  })
})

describe('an import without a key', () => {
  it('is held, then claimed into a new quote once, and the bytes let go', async () => {
    const id = await held()
    expect(await storedUnder(id)).toEqual(['0', '1'])
    expect(await pendingRow(id)).toMatchObject({
      from: '"Grace Hopper" <grace@navy.example>',
      totalBytes: 31,
      files: [
        { name: 'bracket.pdf', size: 18, contentType: 'application/pdf' },
        { name: 'bracket.step', size: 13, contentType: 'application/octet-stream' },
      ],
      claimedAt: null,
    })

    const first = await imported(await claim(id, WORKSPACE))
    expect(first.files).toEqual([
      { name: 'bracket.pdf', kind: 'file' },
      { name: 'bracket.step', kind: 'part' },
    ])
    expect((await quoteOf(first.quoteId)).quote).toMatchObject({
      workspaceId: WORKSPACE,
      firstName: 'Grace',
      lastName: 'Hopper',
    })
    expect(await pendingRow(id)).toMatchObject({
      claimedWorkspaceId: WORKSPACE,
      claimedQuoteId: first.quoteId,
    })
    expect(await storedUnder(id)).toEqual([])

    // A reload: the same quote, nothing imported again.
    const again = await imported(await claim(id, WORKSPACE))
    expect(again).toEqual({ quoteId: first.quoteId, url: first.url, files: [] })
    expect(state.uploads).toBe(1)
  })

  it('is not another workspace’s to claim, before or after', async () => {
    const id = await held()
    expect((await claim(id, WORKSPACE)).status).toBe(200)

    expect((await claim(id, OTHER_WORKSPACE)).status).toBe(404)
    expect((await claim('not-an-id', WORKSPACE)).status).toBe(404)
  })

  it('cannot be claimed after a day, and is swept by the next import held', async () => {
    const id = await held()
    await dataSource.query(
      `UPDATE "pending_imports" SET "createdAt" = now() - interval '25 hours' WHERE "id" = $1`,
      [id],
    )

    expect((await claim(id, WORKSPACE)).status).toBe(404)
    expect(await pendingRow(id)).toMatchObject({ claimedAt: null })

    await held()
    expect(await pendingRow(id)).toBeUndefined()
    expect(await storedUnder(id)).toEqual([])
  })

  it('gives the claim back when its import fails before the quote is made', async () => {
    const id = await held()
    await state.store!.deletePrefix(`imports/${id}/`)

    expect((await claim(id, WORKSPACE)).status).toBe(500)
    expect(await pendingRow(id)).toMatchObject({ claimedWorkspaceId: null, claimedAt: null })
  })

  it('counts a client’s imports held in the last minute, by its address’s hash until claimed', async () => {
    const { recentPendingImports } = await import('./pending-imports')
    const client = '203.0.113.7'
    const before = await recentPendingImports(client)
    const id = await held()
    const older = await held()

    expect(await recentPendingImports(client)).toBe(before + 2)
    expect(await recentPendingImports('203.0.113.8')).toBe(0)
    expect(await pendingRow(id)).toMatchObject({
      clientHash: createHash('sha256').update(client).digest('hex'),
    })

    await dataSource.query(
      `UPDATE "pending_imports" SET "createdAt" = now() - interval '61 seconds' WHERE "id" = $1`,
      [older],
    )
    expect(await recentPendingImports(client)).toBe(before + 1)

    expect((await claim(id, WORKSPACE)).status).toBe(200)
    expect(await pendingRow(id)).toMatchObject({ clientHash: null })
    expect(await recentPendingImports(client)).toBe(before)
  })

  it('counts the bytes held unclaimed', async () => {
    const { pendingImportBytes } = await import('./pending-imports')
    const before = await pendingImportBytes()
    const id = await held()
    expect(await pendingImportBytes()).toBe(before + 31)

    await claim(id, WORKSPACE)
    expect(await pendingImportBytes()).toBe(before)
  })
})

describe('the importer', () => {
  it('reads an import without claiming it, the sender matched to a customer on file', async () => {
    const id = await held('"Katherine Johnson" <Katherine@NASA.example>')
    const response = await read(id, WORKSPACE)
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      id,
      from: '"Katherine Johnson" <Katherine@NASA.example>',
      createdAt: expect.any(String),
      files: [
        { index: 0, name: 'bracket.pdf', size: 18, contentType: 'application/pdf', kind: 'file' },
        {
          index: 1,
          name: 'bracket.step',
          size: 13,
          contentType: 'application/octet-stream',
          kind: 'part',
        },
      ],
      sender: {
        email: 'Katherine@NASA.example',
        firstName: 'Katherine',
        lastName: 'Johnson',
        companyName: null,
      },
      customerId: null,
    })
    expect(await pendingRow(id)).toMatchObject({ claimedAt: null })

    // Once the sender is a customer, in any case, the import names them.
    as(WORKSPACE)
    const { quoteId } = await imported(
      await send([pdf()], { from: 'katherine@nasa.EXAMPLE' }, true),
    )
    const { customerId } = (await quoteOf(quoteId)).quote
    expect(await (await read(id, WORKSPACE)).json()).toMatchObject({ customerId })
  })

  it('reads a claimed import as its quote for the workspace that claimed it, and as nothing for another', async () => {
    const id = await held()
    const { quoteId } = await imported(await claim(id, WORKSPACE))

    expect(await (await read(id, WORKSPACE)).json()).toEqual({ claimedQuoteId: quoteId })
    expect((await read(id, OTHER_WORKSPACE)).status).toBe(404)
    expect((await read('not-an-id', WORKSPACE)).status).toBe(404)
  })

  it('claims into an existing quote', async () => {
    as(WORKSPACE)
    const existing = await imported(await send([step()], { from: 'ada@shop.example' }, true))
    const id = await held()

    const result = await imported(await claim(id, WORKSPACE, { quoteId: existing.quoteId }))

    expect(result.quoteId).toBe(existing.quoteId)
    const { parts, files } = await quoteOf(existing.quoteId)
    expect(parts).toHaveLength(2)
    expect(files.map((file) => file.filename)).toEqual(['bracket.pdf'])
  })

  it.each(['new', 'existing'])(
    'keeps an imported part’s own estimate profile on a %s quote',
    async (into) => {
      const [{ id: profileId }] = (await dataSource.query(
        `INSERT INTO "estimate_profiles" ("workspaceId", "name") VALUES ($1, $2) RETURNING "id"`,
        [WORKSPACE, `Imported rush for ${into} quote`],
      )) as [{ id: string }]
      as(WORKSPACE)
      const existing =
        into === 'existing'
          ? await imported(await send([step()], { from: 'profiles@shop.example' }, true))
          : null
      const id = await held()
      const result = await imported(
        await claim(id, WORKSPACE, {
          ...(existing ? { quoteId: existing.quoteId } : {}),
          files: [{ index: 1, estimateProfileId: profileId }],
        }),
      )
      const { parts } = await quoteOf(result.quoteId)
      expect(parts).toHaveLength(existing ? 2 : 1)
      expect(parts).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ estimateProfileId: profileId }),
          ...(existing ? [expect.objectContaining({ estimateProfileId: null })] : []),
        ]),
      )
    },
  )

  it('refuses another workspace’s estimate profile before uploading or claiming, then allows a retry', async () => {
    const [{ id: profileId }] = (await dataSource.query(
      `SELECT "id" FROM "estimate_profiles" WHERE "workspaceId" = $1 LIMIT 1`,
      [OTHER_WORKSPACE],
    )) as [{ id: string }]
    const id = await held()
    const refused = await claim(id, WORKSPACE, {
      files: [{ index: 1, estimateProfileId: profileId }],
    })
    expect(refused.status).toBe(400)
    expect(await refused.json()).toMatchObject({ error: 'unknown_estimate_profile' })
    expect(state.uploads).toBe(0)
    expect(await pendingRow(id)).toMatchObject({ claimedAt: null })
    const result = await imported(await claim(id, WORKSPACE))
    expect((await quoteOf(result.quoteId)).parts).toEqual([
      expect.objectContaining({ estimateProfileId: null }),
    ])
  })

  it.each(['new', 'existing'])('tags the %s quote it claims into', async (into) => {
    const tags = (await dataSource.query(
      `SELECT "id", "name" FROM "tags" WHERE "workspaceId" = $1 ORDER BY "name" LIMIT 2`,
      [WORKSPACE],
    )) as Array<{ id: string; name: string }>
    expect(tags).toHaveLength(2)
    as(WORKSPACE)
    const existing =
      into === 'existing'
        ? await imported(await send([pdf()], { from: 'tags@shop.example' }, true))
        : null
    const id = await held()
    const result = await imported(
      await claim(id, WORKSPACE, {
        ...(existing ? { quoteId: existing.quoteId } : {}),
        tagIds: tags.map((tag) => tag.id),
      }),
    )

    expect(
      await dataSource.query(
        `SELECT t."name" FROM "quote_tags" qt JOIN "tags" t ON t."id" = qt."tagId"
          WHERE qt."quoteId" = $1 ORDER BY t."name"`,
        [result.quoteId],
      ),
    ).toEqual(tags.map(({ name }) => ({ name })))
  })

  it('applies tag additions and removals when claiming into an existing quote', async () => {
    const tags = (await dataSource.query(
      `SELECT "id" FROM "tags" WHERE "workspaceId" = $1 ORDER BY "name" LIMIT 2`,
      [WORKSPACE],
    )) as Array<{ id: string }>
    expect(tags).toHaveLength(2)
    as(WORKSPACE)
    const existing = await imported(await send([pdf()], { from: 'tags@shop.example' }, true))
    await dataSource.query(`INSERT INTO "quote_tags" ("quoteId", "tagId") VALUES ($1, $2)`, [
      existing.quoteId,
      tags[0]!.id,
    ])
    const id = await held()
    await imported(
      await claim(id, WORKSPACE, {
        quoteId: existing.quoteId,
        tagIds: [tags[1]!.id],
        removeTagIds: [tags[0]!.id],
      }),
    )
    expect(
      await dataSource.query(`SELECT "tagId" FROM "quote_tags" WHERE "quoteId" = $1`, [
        existing.quoteId,
      ]),
    ).toEqual([{ tagId: tags[1]!.id }])
  })

  it.each([
    ['another workspace’s tag', async () => tagOf(OTHER_WORKSPACE)],
    ['a tag id that is no id', async () => 'not-an-id'],
  ])('refuses %s before uploading or claiming, then allows a retry', async (_, tagId) => {
    const id = await held()
    const refused = await claim(id, WORKSPACE, { tagIds: [await tagId()] })
    expect(refused.status).toBe(400)
    expect(await refused.json()).toMatchObject({ error: 'unknown_tag' })
    expect(state.uploads).toBe(0)
    expect(await pendingRow(id)).toMatchObject({ claimedAt: null })
    await imported(await claim(id, WORKSPACE))
  })

  it('refuses a removed tag from another workspace before uploading or claiming', async () => {
    as(WORKSPACE)
    const existing = await imported(await send([pdf()], { from: 'tags@shop.example' }, true))
    const id = await held()
    const uploads = state.uploads
    const refused = await claim(id, WORKSPACE, {
      quoteId: existing.quoteId,
      removeTagIds: [await tagOf(OTHER_WORKSPACE)],
    })
    expect(refused.status).toBe(400)
    expect(await refused.json()).toMatchObject({ error: 'unknown_tag' })
    expect(state.uploads).toBe(uploads)
    expect(await pendingRow(id)).toMatchObject({ claimedAt: null })
  })

  it('prices a new quote it claims into at the estimate profile chosen', async () => {
    const [{ id: profileId }] = (await dataSource.query(
      `INSERT INTO "estimate_profiles" ("workspaceId", "name") VALUES ($1, 'Imported quote rush')
        RETURNING "id"`,
      [WORKSPACE],
    )) as [{ id: string }]
    const id = await held()
    const result = await imported(await claim(id, WORKSPACE, { estimateProfileId: profileId }))

    expect(
      await dataSource.query(
        `SELECT "estimateProfileId" FROM "quote_revisions" WHERE "quoteId" = $1`,
        [result.quoteId],
      ),
    ).toEqual([{ estimateProfileId: profileId }])
  })

  it('refuses an estimate profile for an existing quote, or another workspace’s, before uploading or claiming', async () => {
    const [{ id: theirs }] = (await dataSource.query(
      `SELECT "id" FROM "estimate_profiles" WHERE "workspaceId" = $1 LIMIT 1`,
      [OTHER_WORKSPACE],
    )) as [{ id: string }]
    as(WORKSPACE)
    const existing = await imported(await send([pdf()], { from: 'ada@shop.example' }, true))
    const id = await held()

    const intoExisting = await claim(id, WORKSPACE, {
      quoteId: existing.quoteId,
      estimateProfileId: theirs,
    })
    expect(intoExisting.status).toBe(400)
    const another = await claim(id, WORKSPACE, { estimateProfileId: theirs })
    expect(another.status).toBe(400)
    expect(await another.json()).toMatchObject({ error: 'unknown_estimate_profile' })
    expect(state.uploads).toBe(0)
    expect(await pendingRow(id)).toMatchObject({ claimedAt: null })
  })

  it('claims into a new quote as chosen: customer, reference, due date and each file', async () => {
    const steel = await steelOf(WORKSPACE)
    const [{ id: secondMachine }] = (await dataSource.query(
      `INSERT INTO "machine_profiles" ("workspaceId", "name", "maxRpm") VALUES ($1, 'Second mill', 12000)
       RETURNING "id"`,
      [WORKSPACE],
    )) as [{ id: string }]
    as(null)
    const sent = await send(
      [pdf(), step(), new File(['ISO-10303-21;'], 'spare.step'), new File(['ISO'], 'skip.step')],
      { from: '"Grace Hopper" <grace@navy.example>' },
      false,
    )
    const { id } = (await sent.json()) as { id: string }

    const result = await imported(
      await claim(id, WORKSPACE, {
        customer: {
          firstName: 'Grace',
          lastName: 'Hopper',
          companyName: 'US Navy',
          email: 'gh@navy.example',
        },
        reference: 'RFQ-1906',
        dueAt: '2026-12-01',
        files: [
          { index: 1, name: 'Bracket A', materialId: steel, machineProfileId: secondMachine },
          { index: 2, kind: 'file' },
          { index: 3, include: false },
        ],
      }),
    )

    expect(result.files).toEqual([
      { name: 'bracket.pdf', kind: 'file' },
      { name: 'bracket.step', kind: 'part' },
      { name: 'spare.step', kind: 'file' },
    ])
    const { quote, parts, files } = await quoteOf(result.quoteId)
    expect(quote).toMatchObject({
      companyName: 'US Navy',
      email: 'gh@navy.example',
      reference: 'RFQ-1906',
      dueAt: new Date('2026-12-01'),
    })
    expect(parts).toEqual([
      expect.objectContaining({
        name: 'Bracket A',
        materialId: steel,
        machineProfileId: secondMachine,
      }),
    ])
    expect(files.map((file) => file.filename).sort()).toEqual(['bracket.pdf', 'spare.step'])
  })

  it.each([
    ['a quote with a new quote’s fields', { quoteId: randomUUID(), reference: 'X' }, 400],
    ['another workspace’s quote', { quoteId: 'theirs' }, 404],
    ['a customer naming nobody', { customer: { email: 'x@example.com' } }, 400],
    ['a customer not on file', { customer: { customerId: randomUUID() } }, 400],
    ['a file not sent', { files: [{ index: 2 }] }, 400],
    ['a drawing as a part', { files: [{ index: 0, kind: 'part' }] }, 400],
    ['a material not the workspace’s', { files: [{ index: 1, materialId: randomUUID() }] }, 400],
    [
      'an estimate profile not found',
      { files: [{ index: 1, estimateProfileId: randomUUID() }] },
      400,
    ],
    [
      'an estimate profile of the wrong type',
      { files: [{ index: 1, estimateProfileId: 42 }] },
      400,
    ],
    [
      'no file at all',
      {
        files: [
          { index: 0, include: false },
          { index: 1, include: false },
        ],
      },
      400,
    ],
    ['options that are not an object', [], 400],
  ])('refuses %s and leaves the import to claim', async (_, options, status) => {
    const id = await held()
    as(OTHER_WORKSPACE)
    const theirs = await imported(await send([pdf()], { from: 'ada@shop.example' }, true))
    const sent = JSON.parse(
      JSON.stringify(options).replace('"theirs"', JSON.stringify(theirs.quoteId)),
    ) as unknown

    expect((await claim(id, WORKSPACE, sent)).status).toBe(status)
    expect(await pendingRow(id)).toMatchObject({ claimedAt: null })
    expect((await claim(id, WORKSPACE)).status).toBe(200)
  })

  it('gives the claim back when the new quote’s reference is taken', async () => {
    as(WORKSPACE)
    const first = await imported(
      await send([pdf()], { from: 'ada@shop.example', reference: 'RFQ-TAKEN' }, true),
    )
    expect((await quoteOf(first.quoteId)).quote).toMatchObject({ reference: 'RFQ-TAKEN' })
    const id = await held()

    const response = await claim(id, WORKSPACE, { reference: 'RFQ-TAKEN' })

    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({ error: 'duplicate_reference' })
    expect(await pendingRow(id)).toMatchObject({ claimedAt: null, claimedWorkspaceId: null })
    expect(await storedUnder(id)).toEqual(['0', '1'])
  })
})

describe('pending import recovery and reservations', () => {
  it('reserves the last available bytes once across concurrent sends', async () => {
    const { pendingImportBytes } = await import('./pending-imports')
    const before = await pendingImportBytes()
    const oldLimit = config.server.pendingImportMaxBytes
    config.server.pendingImportMaxBytes = before + 1
    as(null)
    try {
      const responses = await Promise.all(
        Array.from({ length: 10 }, async () =>
          send([new File(['a'], 'a.txt')], { from: 'a@example.com' }, false),
        ),
      )
      expect(responses.map((response) => response.status).sort((a, b) => a - b)).toEqual([
        201,
        ...Array(9).fill(503),
      ])
      expect(await pendingImportBytes()).toBe(before + 1)
    } finally {
      config.server.pendingImportMaxBytes = oldLimit
    }
  })

  it('holds one sender to its share, and lets another sender in', async () => {
    const oldLimit = config.server.pendingImportClientMaxBytes
    config.server.pendingImportClientMaxBytes = 2
    as(null)
    const sendFrom = (address: string) => {
      const form = new FormData()
      form.set('from', 'a@example.com')
      form.append('file', new File(['ab'], 'a.txt'))
      return api.request('/api/imports', {
        method: 'POST',
        body: form,
        headers: { 'x-forwarded-for': address },
      })
    }
    try {
      expect((await sendFrom('2001:db8:5:6::1')).status).toBe(201)

      const refused = await sendFrom('2001:db8:5:6::2')
      expect(refused.status).toBe(429)
      expect(await refused.json()).toMatchObject({ error: 'client_imports_full' })

      expect((await sendFrom('198.51.100.20')).status).toBe(201)
    } finally {
      config.server.pendingImportClientMaxBytes = oldLimit
    }
  })

  it('retains expired cleanup records and reservations when storage fails, then retries', async () => {
    const { sweepPendingImports, pendingImportBytes } = await import('./pending-imports')
    const ids = [await held(), await held()] as const
    const before = await pendingImportBytes()
    await dataSource.query(
      `UPDATE "pending_imports" SET "createdAt" = now() - interval '25 hours' WHERE "id" = ANY($1)`,
      [ids],
    )
    const deletion = vi
      .spyOn(state.store!, 'deletePrefix')
      .mockRejectedValueOnce(new Error('storage unavailable'))
    try {
      await sweepPendingImports()
      expect(await pendingRow(ids[0])).toBeDefined()
      expect(await storedUnder(ids[0])).toEqual(['0', '1'])
      expect(await pendingRow(ids[1])).toBeUndefined()
      expect(await storedUnder(ids[1])).toEqual([])
      expect(await pendingImportBytes()).toBe(before - 31)
      await sweepPendingImports()
      for (const id of ids) {
        expect(await pendingRow(id)).toBeUndefined()
        expect(await storedUnder(id)).toEqual([])
      }
      expect(await pendingImportBytes()).toBe(before - 62)
    } finally {
      deletion.mockRestore()
    }
  })

  it('returns the committed quote when cleanup fails and retries that cleanup on a sweep', async () => {
    const { pendingImportBytes, sweepPendingImports } = await import('./pending-imports')
    const id = await held()
    const before = await pendingImportBytes()
    const deletion = vi
      .spyOn(state.store!, 'deletePrefix')
      .mockRejectedValueOnce(new Error('storage unavailable'))
    try {
      const result = await imported(await claim(id, WORKSPACE))
      expect(await pendingRow(id)).toMatchObject({ claimedQuoteId: result.quoteId, totalBytes: 31 })
      expect(await pendingImportBytes()).toBe(before)
      expect(await storedUnder(id)).toEqual(['0', '1'])
      expect(await imported(await claim(id, WORKSPACE))).toMatchObject({
        quoteId: result.quoteId,
        files: [],
      })
      expect(state.uploads).toBe(1)
      await sweepPendingImports()
      expect(await pendingRow(id)).toMatchObject({ claimedQuoteId: result.quoteId, totalBytes: 0 })
      expect(await pendingImportBytes()).toBe(before - 31)
      expect(await storedUnder(id)).toEqual([])
    } finally {
      deletion.mockRestore()
    }
  })

  it('rolls back the quote, files, parts and claim if its database connection dies before commit', async () => {
    const id = await held()
    const counts = async () =>
      (
        await dataSource.query<Array<{ quotes: string; parts: string; files: string }>>(`SELECT
      (SELECT COUNT(*) FROM "quotes") AS quotes,
      (SELECT COUNT(*) FROM "parts") AS parts,
      (SELECT COUNT(*) FROM "quote_files") AS files`)
      )[0]
    const copiedFiles = async () =>
      (
        await readdir(join(storeDir, 'workspaces', WORKSPACE, 'quotes'), { recursive: true }).catch(
          () => [],
        )
      )
        .filter((name) => /\/files\/[^/]+$/.test(name))
        .sort()
    const before = await counts()
    const copiesBefore = await copiedFiles()
    let interrupted = false
    const subscriber: EntitySubscriberInterface = {
      beforeUpdate: async (event) => {
        if (
          event.metadata.target === PendingImport &&
          typeof event.entity?.claimedQuoteId === 'string' &&
          !interrupted
        ) {
          interrupted = true
          await event.queryRunner.query('SELECT pg_terminate_backend(pg_backend_pid())')
        }
      },
    }
    dataSource.subscribers.push(subscriber)
    try {
      expect((await claim(id, WORKSPACE)).status).toBe(500)
      expect(interrupted).toBe(true)
      expect(await counts()).toEqual(before)
      expect(await copiedFiles()).toEqual(copiesBefore)
      expect(await pendingRow(id)).toMatchObject({
        claimedAt: null,
        claimedQuoteId: null,
        claimedWorkspaceId: null,
      })
      expect(await storedUnder(id)).toEqual(['0', '1'])
      const retried = await imported(await claim(id, WORKSPACE))
      expect(retried.files.every((file) => !file.error)).toBe(true)
      expect((await quoteOf(retried.quoteId)).parts).toHaveLength(1)
      expect((await quoteOf(retried.quoteId)).files).toHaveLength(1)
    } finally {
      dataSource.subscribers.splice(dataSource.subscribers.indexOf(subscriber), 1)
    }
  })

  it('refuses a claim when Toolpath does not take a CAD file, keeping the hold to try again', async () => {
    const id = await held()
    state.beforeUpload = async () => {
      state.beforeUpload = null
      throw new Error('Toolpath unavailable')
    }
    const refused = await claim(id, WORKSPACE)
    expect(refused.status).toBe(502)
    expect(await refused.json()).toMatchObject({
      error: 'file_not_imported',
      message: 'bracket.step: Could not reach Toolpath to upload that file.',
    })
    expect(await pendingRow(id)).toMatchObject({ claimedAt: null, claimedQuoteId: null })
    expect(await storedUnder(id)).toEqual(['0', '1'])

    const retried = await imported(await claim(id, WORKSPACE))
    expect(retried.files).toEqual([
      { name: 'bracket.pdf', kind: 'file' },
      { name: 'bracket.step', kind: 'part' },
    ])
    expect(await storedUnder(id)).toEqual([])
  })

  it('rolls back a claim when a file fails to save, keeping the hold to try again', async () => {
    const id = await held()
    const quotes = async () =>
      (await dataSource.query<Array<{ count: string }>>(`SELECT COUNT(*) FROM "quotes"`))[0]
    const before = await quotes()
    let failed = false
    const subscriber: EntitySubscriberInterface = {
      beforeInsert: (event) => {
        if (event.metadata.target === QuoteFile && !failed) {
          failed = true
          throw new Error('insert failed')
        }
      },
    }
    dataSource.subscribers.push(subscriber)
    try {
      const refused = await claim(id, WORKSPACE)
      expect(refused.status).toBe(500)
      expect(await refused.json()).toMatchObject({
        error: 'file_not_imported',
        message: 'bracket.pdf: Something went wrong at our end. Try again.',
      })
      expect(failed).toBe(true)
      expect(await quotes()).toEqual(before)
      expect(await pendingRow(id)).toMatchObject({ claimedAt: null, claimedQuoteId: null })
      expect(await storedUnder(id)).toEqual(['0', '1'])
    } finally {
      dataSource.subscribers.splice(dataSource.subscribers.indexOf(subscriber), 1)
    }
    const retried = await imported(await claim(id, WORKSPACE))
    expect((await quoteOf(retried.quoteId)).files).toHaveLength(1)
    expect(await storedUnder(id)).toEqual([])
  })

  it('commits one local import when two callers prepare the same hold', async () => {
    const id = await held()
    let ready = 0
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    state.beforeUpload = async () => {
      ready += 1
      if (ready === 2) {
        release()
      }
      await gate
    }
    const responses = await Promise.all([claim(id, WORKSPACE), claim(id, WORKSPACE)])
    const successful = responses.find((response) => response.status === 200)!
    const result = await imported(successful)
    for (const response of responses) {
      expect([200, 409]).toContain(response.status)
      if (response !== successful && response.status === 200) {
        expect(await response.json()).toHaveProperty('quoteId', result.quoteId)
      }
    }
    expect((await quoteOf(result.quoteId)).parts).toHaveLength(1)
    expect((await quoteOf(result.quoteId)).files).toHaveLength(1)
    expect(await pendingRow(id)).toMatchObject({ claimedQuoteId: result.quoteId })
  })
})

describe('pending cleanup ownership', () => {
  it('keeps a cleanup reservation after its destination quote is deleted', async () => {
    const { pendingImportBytes, sweepPendingImports } = await import('./pending-imports')
    const id = await held()
    const before = await pendingImportBytes()
    const deletion = vi
      .spyOn(state.store!, 'deletePrefix')
      .mockRejectedValueOnce(new Error('storage unavailable'))
    try {
      const result = await imported(await claim(id, WORKSPACE))
      await dataSource.query(`DELETE FROM "quotes" WHERE "id" = $1`, [result.quoteId])
      expect(await pendingRow(id)).toMatchObject({ claimedQuoteId: null, totalBytes: 31 })
      expect(await pendingImportBytes()).toBe(before)
      await sweepPendingImports()
      expect(await pendingRow(id)).toBeUndefined()
      expect(await storedUnder(id)).toEqual([])
      expect(await pendingImportBytes()).toBe(before - 31)
    } finally {
      deletion.mockRestore()
    }
  })

  it('waits for late writes and retains failed-upload bytes until cleanup succeeds', async () => {
    const { storePendingImport, sweepPendingImports, pendingImportBytes } =
      await import('./pending-imports')
    const before = await pendingImportBytes()
    let id = ''
    let release!: () => void
    let started!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const writing = new Promise<void>((resolve) => {
      started = resolve
    })
    const put = state.store!.put.bind(state.store!)
    const upload = vi.spyOn(state.store!, 'put').mockImplementation(async (key, bytes) => {
      id = key.split('/')[1]!
      if (key.endsWith('/0')) {
        throw new Error('upload failed')
      }
      started()
      await gate
      await put(key, bytes)
    })
    const deletion = vi
      .spyOn(state.store!, 'deletePrefix')
      .mockRejectedValueOnce(new Error('storage unavailable'))
    try {
      const storing = storePendingImport({
        client: 'failed-client',
        from: 'ada@example.com',
        files: [pdf(), step()],
      })
      // Attach the rejection assertion before releasing the blocked write.
      const rejected = (async () => {
        await expect(storing).rejects.toThrow('upload failed')
      })()
      await writing
      expect(deletion).not.toHaveBeenCalled()
      release()
      await rejected
      expect(await pendingRow(id)).toMatchObject({ totalBytes: 31, claimedAt: null })
      expect(await storedUnder(id)).toEqual(['1'])
      expect(await pendingImportBytes()).toBe(before + 31)
      await sweepPendingImports()
      expect(await pendingRow(id)).toBeUndefined()
      expect(await storedUnder(id)).toEqual([])
      expect(await pendingImportBytes()).toBe(before)
    } finally {
      release()
      upload.mockRestore()
      deletion.mockRestore()
    }
  })

  it('skips an expired hold locked by another transaction and cleans it after rollback', async () => {
    const { sweepPendingImports } = await import('./pending-imports')
    const id = await held()
    await dataSource.query(
      `UPDATE "pending_imports" SET "createdAt" = now() - interval '25 hours' WHERE "id" = $1`,
      [id],
    )
    const runner = dataSource.createQueryRunner()
    await runner.startTransaction()
    try {
      await runner.query(`SELECT "id" FROM "pending_imports" WHERE "id" = $1 FOR UPDATE`, [id])
      await sweepPendingImports()
      expect(await pendingRow(id)).toBeDefined()
      expect(await storedUnder(id)).toEqual(['0', '1'])
    } finally {
      await runner.rollbackTransaction()
      await runner.release()
    }
    await sweepPendingImports()
    expect(await pendingRow(id)).toBeUndefined()
    expect(await storedUnder(id)).toEqual([])
  })
})

describe('pending attachment relocation', () => {
  it('serves the held bytes until relocation succeeds, then deletes the source', async () => {
    const { sweepPendingImports, pendingImportBytes } = await import('./pending-imports')
    const { readQuoteFile } = await import('./quote-files')
    const { readPartSource } = await import('./part-source')
    const id = await held()
    const before = await pendingImportBytes()
    const put = state.store!.put.bind(state.store!)
    let failed = false
    const relocation = vi.spyOn(state.store!, 'put').mockImplementation(async (key, bytes) => {
      if (!failed && key.includes('/quotes/')) {
        failed = true
        throw new Error('relocation unavailable')
      }
      await put(key, bytes)
    })
    try {
      const result = await imported(await claim(id, WORKSPACE))
      expect(failed).toBe(true)
      const [file] = await dataSource.query<[{ id: string; storageKey: string }]>(
        `SELECT "id", "storageKey" FROM "quote_files" WHERE "quoteId" = $1`,
        [result.quoteId],
      )
      expect(file.storageKey).toBe(`imports/${id}/0`)
      const [part] = await dataSource.query<[{ id: string }]>(
        `SELECT p."id" FROM "parts" p JOIN "quote_revisions" r ON r."id" = p."revisionId" WHERE r."quoteId" = $1`,
        [result.quoteId],
      )
      const source = await readPartSource(WORKSPACE, part.id)
      expect(source).toBeInstanceOf(ArrayBuffer)
      expect(new TextDecoder().decode(source as ArrayBuffer)).toBe('ISO-10303-21;')
      expect((await readQuoteFile(WORKSPACE, result.quoteId, file.id))?.bytes).toEqual(
        Buffer.from('%PDF-1.7 a drawing'),
      )
      expect(await storedUnder(id)).toEqual(['0', '1'])
      expect(await pendingImportBytes()).toBe(before)
      await sweepPendingImports()
      const [moved] = await dataSource.query<[{ storageKey: string }]>(
        `SELECT "storageKey" FROM "quote_files" WHERE "id" = $1`,
        [file.id],
      )
      expect(moved.storageKey).toBe(`orgs/${WORKSPACE}/quotes/${result.quoteId}/files/${file.id}`)
      expect((await readQuoteFile(WORKSPACE, result.quoteId, file.id))?.bytes).toEqual(
        Buffer.from('%PDF-1.7 a drawing'),
      )
      expect(await storedUnder(id)).toEqual([])
      expect(await pendingImportBytes()).toBe(before - 31)
    } finally {
      relocation.mockRestore()
    }
  })
})

describe('pending admission boundaries', () => {
  it('admits the last request of a client rate once across concurrent sends', async () => {
    const { recentPendingImports, sweepPendingImports } = await import('./pending-imports')
    const client = '203.0.113.7'
    const hash = createHash('sha256').update(client).digest('hex')
    // Clear this suite's earlier client history without discarding any cleanup records.
    await dataSource.query(
      `UPDATE "pending_imports" SET "clientHash" = NULL WHERE "clientHash" = $1`,
      [hash],
    )
    await dataSource.query(
      `INSERT INTO "pending_imports" ("id", "clientHash", "totalBytes", "files")
      SELECT 'rate-' || n, $1, 0, '[]'::jsonb FROM generate_series(1, 599) n`,
      [hash],
    )
    as(null)
    const responses = await Promise.all(
      Array.from({ length: 10 }, async () => send([pdf()], { from: 'a@example.com' }, false)),
    )
    expect(responses.map((response) => response.status).sort((a, b) => a - b)).toEqual([
      201,
      ...Array(9).fill(429),
    ])
    expect(await recentPendingImports(client)).toBe(600)
    await dataSource.query(`DELETE FROM "pending_imports" WHERE "id" LIKE 'rate-%'`)
    await dataSource.query(
      `UPDATE "pending_imports" SET "createdAt" = now() - interval '25 hours' WHERE "clientHash" = $1`,
      [hash],
    )
    await sweepPendingImports()
  })

  it('returns not found when a hold expires and is swept during upload preparation', async () => {
    const { sweepPendingImports } = await import('./pending-imports')
    const id = await held()
    state.beforeUpload = async () => {
      await dataSource.query(
        `UPDATE "pending_imports" SET "createdAt" = now() - interval '25 hours' WHERE "id" = $1`,
        [id],
      )
      await sweepPendingImports()
    }
    expect((await claim(id, WORKSPACE)).status).toBe(404)
    expect(await pendingRow(id)).toBeUndefined()
    expect(await storedUnder(id)).toEqual([])
  })
})

it('refuses a claim with an empty file, then cleans its zero-byte object once claimed without it', async () => {
  as(null)
  const sent = await send([new File([], 'empty.pdf'), pdf()], { from: 'a@example.com' }, false)
  expect(sent.status).toBe(201)
  const { id } = (await sent.json()) as { id: string }
  expect(await storedUnder(id)).toEqual(['0', '1'])
  const refused = await claim(id, WORKSPACE)
  expect(refused.status).toBe(400)
  expect(await refused.json()).toMatchObject({
    error: 'file_not_imported',
    message: 'empty.pdf: Choose a file that is not empty.',
  })
  expect(await pendingRow(id)).toMatchObject({ claimedAt: null })
  const result = await imported(
    await claim(id, WORKSPACE, { files: [{ index: 0, include: false }] }),
  )
  expect(result.files).toEqual([{ name: 'bracket.pdf', kind: 'file' }])
  expect(await storedUnder(id)).toEqual([])
  expect((await pendingRow(id))?.cleanedAt).toBeInstanceOf(Date)
})

it('returns the winning quote when a competing claim cleans sources during download', async () => {
  const id = await held()
  const download = vi.spyOn(state.store!, 'get').mockImplementationOnce(async () => {
    download.mockRestore()
    await imported(await claim(id, WORKSPACE))
    return null
  })
  try {
    const result = await imported(await claim(id, WORKSPACE))
    expect(result).toMatchObject({ quoteId: (await pendingRow(id))?.claimedQuoteId, files: [] })
    expect(state.uploads).toBe(1)
  } finally {
    download.mockRestore()
  }
})

describe('an import’s processes', () => {
  const insertProcess = async (
    workspaceId: string,
    name: string,
    fields: Record<string, unknown>,
  ) => {
    const keys = Object.keys(fields)
    const [row] = (await dataSource.query(
      `INSERT INTO "processes" ("workspaceId", "name", ${keys.map((key) => `"${key}"`).join(', ')})
       VALUES ($1, $2, ${keys.map((_, at) => `$${at + 3}`).join(', ')}) RETURNING "id"`,
      [workspaceId, name, ...Object.values(fields)],
    )) as Array<{ id: string }>
    return row!.id
  }
  const partsOf = async (quoteId: string) =>
    dataSource.query<Array<{ materialId: string; processId: string | null }>>(
      `SELECT p."materialId", p."processId" FROM "parts" p
         JOIN "quote_revisions" r ON r."id" = p."revisionId" WHERE r."quoteId" = $1`,
      [quoteId],
    )

  it('starts a part on the default process, the one chosen, or none, and refuses another workspace’s', async () => {
    const steel = await steelOf(WORKSPACE)
    const byDefault = await insertProcess(WORKSPACE, 'Steel', {
      isDefault: true,
      materialId: steel,
    })
    const theirs = await insertProcess(OTHER_WORKSPACE, 'Theirs', { isDefault: false })
    try {
      const plain = await imported(await claim(await held(), WORKSPACE))
      expect(await partsOf(plain.quoteId)).toEqual([{ materialId: steel, processId: byDefault }])

      const none = await imported(
        await claim(await held(), WORKSPACE, { files: [{ index: 1, processId: null }] }),
      )
      const [part] = await partsOf(none.quoteId)
      expect(part).toMatchObject({ processId: null })
      expect(part!.materialId).not.toBe(steel)

      const id = await held()
      const refused = await claim(id, WORKSPACE, { files: [{ index: 1, processId: theirs }] })
      expect(refused.status).toBe(400)
      expect(await refused.json()).toMatchObject({ error: 'unknown_process' })
      expect(await pendingRow(id)).toMatchObject({ claimedAt: null })
    } finally {
      await dataSource.query(`DELETE FROM "processes" WHERE "id" = ANY($1)`, [[byDefault, theirs]])
    }
  })
})
