import 'reflect-metadata'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DataSource } from 'typeorm'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { AppDataSource } from '../data/data-source'
import { connection, withAdmin } from '../data/migration-database'
import { FileSystemObjectStore } from './storage/fs-store'
import type * as DbModule from '../data/db'
import type { ParsedToolLibrary } from './explicit-tool-libraries'
import type { ExplicitToolLibrarySummary as Summary } from '../../src/api'

/*
  Explicit tool libraries against a real Postgres with every migration run and a filesystem store:
  what the unique indexes guard — a live library's name, a library's version numbers under uploads
  at once — and that a crib's versions are read only through the workspace's own libraries.
*/

const TEST_DATABASE = 'quoting_explicit_tool_libraries_test'

const state = vi.hoisted(() => ({
  dataSource: null as DataSource | null,
  store: null as FileSystemObjectStore | null,
}))
vi.mock('../data/db', async (importOriginal) => {
  const scratch = async () => {
    if (!state.dataSource) {
      throw new Error('The scratch database is not up.')
    }
    return state.dataSource
  }
  return {
    ...(await importOriginal<typeof DbModule>()),
    getDb: scratch,
    // The module's own reads its own `getDb`: on the scratch database here, as it does there.
    insertUnlessAny: async (
      entity: Parameters<DataSource['manager']['existsBy']>[0],
      where: Record<string, unknown>,
      values: Record<string, unknown>,
    ) => {
      const db = await scratch()
      if (await db.manager.existsBy(entity, where)) {
        return
      }
      await db.createQueryBuilder().insert().into(entity).values(values).orIgnore().execute()
    },
  }
})
vi.mock('./storage', () => ({ getObjectStore: () => state.store }))

const {
  addExplicitToolLibraryVersion,
  createExplicitToolLibrary,
  cribVersions,
  deleteExplicitToolLibrary,
  parseFusionLibrary,
  renameExplicitToolLibrary,
} = await import('./explicit-tool-libraries')
const { ensureFallbackImplicitToolLibrary, implicitToolLibraries } = await import('./profiles')

let dataSource: DataSource
let storeDir: string
let files: FileSystemObjectStore

const WORKSPACE = randomUUID()
const OTHER_WORKSPACE = randomUUID()
/** A workspace with no fallback implicit library yet. */
const NEW_WORKSPACE = randomUUID()

/** A Fusion library of `tools` empty entries, `tag` making each file's bytes its own. */
const fusion = async (tag: string, tools = 1): Promise<ParsedToolLibrary> => {
  const parsed = await parseFusionLibrary(
    new Blob([JSON.stringify({ tag, data: Array.from({ length: tools }, () => ({})) })]),
  )
  if ('refused' in parsed) {
    throw new Error(parsed.message)
  }
  return parsed
}

const created = async (workspaceId: string, name: string): Promise<Summary> => {
  const library = await createExplicitToolLibrary(
    workspaceId,
    name,
    'shop.json',
    await fusion(name),
  )
  if (typeof library === 'string') {
    throw new Error(`Could not make ${name}: ${library}`)
  }
  return library
}

const versionNumbers = async (libraryId: string): Promise<Array<number>> =>
  (
    await dataSource.query<Array<{ number: number }>>(
      `SELECT "number" FROM "explicit_tool_library_versions" WHERE "libraryId" = $1 ORDER BY "number"`,
      [libraryId],
    )
  ).map(({ number }) => number)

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
  storeDir = await mkdtemp(join(tmpdir(), 'explicit-tool-libraries-'))
  files = new FileSystemObjectStore(storeDir)
  for (const workspaceId of [WORKSPACE, OTHER_WORKSPACE, NEW_WORKSPACE]) {
    await dataSource.query(`INSERT INTO "workspaces" ("id", "lastSeenAt") VALUES ($1, now())`, [
      workspaceId,
    ])
  }
})

beforeEach(() => {
  state.store = files
})

