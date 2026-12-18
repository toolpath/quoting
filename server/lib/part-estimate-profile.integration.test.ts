import 'reflect-metadata'
import { randomUUID } from 'node:crypto'
import { DataSource } from 'typeorm'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { PaySelection } from '../../src/pay/pay-order'
import { resolvePayload } from '../../src/estimate/load-estimate'
import { profileLineKey, type ProfileLineItem } from '../../src/estimate/profile-line-items'
import { AppDataSource } from '../data/data-source'
import { partFingerprint } from './plan-hash'
import { PartEstimate } from '../data/entities/part-estimate'
import { MachineProfile } from '../data/entities/machine-profile'
import { toCsv } from '../../src/estimate/csv'
import { Assembly } from '../data/entities/assembly'
import { Part } from '../data/entities/part'
import { QuoteRevision } from '../data/entities/quote-revision'
import { connection, withAdmin } from '../data/migration-database'
import type * as DbModule from '../data/db'

/*
  A part's own estimate profile against a real Postgres with every migration run: what its page
  is priced at, kept when the quote's changes, copied by a new revision and refused on the old
  one, and followed by the quote's again once it is deleted.
*/

const TEST_DATABASE = 'quoting_part_estimate_profile_test'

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

const { estimateWithoutTimes, getPartEstimate, savePartEstimate } = await import('./part-estimates')
const { addPart, createQuote, createRevision, updateQuoteEstimateProfile, updateQuoteLineItems } =
  await import('./quote-writes')
const { buildQuotePresentation } = await import('./quote-presentation')
const { priceRevision, pricedOrder } = await import('./payments')
const { estimateProfiles, partsPricing } = await import('./profiles')
const { getQuote } = await import('./quotes')

let dataSource: DataSource

const WORKSPACE = randomUUID()
const OTHER_WORKSPACE = randomUUID()
const QUOTE = randomUUID()
const REVISION = randomUUID()
const BRACKET = randomUUID()
const BOLT = randomUUID()
const RATES = randomUUID()
const RUSH = randomUUID()
const SHOP = randomUUID()
const THEIRS = randomUUID()

/** The estimate profile a part's page is priced at. */
const pagePriced = async (partId: string): Promise<string | null> => {
  const payload = await getPartEstimate(WORKSPACE, partId)
  if (typeof payload === 'string') {
    throw new Error(payload)
  }
  return payload.estimateProfile?.id ?? null
}

const ownOf = async (partId: string): Promise<string | null> => {
  const [row] = (await dataSource.query(`SELECT "estimateProfileId" FROM "parts" WHERE "id" = $1`, [
    partId,
  ])) as Array<{ estimateProfileId: string | null }>
  return row!.estimateProfileId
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
  const assembly = randomUUID()
  for (const workspaceId of [WORKSPACE, OTHER_WORKSPACE]) {
    await dataSource.query(`INSERT INTO "workspaces" ("id", "lastSeenAt") VALUES ($1, now())`, [
      workspaceId,
    ])
  }
  for (const [id, workspaceId, name] of [
    [RATES, WORKSPACE, 'Rates'],
    [RUSH, WORKSPACE, 'Rush'],
    [SHOP, WORKSPACE, 'Shop'],
    [THEIRS, OTHER_WORKSPACE, 'Theirs'],
  ]) {
    await dataSource.query(
      `INSERT INTO "estimate_profiles" ("id", "workspaceId", "name", "machiningRatePerHour", "nre", "setupCost") VALUES ($1, $2, $3, 100, 0, 0)`,
      [id, workspaceId, name],
    )
  }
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
    [assembly, REVISION],
  )
  for (const [position, partId] of [BRACKET, BOLT].entries()) {
    await dataSource.query(
      `INSERT INTO "parts" ("id", "revisionId", "assemblyId", "name", "position") VALUES ($1, $2, $3, 'Part', $4)`,
      [partId, REVISION, assembly, position],
    )
  }
})

