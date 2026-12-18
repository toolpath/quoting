import { Hono } from 'hono'
import type { FindOperator } from 'typeorm'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  addDelivery,
  DEFAULT_PROFILE_DELIVERIES,
  edited,
  removeDelivery,
  startingOffer,
  type PartOffer,
  type ProfileDeliveries,
} from '../../src/quotes/offer'
import { registerOffers } from './offers'

/*
  The two offer writes against rows held in memory: a bracket ×1, a bolt ×4 and a washer counted 0
  in one assembly, three of it, quoted at the workspace's Rates; a second profile of the
  workspace's, Night shift; and a part of another workspace's. What is stored is read back from the
  rows, never the mock.
*/

const WORKSPACE = '00000000-0000-4000-8000-000000000001'
const ASSEMBLY = '00000000-0000-4000-8000-0000000000a1'
const OTHER_ASSEMBLY = '00000000-0000-4000-8000-0000000000a2'
const REVISION = '00000000-0000-4000-8000-0000000000b1'
const BRACKET = '00000000-0000-4000-8000-0000000000c1'
const BOLT = '00000000-0000-4000-8000-0000000000c2'
const WASHER = '00000000-0000-4000-8000-0000000000c3'
const THEIRS = '00000000-0000-4000-8000-0000000000c9'
const RATES = '00000000-0000-4000-8000-0000000000d1'
const NIGHT = '00000000-0000-4000-8000-0000000000d2'

const WEEKEND = {
  id: 'w1',
  name: 'Weekend',
  businessDays: 2,
  markupPercent: 90,
  onNewQuotes: false,
}
const NIGHT_DELIVERIES: ProfileDeliveries = { useDefaults: true, options: [WEEKEND] }
const SATURDAY = {
  id: 's1',
  name: 'Saturday',
  businessDays: 1,
  markupPercent: 60,
  onNewQuotes: false,
}
const RATES_DELIVERIES: ProfileDeliveries = {
  useDefaults: true,
  options: [...DEFAULT_PROFILE_DELIVERIES.options, SATURDAY],
}

interface Rows {
  revisionState: 'open' | 'locked' | 'ordered'
  assemblies: Array<{
    id: string
    revisionId: string
    quantity: number
    deliveryMode: string | null
  }>
  parts: Array<Record<string, unknown> & { id: string; assemblyId: string }>
  offers: Map<string, PartOffer | null>
  profiles: Array<{ id: string; workspaceId: string; deliveries: ProfileDeliveries }>
}

const mocks = vi.hoisted(() => ({
  authorize: vi.fn(),
  rows: {} as Rows,
  upsert: vi.fn(),
  update: vi.fn(),
}))

const part = (id: string, fields: Record<string, unknown> = {}) => ({
  id,
  assemblyId: ASSEMBLY,
  revisionId: REVISION,
  estimateProfileId: null,
  shapeCount: 1,
  stockBodiesTaken: 0,
  countOverride: null,
  unmarked: false,
  ...fields,
})

const freshRows = (): Rows => ({
  revisionState: 'open',
  assemblies: [
    { id: ASSEMBLY, revisionId: REVISION, quantity: 3, deliveryMode: null },
    { id: OTHER_ASSEMBLY, revisionId: REVISION, quantity: 1, deliveryMode: null },
  ],
  parts: [
    part(BRACKET),
    part(BOLT, { shapeCount: 4 }),
    part(WASHER, { countOverride: 0 }),
    part(THEIRS, { assemblyId: OTHER_ASSEMBLY }),
  ],
  offers: new Map(),
  profiles: [
    { id: RATES, workspaceId: WORKSPACE, deliveries: RATES_DELIVERIES },
    { id: NIGHT, workspaceId: WORKSPACE, deliveries: NIGHT_DELIVERIES },
  ],
})

const among = (operator: unknown): Array<string> =>
  (operator as FindOperator<string>).value as never

