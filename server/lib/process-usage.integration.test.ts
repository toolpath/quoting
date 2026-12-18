import 'reflect-metadata'
import { randomUUID } from 'node:crypto'
import { DataSource } from 'typeorm'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { AppDataSource } from '../data/data-source'
import { connection, withAdmin } from '../data/migration-database'
import type * as DbModule from '../data/db'

/*
  Deleting a setting processes use, against a real Postgres with every migration run: the five
  usage lookups, and the delete transaction — refused with the processes until confirmed, then the
  processes and the setting gone together, a default among them leaving the workspace with none, and
  another workspace's processes untouched.
*/

const TEST_DATABASE = 'quoting_process_usage_test'

const state = vi.hoisted(() => ({ dataSource: null as DataSource | null }))
vi.mock('../data/db', async (importOriginal) => {
  type Db = typeof DbModule
  const scratch = () => {
    if (!state.dataSource) {
      throw new Error('The scratch database is not up.')
    }
    return state.dataSource
  }
  // As the module's own, against the scratch database: its `getDb` is not the one mocked here.
  const insertUnlessAny: Db['insertUnlessAny'] = async (entity, where, values) => {
    const db = scratch()
    if (!(await db.manager.existsBy(entity, where))) {
      await db.createQueryBuilder().insert().into(entity).values(values).orIgnore().execute()
    }
  }
  return { ...(await importOriginal<Db>()), getDb: async () => scratch(), insertUnlessAny }
})

const { processesUsing } = await import('./process-usage')
const { deleteExplicitToolLibrary } = await import('./explicit-tool-libraries')
const {
  dfmRuleSets,
  fallbackStock,
  implicitToolLibraries,
  machineProfiles,
  materials,
  stockProfiles,
} = await import('./profiles')

let dataSource: DataSource

const WORKSPACE = randomUUID()
const OTHER_WORKSPACE = randomUUID()
/** A workspace of one stock profile, for the guard that keeps the last. */
const ONE_STOCK_WORKSPACE = randomUUID()

const ids = {
  material: randomUUID(),
  machine: randomUUID(),
  stock: randomUUID(),
  implicit: randomUUID(),
  ruleSet: randomUUID(),
  library: randomUUID(),
  v1: randomUUID(),
  v2: randomUUID(),
  theirMaterial: randomUUID(),
}

const insert = (sql: string, parameters: Array<unknown>) => dataSource.query(sql, parameters)

/** A process of `workspaceId`'s, its settings as given, returning its id. */
const insertProcess = async (
  workspaceId: string,
  name: string,
  fields: {
    isDefault?: boolean
    materialId?: string
    machineProfileId?: string
    stockProfileId?: string
    toolCrib?: unknown
    dfmRuleSetIds?: Array<string>
  } = {},
): Promise<string> => {
  const [row] = (await insert(
    `INSERT INTO "processes" ("workspaceId", "name", "isDefault", "materialId", "machineProfileId", "stockProfileId", "toolCrib", "dfmRuleSetIds")
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING "id"`,
    [
      workspaceId,
      name,
      fields.isDefault ?? false,
      fields.materialId ?? null,
      fields.machineProfileId ?? null,
      fields.stockProfileId ?? null,
      JSON.stringify(fields.toolCrib ?? []),
      fields.dfmRuleSetIds ?? [],
    ],
  )) as Array<{ id: string }>
  return row!.id
}

const processNames = async (workspaceId: string): Promise<Array<string>> =>
  (
    await dataSource.query<Array<{ name: string }>>(
      `SELECT "name" FROM "processes" WHERE "workspaceId" = $1 ORDER BY "name"`,
      [workspaceId],
    )
  ).map(({ name }) => name)