afterAll(async () => {
  // Unset when `beforeAll` failed before it made the scratch database's connection.
  await (dataSource as DataSource | undefined)?.destroy()
  await withAdmin(async (admin) => {
    await admin.query(`DROP DATABASE IF EXISTS "${TEST_DATABASE}" WITH (FORCE)`)
  })
})

describe('a part’s own estimate profile, on Postgres', () => {
  it('prices the part at it, the others at the quote’s, and one of another workspace’s at none', async () => {
    const saved = await savePartEstimate(WORKSPACE, BRACKET, { estimateProfileId: RUSH })
    expect(saved).toMatchObject({ ownEstimateProfileId: RUSH, estimateProfile: { id: RUSH } })
    expect(await pagePriced(BRACKET)).toBe(RUSH)
    expect(await pagePriced(BOLT)).toBe(RATES)
    const pricings = await partsPricing(
      WORKSPACE,
      [
        { id: BRACKET, estimateProfileId: RUSH, materialId: null, machineProfileId: null },
        { id: BOLT, estimateProfileId: THEIRS, materialId: null, machineProfileId: null },
      ],
      new Map(),
      RATES,
      'USD',
    )
    expect(pricings.get(BRACKET)?.estimate?.id).toBe(RUSH)
    expect(pricings.get(BOLT)?.estimate).toBeNull()
  })

  it('keeps it when the quote’s profile changes, and follows the quote’s once cleared', async () => {
    expect(await updateQuoteEstimateProfile(WORKSPACE, QUOTE, SHOP, REVISION)).toBe('saved')
    expect(await ownOf(BRACKET)).toBe(RUSH)
    expect(await pagePriced(BRACKET)).toBe(RUSH)
    expect(await pagePriced(BOLT)).toBe(SHOP)
    await savePartEstimate(WORKSPACE, BRACKET, { estimateProfileId: null })
    expect(await pagePriced(BRACKET)).toBe(SHOP)
    await savePartEstimate(WORKSPACE, BRACKET, { estimateProfileId: RUSH })
  })

  it('names the profile each row is priced at, and counts those own and other than the quote’s', async () => {
    const shown = async () => {
      const quote = await getQuote(WORKSPACE, QUOTE)
      return {
        count: quote?.partsOnOtherProfile,
        names: quote?.parts.map((part) => part.estimateProfileName),
      }
    }
    // The bracket's own, and the quote's the bolt follows.
    expect(await shown()).toEqual({ count: 1, names: ['Rush', 'Shop'] })
    await updateQuoteEstimateProfile(WORKSPACE, QUOTE, RUSH, REVISION)
    expect(await shown()).toEqual({ count: 0, names: ['Rush', 'Rush'] })
    await updateQuoteEstimateProfile(WORKSPACE, QUOTE, SHOP, REVISION)
  })

  it('is stored as uploaded: the one chosen, or none to follow the quote’s', async () => {
    const own = await addPart(WORKSPACE, QUOTE, { name: 'Rushed', estimateProfileId: RUSH })
    const follows = await addPart(WORKSPACE, QUOTE, { name: 'Plain' })
    expect(await ownOf(own!.id)).toBe(RUSH)
    expect(await ownOf(follows!.id)).toBeNull()
  })

  it('is copied to a new revision, and refused on the one it supersedes', async () => {
    const next = await createRevision(WORKSPACE, QUOTE)
    if (typeof next === 'string') {
      throw new Error(next)
    }
    const [copy] = (await dataSource.query(
      `SELECT "id", "estimateProfileId" FROM "parts" WHERE "revisionId" = $1 ORDER BY "position"`,
      [next.id],
    )) as Array<{ id: string; estimateProfileId: string | null }>
    expect(copy!.estimateProfileId).toBe(RUSH)
    expect(await savePartEstimate(WORKSPACE, BRACKET, { estimateProfileId: null })).toBe('locked')
    expect(await ownOf(BRACKET)).toBe(RUSH)

    // Deleted, it leaves the copy on its revision's profile, as the revision's leaves it on none.
    expect(await estimateProfiles.remove(WORKSPACE, RUSH)).toBe(true)
    expect(await ownOf(copy!.id)).toBeNull()
    expect(await pagePriced(copy!.id)).toBe(SHOP)
  })
})