/** A transaction manager over {@link Rows}: it finds by the `where` it is given and keeps writes. */
const manager = {
  find: async (entity: { name: string }, { where }: { where: Record<string, unknown> }) => {
    const { rows } = mocks
    switch (entity.name) {
      case 'Part':
        return rows.parts.filter((row) => row.assemblyId === where.assemblyId)
      case 'PartEstimate':
        return among(where.partId)
          .filter((partId) => rows.offers.has(partId))
          .map((partId) => ({ partId, offer: rows.offers.get(partId) }))
      case 'EstimateProfile':
        return rows.profiles.filter(
          (row) => among(where.id).includes(row.id) && row.workspaceId === where.workspaceId,
        )
      default:
        return []
    }
  },
  findOne: async (entity: { name: string }, { where }: { where: { id: string } }) =>
    entity.name === 'Assembly'
      ? (mocks.rows.assemblies.find((row) => row.id === where.id) ?? null)
      : { id: where.id, estimateProfileId: RATES },
  upsert: async (_entity: unknown, written: Array<{ partId: string; offer: PartOffer }>) => {
    mocks.upsert(written)
    for (const { partId, offer } of written) {
      mocks.rows.offers.set(partId, offer)
    }
  },
  update: async (_entity: unknown, where: { id: string }, fields: { deliveryMode: string }) => {
    mocks.update(where, fields)
    Object.assign(mocks.rows.assemblies.find((row) => row.id === where.id) ?? {}, fields)
  },
}

vi.mock('../lib/authorize', () => ({ workspaceForRequest: mocks.authorize }))
vi.mock('../data/db', () => ({
  getDb: async () => ({ transaction: (work: (m: typeof manager) => unknown) => work(manager) }),
}))
vi.mock('../lib/revision-holds', () => ({ holdRevision: async () => mocks.rows.revisionState }))
// The workspace's own rows only: THEIRS is another workspace's part, its assembly another
// workspace's too.
vi.mock('../lib/workspace-records', () => ({
  findWorkspacePart: async (_workspaceId: string, partId: string) =>
    mocks.rows.parts.find((row) => row.id === partId && row.id !== THEIRS) ?? null,
  findWorkspaceAssembly: async (_workspaceId: string, assemblyId: string) =>
    mocks.rows.assemblies.find((row) => row.id === assemblyId && row.id !== OTHER_ASSEMBLY) ?? null,
}))

const put = async (path: string, input: unknown) => {
  const app = new Hono()
  registerOffers(app)
  const response = await app.request(path, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(input),
  })
  return { status: response.status, body: (await response.json()) as Record<string, unknown> }
}

const putPart = (partId: string, offer: unknown, basedOn: number | null = null) =>
  put(`/api/parts/${partId}/offer`, { offer, basedOn })

const STARTING = { assemblyQuantity: 3, inAssembly: true, profile: RATES_DELIVERIES }
const bracketStart = startingOffer({ ...STARTING, count: 1 })
const boltStart = startingOffer({ ...STARTING, count: 4 })

// A profile's Standard, Rush and Expedite keep the built-in sources; any other name is its own id.
const RUSH = { source: 'rush', name: 'Rush', businessDays: 10, markupPercent: 25 }
const SATURDAY_CHOICE = { source: 's1', name: 'Saturday', businessDays: 1, markupPercent: 60 }
const withSaturday = (offer: PartOffer) =>
  edited(offer, (current) => addDelivery(current, SATURDAY_CHOICE))
const withRush = (offer: PartOffer) => edited(offer, (current) => addDelivery(current, RUSH))
const withWeekend = (offer: PartOffer) =>
  edited(offer, (current) =>
    addDelivery(current, { source: 'w1', name: 'Weekend', businessDays: 2, markupPercent: 90 }),
  )

beforeEach(() => {
  vi.resetAllMocks()
  mocks.rows = freshRows()
  mocks.authorize.mockResolvedValue({ workspace: { id: WORKSPACE }, apiKey: 'tp_key' })
})