afterAll(async () => {
  state.dataSource = null
  // Unset when `beforeAll` failed before it made the scratch database's connection.
  await (dataSource as DataSource | undefined)?.destroy()
  await withAdmin((admin) => admin.query(`DROP DATABASE IF EXISTS "${TEST_DATABASE}" WITH (FORCE)`))
  await rm(storeDir, { recursive: true, force: true })
})

describe('a live library’s name', () => {
  it('is the workspace’s alone: another live library is refused it, another workspace’s is not', async () => {
    await created(WORKSPACE, 'Shop tools')
    expect(
      await createExplicitToolLibrary(WORKSPACE, 'Shop tools', 'other.json', await fusion('again')),
    ).toBe('duplicate_name')
    await created(OTHER_WORKSPACE, 'Shop tools')
  })

  it('refuses one of two libraries made at once under one name, by the index, keeping one file', async () => {
    const results = await Promise.all(
      ['first', 'second'].map(async (tag) =>
        createExplicitToolLibrary(WORKSPACE, 'Raced', `${tag}.json`, await fusion(tag)),
      ),
    )
    expect(results.filter((result) => result === 'duplicate_name')).toHaveLength(1)
    const [kept] = results.filter((result): result is Summary => typeof result !== 'string')
    const rows = (await dataSource.query(
      `SELECT "id" FROM "explicit_tool_libraries" WHERE "workspaceId" = $1 AND "name" = 'Raced'`,
      [WORKSPACE],
    )) as Array<{ id: string }>
    expect(rows).toEqual([{ id: kept!.id }])
    // The refused library's file was taken back: only the kept one's is in the store.
    const keys = (await dataSource.query(
      `SELECT "s3Key" FROM "explicit_tool_library_versions" WHERE "libraryId" = $1`,
      [kept!.id],
    )) as Array<{ s3Key: string }>
    expect(keys).toHaveLength(1)
    expect(await files.exists(keys[0]!.s3Key)).toBe(true)
  })

  it('is free once its library is deleted, and a rename onto a live one is refused', async () => {
    const old = await created(WORKSPACE, 'Retired')
    expect(await deleteExplicitToolLibrary(WORKSPACE, old.id)).toBe(true)
    const again = await created(WORKSPACE, 'Retired')
    expect(again.id).not.toBe(old.id)
    const other = await created(WORKSPACE, 'Another')
    expect(await renameExplicitToolLibrary(WORKSPACE, other.id, 'Retired')).toBe('duplicate_name')
  })

  it('is refused when an implicit library of the workspace has it', async () => {
    await dataSource.query(
      `INSERT INTO "implicit_tool_libraries" ("workspaceId", "name", "settings") VALUES ($1, 'Synthesized', '{}')`,
      [WORKSPACE],
    )
    expect(
      await createExplicitToolLibrary(WORKSPACE, 'Synthesized', 'x.json', await fusion('synth')),
    ).toBe('duplicate_name')
  })
})

describe('an implicit library’s name', () => {
  const settings = {} as never

  it('is refused where an explicit library of the workspace has it, on create and on rename', async () => {
    await created(WORKSPACE, 'Fusion named')
    expect(
      await implicitToolLibraries.create(WORKSPACE, {
        name: 'Fusion named',
        settings,
        materialFamilies: [],
        materialSettings: {},
      }),
    ).toBe('duplicate_name')
    const own = await implicitToolLibraries.create(WORKSPACE, {
      name: 'Synthesized own',
      settings,
      materialFamilies: [],
      materialSettings: {},
    })
    if (typeof own === 'string') {
      throw new Error(own)
    }
    const input = { settings, materialFamilies: [], materialSettings: {} }
    expect(
      await implicitToolLibraries.update(WORKSPACE, own.id, { name: 'Fusion named', ...input }),
    ).toBe('duplicate_name')
    // Its own name kept, and another workspace's names are none of its.
    expect(
      await implicitToolLibraries.update(WORKSPACE, own.id, { name: 'Synthesized own', ...input }),
    ).toMatchObject({ id: own.id, name: 'Synthesized own' })
    expect(
      await implicitToolLibraries.create(OTHER_WORKSPACE, { name: 'Fusion named', ...input }),
    ).toMatchObject({ name: 'Fusion named' })
  })

  it('of the fallback, made for a workspace, is one no explicit library of the workspace has', async () => {
    await created(NEW_WORKSPACE, 'Default tools')
    await created(NEW_WORKSPACE, 'Default tools 2')
    const id = await ensureFallbackImplicitToolLibrary(NEW_WORKSPACE)
    expect(
      await dataSource.query(
        `SELECT "id", "name", "isFallback" FROM "implicit_tool_libraries" WHERE "workspaceId" = $1`,
        [NEW_WORKSPACE],
      ),
    ).toEqual([{ id, name: 'Default tools 3', isFallback: true }])
    // Asked again, it is the same one.
    expect(await ensureFallbackImplicitToolLibrary(NEW_WORKSPACE)).toBe(id)
  })
})

