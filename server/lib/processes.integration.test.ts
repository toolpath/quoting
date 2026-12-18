import 'reflect-metadata'
import { randomUUID } from 'node:crypto'
import { DataSource } from 'typeorm'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { AppDataSource } from '../data/data-source'
import { connection, withAdmin } from '../data/migration-database'
import type * as DbModule from '../data/db'

/*
  Saving processes against a real Postgres with every migration run: the default moved from one
  process to another in one transaction — a save that fails leaves the old default, one that lands
  leaves exactly one — a setting deleted since it was checked refused by its key, and the
  workspace's most processes counted under its row lock, so a save waits for another of the
  workspace's to commit.
*/

const TEST_DATABASE = 'quoting_processes_test'

const state = vi.hoisted(() => ({ dataSource: null as DataSource | null }))
vi.mock('../data/db', async (importOriginal) => {
  type Db = typeof DbModule
  const scratch = () => {
    if (!state.dataSource) {
      throw new Error('The scratch database is not up.')
    }
    return state.dataSource
  }
  return { ...(await importOriginal<Db>()), getDb: async () => scratch() }
})

const { processes, setProcessDefault } = await import('./processes')
const { MAX_PROCESSES } = await import('./process-usage')

let dataSource: DataSource

const WORKSPACE = randomUUID()
/** A workspace filled to its most processes, apart from `WORKSPACE`'s default swaps. */
const FULL_WORKSPACE = randomUUID()

const INPUT = {
  isDefault: false,
  materialId: null,
  machineProfileId: null,
  stockProfileId: null,
  toolCrib: [],
  dfmRuleSetIds: [],
}

/** The workspace's defaults by name. */
const defaults = async (workspaceId: string): Promise<Array<string>> =>
  (
    await dataSource.query<Array<{ name: string }>>(
      `SELECT "name" FROM "processes" WHERE "workspaceId" = $1 AND "isDefault" ORDER BY "name"`,
      [workspaceId],
    )
  ).map(({ name }) => name)

const count = async (workspaceId: string): Promise<number> =>
  Number(
    (
      await dataSource.query<Array<{ n: string }>>(
        `SELECT count(*) AS "n" FROM "processes" WHERE "workspaceId" = $1`,
        [workspaceId],
      )
    )[0]!.n,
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
  for (const workspaceId of [WORKSPACE, FULL_WORKSPACE]) {
    await dataSource.query(`INSERT INTO "workspaces" ("id", "lastSeenAt") VALUES ($1, now())`, [
      workspaceId,
    ])
  }
})

afterAll(async () => {
  state.dataSource = null
  // Unset when `beforeAll` failed before it made the scratch database's connection.
  await (dataSource as DataSource | undefined)?.destroy()
  await withAdmin((admin) => admin.query(`DROP DATABASE IF EXISTS "${TEST_DATABASE}" WITH (FORCE)`))
})