describe('PUT /api/parts/:id/offer', () => {
  it('stores a part’s first offer at revision 1 and answers it whole', async () => {
    const saved = await putPart(BRACKET, withRush(bracketStart))
    expect(saved).toEqual({
      status: 200,
      body: {
        offer: {
          version: 1,
          revision: 1,
          nextId: 4,
          quantities: [{ id: 'q1', quantity: 3, discountPercent: 0, assemblyQuantity: 3 }],
          deliveries: [
            { id: 'd2', source: 'standard', name: 'Standard' },
            { id: 'd3', source: 'rush', name: 'Rush' },
          ],
          options: [
            { quantityId: 'q1', deliveryId: 'd2', businessDays: 15, markupPercent: 0 },
            { quantityId: 'q1', deliveryId: 'd3', businessDays: 10, markupPercent: 25 },
          ],
        },
      },
    })
    expect(mocks.rows.offers.get(BRACKET)).toEqual(saved.body.offer)
  })

  it('bumps the revision on each save, and refuses one edited from an older revision', async () => {
    const first = (await putPart(BRACKET, withRush(bracketStart))).body.offer as PartOffer
    const second = await putPart(
      BRACKET,
      edited(first, (offer) => removeDelivery(offer, 'd3')),
      1,
    )
    expect(second.status).toBe(200)
    expect(second.body.offer).toMatchObject({ revision: 2, nextId: 4 })

    const stale = await putPart(BRACKET, first, 1)
    expect(stale).toMatchObject({ status: 409, body: { error: 'offer_changed' } })
    expect(await putPart(BRACKET, bracketStart, null)).toMatchObject({ status: 409 })
    expect(mocks.rows.offers.get(BRACKET)).toEqual(second.body.offer)
  })

  it('refuses a locked or ordered revision, writing nothing', async () => {
    for (const state of ['locked', 'ordered'] as const) {
      mocks.rows.revisionState = state
      expect(await putPart(BRACKET, bracketStart)).toMatchObject({
        status: 409,
        body: { error: 'revision_locked' },
      })
    }
    expect(mocks.upsert).not.toHaveBeenCalled()
  })

  it('answers a part of another workspace as one that does not exist', async () => {
    expect(await putPart(THEIRS, bracketStart)).toMatchObject({
      status: 404,
      body: { error: 'not_found' },
    })
    expect(mocks.upsert).not.toHaveBeenCalled()
  })

  it('refuses a part counted 0: it is not made, so it offers nothing', async () => {
    expect(await putPart(WASHER, bracketStart)).toMatchObject({
      status: 409,
      body: { error: 'not_made' },
    })
    expect(mocks.upsert).not.toHaveBeenCalled()
  })

  it('refuses an offer out of range, and one that hands out an id the part retired', async () => {
    const tooMany = { ...bracketStart, quantities: [] }
    expect(await putPart(BRACKET, tooMany)).toMatchObject({
      status: 400,
      body: { error: 'invalid_offer' },
    })
    expect((await put(`/api/parts/${BRACKET}/offer`, [])).status).toBe(400)

    const first = (await putPart(BRACKET, withRush(bracketStart))).body.offer as PartOffer
    const withoutRush = (
      await putPart(
        BRACKET,
        edited(first, (offer) => removeDelivery(offer, 'd3')),
        1,
      )
    ).body.offer as PartOffer
    // d3 was Rush. Given out again, a customer's stale pick of it would name another option.
    const reused = addDelivery(withoutRush, { ...RUSH, name: 'Overnight' }, 'd3')
    expect(await putPart(BRACKET, reused, 2)).toMatchObject({
      status: 400,
      body: { error: 'invalid_offer' },
    })
    expect(mocks.rows.offers.get(BRACKET)).toEqual(withoutRush)
  })

  it('refuses a delivery added from a profile the part is not quoted at', async () => {
    expect(await putPart(BRACKET, withWeekend(bracketStart))).toMatchObject({
      status: 400,
      body: { error: 'invalid_offer' },
    })
    expect(mocks.upsert).not.toHaveBeenCalled()
  })

  it('reads a part’s own profile over its revision’s', async () => {
    mocks.rows.parts[0]!.estimateProfileId = NIGHT
    const start = startingOffer({ ...STARTING, count: 1, profile: NIGHT_DELIVERIES })
    expect((await putPart(BRACKET, withWeekend(start))).status).toBe(200)
    // Rates' Saturday is not its profile's to add.
    const stored = mocks.rows.offers.get(BRACKET) as PartOffer
    expect(await putPart(BRACKET, withSaturday(stored), 1)).toMatchObject({ status: 400 })
  })

  it('keeps a saved delivery its profile no longer has, and still refuses a new one from it', async () => {
    const first = (await putPart(BRACKET, withSaturday(bracketStart))).body.offer as PartOffer
    // Rates drops Saturday: the part keeps the delivery it was offered with.
    mocks.rows.profiles[0]!.deliveries = DEFAULT_PROFILE_DELIVERIES
    const kept = await putPart(
      BRACKET,
      edited(first, (offer) => ({
        ...offer,
        quantities: offer.quantities.map((row) => ({ ...row, discountPercent: 5 })),
      })),
      1,
    )
    expect(kept.status).toBe(200)
    const stored = kept.body.offer as PartOffer
    expect(stored.deliveries.map((delivery) => delivery.source)).toEqual(['standard', 's1'])
    const again = addDelivery(stored, SATURDAY_CHOICE)
    expect(await putPart(BRACKET, again, 2)).toMatchObject({
      status: 400,
      body: { error: 'invalid_offer' },
    })
  })
})

