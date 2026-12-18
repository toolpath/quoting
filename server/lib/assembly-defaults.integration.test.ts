import 'reflect-metadata'
import { randomUUID } from 'node:crypto'
import { fingerprintText, planInputsOf } from '@toolpath/quoting/pipeline'
import { DataSource } from 'typeorm'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { AppDataSource } from '../data/data-source'
import { connection, withAdmin } from '../data/migration-database'
import type * as DbModule from '../data/db'

/*
  An assembly's defaults against a real Postgres with every migration run: its crib and machine
  checked as the workspace's — no lookup mocked — another workspace's assembly found by none, and,
  whatever the defaults, no part of it planned or fingerprinted otherwise: they are only what new
  setups start with.
*/

const TEST_DATABASE = 'quoting_assembly_defaults_test'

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

const { setAssemblyDefaults } = await import('./assemblies')
const { partFingerprint, readPlannedDraft } = await import('./plan-hash')
const { Part } = await import('../data/entities/part')

let dataSource: DataSource

const WORKSPACE = randomUUID()
const OTHER_WORKSPACE = randomUUID()
const ASSEMBLY = randomUUID()
const OTHER_ASSEMBLY = randomUUID()
const MILL = randomUUID()
const THEIR_MILL = randomUUID()
const LIBRARY = randomUUID()
const THEIR_LIBRARY = randomUUID()
/** Parts of the assembly: one with a draft saved before `plan`, one of no draft, one with a plan. */
const OLD = randomUUID()
const BARE = randomUUID()
const SAVED = randomUUID()

const up = { x: 0, y: 0, z: 1 }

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
  const seed = async (
    workspaceId: string,
    assemblyId: string,
    machine: string,
    library: string,
  ) => {
    const [customer, quote, revision] = [randomUUID(), randomUUID(), randomUUID()]
    await dataSource.query(`INSERT INTO "workspaces" ("id", "lastSeenAt") VALUES ($1, now())`, [
      workspaceId,
    ])
    await dataSource.query(`INSERT INTO "customers" ("id", "workspaceId") VALUES ($1, $2)`, [
      customer,
      workspaceId,
    ])
    await dataSource.query(
      `INSERT INTO "quotes" ("id", "workspaceId", "customerId", "reference") VALUES ($1, $2, $3, $4)`,
      [quote, workspaceId, customer, `Q-${quote.slice(0, 6)}`],
    )
    await dataSource.query(
      `INSERT INTO "quote_revisions" ("id", "quoteId", "number") VALUES ($1, $2, 1)`,
      [revision, quote],
    )
    await dataSource.query(
      `INSERT INTO "machine_profiles" ("id", "workspaceId", "name", "maxRpm") VALUES ($1, $2, 'Mill', 12000)`,
      [machine, workspaceId],
    )
    await dataSource.query(
      `INSERT INTO "implicit_tool_libraries" ("id", "workspaceId", "name", "settings") VALUES ($1, $2, 'Tools', '{}')`,
      [library, workspaceId],
    )
    await dataSource.query(
      `INSERT INTO "assemblies" ("id", "revisionId", "name", "machineProfileId", "toolCrib") VALUES ($1, $2, 'bracket.step', $3, $4)`,
      [assemblyId, revision, machine, JSON.stringify([{ kind: 'implicit', id: library }])],
    )
    return revision
  }
  const revision = await seed(WORKSPACE, ASSEMBLY, MILL, LIBRARY)
  await seed(OTHER_WORKSPACE, OTHER_ASSEMBLY, THEIR_MILL, THEIR_LIBRARY)
  const crib = JSON.stringify([{ kind: 'implicit', id: LIBRARY }])
  for (const [id, position, machine, toolCrib] of [
    [OLD, 0, MILL, crib],
    [BARE, 1, null, '[]'],
    [SAVED, 2, null, '[]'],
  ] as const) {
    await dataSource.query(
      `INSERT INTO "parts" ("id", "revisionId", "assemblyId", "name", "position", "machineProfileId", "toolCrib", "materialId") VALUES ($1, $2, $3, 'Part', $4, $5, $6, NULL)`,
      [id, revision, ASSEMBLY, position, machine, toolCrib],
    )
  }
  await dataSource.query(`INSERT INTO "part_plan_drafts" ("partId", "setups") VALUES ($1, $2)`, [
    OLD,
    JSON.stringify([{ id: 's-1', name: 'Top', direction: up, features: ['1f'], groups: [] }]),
  ])
  const saved = {
    mayAddSetups: false,
    setups: [
      {
        id: 's-1',
        name: 'Top',
        machineProfileId: MILL,
        toolCrib: [{ kind: 'implicit', id: LIBRARY }],
        workholding: 'thinAir',
        process: '3axis',
        direction: up,
        frames: [{ id: 'f-1', name: 'Top', direction: up, features: [] }],
      },
    ],
  }
  await dataSource.query(
    `INSERT INTO "part_plan_drafts" ("partId", "setups", "plan") VALUES ($1, '[]', $2)`,
    [SAVED, JSON.stringify(saved)],
  )
})