describe('a library’s versions', () => {
  it('number one past the latest, and refuse every upload but one of several at once', async () => {
    const library = await created(WORKSPACE, 'Versioned')
    // Every upload reads the latest number before any records its own: the race the index guards.
    const uploads = 4
    let waiting: Array<() => void> = []
    class GatedStore extends FileSystemObjectStore {
      override async put(key: string, body: Uint8Array): Promise<void> {
        await super.put(key, body)
        await new Promise<void>((resolve) => {
          waiting.push(resolve)
          if (waiting.length === uploads) {
            waiting.forEach((release) => release())
            waiting = []
          }
        })
      }
    }
    state.store = new GatedStore(storeDir)
    const results = await Promise.all(
      Array.from({ length: uploads }, async (_, index) =>
        addExplicitToolLibraryVersion(WORKSPACE, library.id, 'v.json', await fusion(`v${index}`)),
      ),
    )
    expect(results.filter((result) => typeof result !== 'string')).toHaveLength(1)
    expect(results.filter((result) => result === 'library_changed')).toHaveLength(uploads - 1)
    expect(await versionNumbers(library.id)).toEqual([1, 2])

    // Uploaded once more, after: numbered on.
    state.store = files
    const next = await addExplicitToolLibraryVersion(
      WORKSPACE,
      library.id,
      'v.json',
      await fusion('v9'),
    )
    expect(next).toMatchObject({ latest: { number: 3 } })
    expect(await versionNumbers(library.id)).toEqual([1, 2, 3])
  })

  it('refuses a number taken, at the index itself', async () => {
    const library = await created(WORKSPACE, 'Indexed')
    await expect(
      dataSource.query(
        `INSERT INTO "explicit_tool_library_versions" ("libraryId", "number", "filename", "s3Key", "sha256", "sizeBytes", "toolCount") VALUES ($1, 1, 'f.json', 'k', 'h', 1, 1)`,
        [library.id],
      ),
    ).rejects.toMatchObject({ code: '23505' })
  })
})

describe('cribVersions', () => {
  it('reads only the workspace’s versions, a deleted library’s among them', async () => {
    const mine = await created(WORKSPACE, 'Crib mine')
    const gone = await created(WORKSPACE, 'Crib gone')
    await deleteExplicitToolLibrary(WORKSPACE, gone.id)
    const theirs = await created(OTHER_WORKSPACE, 'Crib theirs')
    const found = await cribVersions(WORKSPACE, [
      mine.latest.id,
      gone.latest.id,
      theirs.latest.id,
      randomUUID(),
      mine.latest.id,
    ])
    expect([...found.keys()].sort()).toEqual([mine.latest.id, gone.latest.id].sort())
    expect(found.get(mine.latest.id)).toMatchObject({
      libraryId: mine.id,
      name: 'Crib mine',
      number: 1,
      deleted: false,
      filename: 'shop.json',
    })
    expect(found.get(gone.latest.id)).toMatchObject({ libraryId: gone.id, deleted: true })
    // The other workspace reads its own, and none of these.
    expect([
      ...(await cribVersions(OTHER_WORKSPACE, [mine.latest.id, theirs.latest.id])).keys(),
    ]).toEqual([theirs.latest.id])
  })
})