describe('PUT /api/assemblies/:id/offers', () => {
  const putAssembly = (input: unknown, assemblyId = ASSEMBLY) =>
    put(`/api/assemblies/${assemblyId}/offers`, input)
  const write = (offer: unknown, basedOn: number | null = null) => ({ offer, basedOn })

  it('stores every part’s offer and the delivery mode, and answers them whole', async () => {
    const saved = await putAssembly({
      deliveryMode: 'parts',
      offers: { [BRACKET]: write(withRush(bracketStart)), [BOLT]: write(boltStart) },
    })
    expect(saved).toEqual({
      status: 200,
      body: {
        deliveryMode: 'parts',
        offers: {
          [BRACKET]: { ...withRush(bracketStart), revision: 1 },
          [BOLT]: {
            version: 1,
            revision: 1,
            nextId: 3,
            quantities: [{ id: 'q1', quantity: 12, discountPercent: 0, assemblyQuantity: 3 }],
            deliveries: [{ id: 'd2', source: 'standard', name: 'Standard' }],
            options: [{ quantityId: 'q1', deliveryId: 'd2', businessDays: 15, markupPercent: 0 }],
          },
        },
      },
    })
    // One statement for the offers, one for the mode.
    expect(mocks.upsert).toHaveBeenCalledOnce()
    expect(mocks.update).toHaveBeenCalledExactlyOnceWith(
      { id: ASSEMBLY },
      { deliveryMode: 'parts' },
    )
  })

  it('keeps the mode it has when none is sent, and saves a mode alone', async () => {
    expect(await putAssembly({ deliveryMode: 'parts', offers: {} })).toEqual({
      status: 200,
      body: { deliveryMode: 'parts', offers: {} },
    })
    const saved = await putAssembly({ offers: { [BOLT]: write(boltStart) } })
    expect(saved.body.deliveryMode).toBe('parts')
    expect(mocks.update).toHaveBeenCalledOnce()
  })

  it('saves all of it or none: one part refused leaves every part and the mode as they were', async () => {
    const refusals: Array<[Record<string, unknown>, number, string]> = [
      [
        { [BRACKET]: write(withRush(bracketStart)), [BOLT]: write(boltStart, 7) },
        409,
        'offer_changed',
      ],
      [{ [BRACKET]: write(withRush(bracketStart)), [BOLT]: write({}) }, 400, 'invalid_offer'],
      [{ [BRACKET]: write(bracketStart), [WASHER]: write(bracketStart) }, 409, 'not_made'],
      // A part of another assembly is no part of this one.
      [{ [BRACKET]: write(bracketStart), [THEIRS]: write(bracketStart) }, 404, 'not_found'],
    ]
    for (const [offers, status, error] of refusals) {
      expect(await putAssembly({ deliveryMode: 'parts', offers })).toMatchObject({
        status,
        body: { error },
      })
    }
    expect(mocks.upsert).not.toHaveBeenCalled()
    expect(mocks.update).not.toHaveBeenCalled()
    expect(mocks.rows.offers.size).toBe(0)
    expect(mocks.rows.assemblies[0]!.deliveryMode).toBeNull()
  })

  it('refuses a body that is not offers by part id, and a mode that is neither', async () => {
    expect(await putAssembly({ offers: { 'not-an-id': write(bracketStart) } })).toMatchObject({
      status: 400,
      body: { error: 'invalid_offer' },
    })
    expect(await putAssembly({})).toMatchObject({ status: 400, body: { error: 'invalid_offer' } })
    expect(await putAssembly({ deliveryMode: 'order', offers: {} })).toMatchObject({
      status: 400,
      body: { error: 'invalid_delivery_mode' },
    })
  })

  it('refuses a locked revision and an assembly of another workspace', async () => {
    expect(await putAssembly({ offers: {} }, OTHER_ASSEMBLY)).toMatchObject({
      status: 404,
      body: { error: 'not_found' },
    })
    mocks.rows.revisionState = 'locked'
    expect(await putAssembly({ offers: { [BOLT]: write(boltStart) } })).toMatchObject({
      status: 409,
      body: { error: 'revision_locked' },
    })
  })
})