const exists = async (table: string, id: string): Promise<boolean> =>
  (await dataSource.query<Array<unknown>>(`SELECT 1 FROM "${table}" WHERE "id" = $1`, [id]))
    .length > 0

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
  for (const workspaceId of [WORKSPACE, OTHER_WORKSPACE, ONE_STOCK_WORKSPACE]) {
    await insert(`INSERT INTO "workspaces" ("id", "lastSeenAt") VALUES ($1, now())`, [workspaceId])
  }
  await insert(
    `INSERT INTO "materials" ("id", "workspaceId", "name", "family") VALUES ($1, $2, '6061', 'N'), ($3, $4, '6061', 'N')`,
    [ids.material, WORKSPACE, ids.theirMaterial, OTHER_WORKSPACE],
  )
  await insert(
    `INSERT INTO "machine_profiles" ("id", "workspaceId", "name", "maxRpm") VALUES ($1, $2, 'Haas', 10000)`,
    [ids.machine, WORKSPACE],
  )
  await insert(
    `INSERT INTO "stock_profiles" ("id", "workspaceId", "name", "settings") VALUES ($1, $2, 'Round', '{"mode":"automaticRoundStock"}')`,
    [ids.stock, WORKSPACE],
  )
  // Not the workspace's last: the one deleted below goes for want of any process using it, not
  // kept.
  await insert(
    `INSERT INTO "stock_profiles" ("workspaceId", "name", "settings") VALUES ($1, 'Square', '{"mode":"automaticFlatBar"}')`,
    [WORKSPACE],
  )
  await insert(
    `INSERT INTO "implicit_tool_libraries" ("id", "workspaceId", "name", "settings") VALUES ($1, $2, 'Fine tools', '{}')`,
    [ids.implicit, WORKSPACE],
  )
  await insert(
    `INSERT INTO "dfm_rule_sets" ("id", "workspaceId", "name") VALUES ($1, $2, 'Thin walls')`,
    [ids.ruleSet, WORKSPACE],
  )
  await insert(
    `INSERT INTO "explicit_tool_libraries" ("id", "workspaceId", "name") VALUES ($1, $2, 'Harvey')`,
    [ids.library, WORKSPACE],
  )
  for (const [id, number] of [
    [ids.v1, 1],
    [ids.v2, 2],
  ] as const) {
    await insert(
      `INSERT INTO "explicit_tool_library_versions" ("id", "libraryId", "number", "filename", "s3Key", "sha256", "sizeBytes", "toolCount")
       VALUES ($1, $2, $3, 'harvey.json', $4, $5, 10, 1)`,
      [id, ids.library, number, `key-${id}`, 'a'.repeat(64)],
    )
  }
  // The workspace's processes: each setting used by one or two, the default among them.
  await insertProcess(WORKSPACE, 'Aluminium', {
    isDefault: true,
    materialId: ids.material,
    machineProfileId: ids.machine,
  })
  await insertProcess(WORKSPACE, 'Bar stock', {
    materialId: ids.material,
    stockProfileId: ids.stock,
    dfmRuleSetIds: [ids.ruleSet],
  })
  await insertProcess(WORKSPACE, 'Fine', {
    toolCrib: [{ kind: 'implicit', id: ids.implicit }],
  })
  // Pinned to the older version of the uploaded library.
  await insertProcess(WORKSPACE, 'Harvey v1', {
    toolCrib: [
      { kind: 'explicit', id: ids.v1 },
      { kind: 'implicit', id: randomUUID() },
    ],
  })
  // Another workspace's process: its own material, and the same names.
  await insertProcess(OTHER_WORKSPACE, 'Aluminium', {
    isDefault: true,
    materialId: ids.theirMaterial,
  })
})

afterAll(async () => {
  state.dataSource = null
  // Unset when `beforeAll` failed before it made the scratch database's connection.
  await (dataSource as DataSource | undefined)?.destroy()
  await withAdmin((admin) => admin.query(`DROP DATABASE IF EXISTS "${TEST_DATABASE}" WITH (FORCE)`))
})

const names = async (...args: Parameters<typeof processesUsing>) =>
  (await processesUsing(...args)).map(({ name }) => name)

describe('the processes using a setting, on Postgres', () => {
  it('finds them for each kind of setting, the workspace’s alone', async () => {
    const manager = dataSource.manager
    expect(await names(manager, WORKSPACE, { kind: 'material', id: ids.material })).toEqual([
      'Aluminium',
      'Bar stock',
    ])
    expect(await names(manager, WORKSPACE, { kind: 'machine', id: ids.machine })).toEqual([
      'Aluminium',
    ])
    expect(await names(manager, WORKSPACE, { kind: 'stock', id: ids.stock })).toEqual(['Bar stock'])
    expect(await names(manager, WORKSPACE, { kind: 'dfmRuleSet', id: ids.ruleSet })).toEqual([
      'Bar stock',
    ])
    expect(await names(manager, WORKSPACE, { kind: 'implicitLibrary', id: ids.implicit })).toEqual([
      'Fine',
    ])
    // A process pinning the older version is found by the library.
    expect(
      await names(manager, WORKSPACE, { kind: 'explicitLibrary', versionIds: [ids.v1, ids.v2] }),
    ).toEqual(['Harvey v1'])
    // Another workspace asking about our material finds none of ours.
    expect(await names(manager, OTHER_WORKSPACE, { kind: 'material', id: ids.material })).toEqual(
      [],
    )
  })
})

