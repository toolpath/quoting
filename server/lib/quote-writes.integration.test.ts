import 'reflect-metadata'
import { randomUUID } from 'node:crypto'
import { DataSource } from 'typeorm'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { AppDataSource } from '../data/data-source'
import { connection, withAdmin } from '../data/migration-database'
import type * as DbModule from '../data/db'

/*
  The writes that must not reach a closed revision, against a real Postgres with every migration
  run: deleting a quote that has an order on it, naming a revision that is no longer the open one,
  and adding a part while the revision is being closed.
*/

const TEST_DATABASE = 'quoting_quote_writes_test'

const state = vi.hoisted(() => ({ dataSource: null as DataSource | null }))
vi.mock('../data/db', async (importOriginal) => ({
  ...(await importOriginal<typeof DbModule>()),
  getDb: async () => {
    if (!state.dataSource) {
      throw new Error('The scratch database is not up.')
    }
    return state.dataSource
  },
}))

const { addPart, deleteQuote, setQuoteStage } = await import('./quote-writes')

let dataSource: DataSource

const WORKSPACE = randomUUID()
const CUSTOMER = randomUUID()

interface Seeded {
  quoteId: string
  firstRevisionId: string
  openRevisionId: string
}

/** A quote of `revisions` revisions, all locked but the last, each holding one assembly and part. */
const seedQuote = async (revisions = 1): Promise<Seeded> => {
  const quoteId = randomUUID()
  await dataSource.query(
    `INSERT INTO "quotes" ("id", "workspaceId", "customerId", "reference") VALUES ($1, $2, $3, $4)`,
    [quoteId, WORKSPACE, CUSTOMER, `Q-${randomUUID().slice(0, 8)}`],
  )
  const ids: Array<string> = []
  for (let number = 1; number <= revisions; number += 1) {
    const revisionId = randomUUID()
    const assemblyId = randomUUID()
    ids.push(revisionId)
    await dataSource.query(
      `INSERT INTO "quote_revisions" ("id", "quoteId", "number", "lockedAt") VALUES ($1, $2, $3, $4)`,
      [revisionId, quoteId, number, number < revisions ? new Date() : null],
    )
    await dataSource.query(
      `INSERT INTO "assemblies" ("id", "revisionId", "name", "stage") VALUES ($1, $2, 'bracket.step', 'estimate')`,
      [assemblyId, revisionId],
    )
    await dataSource.query(
      `INSERT INTO "parts" ("id", "revisionId", "assemblyId", "name", "position", "pipeline") VALUES ($1, $2, $3, 'Bracket', 0, 'ready')`,
      [randomUUID(), revisionId, assemblyId],
    )
  }
  return { quoteId, firstRevisionId: ids[0]!, openRevisionId: ids.at(-1)! }
}

const pay = (revisionId: string, paidAt: Date | null) =>
  dataSource.query(
    `INSERT INTO "quote_payments" ("revisionId", "stripeSessionId", "amount", "currency", "paidAt")
     VALUES ($1, $2, 1000, 'usd', $3)`,
    [revisionId, `cs_${randomUUID()}`, paidAt],
  )

const count = async (table: string, column: string, id: string): Promise<number> => {
  const [row] = (await dataSource.query(
    `SELECT count(*)::int AS n FROM "${table}" WHERE "${column}" = $1`,
    [id],
  )) as Array<{ n: number }>
  return row!.n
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

  await dataSource.query(`INSERT INTO "workspaces" ("id", "lastSeenAt") VALUES ($1, now())`, [
    WORKSPACE,
  ])
  await dataSource.query(
    `INSERT INTO "customers" ("id", "workspaceId", "companyName") VALUES ($1, $2, 'Acme')`,
    [CUSTOMER, WORKSPACE],
  )
})

afterAll(async () => {
  // Unset when `beforeAll` failed before it made the scratch database's connection.
  await (dataSource as DataSource | undefined)?.destroy()
  await withAdmin(async (admin) => {
    await admin.query(`DROP DATABASE IF EXISTS "${TEST_DATABASE}" WITH (FORCE)`)
  })
})