describe('the default process, on Postgres', () => {
  it('stays where a save making another the default fails, and moves where it lands', async () => {
    const first = await processes.create(WORKSPACE, { ...INPUT, name: 'First', isDefault: true })
    expect(first).toMatchObject({ name: 'First', isDefault: true })
    expect(await defaults(WORKSPACE)).toEqual(['First'])

    // A new default under a name taken: refused, and the old default kept.
    expect(await processes.create(WORKSPACE, { ...INPUT, name: 'First', isDefault: true })).toBe(
      'duplicate_name',
    )
    expect(await defaults(WORKSPACE)).toEqual(['First'])

    // The same for an edit made the default under a name taken.
    const second = await processes.create(WORKSPACE, { ...INPUT, name: 'Second' })
    const secondId = typeof second === 'object' && 'id' in second ? second.id : ''
    expect(
      await processes.update(WORKSPACE, secondId, { ...INPUT, name: 'First', isDefault: true }),
    ).toBe('duplicate_name')
    expect(await defaults(WORKSPACE)).toEqual(['First'])

    // Landed: exactly one default, the new one.
    expect(await setProcessDefault(WORKSPACE, secondId, true)).toMatchObject({ isDefault: true })
    expect(await defaults(WORKSPACE)).toEqual(['Second'])
    expect(
      await processes.create(WORKSPACE, { ...INPUT, name: 'Third', isDefault: true }),
    ).toMatchObject({ isDefault: true })
    expect(await defaults(WORKSPACE)).toEqual(['Third'])

    // Unmarked, the workspace has none.
    const third = (await processes.list(WORKSPACE)).find(({ name }) => name === 'Third')!
    expect(await setProcessDefault(WORKSPACE, third.id, false)).toMatchObject({ isDefault: false })
    expect(await defaults(WORKSPACE)).toEqual([])
  })

  it('refuses a material deleted since it was checked by its key, saving nothing', async () => {
    const [material] = (await dataSource.query(
      `INSERT INTO "materials" ("workspaceId", "name", "family") VALUES ($1, '6061', 'N') RETURNING "id"`,
      [WORKSPACE],
    )) as Array<{ id: string }>
    await dataSource.query(`DELETE FROM "materials" WHERE "id" = $1`, [material!.id])
    const before = await count(WORKSPACE)
    expect(
      await processes.create(WORKSPACE, { ...INPUT, name: 'Gone', materialId: material!.id }),
    ).toEqual({
      refused: 'unknown_material',
      message: 'That material no longer exists.',
      field: 'material',
    })
    expect(await count(WORKSPACE)).toBe(before)
  })
})

describe('a workspace’s most processes, on Postgres', () => {
  it('refuses one past the most, waiting on another save of the workspace’s, and keeps every edit', async () => {
    const values = Array.from(
      { length: MAX_PROCESSES - 1 },
      (_, index) => `('${FULL_WORKSPACE}', 'Process ${index}', '[]')`,
    )
    await dataSource.query(
      `INSERT INTO "processes" ("workspaceId", "name", "toolCrib") VALUES ${values.join(', ')}`,
    )

    // Another save of the workspace's, under its row lock, takes the last place but has not
    // committed.
    const other = dataSource.createQueryRunner()
    await other.connect()
    await other.startTransaction()
    await other.query(`SELECT 1 FROM "workspaces" WHERE "id" = $1 FOR NO KEY UPDATE`, [
      FULL_WORKSPACE,
    ])
    await other.query(
      `INSERT INTO "processes" ("workspaceId", "name", "toolCrib") VALUES ($1, 'Taken last', '[]')`,
      [FULL_WORKSPACE],
    )
    let settled = false
    const racing = processes.create(FULL_WORKSPACE, { ...INPUT, name: 'Racing' }).finally(() => {
      settled = true
    })
    // It waits on that lock rather than counting past the uncommitted row.
    await vi.waitFor(
      async () => {
        const [{ n }] = (await dataSource.query(
          `SELECT count(*) AS "n" FROM pg_stat_activity WHERE "datname" = $1 AND "wait_event_type" = 'Lock'`,
          [TEST_DATABASE],
        )) as [{ n: string }]
        if (!settled && Number(n) === 0) {
          throw new Error('Not waiting yet.')
        }
      },
      { timeout: 10_000, interval: 20 },
    )
    await other.commitTransaction()
    await other.release()
    const tooMany = {
      refused: 'too_many_processes',
      message: `An organization has at most ${MAX_PROCESSES} processes. Delete one before adding another.`,
    }
    expect(await racing).toEqual(tooMany)
    expect(await processes.create(FULL_WORKSPACE, { ...INPUT, name: 'Another' })).toEqual(tooMany)
    expect(await count(FULL_WORKSPACE)).toBe(MAX_PROCESSES)

    // At the most, an edit still saves; another workspace is not counted against it.
    const [kept] = await processes.list(FULL_WORKSPACE)
    expect(
      await processes.update(FULL_WORKSPACE, kept!.id, {
        ...INPUT,
        name: 'Renamed',
        isDefault: true,
      }),
    ).toMatchObject({ name: 'Renamed', isDefault: true })
    expect(await processes.create(WORKSPACE, { ...INPUT, name: 'Elsewhere' })).toMatchObject({
      name: 'Elsewhere',
    })
  })
})