describe('deleting a setting processes use, on Postgres', () => {
  it('refuses with the processes until confirmed, deleting nothing', async () => {
    expect(await materials.remove(WORKSPACE, ids.material)).toEqual({
      usedByProcesses: [
        { id: expect.any(String), name: 'Aluminium', isDefault: true },
        { id: expect.any(String), name: 'Bar stock', isDefault: false },
      ],
    })
    expect(await exists('materials', ids.material)).toBe(true)
    expect(await processNames(WORKSPACE)).toEqual(['Aluminium', 'Bar stock', 'Fine', 'Harvey v1'])
  })

  it('asks again, deleting nothing, where a process came to use it after the person was asked', async () => {
    const shown = await processesUsing(dataSource.manager, WORKSPACE, {
      kind: 'material',
      id: ids.material,
    })
    // A colleague's process, made while the dialog was open.
    await insertProcess(WORKSPACE, 'Colleague', { materialId: ids.material })
    const asked = await materials.remove(
      WORKSPACE,
      ids.material,
      shown.map(({ id }) => id),
    )
    expect(asked).toMatchObject({
      usedByProcesses: [{ name: 'Aluminium' }, { name: 'Bar stock' }, { name: 'Colleague' }],
    })
    expect(await exists('materials', ids.material)).toBe(true)
    expect(await processNames(WORKSPACE)).toEqual([
      'Aluminium',
      'Bar stock',
      'Colleague',
      'Fine',
      'Harvey v1',
    ])
  })

  it('deletes the processes and the setting together once confirmed, the default too', async () => {
    const shown = await processesUsing(dataSource.manager, WORKSPACE, {
      kind: 'material',
      id: ids.material,
    })
    expect(
      await materials.remove(
        WORKSPACE,
        ids.material,
        shown.map(({ id }) => id),
      ),
    ).toBe(true)
    expect(await exists('materials', ids.material)).toBe(false)
    expect(await processNames(WORKSPACE)).toEqual(['Fine', 'Harvey v1'])
    const defaults = (await dataSource.query(
      `SELECT 1 FROM "processes" WHERE "workspaceId" = $1 AND "isDefault"`,
      [WORKSPACE],
    )) as Array<unknown>
    expect(defaults).toHaveLength(0)
    // Another workspace's process, and its default, are untouched.
    expect(await processNames(OTHER_WORKSPACE)).toEqual(['Aluminium'])
    expect(await exists('materials', ids.theirMaterial)).toBe(true)
  })

  it('deletes one no process uses at once', async () => {
    // Its processes went with the material.
    expect(await machineProfiles.remove(WORKSPACE, ids.machine)).toBe(true)
    expect(await stockProfiles.remove(WORKSPACE, ids.stock)).toBe(true)
    expect(await dfmRuleSets.remove(WORKSPACE, ids.ruleSet)).toBe(true)
  })

  it('does the same for an implicit library', async () => {
    expect(await implicitToolLibraries.remove(WORKSPACE, ids.implicit)).toMatchObject({
      usedByProcesses: [{ name: 'Fine' }],
    })
    const [fine] = await processesUsing(dataSource.manager, WORKSPACE, {
      kind: 'implicitLibrary',
      id: ids.implicit,
    })
    expect(await implicitToolLibraries.remove(WORKSPACE, ids.implicit, [fine!.id])).toBe(true)
    expect(await processNames(WORKSPACE)).toEqual(['Harvey v1'])
  })

  it('does the same for an uploaded library a process pins at an older version', async () => {
    const asked = await deleteExplicitToolLibrary(WORKSPACE, ids.library)
    expect(asked).toMatchObject({ usedByProcesses: [{ name: 'Harvey v1' }] })
    const confirmed = typeof asked === 'object' ? asked.usedByProcesses.map(({ id }) => id) : []
    // Another workspace cannot delete it, confirmed or not.
    expect(await deleteExplicitToolLibrary(OTHER_WORKSPACE, ids.library, confirmed)).toBe(
      'not_found',
    )
    expect(await deleteExplicitToolLibrary(WORKSPACE, ids.library, confirmed)).toBe(true)
    expect(await processNames(WORKSPACE)).toEqual([])
    expect(await processNames(OTHER_WORKSPACE)).toEqual(['Aluminium'])
  })
})