describe('estimate profile default line items, on Postgres', () => {
  const perPart: ProfileLineItem = {
    id: randomUUID(),
    name: 'Deburring',
    amount: 5,
    scope: 'perPart',
  }
  const entireJob: ProfileLineItem = {
    id: randomUUID(),
    name: 'Inspection report',
    amount: 100,
    scope: 'quote',
  }
  const defaults = [perPart, entireJob]
  const input = {
    name: 'Standard inspection',
    machiningRatePerHour: 0,
    nre: 0,
    setupCost: 0,
    templateId: null,
  }

  const draft = async (name: string, items: Array<ProfileLineItem>) => {
    const profile = await estimateProfiles.create(WORKSPACE, {
      ...input,
      name,
      defaultLineItems: items,
    })
    if (typeof profile === 'string') {
      throw new Error(profile)
    }
    const quote = await createQuote(WORKSPACE, {
      customer: {
        firstName: 'Customer',
        lastName: null,
        companyName: null,
        email: null,
        phone: null,
        address: null,
      },
      estimateProfileId: profile.id,
    })
    if (typeof quote === 'string') {
      throw new Error(quote)
    }
    const revision = await dataSource.manager.findOneByOrFail(QuoteRevision, {
      quoteId: quote.id,
      number: 1,
    })
    return { profile, quote, revision }
  }

  const estimatePart = async (
    quoteId: string,
    name: string,
    quantity: number,
    estimateProfileId?: string,
  ) => {
    const part = await addPart(WORKSPACE, quoteId, {
      name,
      assemblyQuantity: quantity,
      ...(estimateProfileId === undefined ? {} : { estimateProfileId }),
    })
    if (!part) {
      throw new Error('Could not add a part.')
    }
    await dataSource.manager.update(Part, part.id, { pipeline: 'plan_failed' })
    const estimated = await estimateWithoutTimes(WORKSPACE, part.id, 'blank', false)
    if (typeof estimated === 'string') {
      throw new Error(estimated)
    }
    return { part, estimated }
  }

  it('charges $5 per piece and $100 per job, consistently in estimates, documents and checkout', async () => {
    const { profile, quote, revision } = await draft('Production inspection', defaults)
    const first = await estimatePart(quote.id, 'Bracket', 3)
    const second = await estimatePart(quote.id, 'Bolt', 2, profile.id)
    expect(resolvePayload(first.estimated).estimate.totals.extended).toBe(15)
    expect(resolvePayload(second.estimated).estimate.totals.extended).toBe(10)
    expect(first.estimated.defaultLineItems).toEqual([perPart])
    expect(second.estimated.defaultLineItems).toEqual([perPart])

    for (const { part } of [first, second]) {
      await dataSource.manager.update(Assembly, part.assemblyId, {
        stage: 'quote',
        completedAt: new Date(),
      })
    }
    const doc = await buildQuotePresentation(WORKSPACE, quote.id, revision.id, false, false)
    if (typeof doc === 'string') {
      throw new Error(doc)
    }
    expect(doc.model.grandTotal).toBe(125)

    const priced = await priceRevision(revision, WORKSPACE, dataSource.manager)
    if (typeof priced === 'string') {
      throw new Error(priced)
    }
    expect(priced.charges).toEqual([
      { name: 'Inspection report', quantity: 1, unitPrice: 100, total: 100 },
    ])
    const picks = priced.lines.reduce<PaySelection>(
      (all, line) => ({ ...all, ...line.options[0]!.picks }),
      {},
    )
    expect(pricedOrder(priced, picks)).toMatchObject({ total: 125 })
  })

  it('uses the accepted pricing fixture through estimate, documents, checkout and revision copy', async () => {
    const { profile, quote, revision } = await draft('Feed override shop', [])
    const { part, estimated } = await estimatePart(quote.id, 'Fixture', 2)
    const rates = { ...input, name: profile.name, machiningRatePerHour: 144, setupCost: 30 }
    await expect(
      estimateProfiles.update(WORKSPACE, profile.id, { ...rates, feedOverride: 0.8 }),
    ).resolves.toMatchObject({ feedOverride: 0.8 })
    await expect(estimateProfiles.update(WORKSPACE, profile.id, rates)).resolves.toMatchObject({
      feedOverride: 0.8,
    })
    const machine = await dataSource.manager.save(MachineProfile, {
      workspaceId: WORKSPACE,
      name: 'Fixture mill',
      maxRpm: 12000,
      toolChangeSeconds: '10',
    })
    await dataSource.manager.update(Part, part.id, {
      countOverride: 3,
      machineProfileId: machine.id,
    })
    const changed = await dataSource.manager.findOneByOrFail(Part, { id: part.id })
    const baseline = {
      ...estimated.baseline,
      fingerprint: partFingerprint(changed, null),
      setups: [
        {
          idx: 0,
          actions: [
            {
              idx: 0,
              actionId: 'a',
              toolKey: 'tool-1',
              toolName: 'Flat endmill',
              machiningTime: 100,
            },
          ],
        },
      ],
      dfmAdjustments: { a: { addSeconds: 20, factor: 1, rules: [] } },
    }
    await dataSource.manager.update(PartEstimate, { partId: part.id }, { baseline })
    const userLines = [
      {
        id: 'tool-charge-1',
        fromTool: 'tool-1',
        sortOrder: 9000,
        patch: {
          parentSourceKey: 'group:other',
          name: 'Flat endmill',
          unitPrice: 12.5,
          quantity: 1,
          totalScope: 'quote',
        },
      },
    ]
    const save = async (feedOverride?: number | null) => {
      const saved = await savePartEstimate(WORKSPACE, part.id, {
        ...(feedOverride === undefined ? {} : { feedOverride }),
        userLines,
      })
      if (typeof saved === 'string') {
        throw new Error(saved)
      }
      return saved
    }
    expect(resolvePayload(await save()).settings.feedOverride).toBe(0.8)
    expect(resolvePayload(await save(0.5)).estimate.totals.extended).toBe(102.5)
    expect(resolvePayload(await save()).settings.feedOverride).toBe(0.5)
    expect(resolvePayload(await save(null)).settings.feedOverride).toBe(0.8)
    const pricedPart = resolvePayload(await save(0.5)).estimate
    expect(toCsv(pricedPart, 'in')).toContain('Machining Time (Feed override 50%)')
    expect(pricedPart.totals.quantity).toBe(6)
    await dataSource.manager.update(Assembly, part.assemblyId, {
      stage: 'quote',
      completedAt: new Date(),
    })
    const document = await buildQuotePresentation(WORKSPACE, quote.id, revision.id, false, false)
    if (typeof document === 'string') {
      throw new Error(document)
    }
    expect(document.model.grandTotal).toBe(102.5)
    const priced = await priceRevision(revision, WORKSPACE, dataSource.manager)
    if (typeof priced === 'string') {
      throw new Error(priced)
    }
    expect(pricedOrder(priced, priced.lines[0]!.options[0]!.picks)).toMatchObject({ total: 102.5 })
    await expect(savePartEstimate(WORKSPACE, part.id, { feedOverride: 1 })).resolves.toBe(
      'not_in_estimate',
    )
    const next = await createRevision(WORKSPACE, quote.id)
    if (typeof next === 'string') {
      throw new Error(next)
    }
    const copy = await dataSource.manager.findOneByOrFail(Part, { revisionId: next.id })
    await expect(getPartEstimate(WORKSPACE, copy.id)).resolves.toMatchObject({
      feedOverride: 0.5,
      userLines,
    })
    await expect(savePartEstimate(WORKSPACE, part.id, { feedOverride: 1 })).resolves.toBe('locked')
  })

  it('keeps snapshots through profile edits and revision copies, and replaces them on draft profile changes', async () => {
    const { profile, quote, revision } = await draft('Original defaults', defaults)
    const original = await estimatePart(quote.id, 'Original', 1)
    const own = await estimatePart(quote.id, 'Own profile', 1, profile.id)
    const manual = { id: randomUUID(), name: 'Freight', quantity: 1, unitPrice: 15 }
    await expect(
      updateQuoteLineItems(
        WORKSPACE,
        quote.id,
        [...revision.lineItems, manual],
        revision.id,
        profile.id,
      ),
    ).resolves.toBe('saved')
    const patches = { [profileLineKey(perPart.id)]: { unitPrice: 7 } }
    const userLines = [
      { id: randomUUID(), sortOrder: 9000, patch: { name: 'Manual', quantity: 1, unitPrice: 3 } },
    ]
    await savePartEstimate(WORKSPACE, original.part.id, { patches, userLines })
    const updatedPart = { ...perPart, amount: 9 }
    await expect(
      estimateProfiles.update(WORKSPACE, profile.id, {
        ...input,
        name: profile.name,
        defaultLineItems: [updatedPart],
      }),
    ).resolves.toMatchObject({
      defaultLineItems: [updatedPart],
    })
    await expect(getPartEstimate(WORKSPACE, original.part.id)).resolves.toMatchObject({
      defaultLineItems: [perPart],
      patches,
      userLines,
    })
    expect((await estimatePart(quote.id, 'Added later', 1)).estimated.defaultLineItems).toEqual([
      updatedPart,
    ])
    const next = await createRevision(WORKSPACE, quote.id)
    if (typeof next === 'string') {
      throw new Error(next)
    }
    const copies = await dataSource.manager.find(Part, {
      where: { revisionId: next.id },
      order: { position: 'ASC' },
    })
    await expect(getPartEstimate(WORKSPACE, copies[0]!.id)).resolves.toMatchObject({
      defaultLineItems: [perPart],
      patches,
      userLines,
    })
    expect(next.lineItems).toEqual([...revision.lineItems, manual])

    const otherPart: ProfileLineItem = { ...perPart, id: randomUUID(), amount: 20 }
    const otherJob: ProfileLineItem = { ...entireJob, id: randomUUID(), amount: 200 }
    const { profile: alternate } = await draft('Alternate defaults', [otherPart, otherJob])
    await dataSource.manager.update(QuoteRevision, next.id, { sentAt: new Date() })
    await expect(
      updateQuoteEstimateProfile(WORKSPACE, quote.id, alternate.id, next.id),
    ).resolves.toBe('sent_default_line_items')
    await expect(
      savePartEstimate(WORKSPACE, copies[1]!.id, { estimateProfileId: alternate.id }),
    ).resolves.toBe('sent_default_line_items')
    await dataSource.manager.update(QuoteRevision, next.id, { sentAt: null })
    await expect(
      updateQuoteEstimateProfile(WORKSPACE, quote.id, alternate.id, next.id),
    ).resolves.toBe('saved')
    const updated = await dataSource.manager.findOneByOrFail(QuoteRevision, { id: next.id })
    expect(updated.lineItems).toEqual([
      { id: profileLineKey(otherJob.id), name: otherJob.name, quantity: 1, unitPrice: 200 },
      manual,
    ])
    await expect(
      updateQuoteLineItems(WORKSPACE, quote.id, next.lineItems, next.id, profile.id),
    ).resolves.toBe('profile_changed')
    const replaced = await getPartEstimate(WORKSPACE, copies[0]!.id)
    expect(replaced).toMatchObject({ defaultLineItems: [otherPart], userLines })
    expect(replaced).toHaveProperty('patches', {})
    await expect(getPartEstimate(WORKSPACE, copies[1]!.id)).resolves.toMatchObject({
      defaultLineItems: [perPart],
    })
    await expect(
      savePartEstimate(WORKSPACE, copies[1]!.id, { estimateProfileId: null }),
    ).resolves.toMatchObject({
      defaultLineItems: [otherPart],
    })
    await expect(getPartEstimate(WORKSPACE, own.part.id)).resolves.toMatchObject({
      defaultLineItems: [perPart],
      locked: true,
    })
  })

  it('reapplies an edited profile in place and keeps charge overrides and deletions', async () => {
    const waived: ProfileLineItem = { ...entireJob, id: randomUUID(), name: 'Waived report' }
    const { profile, quote, revision } = await draft('Reapply defaults', [...defaults, waived])
    const { part, estimated } = await estimatePart(quote.id, 'Housing', 2)
    expect(resolvePayload(estimated).estimate.totals.extended).toBe(10)
    const inspectionId = profileLineKey(entireJob.id)
    const manual = { id: randomUUID(), name: 'Shipping', quantity: 1, unitPrice: 40 }
    const originalCharges = [
      { id: inspectionId, name: entireJob.name, quantity: 1, unitPrice: 120 },
      manual,
    ]
    await expect(
      updateQuoteLineItems(WORKSPACE, quote.id, originalCharges, revision.id, profile.id, 0),
    ).resolves.toBe('saved')

    const perPiece = { ...perPart, amount: 6 }
    const changedInspection = { ...entireJob, name: 'Inspection paperwork', amount: 150 }
    const newCharge: ProfileLineItem = {
      ...entireJob,
      id: randomUUID(),
      name: 'Certification',
      amount: 35,
    }
    const nextDefaults = [perPiece, changedInspection, waived, newCharge]
    await expect(
      updateQuoteEstimateProfile(WORKSPACE, quote.id, profile.id, revision.id, nextDefaults),
    ).resolves.toBe('saved')
    const updated = await dataSource.manager.findOneByOrFail(QuoteRevision, { id: revision.id })
    expect(updated.lineItems).toEqual([
      { id: inspectionId, name: 'Inspection paperwork', quantity: 1, unitPrice: 120 },
      { id: profileLineKey(newCharge.id), name: 'Certification', quantity: 1, unitPrice: 35 },
      manual,
    ])
    await expect(
      updateQuoteLineItems(WORKSPACE, quote.id, originalCharges, revision.id, profile.id, 0),
    ).resolves.toBe('profile_changed')
    expect(updated.appliedJobLineItems?.version).toBe(1)
    expect((await estimateProfiles.find(WORKSPACE, profile.id))?.defaultLineItems).toEqual(
      nextDefaults,
    )
    await expect(getPartEstimate(WORKSPACE, part.id)).resolves.toMatchObject({
      defaultLineItems: [perPiece],
    })

    const key = profileLineKey(perPart.id)
    const handPatch = { 'group:setup-charges': { unitPrice: 25 } }
    await savePartEstimate(WORKSPACE, part.id, {
      patches: { [key]: { unitPrice: 9 }, ...handPatch },
    })
    const remaining = nextDefaults.filter((item) => item.id !== perPart.id)
    await expect(
      updateQuoteEstimateProfile(WORKSPACE, quote.id, profile.id, revision.id, remaining),
    ).resolves.toBe('saved')
    expect(await getPartEstimate(WORKSPACE, part.id)).toHaveProperty('patches', handPatch)
    const stale = await savePartEstimate(WORKSPACE, part.id, {
      patches: { [key]: { unitPrice: 9 }, ...handPatch },
    })
    expect(stale).toHaveProperty('patches', handPatch)
    await expect(
      updateQuoteEstimateProfile(WORKSPACE, quote.id, profile.id, revision.id, nextDefaults),
    ).resolves.toBe('saved')
    const reapplied = await getPartEstimate(WORKSPACE, part.id)
    if (typeof reapplied === 'string') {
      throw new Error(reapplied)
    }
    expect(
      resolvePayload(reapplied).estimate.lines.find((line) => line.sourceKey === key)?.unitPrice,
    ).toBe(6)
  })
})
