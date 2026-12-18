import 'reflect-metadata'
import { randomUUID } from 'node:crypto'
import { DataSource } from 'typeorm'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { AppDataSource } from '../data/data-source'
import { connection, withAdmin } from '../data/migration-database'
import { log } from '../log'
import type * as DbModule from '../data/db'
import type * as EngineModule from './engine'
import type { CribVersion } from './explicit-tool-libraries'

/*
  Copies of explicit tool library versions at Toolpath, against a real Postgres with every
  migration run, Toolpath and the object store mocked: one live copy per version, guarded by the
  partial unique index and taken with `ON CONFLICT DO NOTHING`; a superseded copy never sent again;
  and copies read back only through the workspace's own libraries.
*/

const TEST_DATABASE = 'quoting_engine_tool_libraries_test'

const state = vi.hoisted(() => ({
  dataSource: null as DataSource | null,
  create: vi.fn(),
  upload: vi.fn(),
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
vi.mock('./storage', () => ({
  getObjectStore: () => ({ get: async () => new Uint8Array([123, 125]) }),
}))
vi.mock('./engine', async (importOriginal) => ({
  ...(await importOriginal<typeof EngineModule>()),
  createEngineToolLibrary: state.create,
  uploadEngineToolLibrary: state.upload,
}))

const { engineToolLibraryVersions, resolveEngineToolLibraries, supersedeEngineToolLibraries } =
  await import('./engine-tool-libraries')
const { cribVersions } = await import('./explicit-tool-libraries')

let dataSource: DataSource

const WORKSPACE = randomUUID()
const OTHER_WORKSPACE = randomUUID()
const KEY = 'tp_key'

/** A library of the workspace's with versions numbered 1.. `count`, by id in order. */
const library = async (
  workspaceId: string,
  name: string,
  count = 1,
): Promise<{ id: string; versions: Array<string> }> => {
  const [{ id }] = (await dataSource.query(
    `INSERT INTO "explicit_tool_libraries" ("workspaceId", "name") VALUES ($1, $2) RETURNING "id"`,
    [workspaceId, name],
  )) as [{ id: string }]
  const versions: Array<string> = []
  for (let number = 1; number <= count; number += 1) {
    const [row] = (await dataSource.query(
      `INSERT INTO "explicit_tool_library_versions" ("libraryId", "number", "filename", "s3Key", "sha256", "sizeBytes", "toolCount") VALUES ($1, $2, 'shop.json', $3, 'h', 2, 1) RETURNING "id"`,
      [id, number, `orgs/${workspaceId}/tool-libraries/${id}/${number}.json`],
    )) as [{ id: string }]
    versions.push(row.id)
  }
  return { id, versions }
}

/** The version as a crib resolves it for the workspace. */
const cribVersion = async (workspaceId: string, versionId: string): Promise<CribVersion> => {
  const version = (await cribVersions(workspaceId, [versionId])).get(versionId)
  if (!version) {
    throw new Error(`${versionId} is not the workspace's`)
  }
  return version
}

/** Copies of a version, oldest first: each Toolpath id, and whether it is live. */
const copiesOf = async (versionId: string): Promise<Array<[string, boolean]>> =>
  (
    await dataSource.query<Array<{ engineToolLibraryId: string; live: boolean }>>(
      `SELECT "engineToolLibraryId", "supersededAt" IS NULL AS "live" FROM "engine_tool_libraries" WHERE "versionId" = $1 ORDER BY "createdAt", "supersededAt" NULLS LAST`,
      [versionId],
    )
  ).map(({ engineToolLibraryId, live }) => [engineToolLibraryId, live])

const recordCopy = (workspaceId: string, versionId: string, engineToolLibraryId: string) =>
  dataSource.query(
    `INSERT INTO "engine_tool_libraries" ("workspaceId", "versionId", "engineToolLibraryId") VALUES ($1, $2, $3)`,
    [workspaceId, versionId, engineToolLibraryId],
  )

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
  for (const workspaceId of [WORKSPACE, OTHER_WORKSPACE]) {
    await dataSource.query(`INSERT INTO "workspaces" ("id", "lastSeenAt") VALUES ($1, now())`, [
      workspaceId,
    ])
  }
})

beforeEach(() => {
  vi.resetAllMocks()
  vi.spyOn(log, 'warn').mockImplementation(() => undefined)
  // Toolpath makes each new library a new id, its file put without fault.
  state.create.mockImplementation(async () => ({
    toolLibraryId: randomUUID(),
    uploadUrl: 'https://storage.example/u',
  }))
  state.upload.mockResolvedValue(true)
})

afterAll(async () => {
  state.dataSource = null
  // Unset when `beforeAll` failed before it made the scratch database's connection.
  await (dataSource as DataSource | undefined)?.destroy()
  await withAdmin((admin) => admin.query(`DROP DATABASE IF EXISTS "${TEST_DATABASE}" WITH (FORCE)`))
})

describe('one live copy per version', () => {
  it('makes and records a copy once, and sends that copy after', async () => {
    const { versions } = await library(WORKSPACE, 'Made once')
    const version = await cribVersion(WORKSPACE, versions[0]!)
    const [first] = (await resolveEngineToolLibraries(WORKSPACE, KEY, [version])) as Array<string>
    expect(await resolveEngineToolLibraries(WORKSPACE, KEY, [version])).toEqual([first])
    expect(state.create).toHaveBeenCalledOnce()
    expect(await copiesOf(version.id)).toEqual([[first, true]])
  })

  it('gives the copy another replica recorded first, its own ignored on the partial index', async () => {
    const { versions } = await library(WORKSPACE, 'Raced copy')
    const version = await cribVersion(WORKSPACE, versions[0]!)
    const theirs = randomUUID()
    // Another replica records its copy while this one's file is on its way.
    state.upload.mockImplementation(async () => {
      await recordCopy(WORKSPACE, version.id, theirs)
      return true
    })
    expect(await resolveEngineToolLibraries(WORKSPACE, KEY, [version])).toEqual([theirs])
    expect(await copiesOf(version.id)).toEqual([[theirs, true]])
  })

  it('refuses a second live copy of a version at the index itself', async () => {
    const { versions } = await library(WORKSPACE, 'Indexed copy')
    await recordCopy(WORKSPACE, versions[0]!, randomUUID())
    await expect(recordCopy(WORKSPACE, versions[0]!, randomUUID())).rejects.toMatchObject({
      code: '23505',
    })
  })
})

describe('a superseded copy', () => {
  it('is never sent: the next send makes another, the old kept superseded', async () => {
    const { versions } = await library(WORKSPACE, 'Expired')
    const version = await cribVersion(WORKSPACE, versions[0]!)
    const [old] = (await resolveEngineToolLibraries(WORKSPACE, KEY, [version])) as Array<string>
    await supersedeEngineToolLibraries(WORKSPACE, [version.id], [old!])
    const [fresh] = (await resolveEngineToolLibraries(WORKSPACE, KEY, [version])) as Array<string>
    expect(fresh).not.toBe(old)
    expect(await copiesOf(version.id)).toEqual([
      [old, false],
      [fresh, true],
    ])
    expect(state.create).toHaveBeenCalledTimes(2)
  })

  it('is not the copy sent for a version that has only it: a new one is made and read back', async () => {
    const { versions } = await library(WORKSPACE, 'Only superseded')
    const version = await cribVersion(WORKSPACE, versions[0]!)
    const stale = randomUUID()
    await recordCopy(WORKSPACE, version.id, stale)
    await supersedeEngineToolLibraries(WORKSPACE, [version.id], [stale])
    const sent = await resolveEngineToolLibraries(WORKSPACE, KEY, [version])
    expect(sent).not.toEqual([stale])
    expect(await copiesOf(version.id)).toEqual([
      [stale, false],
      [(sent as Array<string>)[0], true],
    ])
  })

  it('is superseded only for the workspace that holds it', async () => {
    const { versions } = await library(WORKSPACE, 'Kept live')
    const id = randomUUID()
    await recordCopy(WORKSPACE, versions[0]!, id)
    await supersedeEngineToolLibraries(OTHER_WORKSPACE, [versions[0]!], [id])
    expect(await copiesOf(versions[0]!)).toEqual([[id, true]])
  })
})

describe('engineToolLibraryVersions', () => {
  it('reads the workspace’s copies back to their libraries’ versions, superseded ones too', async () => {
    const { id, versions } = await library(WORKSPACE, 'Read back', 3)
    const live = randomUUID()
    const superseded = randomUUID()
    await recordCopy(WORKSPACE, versions[0]!, superseded)
    await supersedeEngineToolLibraries(WORKSPACE, [versions[0]!], [superseded])
    await recordCopy(WORKSPACE, versions[1]!, live)
    await dataSource.query(
      `UPDATE "explicit_tool_libraries" SET "deletedAt" = now() WHERE "id" = $1`,
      [id],
    )
    const read = await engineToolLibraryVersions(WORKSPACE, [live, superseded, live])
    expect(read).toEqual(
      new Map([
        [live, { name: 'Read back', version: 2, deleted: true, latest: 3 }],
        [superseded, { name: 'Read back', version: 1, deleted: true, latest: 3 }],
      ]),
    )
  })

  it('reads none of another workspace’s copies, nor a copy whose version is another workspace’s', async () => {
    const theirs = await library(OTHER_WORKSPACE, 'Theirs')
    const theirCopy = randomUUID()
    await recordCopy(OTHER_WORKSPACE, theirs.versions[0]!, theirCopy)
    // A row naming this workspace over the other workspace's version — superseded, never live
    // beside theirs: read through the version's library, it is none of this workspace's.
    const crossed = randomUUID()
    await dataSource.query(
      `INSERT INTO "engine_tool_libraries" ("workspaceId", "versionId", "engineToolLibraryId", "supersededAt") VALUES ($1, $2, $3, now())`,
      [WORKSPACE, theirs.versions[0], crossed],
    )
    expect(await engineToolLibraryVersions(WORKSPACE, [theirCopy, crossed, randomUUID()])).toEqual(
      new Map(),
    )
    expect([...(await engineToolLibraryVersions(OTHER_WORKSPACE, [theirCopy])).keys()]).toEqual([
      theirCopy,
    ])
  })
})