describe('the stock a part with none takes, on Postgres', () => {
  const stock = async (name: string): Promise<string> => {
    const [row] = (await insert(
      `INSERT INTO "stock_profiles" ("workspaceId", "name", "settings") VALUES ($1, $2, '{"mode":"automaticFlatBar"}') RETURNING "id"`,
      [OTHER_WORKSPACE, name],
    )) as Array<{ id: string }>
    return row!.id
  }
  const profileOf = async (processId?: string | null) =>
    (await fallbackStock(OTHER_WORKSPACE, processId))?.stockProfileId
  const stockNames = async () =>
    (
      await dataSource.query<Array<{ name: string }>>(
        `SELECT "name" FROM "stock_profiles" WHERE "workspaceId" = $1`,
        [OTHER_WORKSPACE],
      )
    ).map(({ name }) => name)

  it('is its process’s, else the workspace’s first by name — made, where it has none', async () => {
    // None at all: "Flat Bar" is made, once, so a part can always be uploaded.
    const flatBar = await profileOf()
    expect(await stockNames()).toEqual(['Flat Bar'])
    expect(await profileOf(null)).toBe(flatBar)
    expect(await stockNames()).toEqual(['Flat Bar'])

    const angle = await stock('Angle')
    const round = await stock('Round')
    const roundProcess = await insertProcess(OTHER_WORKSPACE, 'Round bar', {
      stockProfileId: round,
    })
    const noStock = await insertProcess(OTHER_WORKSPACE, 'No stock')
    // The workspace's default process names a stock of its own: a part started from no process, or
    // from one naming none, still takes the first by name, as the dialog shows it.
    await dataSource.query(
      `UPDATE "processes" SET "stockProfileId" = $2 WHERE "workspaceId" = $1 AND "isDefault"`,
      [OTHER_WORKSPACE, round],
    )
    // Another workspace's process naming a stock of its own workspace's: read as this workspace's,
    // it would answer that stock, or none where this workspace cannot see it.
    const [oursStock] = (await insert(
      `INSERT INTO "stock_profiles" ("workspaceId", "name", "settings") VALUES ($1, 'Ours', '{"mode":"automaticRoundStock"}') RETURNING "id"`,
      [WORKSPACE],
    )) as Array<{ id: string }>
    const ours = await insertProcess(WORKSPACE, 'Ours', { stockProfileId: oursStock!.id })

    expect(await profileOf(roundProcess)).toBe(round)
    expect(await profileOf(noStock)).toBe(angle)
    expect(await profileOf()).toBe(angle)
    // Another workspace's process is none of this workspace's.
    expect(await profileOf(ours)).toBe(angle)
  })
})

describe('the workspace’s last stock profile, on Postgres', () => {
  const stockIn = async (workspaceId: string, name: string): Promise<string> => {
    const [row] = (await insert(
      `INSERT INTO "stock_profiles" ("workspaceId", "name", "settings") VALUES ($1, $2, '{"mode":"automaticFlatBar"}') RETURNING "id"`,
      [workspaceId, name],
    )) as Array<{ id: string }>
    return row!.id
  }
  const KEPT = { kept: 'Keep at least one stock profile. Add another before deleting this one.' }

  it('is kept; with two, one deletes; another workspace’s count for nothing', async () => {
    const only = await stockIn(ONE_STOCK_WORKSPACE, 'Flat')
    // Another workspace has stock profiles of its own: they leave this one the workspace's last.
    expect(
      (
        await dataSource.query<Array<unknown>>(
          `SELECT 1 FROM "stock_profiles" WHERE "workspaceId" = $1`,
          [OTHER_WORKSPACE],
        )
      ).length,
    ).toBeGreaterThan(0)
    expect(await stockProfiles.remove(ONE_STOCK_WORKSPACE, only)).toEqual(KEPT)
    expect(await exists('stock_profiles', only)).toBe(true)

    const second = await stockIn(ONE_STOCK_WORKSPACE, 'Round')
    expect(await stockProfiles.remove(ONE_STOCK_WORKSPACE, only)).toBe(true)
    expect(await exists('stock_profiles', only)).toBe(false)
    // The one left is the last again.
    expect(await stockProfiles.remove(ONE_STOCK_WORKSPACE, second)).toEqual(KEPT)
  })
})