describe('deleteQuote', () => {
  it('deletes a quote nobody has ordered, with its revisions', async () => {
    const { quoteId, openRevisionId } = await seedQuote()
    await pay(openRevisionId, null)

    expect(await deleteQuote(WORKSPACE, quoteId)).toBe('deleted')

    expect(await count('quotes', 'id', quoteId)).toBe(0)
    expect(await count('quote_revisions', 'quoteId', quoteId)).toBe(0)
    expect(await count('quote_payments', 'revisionId', openRevisionId)).toBe(0)
  })

  it('refuses a quote with a paid revision and keeps the payment', async () => {
    const { quoteId, openRevisionId } = await seedQuote()
    await pay(openRevisionId, new Date())

    expect(await deleteQuote(WORKSPACE, quoteId)).toBe('ordered')

    expect(await count('quotes', 'id', quoteId)).toBe(1)
    expect(await count('quote_payments', 'revisionId', openRevisionId)).toBe(1)
    expect(await count('parts', 'revisionId', openRevisionId)).toBe(1)
  })

  it('refuses a quote whose superseded revision was paid', async () => {
    const { quoteId, firstRevisionId } = await seedQuote(2)
    await pay(firstRevisionId, new Date())

    expect(await deleteQuote(WORKSPACE, quoteId)).toBe('ordered')

    expect(await count('quote_payments', 'revisionId', firstRevisionId)).toBe(1)
  })

  it('refuses a quote with a confirmed purchase order, not one still with the shop', async () => {
    const waiting = await seedQuote()
    const confirmed = await seedQuote()
    const order = (revisionId: string, confirmedAt: Date | null) =>
      dataSource.query(
        `INSERT INTO "quote_purchase_orders" ("revisionId", "storageKey", "filename", "sizeBytes", "currency", "confirmedAt")
         VALUES ($1, $2, 'po.pdf', 10, 'usd', $3)`,
        [revisionId, `po/${randomUUID()}`, confirmedAt],
      )
    await order(waiting.openRevisionId, null)
    await order(confirmed.openRevisionId, new Date())

    expect(await deleteQuote(WORKSPACE, confirmed.quoteId)).toBe('ordered')
    expect(await deleteQuote(WORKSPACE, waiting.quoteId)).toBe('deleted')
  })

  it('answers not_found for a quote of another workspace', async () => {
    const { quoteId } = await seedQuote()

    expect(await deleteQuote(randomUUID(), quoteId)).toBe('not_found')
    expect(await count('quotes', 'id', quoteId)).toBe(1)
  })
})

describe('setQuoteStage naming a revision', () => {
  it('answers superseded, and moves nothing, for a revision that is no longer open', async () => {
    const { quoteId, firstRevisionId, openRevisionId } = await seedQuote(2)

    expect(await setQuoteStage(WORKSPACE, quoteId, 'estimated', firstRevisionId)).toBe('superseded')

    const [open] = (await dataSource.query(
      `SELECT "sentAt", "outcome" FROM "quote_revisions" WHERE "id" = $1`,
      [openRevisionId],
    )) as Array<{ sentAt: Date | null; outcome: string | null }>
    expect(open).toEqual({ sentAt: null, outcome: null })
    expect(await count('assemblies', 'revisionId', openRevisionId)).toBe(1)
    const [assembly] = (await dataSource.query(
      `SELECT "stage" FROM "assemblies" WHERE "revisionId" = $1`,
      [openRevisionId],
    )) as Array<{ stage: string }>
    expect(assembly!.stage).toBe('estimate')
  })
})

describe('addPart while the revision is being closed', () => {
  it('adds nothing to a revision locked by a revise that commits meanwhile', async () => {
    const { quoteId, openRevisionId } = await seedQuote()

    // The revise: it has locked the revision but not committed.
    const revise = dataSource.createQueryRunner()
    await revise.connect()
    await revise.startTransaction()
    await revise.query(`UPDATE "quote_revisions" SET "lockedAt" = now() WHERE "id" = $1`, [
      openRevisionId,
    ])

    const adding = addPart(WORKSPACE, quoteId, { name: 'Late part' })
    // Long enough for an add that does not wait for the revise to have written its rows.
    await new Promise((resolve) => setTimeout(resolve, 300))
    await revise.commitTransaction()
    await revise.release()

    expect(await adding).toBeNull()
    expect(await count('assemblies', 'revisionId', openRevisionId)).toBe(1)
    expect(await count('parts', 'revisionId', openRevisionId)).toBe(1)
  })
})
