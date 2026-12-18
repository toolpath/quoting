import 'reflect-metadata'
import { randomUUID } from 'node:crypto'
import { DataSource } from 'typeorm'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  addDelivery,
  DEFAULT_PROFILE_DELIVERIES,
  edited,
  startingOffer,
  type PartOffer,
} from '../../src/quotes/offer'
import { AppDataSource } from '../data/data-source'
import { connection, withAdmin } from '../data/migration-database'
import type * as DbModule from '../data/db'

/*
  A part's options against a real Postgres with every migration run: the first save makes the
  estimate row, a later one leaves the estimate's edits alone, an assembly saves all or nothing, a
  part of another workspace is not found, a new revision keeps the offers, and a profile keeps its
  delivery options through a save that names none.
*/

const TEST_DATABASE = 'quoting_part_offers_test'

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

const { saveAssemblyOffers, savePartOffer } = await import('./part-offers')
const { getPartEstimate } = await import('./part-estimates')
const { createRevision } = await import('./quote-writes')
const { estimateProfiles } = await import('./profiles')

let dataSource: DataSource

const WORKSPACE = randomUUID()
const OTHER_WORKSPACE = randomUUID()
const QUOTE = randomUUID()
const REVISION = randomUUID()
const ASSEMBLY = randomUUID()
const BRACKET = randomUUID()
const BOLT = randomUUID()
const RATES = randomUUID()

const START = startingOffer({
  assemblyQuantity: 1,
  count: 1,
  inAssembly: true,
  // Switched on, so the part starts at Standard and Rush is a delivery added beside it.
  profile: { ...DEFAULT_PROFILE_DELIVERIES, useDefaults: true },
})
const RUSH = { source: 'rush', name: 'Rush', businessDays: 10, markupPercent: 25 }
const withRush = (offer: PartOffer) => edited(offer, (current) => addDelivery(current, RUSH))

const estimateRow = async (partId: string) => {
  const [row] = (await dataSource.query(
    `SELECT "offer", "patches" FROM "part_estimates" WHERE "partId" = $1`,
    [partId],
  )) as Array<{ offer: PartOffer | null; patches: Record<string, unknown> } | undefined>
  return row
}

const modeOf = async (assemblyId: string): Promise<string | null> => {
  const [row] = (await dataSource.query(`SELECT "deliveryMode" FROM "assemblies" WHERE "id" = $1`, [
    assemblyId,
  ])) as Array<{ deliveryMode: string | null }>
  return row!.deliveryMode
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

  const customer = randomUUID()
  for (const workspaceId of [WORKSPACE, OTHER_WORKSPACE]) {
    await dataSource.query(`INSERT INTO "workspaces" ("id", "lastSeenAt") VALUES ($1, now())`, [
      workspaceId,
    ])
  }
  await dataSource.query(
    `INSERT INTO "estimate_profiles" ("id", "workspaceId", "name") VALUES ($1, $2, 'Rates')`,
    [RATES, WORKSPACE],
  )
  await dataSource.query(`INSERT INTO "customers" ("id", "workspaceId") VALUES ($1, $2)`, [
    customer,
    WORKSPACE,
  ])
  await dataSource.query(
    `INSERT INTO "quotes" ("id", "workspaceId", "customerId") VALUES ($1, $2, $3)`,
    [QUOTE, WORKSPACE, customer],
  )
  await dataSource.query(
    `INSERT INTO "quote_revisions" ("id", "quoteId", "number", "estimateProfileId") VALUES ($1, $2, 1, $3)`,
    [REVISION, QUOTE, RATES],
  )
  await dataSource.query(
    `INSERT INTO "assemblies" ("id", "revisionId", "name") VALUES ($1, $2, 'bracket.step')`,
    [ASSEMBLY, REVISION],
  )
  for (const [position, partId] of [BRACKET, BOLT].entries()) {
    await dataSource.query(
      `INSERT INTO "parts" ("id", "revisionId", "assemblyId", "name", "position") VALUES ($1, $2, $3, 'Part', $4)`,
      [partId, REVISION, ASSEMBLY, position],
    )
  }
  // The bolt is estimated already: its edits must outlive every offer save.
  await dataSource.query(
    `INSERT INTO "part_estimates" ("partId", "patches") VALUES ($1, '{"other:nre": {"total": 5}}')`,
    [BOLT],
  )
})

afterAll(async () => {
  // Unset when `beforeAll` failed before it made the scratch database's connection.
  await (dataSource as DataSource | undefined)?.destroy()
  await withAdmin(async (admin) => {
    await admin.query(`DROP DATABASE IF EXISTS "${TEST_DATABASE}" WITH (FORCE)`)
  })
})

