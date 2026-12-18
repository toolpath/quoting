import 'reflect-metadata'
import { randomUUID } from 'node:crypto'
import { DataSource, type QueryRunner } from 'typeorm'
import { parseDraftPlan } from '@toolpath/plan'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { AppDataSource, type MigrationClass } from './data-source'
import { connection, withAdmin } from './migration-database'
import { PlanHierarchy1795500000000 } from './migrations/1795500000000-PlanHierarchy'

/*
  `PlanHierarchy1795500000000` against a real Postgres, on a scratch database of the app's
  migrations before it: drafts read as saved before `plan`, machines run 3 axis and 3+2 and tilt
  90°, each assembly takes its first part's machine and crib, a machine deleted leaves its
  assemblies, and it goes down and up again.
*/

const TEST_DATABASE = 'quoting_plan_hierarchy_migration_test'
const Subject = PlanHierarchy1795500000000

let dataSource: DataSource | undefined
let runner: QueryRunner

const WORKSPACE = randomUUID()
const CUSTOMER = randomUUID()
const QUOTE = randomUUID()
const REVISION = randomUUID()
const FIRST_MACHINE = randomUUID()
const OTHER_MACHINE = randomUUID()
const ASSEMBLY = randomUUID()
const EMPTY_ASSEMBLY = randomUUID()
const FIRST = randomUUID()
const SECOND = randomUUID()
const CRIB = [{ kind: 'implicit', id: randomUUID() }]

const assemblyDefaults = async (id: string) =>
  (await runner.query(
    `SELECT "machineProfileId", "toolCrib", "workholding" FROM "assemblies" WHERE "id" = $1`,
    [id],
  )) as Array<Record<string, unknown>>

const hasColumn = async (table: string, column: string): Promise<boolean> =>
  (
    (await runner.query(
      `SELECT 1 FROM information_schema.columns WHERE "table_name" = $1 AND "column_name" = $2`,
      [table, column],
    )) as Array<unknown>
  ).length > 0

beforeAll(async () => {
  const migrations = AppDataSource.options.migrations as Array<MigrationClass>
  const at = migrations.indexOf(Subject)
  if (at < 1) {
    throw new Error('The plan hierarchy migration is not listed after the baseline')
  }
  await withAdmin(async (admin) => {
    await admin.query(`DROP DATABASE IF EXISTS "${TEST_DATABASE}" WITH (FORCE)`)
    await admin.query(`CREATE DATABASE "${TEST_DATABASE}"`)
  })
  dataSource = new DataSource({
    type: 'postgres',
    ...connection,
    database: TEST_DATABASE,
    entities: [],
    migrations: migrations.slice(0, at),
    synchronize: false,
  })
  await dataSource.initialize()
  await dataSource.runMigrations()
  runner = dataSource.createQueryRunner()
  await runner.query(`INSERT INTO "workspaces" ("id", "lastSeenAt") VALUES ($1, now())`, [
    WORKSPACE,
  ])
  await runner.query(`INSERT INTO "customers" ("id", "workspaceId") VALUES ($1, $2)`, [
    CUSTOMER,
    WORKSPACE,
  ])
  await runner.query(
    `INSERT INTO "quotes" ("id", "workspaceId", "customerId") VALUES ($1, $2, $3)`,
    [QUOTE, WORKSPACE, CUSTOMER],
  )
  await runner.query(
    `INSERT INTO "quote_revisions" ("id", "quoteId", "number") VALUES ($1, $2, 1)`,
    [REVISION, QUOTE],
  )
  for (const [id, name] of [
    [FIRST_MACHINE, 'Haas'],
    [OTHER_MACHINE, 'Brother'],
  ]) {
    await runner.query(
      `INSERT INTO "machine_profiles" ("id", "workspaceId", "name", "maxRpm") VALUES ($1, $2, $3, 12000)`,
      [id, WORKSPACE, name],
    )
  }
  for (const id of [ASSEMBLY, EMPTY_ASSEMBLY]) {
    await runner.query(
      `INSERT INTO "assemblies" ("id", "revisionId", "name") VALUES ($1, $2, 'Bracket')`,
      [id, REVISION],
    )
  }
  // The second part sits later on the revision, though made first.
  await runner.query(
    `INSERT INTO "parts" ("id", "revisionId", "assemblyId", "name", "position", "machineProfileId")
     VALUES ($1, $2, $3, 'Second', 1, $4)`,
    [SECOND, REVISION, ASSEMBLY, OTHER_MACHINE],
  )
  await runner.query(
    `INSERT INTO "parts" ("id", "revisionId", "assemblyId", "name", "position", "machineProfileId", "toolCrib")
     VALUES ($1, $2, $3, 'First', 0, $4, $5)`,
    [FIRST, REVISION, ASSEMBLY, FIRST_MACHINE, JSON.stringify(CRIB)],
  )
  await runner.query(
    `INSERT INTO "part_plan_drafts" ("partId", "setups") VALUES ($1, '[]'::jsonb)`,
    [FIRST],
  )
  await new Subject().up(runner)
})

