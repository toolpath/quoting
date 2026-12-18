import 'reflect-metadata'
import { randomUUID } from 'node:crypto'
import { DataSource, type QueryRunner } from 'typeorm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { AppDataSource, type MigrationClass } from './data-source'
import { connection, withAdmin } from './migration-database'
import { PartRowColors1797270471000 } from './migrations/1797270471000-PartRowColors'

/*
  `PartRowColors1797270471000` against a real Postgres, on a scratch database of the app's
  migrations before it: a part made before it has no row colours and keeps its direction colours,
  one made after starts with none, and it goes down and up again.
*/

const TEST_DATABASE = 'quoting_part_row_colors_migration_test'
const Subject = PartRowColors1797270471000

let dataSource: DataSource | undefined
let runner: QueryRunner

const WORKSPACE = randomUUID()
const CUSTOMER = randomUUID()
const QUOTE = randomUUID()
const REVISION = randomUUID()
const ASSEMBLY = randomUUID()
const BEFORE = randomUUID()
const AFTER = randomUUID()
const OLD_COLORS = [{ direction: { x: 0, y: 0, z: 1 }, color: 0x3b82f6 }]

const colorsOf = async (id: string) =>
  (await runner.query(`SELECT "rowColors", "directionColors" FROM "parts" WHERE "id" = $1`, [
    id,
  ])) as Array<Record<string, unknown>>

const hasColumn = async (table: string, column: string): Promise<boolean> =>
  (
    (await runner.query(
      `SELECT 1 FROM information_schema.columns WHERE "table_name" = $1 AND "column_name" = $2`,
      [table, column],
    )) as Array<unknown>
  ).length > 0

const insertPart = (id: string) =>
  runner.query(
    `INSERT INTO "parts" ("id", "revisionId", "assemblyId", "name", "position", "directionColors")
     VALUES ($1, $2, $3, 'Bracket', 0, $4)`,
    [id, REVISION, ASSEMBLY, JSON.stringify(OLD_COLORS)],
  )

beforeAll(async () => {
  const migrations = AppDataSource.options.migrations as Array<MigrationClass>
  const at = migrations.indexOf(Subject)
  if (at < 1) {
    throw new Error('The part row colours migration is not listed after the others')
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
  await runner.query(
    `INSERT INTO "assemblies" ("id", "revisionId", "name") VALUES ($1, $2, 'Bracket')`,
    [ASSEMBLY, REVISION],
  )
  await insertPart(BEFORE)
  await new Subject().up(runner)
})

afterAll(async () => {
  // Unset when `beforeAll` failed before it made the scratch database's connection.
  await (runner as QueryRunner | undefined)?.release()
  await dataSource?.destroy()
  await withAdmin((admin) => admin.query(`DROP DATABASE IF EXISTS "${TEST_DATABASE}" WITH (FORCE)`))
})

describe('the part row colours migration, on Postgres', () => {
  it('gives a part made before it no row colours, its direction colours kept', async () => {
    expect(await colorsOf(BEFORE)).toEqual([{ rowColors: [], directionColors: OLD_COLORS }])
  })

  it('starts a part made after it with none, as an earlier release inserts it', async () => {
    await insertPart(AFTER)
    expect(await colorsOf(AFTER)).toEqual([{ rowColors: [], directionColors: OLD_COLORS }])
  })

  it('keeps row colours as saved', async () => {
    const rowColors = [{ row: JSON.stringify(['s1', 1, 0, 0]), color: 0xdb2777 }]
    await runner.query(`UPDATE "parts" SET "rowColors" = $2::jsonb WHERE "id" = $1`, [
      BEFORE,
      JSON.stringify(rowColors),
    ])
    expect(await colorsOf(BEFORE)).toEqual([{ rowColors, directionColors: OLD_COLORS }])
  })

  it('goes down and up again', async () => {
    await new Subject().down(runner)
    expect(await hasColumn('parts', 'rowColors')).toBe(false)
    expect(await hasColumn('parts', 'directionColors')).toBe(true)
    await new Subject().up(runner)
    expect(await colorsOf(BEFORE)).toEqual([{ rowColors: [], directionColors: OLD_COLORS }])
  })
})