describe('a part’s options, on Postgres', () => {
  it('reads no offer until one is saved, and writes none by reading', async () => {
    expect(await getPartEstimate(WORKSPACE, BRACKET)).toMatchObject({
      offer: null,
      deliveryMode: null,
    })
    expect(await estimateRow(BRACKET)).toBeUndefined()
  })

  it('makes the estimate row on a part’s first save, then replaces the offer on it', async () => {
    const first = await savePartOffer(WORKSPACE, BRACKET, { offer: withRush(START), basedOn: null })
    expect(first).toEqual({ offer: { ...withRush(START), revision: 1 } })
    expect(await estimateRow(BRACKET)).toEqual({
      offer: { ...withRush(START), revision: 1 },
      patches: {},
    })

    expect(await savePartOffer(WORKSPACE, BRACKET, { offer: START, basedOn: null })).toBe(
      'offer_changed',
    )
    expect(await savePartOffer(WORKSPACE, BRACKET, { offer: START, basedOn: 1 })).toMatchObject({
      offer: { revision: 2 },
    })
    expect(await getPartEstimate(WORKSPACE, BRACKET)).toMatchObject({ offer: { revision: 2 } })
  })

  it('answers a part of another workspace’s as not found', async () => {
    expect(await savePartOffer(OTHER_WORKSPACE, BRACKET, { offer: START, basedOn: 2 })).toBe(
      'not_found',
    )
    expect(
      await saveAssemblyOffers(OTHER_WORKSPACE, ASSEMBLY, {
        deliveryMode: 'parts',
        offers: new Map(),
      }),
    ).toBe('not_found')
    expect(await modeOf(ASSEMBLY)).toBeNull()
  })

  it('saves an assembly’s parts and its mode together, or none of them', async () => {
    const stale = await saveAssemblyOffers(WORKSPACE, ASSEMBLY, {
      deliveryMode: 'parts',
      offers: new Map([
        [BOLT, { offer: withRush(START), basedOn: null }],
        [BRACKET, { offer: START, basedOn: 1 }],
      ]),
    })
    expect(stale).toBe('offer_changed')
    expect((await estimateRow(BOLT))?.offer).toBeNull()
    expect(await modeOf(ASSEMBLY)).toBeNull()

    // Edited from what is stored: the bracket's d3 was retired, so its Rush comes back as d4.
    const bracket = (await estimateRow(BRACKET))?.offer as PartOffer
    const saved = await saveAssemblyOffers(WORKSPACE, ASSEMBLY, {
      deliveryMode: 'parts',
      offers: new Map([
        [BOLT, { offer: withRush(START), basedOn: null }],
        [BRACKET, { offer: withRush(bracket), basedOn: 2 }],
      ]),
    })
    expect(saved).toMatchObject({
      deliveryMode: 'parts',
      offers: {
        [BOLT]: { revision: 1 },
        [BRACKET]: { revision: 3, nextId: 5, deliveries: [{ id: 'd2' }, { id: 'd4' }] },
      },
    })
    // The bolt's estimate edits are as they were: the offer is the only column written.
    expect(await estimateRow(BOLT)).toEqual({
      offer: { ...withRush(START), revision: 1 },
      patches: { 'other:nre': { total: 5 } },
    })
    expect(await modeOf(ASSEMBLY)).toBe('parts')
    expect(await getPartEstimate(WORKSPACE, BOLT)).toMatchObject({ deliveryMode: 'parts' })
  })

  it('keeps a revised quote’s offers and delivery mode, and locks the old revision’s', async () => {
    const revision = await createRevision(WORKSPACE, QUOTE)
    if (typeof revision === 'string') {
      throw new Error(revision)
    }
    const copies = (await dataSource.query(
      `SELECT e."offer", a."deliveryMode" FROM "parts" p
       JOIN "assemblies" a ON a."id" = p."assemblyId"
       JOIN "part_estimates" e ON e."partId" = p."id"
       WHERE p."revisionId" <> $1 ORDER BY p."position"`,
      [REVISION],
    )) as Array<{ offer: PartOffer; deliveryMode: string }>
    expect(copies).toEqual([
      { offer: (await estimateRow(BRACKET))?.offer, deliveryMode: 'parts' },
      { offer: { ...withRush(START), revision: 1 }, deliveryMode: 'parts' },
    ])
    expect(copies[0]!.offer).toMatchObject({ revision: 3, nextId: 5 })
    expect(await savePartOffer(WORKSPACE, BRACKET, { offer: START, basedOn: 3 })).toBe('locked')
  })
})

describe('a profile’s delivery options, on Postgres', () => {
  const INPUT = {
    name: 'Night shift',
    machiningRatePerHour: 90,
    nre: 40,
    setupCost: 10,
    templateId: null,
  }
  const OWN = {
    useDefaults: false,
    options: [{ id: 'w1', name: 'Weekend', businessDays: 2, markupPercent: 90, onNewQuotes: true }],
  }

  it('starts a new profile with the defaults, and keeps what it has through a save without them', async () => {
    const created = await estimateProfiles.create(WORKSPACE, INPUT)
    if (typeof created === 'string') {
      throw new Error(created)
    }
    expect(created).toMatchObject({ nre: 40, deliveries: DEFAULT_PROFILE_DELIVERIES })

    expect(
      await estimateProfiles.update(WORKSPACE, created.id, { ...INPUT, deliveries: OWN }),
    ).toMatchObject({
      deliveries: OWN,
    })
    expect(
      await estimateProfiles.update(WORKSPACE, created.id, { ...INPUT, nre: 55 }),
    ).toMatchObject({
      nre: 55,
      deliveries: OWN,
    })
    expect(await estimateProfiles.update(OTHER_WORKSPACE, created.id, INPUT)).toBe('not_found')
  })
})
