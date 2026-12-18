import 'reflect-metadata'
import { randomUUID } from 'node:crypto'
import { DataSource } from 'typeorm'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { selectionOf } from '../../src/pay/pay-order'
import {
  addDelivery,
  choosableLines,
  DEFAULT_PROFILE_DELIVERIES,
  edited,
  startingOffer,
  type PartOffer,
} from '../../src/quotes/offer'
import { AppDataSource } from '../data/data-source'
import { Part } from '../data/entities/part'
import { connection, withAdmin } from '../data/migration-database'
import { partFingerprint } from './plan-hash'
import type * as DbModule from '../data/db'
import type * as PaymentsModule from './payments'

/*
  Won by hand (`markQuoteWon`) against a real Postgres with every migration run. Its stage move
  stamps the revision and signs every assembly off before the order is priced and chosen, so a
  refusal (`choice_needed`, `not_priced`) must undo those writes with it: the revision unstamped,
  its assemblies where they were and no `wonLines`. A choice made is kept as jsonb, and the
  revision then reads won and has a packing slip of it.
*/

const TEST_DATABASE = 'quoting_quote_won_test'

const state = vi.hoisted(() => ({
  dataSource: null as DataSource | null,
  /** Answer `not_priced` from pricing, after the stage move has written. */
  refusePricing: false,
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
vi.mock('./payments', async (importOriginal) => {
  const actual = await importOriginal<typeof PaymentsModule>()
  return {
    ...actual,
    priceRevision: async (...args: Parameters<typeof actual.priceRevision>) =>
      state.refusePricing ? 'not_priced' : actual.priceRevision(...args),
  }
})

const { markQuoteWon } = await import('./quote-won')
const { revisionStatus } = await import('./revision-status')
const { buildPackingSlip } = await import('./packing-slip')

let dataSource: DataSource

const WORKSPACE = randomUUID()
const CUSTOMER = randomUUID()

const START = startingOffer({
  assemblyQuantity: 1,
  count: 1,
  inAssembly: false,
  // Switched on, so the part starts at Standard and Rush is a delivery added beside it.
  profile: { ...DEFAULT_PROFILE_DELIVERIES, useDefaults: true },
})
const RUSH = { source: 'rush', name: 'Rush', businessDays: 10, markupPercent: 25 }
/** Two options for the one quantity: Standard and Rush, so the shop has to say which. */
const TWO_OPTIONS = edited(START, (current) => addDelivery(current, RUSH))

interface Seeded {
  quoteId: string
  /** Unique within the workspace (`UQ_quotes_workspace_reference`), one quote per test. */
  reference: string
  revisionId: string
  assemblyId: string
  partId: string
}

/**
 * A quote of one part, timed from its plan and in Estimate, not yet signed off: what Won moves.
 * `stale` times it from other inputs than the part's, so it is not priced.
 */
const seedQuote = async ({
  offer,
  stale = false,
}: {
  offer: PartOffer
  stale?: boolean
}): Promise<Seeded> => {
  const seeded = {
    quoteId: randomUUID(),
    reference: `Q-${randomUUID().slice(0, 8)}`,
    revisionId: randomUUID(),
    assemblyId: randomUUID(),
    partId: randomUUID(),
  }
  await dataSource.query(
    `INSERT INTO "quotes" ("id", "workspaceId", "customerId", "reference") VALUES ($1, $2, $3, $4)`,
    [seeded.quoteId, WORKSPACE, CUSTOMER, seeded.reference],
  )
  await dataSource.query(
    `INSERT INTO "quote_revisions" ("id", "quoteId", "number") VALUES ($1, $2, 1)`,
    [seeded.revisionId, seeded.quoteId],
  )
  await dataSource.query(
    `INSERT INTO "assemblies" ("id", "revisionId", "name", "stage") VALUES ($1, $2, 'bracket.step', 'estimate')`,
    [seeded.assemblyId, seeded.revisionId],
  )
  await dataSource.query(
    `INSERT INTO "parts" ("id", "revisionId", "assemblyId", "name", "position", "pipeline") VALUES ($1, $2, $3, 'Bracket', 0, 'ready')`,
    [seeded.partId, seeded.revisionId, seeded.assemblyId],
  )
  const part = await dataSource.manager.findOneByOrFail(Part, { id: seeded.partId })
  const baseline = {
    partId: seeded.partId,
    planId: 'plan',
    fingerprint: stale ? 'inputs-since-changed' : partFingerprint(part, null),
    setups: [
      {
        idx: 0,
        actions: [
          {
            actionId: 'rough',
            idx: 0,
            planCase: 'Roughing',
            toolName: 'mill',
            machiningTime: 1234,
          },
        ],
      },
    ],
  }
  await dataSource.query(
    `INSERT INTO "part_estimates" ("partId", "baseline", "baselineFetchedAt", "offer") VALUES ($1, $2, now(), $3)`,
    [seeded.partId, JSON.stringify(baseline), JSON.stringify(offer)],
  )
  return seeded
}

/** Everything Won writes: the revision's stamps and kept lines, and the assembly's sign-off. */
const written = async ({ revisionId, assemblyId }: Seeded) => {
  const [revision] = (await dataSource.query(
    `SELECT "sentAt", "outcome", "wonLines" FROM "quote_revisions" WHERE "id" = $1`,
    [revisionId],
  )) as Array<{ sentAt: Date | null; outcome: string | null; wonLines: unknown }>
  const [assembly] = (await dataSource.query(
    `SELECT "stage", "completedAt" FROM "assemblies" WHERE "id" = $1`,
    [assemblyId],
  )) as Array<{ stage: string; completedAt: Date | null }>
  return { revision: revision!, assembly: assembly! }
}

const UNMOVED = {
  revision: { sentAt: null, outcome: null, wonLines: null },
  assembly: { stage: 'estimate', completedAt: null },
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

describe('Won by hand, on Postgres', () => {
  it('moves nothing when a line has two options and none is chosen', async () => {
    const seeded = await seedQuote({ offer: TWO_OPTIONS })

    const refused = await markQuoteWon(WORKSPACE, seeded.quoteId, null)

    expect(refused).toMatchObject({ error: 'choice_needed' })
    // The refusal is the line's two options, for the shop to choose from.
    expect(
      typeof refused === 'object' && 'lines' in refused
        ? choosableLines(refused.lines).map((line) => line.options.length)
        : [],
    ).toEqual([2])
    expect(await written(seeded)).toEqual(UNMOVED)
    expect(await revisionStatus({ id: seeded.revisionId, sentAt: null, outcome: null })).toBe('new')
  })

  it('moves nothing when a part is not priced', async () => {
    const seeded = await seedQuote({ offer: START, stale: true })

    expect(await markQuoteWon(WORKSPACE, seeded.quoteId, null)).toBe('not_priced')
    expect(await written(seeded)).toEqual(UNMOVED)
  })

  // Refused by pricing after the move has stamped the revision and signed its assembly off.
  it('undoes the move when pricing refuses it after the stage moved', async () => {
    const seeded = await seedQuote({ offer: START })
    state.refusePricing = true
    try {
      expect(await markQuoteWon(WORKSPACE, seeded.quoteId, null)).toBe('not_priced')
    } finally {
      state.refusePricing = false
    }
    expect(await written(seeded)).toEqual(UNMOVED)
  })

  it('keeps the option the shop names, and the revision reads won with a packing slip', async () => {
    const seeded = await seedQuote({ offer: TWO_OPTIONS })
    const refused = await markQuoteWon(WORKSPACE, seeded.quoteId, null)
    if (typeof refused !== 'object' || !('lines' in refused)) {
      throw new Error('Expected the options to choose from.')
    }
    const [line] = choosableLines(refused.lines)
    const rush = line!.options.find((option) => option.deliveryName === 'Rush')
    if (!rush) {
      throw new Error('Expected a Rush option.')
    }

    expect(await markQuoteWon(WORKSPACE, seeded.quoteId, selectionOf([rush]))).toBe('saved')

    const { revision, assembly } = await written(seeded)
    expect(revision.outcome).toBe('won')
    expect(revision.sentAt).toBeInstanceOf(Date)
    expect(assembly.stage).toBe('quote')
    expect(assembly.completedAt).toBeInstanceOf(Date)
    // Read back from jsonb: the part, with the quantity and delivery chosen.
    const selected = selectionOf([rush])[seeded.partId]!
    expect(revision.wonLines).toEqual([
      expect.objectContaining({
        parts: [
          expect.objectContaining({
            partId: seeded.partId,
            quantityId: selected.quantityId,
            deliveryId: selected.deliveryId,
            delivery: expect.objectContaining({ name: 'Rush', businessDays: 10 }),
          }),
        ],
      }),
    ])

    expect(
      await revisionStatus({
        id: seeded.revisionId,
        sentAt: revision.sentAt,
        outcome: 'won',
      }),
    ).toBe('won')
    expect(await buildPackingSlip(WORKSPACE, seeded.quoteId, seeded.revisionId)).toMatchObject({
      slip: { reference: seeded.reference, orderedAt: null, lines: revision.wonLines },
    })
  })
})
