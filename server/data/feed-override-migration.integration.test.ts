import 'reflect-metadata'
import { randomUUID } from 'node:crypto'
import { DataSource } from 'typeorm'
import { expect, it } from 'vitest'
import { connection, withAdmin } from './migration-database'
import { Baseline1793921127000 } from './migrations/1793921127000-Baseline'
import { FeedOverride1797500000000 } from './migrations/1797500000000-FeedOverride'

const DATABASE = 'quoting_feed_override_migration_test'

const dropScratch = () =>
  withAdmin((admin) => admin.query(`DROP DATABASE IF EXISTS "${DATABASE}" WITH (FORCE)`))

it('adds nullable part overrides and defaults existing profiles to 100% on Postgres', async () => {
  await dropScratch()
  await withAdmin((admin) => admin.query(`CREATE DATABASE "${DATABASE}"`))
  const dataSource = await new DataSource({
    type: 'postgres',
    ...connection,
    database: DATABASE,
    migrations: [Baseline1793921127000],
  }).initialize()
  const runner = dataSource.createQueryRunner()
  const workspace = randomUUID()
  const customer = randomUUID()
  const quote = randomUUID()
  const revision = randomUUID()
  const assembly = randomUUID()
  const part = randomUUID()
  const profile = randomUUID()
  try {
    await dataSource.runMigrations()
    await runner.query('INSERT INTO "workspaces" ("id", "lastSeenAt") VALUES ($1, now())', [
      workspace,
    ])
    await runner.query('INSERT INTO "customers" ("id", "workspaceId") VALUES ($1, $2)', [
      customer,
      workspace,
    ])
    await runner.query(
      'INSERT INTO "quotes" ("id", "workspaceId", "customerId") VALUES ($1, $2, $3)',
      [quote, workspace, customer],
    )
    await runner.query(
      'INSERT INTO "quote_revisions" ("id", "quoteId", "number") VALUES ($1, $2, 1)',
      [revision, quote],
    )
    await runner.query(
      'INSERT INTO "assemblies" ("id", "revisionId", "name") VALUES ($1, $2, $3)',
      [assembly, revision, 'Assembly'],
    )
    await runner.query(
      'INSERT INTO "parts" ("id", "revisionId", "assemblyId", "name") VALUES ($1, $2, $3, $4)',
      [part, revision, assembly, 'Part'],
    )
    await runner.query('INSERT INTO "part_estimates" ("partId", "patches") VALUES ($1, $2)', [
      part,
      { custom: { total: 2 } },
    ])
    await runner.query(
      'INSERT INTO "estimate_profiles" ("id", "workspaceId", "name") VALUES ($1, $2, $3)',
      [profile, workspace, 'Shop'],
    )
    const migration = new FeedOverride1797500000000()
    await migration.up(runner)
    expect(
      await runner.query('SELECT "feedOverride" FROM "estimate_profiles" WHERE "id" = $1', [
        profile,
      ]),
    ).toEqual([{ feedOverride: '1.000' }])
    expect(
      await runner.query('SELECT "feedOverride" FROM "part_estimates" WHERE "partId" = $1', [part]),
    ).toEqual([{ feedOverride: null }])
    await runner.query('UPDATE "part_estimates" SET "feedOverride" = 0.55 WHERE "partId" = $1', [
      part,
    ])
    expect(
      await runner.query('SELECT "feedOverride" FROM "part_estimates" WHERE "partId" = $1', [part]),
    ).toEqual([{ feedOverride: '0.550' }])
    await migration.down(runner)
    expect(
      await runner.query('SELECT "patches" FROM "part_estimates" WHERE "partId" = $1', [part]),
    ).toEqual([{ patches: { custom: { total: 2 } } }])
    await migration.up(runner)
    expect(
      await runner.query('SELECT "feedOverride" FROM "part_estimates" WHERE "partId" = $1', [part]),
    ).toEqual([{ feedOverride: null }])
  } finally {
    await runner.release()
    await dataSource.destroy()
    await dropScratch()
  }
})