afterAll(async () => {
  // Unset when `beforeAll` failed before it made the scratch database's connection.
  await (runner as QueryRunner | undefined)?.release()
  await dataSource?.destroy()
  await withAdmin((admin) => admin.query(`DROP DATABASE IF EXISTS "${TEST_DATABASE}" WITH (FORCE)`))
})

describe('the plan hierarchy migration, on Postgres', () => {
  it('reads a draft saved before `plan` as one with none', async () => {
    expect(
      await runner.query(`SELECT "plan" FROM "part_plan_drafts" WHERE "partId" = $1`, [FIRST]),
    ).toEqual([{ plan: null }])
  })

  it('has every machine run 3 axis and 3+2, tilting 90°', async () => {
    expect(
      await runner.query(`SELECT DISTINCT "processes", "maxTiltDeg" FROM "machine_profiles"`),
    ).toEqual([{ processes: ['3axis', '3+2'], maxTiltDeg: 90 }])
  })

  it('makes a machine added later run 3 axis and 3+2, its tilt left to the app', async () => {
    const later = randomUUID()
    await runner.query(
      `INSERT INTO "machine_profiles" ("id", "workspaceId", "name", "maxRpm") VALUES ($1, $2, 'Later', 9000)`,
      [later, WORKSPACE],
    )
    expect(
      await runner.query(
        `SELECT "processes", "maxTiltDeg" FROM "machine_profiles" WHERE "id" = $1`,
        [later],
      ),
    ).toEqual([{ processes: ['3axis', '3+2'], maxTiltDeg: null }])
    await runner.query(`DELETE FROM "machine_profiles" WHERE "id" = $1`, [later])
  })

  it('gives each assembly its first part’s machine and crib, and no workholding', async () => {
    expect(await assemblyDefaults(ASSEMBLY)).toEqual([
      { machineProfileId: FIRST_MACHINE, toolCrib: CRIB, workholding: null },
    ])
    expect(await assemblyDefaults(EMPTY_ASSEMBLY)).toEqual([
      { machineProfileId: null, toolCrib: [], workholding: null },
    ])
  })

  it('leaves an assembly whose machine is deleted, with none', async () => {
    await runner.query(`DELETE FROM "machine_profiles" WHERE "id" = $1`, [FIRST_MACHINE])
    expect(await assemblyDefaults(ASSEMBLY)).toEqual([
      { machineProfileId: null, toolCrib: CRIB, workholding: null },
    ])
  })

  it('keeps a 3+2 setup’s frames, an empty one too, through a save and a read', async () => {
    const up = { x: 0, y: 0, z: 1 }
    const side = { x: 1, y: 0, z: 0 }
    const tilted = { x: 0.5, y: 0, z: Math.sqrt(3) / 2 }
    const plan = {
      mayAddSetups: false,
      setups: [
        {
          id: 's1',
          name: 'On end',
          machineProfileId: '',
          toolCrib: [],
          workholding: 'syntheticVise',
          process: '3+2',
          direction: up,
          features: [{ tag: 'a1', direction: side }],
          frames: [side, tilted],
        },
      ],
    }
    await runner.query(`UPDATE "part_plan_drafts" SET "plan" = $2::jsonb WHERE "partId" = $1`, [
      FIRST,
      JSON.stringify(plan),
    ])
    const [row] = (await runner.query(`SELECT "plan" FROM "part_plan_drafts" WHERE "partId" = $1`, [
      FIRST,
    ])) as Array<{ plan: unknown }>
    // Bit for bit, as the plan compares directions.
    expect(row?.plan).toEqual(plan)
    expect(parseDraftPlan(row?.plan)).toEqual(plan)
    await runner.query(`UPDATE "part_plan_drafts" SET "plan" = NULL WHERE "partId" = $1`, [FIRST])
  })

  it('goes down and up again', async () => {
    await new Subject().down(runner)
    expect(await hasColumn('part_plan_drafts', 'plan')).toBe(false)
    expect(await hasColumn('machine_profiles', 'processes')).toBe(false)
    expect(await hasColumn('machine_profiles', 'maxTiltDeg')).toBe(false)
    expect(await hasColumn('assemblies', 'machineProfileId')).toBe(false)
    expect(await hasColumn('assemblies', 'toolCrib')).toBe(false)
    expect(await hasColumn('assemblies', 'workholding')).toBe(false)
    await new Subject().up(runner)
    expect(await assemblyDefaults(ASSEMBLY)).toEqual([
      { machineProfileId: null, toolCrib: CRIB, workholding: null },
    ])
    expect(await runner.query(`SELECT "processes", "maxTiltDeg" FROM "machine_profiles"`)).toEqual([
      { processes: ['3axis', '3+2'], maxTiltDeg: 90 },
    ])
  })
})