afterAll(async () => {
  state.dataSource = null
  // Unset when `beforeAll` failed before it made the scratch database's connection.
  await (dataSource as DataSource | undefined)?.destroy()
  await withAdmin((admin) => admin.query(`DROP DATABASE IF EXISTS "${TEST_DATABASE}" WITH (FORCE)`))
})

/** Each part's draft as planned, and its fingerprint, as they stand. */
const planned = async () => {
  const parts = await dataSource.manager.find(Part, { where: { assemblyId: ASSEMBLY } })
  return Promise.all(
    parts
      .sort((a, b) => a.position - b.position)
      .map(async (part) => {
        const draft = await readPlannedDraft(part)
        return { id: part.id, draft, fingerprint: partFingerprint(part, draft) }
      }),
  )
}

const defaultsOf = async (id: string) =>
  (
    await dataSource.query<Array<Record<string, unknown>>>(
      `SELECT "machineProfileId", "toolCrib", "workholding" FROM "assemblies" WHERE "id" = $1`,
      [id],
    )
  )[0]

describe('an assembly’s defaults, on Postgres', () => {
  it('plans a part of no machine and no crib with none, as before, whatever the defaults', async () => {
    const bare = (await planned()).find(({ id }) => id === BARE)!
    expect(bare.draft.setups).toEqual([])
    expect(
      fingerprintText(
        planInputsOf({ materialId: null, machineProfileId: null, toolCrib: [] }, bare.draft),
      ),
    ).toBe(
      '{"done":null,"machineProfileId":null,"materialId":null,"statement":null,"stock":null,' +
        '"toolCrib":[]}',
    )
  })

  it('moves no part’s plan or fingerprint when they change: drafts old and new, and none', async () => {
    const before = await planned()
    for (const defaults of [
      { machineProfileId: null, toolCrib: [], workholding: 'vacuumTable' },
      { machineProfileId: MILL, toolCrib: [], workholding: 'thinAir' },
      { machineProfileId: null, toolCrib: [{ kind: 'implicit', id: LIBRARY }], workholding: null },
    ]) {
      expect(await setAssemblyDefaults(WORKSPACE, ASSEMBLY, defaults)).toBe(true)
      expect(await defaultsOf(ASSEMBLY)).toEqual(defaults)
      expect(await planned()).toEqual(before)
    }
  })

  it('refuses another workspace’s machine or library, checked against the workspace, writing nothing', async () => {
    const was = await defaultsOf(ASSEMBLY)
    expect(
      await setAssemblyDefaults(WORKSPACE, ASSEMBLY, {
        machineProfileId: THEIR_MILL,
        toolCrib: [],
        workholding: null,
      }),
    ).toMatchObject({ refused: 'unknown_machine', field: 'machine' })
    expect(
      await setAssemblyDefaults(WORKSPACE, ASSEMBLY, {
        machineProfileId: null,
        toolCrib: [{ kind: 'implicit', id: THEIR_LIBRARY }],
        workholding: null,
      }),
    ).toMatchObject({ refused: 'unknown_tool_library', field: 'toolCrib' })
    expect(await defaultsOf(ASSEMBLY)).toEqual(was)
  })

  it('finds no other workspace’s assembly', async () => {
    const theirs = await defaultsOf(OTHER_ASSEMBLY)
    expect(
      await setAssemblyDefaults(WORKSPACE, OTHER_ASSEMBLY, {
        machineProfileId: null,
        toolCrib: [],
        workholding: null,
      }),
    ).toBe('not_found')
    expect(await defaultsOf(OTHER_ASSEMBLY)).toEqual(theirs)
  })
})
