import { beforeEach, describe, expect, it, vi } from 'vitest'
import { selectionOf, type PaySelection } from '../../src/pay/pay-order'
import {
  DEFAULT_PROFILE_DELIVERIES,
  choosableLines,
  setAssemblyQuantities,
  setQuantities,
  startingOffer,
  type PartOffer,
} from '../../src/quotes/offer'
import { sumMoney } from '../../src/quotes/quote-pricing'
import { buildQuotePresentation } from './quote-presentation'
import { priceRevision, pricedOrder, startCheckout, type PricedRevision } from './payments'
import { partFingerprint } from './plan-hash'
import type { PaidLine } from '../data/entities/quote-payment'
import type { QuoteRevision } from '../data/entities/quote-revision'
import type { PartSummary } from '../../src/api'
import { resolvePayload } from '../../src/estimate/load-estimate'
import { assemblyEstimate } from '../../src/quotes/assembly-estimate'
import { pricedPartOf } from '../../src/quotes/quote-presentation'
import { getPartEstimate } from './part-estimates'
import type * as QuotePaymentModule from '../data/entities/quote-payment'
import type * as PurchaseOrdersModule from './purchase-orders'
import type * as RevisionHoldsModule from './revision-holds'
import type * as StripeModule from './stripe'
import type * as ProfilesModule from './profiles'
import type * as PartPipelineModule from './part-pipeline'

/*
  The one roll-up, read by the documents and by checkout alike (`customerAssemblyOf`): a part alone, ×1; an assembly of a
  bracket ×1 and a bolt ×4, three of it; a washer counted 0 in it; and a spare in an assembly set to
  No quote. Every part is priced from its own estimate, its two setups charged once per part.
*/

const CURRENT = partFingerprint(
  { machiningStock: null, materialId: null, machineProfileId: null, toolCrib: null },
  null,
)
const APPROVED = new Date('2026-09-22T00:00:00Z')

const mocks = vi.hoisted(() => ({
  revision: {} as Record<string, unknown>,
  /** The parts on the revision, when a test reads others than {@link PARTS}. */
  parts: null as Array<unknown> | null,
  /** Estimates whose baseline is gone, for an assembly signed off with no times. */
  untimed: [] as Array<string>,
  /** The holds every baseline keeps, or null for baselines without. */
  holds: null as Array<unknown> | null,
  /** The options saved for a part, by part id; a part with none offers its starting ones. */
  offers: {} as Record<string, unknown>,
  createCheckoutSession: vi.fn(),
  createPayment: vi.fn(),
  /**
   * The workspace's rows each profile store reads, by entity: steel at $5/kg, 7850 kg/m³; and the
   * quote's rates and rush rates, every figure of them other.
   */
  rows: {
    Material: [
      {
        id: 'steel',
        workspaceId: 'workspace',
        name: 'Steel',
        family: 'steel',
        pricePerKg: '5',
        density: '7850',
      },
    ],
    MachineProfile: [
      { id: 'mill', workspaceId: 'workspace', toolChangeSeconds: '5.00' },
      { id: 'still', workspaceId: 'workspace', toolChangeSeconds: '0.00' },
      { id: 'slow', workspaceId: 'workspace', toolChangeSeconds: '900.00' },
      { id: 'theirs', workspaceId: 'another', toolChangeSeconds: '900.00' },
    ],
    EstimateProfile: [
      ['rates', 'workspace', '97.00', '1.11', '33.33'],
      ['rush', 'workspace', '211.00', '17.50', '120.00'],
    ].map(([id, workspaceId, machiningRatePerHour, nre, setupCost]) => ({
      id,
      workspaceId,
      name: id,
      machiningRatePerHour,
      feedOverride: '1.000',
      nre,
      setupCost,
      templateId: null,
    })),
  } as Record<string, Array<{ id: string; workspaceId: string; [field: string]: unknown }>>,
}))

const assembly = (id: string, name: string, quantity: number, noQuote = false) => ({
  id,
  name,
  stage: 'quote',
  completedAt: APPROVED,
  quantity,
  noQuote,
})
const SOLO = assembly('solo', 'solo.step', 2)
const FIXTURE = assembly('fixture', 'Fixture', 3)
const SPARES = assembly('spares', 'Spares', 1, true)

const part = (
  id: string,
  name: string,
  owner: ReturnType<typeof assembly>,
  shapeCount: number,
  countOverride: number | null = null,
) => ({
  id,
  name,
  assemblyId: owner.id,
  assembly: owner,
  revisionId: 'revision',
  shapeCount,
  stockBodiesTaken: 0,
  countOverride,
  materialId: null,
  machineProfileId: null,
  estimateProfileId: null as string | null,
  toolCrib: [],
  material: null,
  length: null,
  width: null,
  height: null,
  machiningStock: null,
  stockProfileId: null,
  stockVersion: 0,
  runFingerprint: null,
  pipeline: 'ready',
  pipelineError: null,
})
const PARTS = [
  part('solo', 'Solo part', SOLO, 1),
  part('bracket', 'Bracket', FIXTURE, 1),
  part('bolt', 'Bolt', FIXTURE, 4),
  part('washer', 'Washer', FIXTURE, 2, 0),
  part('spare', 'Spare', SPARES, 1),
]

const estimate = (partId: string, seconds: number) => ({
  partId,
  baseline: {
    partId,
    planId: 'plan',
    fingerprint: CURRENT,
    setups: [0, 1].map((idx) => ({
      idx,
      actions: [
        {
          actionId: `${partId}-${idx}`,
          idx: 0,
          planCase: 'Roughing',
          toolName: 'mill',
          machiningTime: seconds + idx * 101,
        },
      ],
    })),
  },
  baselineFetchedAt: APPROVED,
  patches: {},
  userLines: [],
})
const ESTIMATES = [
  estimate('solo', 1234),
  estimate('bracket', 2345),
  estimate('bolt', 377),
  estimate('washer', 99),
  estimate('spare', 555),
]

// The profile stores read their rows here, the workspace's alone (`findMany`).
vi.mock('../data/db', () => ({
  getDb: async () => ({
    manager: {},
    getRepository: (entity: { name: string }) => ({
      find: async ({ where }: { where: { workspaceId: string; id: { value: Array<string> } } }) =>
        (mocks.rows[entity.name] ?? []).filter(
          (row) => row.workspaceId === where.workspaceId && where.id.value.includes(row.id),
        ),
    }),
  }),
}))
vi.mock('../data/entities/quote', () => ({
  Quote: {
    findOne: async () => ({
      customerId: 'customer',
      reference: 'Q-7',
      createdAt: APPROVED,
      expiresAt: null,
    }),
  },
}))
vi.mock('../data/entities/quote-revision', () => {
  // Checkout finds its revision by token and by id, with the quote it is on.
  const found = () => ({
    ...mocks.revision,
    quote: {
      id: 'quote',
      workspaceId: 'workspace',
      reference: 'Q-7',
      expiresAt: null,
      workspace: {},
      customer: { companyName: 'Acme', firstName: null, lastName: null, email: null },
    },
  })
  const query = {
    innerJoinAndSelect: () => query,
    where: () => query,
    getOne: async () => found(),
    getOneOrFail: async () => found(),
  }
  return {
    QuoteRevision: { findOne: async () => mocks.revision, createQueryBuilder: () => query },
  }
})
vi.mock('../data/entities/quote-payment', async (importOriginal) => ({
  ...(await importOriginal<typeof QuotePaymentModule>()),
  // No payment on the revision, and no other form open on it.
  QuotePayment: {
    find: async () => [],
    findOne: async () => null,
    create: (row: unknown) => {
      mocks.createPayment(row)
      return { save: async () => row }
    },
  },
}))
vi.mock('./purchase-orders', async (importOriginal) => ({
  ...(await importOriginal<typeof PurchaseOrdersModule>()),
  purchaseOrderFor: async () => null,
}))
vi.mock('./revision-holds', async (importOriginal) => ({
  ...(await importOriginal<typeof RevisionHoldsModule>()),
  isRevisionOrdered: async () => false,
}))
vi.mock('./stripe', async (importOriginal) => ({
  ...(await importOriginal<typeof StripeModule>()),
  paymentsEnabled: () => true,
  installedPayouts: () => null,
  createCheckoutSession: mocks.createCheckoutSession,
}))
vi.mock('../data/entities/customer', () => ({
  Customer: {
    findOne: async () => ({
      id: 'customer',
      companyName: 'Acme',
      firstName: null,
      lastName: null,
      email: null,
      phone: null,
      address: null,
    }),
  },
}))
vi.mock('../data/entities/part', () => ({
  Part: {
    // As the query asks: an assembly set to No quote is not read at all.
    find: async (options: { where: { assembly?: { noQuote?: boolean } } }) =>
      ((mocks.parts ?? PARTS) as typeof PARTS).filter(
        (row) =>
          options.where.assembly?.noQuote === undefined ||
          row.assembly.noQuote === options.where.assembly.noQuote,
      ),
    // The part page's read of one part (`findWorkspacePart`), with its revision.
    createQueryBuilder: () => {
      let partId = ''
      const query = {
        innerJoinAndSelect: () => query,
        innerJoin: () => query,
        where: (_: string, given: { partId: string }) => {
          partId = given.partId
          return query
        },
        andWhere: () => query,
        getOne: async () => {
          const row = ((mocks.parts ?? PARTS) as typeof PARTS).find((each) => each.id === partId)
          return row ? { ...row, revision: mocks.revision } : null
        },
      }
      return query
    },
  },
}))
// The assemblies' shapes with no part: none, every shape here a part.
vi.mock('../data/entities/assembly-shape', () => ({
  AssemblyShape: { find: async () => [] },
}))
vi.mock('../data/entities/part-estimate', () => {
  const stored = (bare: (typeof ESTIMATES)[number]) => {
    const row = { ...bare, offer: mocks.offers[bare.partId] ?? null }
    if (mocks.untimed.includes(row.partId)) {
      return { ...row, baseline: null }
    }
    // Timed from its inputs as they stand: a part a test gives other inputs is still current.
    const part = ((mocks.parts ?? PARTS) as typeof PARTS).find((each) => each.id === row.partId)
    return part
      ? {
          ...row,
          baseline: {
            ...row.baseline,
            fingerprint: partFingerprint(part, null),
            ...(mocks.holds ? { holds: mocks.holds } : {}),
          },
        }
      : row
  }
  return {
    PartEstimate: {
      find: async (options: { where: { partId: { value: Array<string> } } }) =>
        ESTIMATES.filter((row) => options.where.partId.value.includes(row.partId)).map(stored),
      findOne: async (options: { where: { partId: string } }) => {
        const row = ESTIMATES.find((each) => each.partId === options.where.partId)
        return row ? stored(row) : null
      },
    },
  }
})
vi.mock('../data/entities/part-plan-draft', () => ({ PartPlanDraft: { find: async () => [] } }))
vi.mock('./workspace-logo', () => ({
  workspaceWithLogo: async () => ({ currency: 'USD', fromName: 'Shop', fromAddress: null }),
}))
vi.mock('./profiles', async (importOriginal) => ({
  ...(await importOriginal<typeof ProfilesModule>()),
  workspaceCurrency: async () => 'USD',
}))
// Checkout reads its states with a query of its own; here, from the same rows the documents read.
vi.mock('./part-pipeline', async (importOriginal) => {
  const original = await importOriginal<typeof PartPipelineModule>()
  // Every part's state as signed off with times, whatever its estimate now holds.
  const timed = (parts: Parameters<typeof original.standingsFrom>[0]) =>
    new Map(
      parts.map((row) => [
        row.id,
        { baseline: { fingerprint: partFingerprint(row, null), withoutPlan: false } },
      ]),
    )
  return {
    ...original,
    // What the part page says of where a part stands: signed off, as every part here is.
    partStateFor: async () => ({ kind: 'priced', review: 'approved', edited: false }),
    // An estimate whose times went missing after its part was signed off still reads signed off.
    standingsFrom: (...args: Parameters<typeof original.standingsFrom>) =>
      original.standingsFrom(
        args[0],
        mocks.untimed.length > 0 ? timed(args[0]) : args[1],
        args[2],
        args[3],
        args[4],
      ),
    partStatesFor: async (parts: Parameters<typeof original.standingsFrom>[0]) => {
      const { stockBodyParts } = await import('./stock-body-size')
      return new Map(
        [
          ...original.standingsFrom(
            parts,
            timed(parts),
            new Map(),
            new Map(
              parts.map((row) => [row.assemblyId, { stage: 'quote' as const, approved: true }]),
            ),
            await stockBodyParts(parts),
          ),
        ].map(([id, standing]) => [id, standing.state]),
      )
    },
  }
})

const revisionWith = (pricing: { mode: 'single' | 'byQuantity'; quantities: Array<number> }) => {
  mocks.revision = {
    id: 'revision',
    quoteId: 'quote',
    number: 1,
    pricing: { ...pricing, maxDiscountPercent: 30 },
    customerNote: null,
    lockedAt: null,
    leadTime: null,
    estimateProfileId: null,
    lineItems: [{ id: 'freight', name: 'Freight', quantity: 1, unitPrice: 40.5 }],
  }
  return mocks.revision as unknown as QuoteRevision
}

const presentationOf = async () => {
  const built = await buildQuotePresentation('workspace', 'quote', 'revision')
  if (typeof built === 'string') {
    throw new Error(built)
  }
  return built.model
}

const pricedRevision = async (revision: QuoteRevision) => {
  const priced = await priceRevision(revision, 'workspace')
  if (typeof priced === 'string') {
    throw new Error(priced)
  }
  return priced
}

/** The first option of every line: the only one, where a part's options were never saved. */
const firstOptions = (priced: PricedRevision): PaySelection =>
  selectionOf(choosableLines(priced.lines).map((line) => line.options[0]!))

/** The order a selection makes, as checkout prices and keeps it. */
const orderOf = (priced: PricedRevision, selection: PaySelection = firstOptions(priced)) => {
  const order = pricedOrder(priced, selection)
  if (!order) {
    throw new Error('The selection does not choose one option of every line')
  }
  return order
}

/** The starting pick of a part whose options were never saved. */
const STARTING_PICK = { quantityId: 'q1', deliveryId: 'd2' }

describe('the assembly roll-up', () => {
  beforeEach(() => {
    mocks.parts = null
    mocks.untimed = []
    mocks.offers = {}
    revisionWith({ mode: 'single', quantities: [1] })
  })

  it('gives an assembly one line, its parts made beneath it at their pieces', async () => {
    const model = await presentationOf()
    const [solo, fixture] = model.options

    // The part alone ×1 is its own line, in pieces, as a part always was.
    expect(solo).toMatchObject({ id: 'solo', name: 'Solo part', kind: 'part', rows: [] })
    expect(solo!.options).toHaveLength(1)
    expect(solo!.options[0]).toMatchObject({ quantity: 2, parts: [] })

    expect(fixture).toMatchObject({ id: 'fixture', name: 'Fixture', kind: 'assembly', rows: [] })
    const [combined] = fixture!.options
    expect(combined!.quantity).toBe(3)
    expect(combined!.parts.map(({ id, pieces }) => ({ id, pieces }))).toEqual([
      { id: 'bracket', pieces: 3 },
      { id: 'bolt', pieces: 12 },
    ])
    expect(combined!.total).toBe(sumMoney(combined!.parts.map((row) => row.amount)))
    // No price per piece goes to the customer (D-19).
    expect(JSON.stringify(model.options)).not.toContain('priceEach')
    expect(model.grandTotal).toBe(sumMoney([solo!.options[0]!.total, combined!.total, 40.5]))
  })

  it('leaves out a part counted 0 and an assembly set to No quote entirely', async () => {
    const model = await presentationOf()
    const named = JSON.stringify(model)
    expect(named).not.toContain('Washer')
    expect(named).not.toContain('Spare')
    expect(model.incompletePartNames).toBeUndefined()
  })

  it('carries no cost line of any part to the customer', async () => {
    const model = await presentationOf()
    expect(model).not.toHaveProperty('costBreakdown')
    expect(JSON.stringify(model)).not.toMatch(/details|machining|setup/i)
  })

  it('charges at checkout exactly the quote’s total, a line per assembly', async () => {
    const revision = revisionWith({ mode: 'single', quantities: [1] })
    const [model, priced] = await Promise.all([presentationOf(), pricedRevision(revision)])
    // The washer counted 0 and the spares set to No quote are not ordered.
    expect(priced.lines.map((line) => line.id)).toEqual(['solo', 'fixture'])
    const order = orderOf(priced)
    expect(order.total).toBe(model.grandTotal)
    // Each line is its document line's one option, to the cent: the part alone, and the fixture.
    order.lines.forEach((line, at) => {
      const document = model.options[at]!
      const [option] = document.options
      expect(line).toMatchObject({ name: document.name, quantity: option!.quantity })
      expect(line.total).toBe(option!.total)
      // An order kept since quote options carries no price per piece (D-19).
      expect(JSON.stringify(line)).not.toContain('priceEach')
    })
  })

  it('orders a part alone as that part, at its own pieces and figures', async () => {
    const priced = await pricedRevision(revisionWith({ mode: 'single', quantities: [1] }))
    const [solo] = priced.lines
    expect(solo).toMatchObject({ id: 'solo', name: 'Solo part', kind: 'part', rows: [] })
    const [option] = solo!.options
    expect(option).toMatchObject({ quantity: 2, parts: [], picks: { solo: STARTING_PICK } })
    const [line] = orderOf(priced).lines
    expect(line).toMatchObject({ assemblyId: 'solo', name: 'Solo part', quantity: 2 })
    expect(line!.parts).toEqual([
      expect.objectContaining({
        partId: 'solo',
        name: 'Solo part',
        count: 1,
        pieces: 2,
        total: option!.total,
        ...STARTING_PICK,
      }),
    ])
  })

  it('splits an assembly’s charge into its parts, each at its pieces, adding to it exactly', async () => {
    const revision = revisionWith({ mode: 'single', quantities: [1] })
    const [model, priced] = await Promise.all([presentationOf(), pricedRevision(revision)])
    const [, fixture] = orderOf(priced).lines
    expect(fixture!.parts).toEqual(
      model.options[1]!.options[0]!.parts.map((part): unknown =>
        expect.objectContaining({
          partId: part.id,
          name: part.name,
          pieces: part.pieces,
          total: part.amount,
        }),
      ),
    )
    expect(sumMoney(fixture!.parts.map((part) => part.total))).toBe(fixture!.total)
  })

  it('keeps a migrated assembly of its part’s id apart from that part', async () => {
    // As the migration made it: the fixture took its first part's id.
    const migrated = { ...FIXTURE, id: 'bracket' }
    mocks.parts = PARTS.map((row) =>
      row.assembly === FIXTURE ? { ...row, assemblyId: 'bracket', assembly: migrated } : row,
    )
    const revision = revisionWith({ mode: 'single', quantities: [1] })
    const [model, priced] = await Promise.all([presentationOf(), pricedRevision(revision)])
    const [, bracket] = priced.lines
    expect(bracket).toMatchObject({ id: 'bracket', kind: 'assembly', name: 'Fixture' })
    // Its one option is the whole assembly: both parts' picks, priced as its document line.
    expect(Object.keys(bracket!.options[0]!.picks)).toEqual(['bracket', 'bolt'])
    const order = orderOf(priced)
    expect(order.lines[1]!.total).toBe(model.options[1]!.options[0]!.total)
    expect(order.lines[1]!.parts.map((part) => part.partId)).toEqual(['bracket', 'bolt'])
    expect(order.total).toBe(model.grandTotal)
  })

  it('names an assembly signed off with a part that has no times, rather than drop it', async () => {
    mocks.untimed = ['bolt']
    const model = await presentationOf().catch(() => null)
    // Sent, the quote is not ready; as a draft, the fixture is named as left out.
    expect(model).toBeNull()
    const draft = await buildQuotePresentation('workspace', 'quote', 'revision', true)
    if (typeof draft === 'string') {
      throw new Error(draft)
    }
    expect(draft.model.options.map((line) => line.id)).toEqual(['solo'])
    expect(draft.model.incompletePartNames).toEqual(['Fixture'])
    // And checkout prices none of it.
    expect(await priceRevision(mocks.revision as unknown as QuoteRevision, 'workspace')).toBe(
      'not_priced',
    )
  })

  it('prices none of the quote while an assembly on it has no part marked, but one set to No quote', async () => {
    // The solo part unmarked: its assembly has nothing made, and ordering the rest would drop it.
    mocks.parts = PARTS.map((row) => (row.id === 'solo' ? { ...row, unmarked: true } : row))
    expect(await priceRevision(mocks.revision as unknown as QuoteRevision, 'workspace')).toBe(
      'not_priced',
    )
    // The spares, left off the quote, with nothing marked: priced without them.
    mocks.parts = PARTS.map((row) => (row.id === 'spare' ? { ...row, unmarked: true } : row))
    expect(
      typeof (await priceRevision(mocks.revision as unknown as QuoteRevision, 'workspace')),
    ).toBe('object')
  })

  it('opens checkout for a split assembly at the quote’s grand total, its parts kept', async () => {
    // The fixture alone on the quote, ten of it.
    const ten = { ...FIXTURE, quantity: 10 }
    mocks.parts = PARTS.filter((row) => row.assembly === FIXTURE).map((row) => ({
      ...row,
      assembly: ten,
    }))
    mocks.createCheckoutSession.mockResolvedValue({ id: 'cs_1', clientSecret: 'secret' })
    const model = await presentationOf()

    const started = await startCheckout(
      'token',
      { bracket: STARTING_PICK, bolt: STARTING_PICK },
      '',
    )

    const amount = Math.round((model.grandTotal ?? 0) * 100)
    expect(started).toEqual({ clientSecret: 'secret', amount: amount / 100, currency: 'USD' })
    expect(mocks.createCheckoutSession).toHaveBeenCalledWith(
      expect.objectContaining({ amount, description: '10 × Fixture' }),
    )
    const [{ lines }] = mocks.createPayment.mock.calls.at(-1) as [{ lines: Array<PaidLine> }]
    expect(lines).toEqual([
      expect.objectContaining({
        assemblyId: 'fixture',
        name: 'Fixture',
        quantity: 10,
        parts: [
          expect.objectContaining({ partId: 'bracket', name: 'Bracket', count: 1, pieces: 10 }),
          expect.objectContaining({ partId: 'bolt', name: 'Bolt', count: 4, pieces: 40 }),
        ],
      }),
    ])
  })

  /*
    The options saved on each part (`part_estimates.offer`): what checkout prices and what the
    documents list, through the one builder (`customerAssemblyOf`).
  */
  describe('with options saved', () => {
    const profile = DEFAULT_PROFILE_DELIVERIES
    /** A part of the fixture, offered at three or five assemblies. */
    const fixturePart = (count: number): PartOffer =>
      setAssemblyQuantities(
        startingOffer({ assemblyQuantity: 3, count, inAssembly: true, profile }),
        count,
        [3, 5],
        profile,
      )
    /** The picks that order `assemblies` of the fixture: each part's row for that quantity. */
    const fixtureAt = (priced: PricedRevision, assemblies: number): PaySelection =>
      priced.lines[1]!.options.find((option) => option.quantity === assemblies)!.picks

    beforeEach(() => {
      mocks.offers = {
        solo: setQuantities(
          startingOffer({ assemblyQuantity: 2, count: 1, inAssembly: false, profile }),
          [2, 10],
          profile,
        ),
        bracket: fixturePart(1),
        bolt: fixturePart(4),
      }
    })

    it('offers a part alone in pieces and an assembly in assemblies, its parts at their pieces', async () => {
      const priced = await pricedRevision(revisionWith({ mode: 'single', quantities: [1] }))
      expect(priced.lines.map((line) => line.options.map((option) => option.quantity))).toEqual([
        [2, 10],
        [3, 5],
      ])
      const atFive = priced.lines[1]!.options[1]!
      expect(atFive.parts.map(({ partId, pieces }) => [partId, pieces])).toEqual([
        ['bracket', 5],
        ['bolt', 20],
      ])
      expect(sumMoney(atFive.parts.map((share) => share.amount))).toBe(atFive.total)
    })

    it('lists in the documents every option checkout offers, at its total, with no grand total', async () => {
      const revision = revisionWith({ mode: 'single', quantities: [1] })
      const [model, priced] = await Promise.all([presentationOf(), pricedRevision(revision)])
      expect(
        model.options.map((line) => line.options.map(({ quantity, total }) => [quantity, total])),
      ).toEqual(
        priced.lines.map((line) => line.options.map(({ quantity, total }) => [quantity, total])),
      )
      expect(model.grandTotal).toBeNull()
    })

    it('charges the option chosen on each line, mixed across lines, plus the charges', async () => {
      const priced = await pricedRevision(revisionWith({ mode: 'single', quantities: [1] }))
      const [solo, fixture] = priced.lines
      const selection = { ...solo!.options[1]!.picks, ...fixtureAt(priced, 3) }

      const order = orderOf(priced, selection)

      expect(order.lines.map((line) => [line.name, line.quantity, line.total])).toEqual([
        ['Solo part', 10, solo!.options[1]!.total],
        ['Fixture', 3, fixture!.options[0]!.total],
      ])
      expect(order.total).toBe(
        sumMoney([solo!.options[1]!.total, fixture!.options[0]!.total, 40.5]),
      )
    })

    it('takes one option for the whole of an assembly, never one a part', async () => {
      const priced = await pricedRevision(revisionWith({ mode: 'single', quantities: [1] }))
      const solo = priced.lines[0]!.options[0]!.picks
      const three = fixtureAt(priced, 3)
      const five = fixtureAt(priced, 5)

      // The bracket at three assemblies and the bolt at five choose nothing.
      expect(pricedOrder(priced, { ...solo, bracket: three.bracket!, bolt: five.bolt! })).toBeNull()
      const [, fixture] = orderOf(priced, { ...solo, ...five }).lines
      expect(fixture!.parts.map((part) => part.pieces)).toEqual([5, 20])
    })
  })
})

describe('a part cut from another body of its file', () => {
  /**
   * The bracket cut from a body of the washer's shape (shape 2), in steel: the washer, counted 0,
   * not made, measured as given (mm) or not yet. The bracket's own box is a 100 mm cube.
   */
  const cutFromWasher = (washerSize: [string, string, string] | null) =>
    PARTS.map((row) =>
      row.id === 'bracket'
        ? {
            ...row,
            materialId: 'steel',
            machiningStock: { mode: 'body' as const, bodyIndex: 6, shapeIndex: 2 },
            length: '100',
            width: '100',
            height: '100',
          }
        : row.id === 'washer'
          ? {
              ...row,
              shapeIndex: 2,
              length: washerSize?.[0] ?? null,
              width: washerSize?.[1] ?? null,
              height: washerSize?.[2] ?? null,
            }
          : row,
    )
  const bracketTotal = async () =>
    (await presentationOf()).options
      .find((line) => line.id === 'fixture')!
      .options[0]!.parts.find((row) => row.id === 'bracket')!.amount

  beforeEach(() => {
    mocks.untimed = []
    mocks.offers = {}
    revisionWith({ mode: 'single', quantities: [1] })
  })

  it('prices its material from the size of its stock body’s shape’s part, as a box', async () => {
    mocks.parts = cutFromWasher(['10', '20', '30'])
    const priced = await bracketTotal()
    // A bracket of no material at all: its machining alone.
    mocks.parts = PARTS
    const machining = await bracketTotal()
    // 10 x 20 x 30 mm of steel is 0.0471 kg; three pieces at $5/kg, $0.7065 — not the 100 mm cube
    // the bracket measures, which would be $117.75.
    expect(priced - machining).toBeCloseTo(0.7065, 2)
  })

  it('is not priced until that part is measured: named as left out, and refused at checkout', async () => {
    mocks.parts = cutFromWasher(null)
    // Sent, the quote is not ready; as a draft, the fixture is named as left out, as one untimed is.
    expect(await buildQuotePresentation('workspace', 'quote', 'revision')).toBe('not_ready')
    const draft = await buildQuotePresentation('workspace', 'quote', 'revision', true)
    if (typeof draft === 'string') {
      throw new Error(draft)
    }
    expect(draft.model.options.map((line) => line.id)).toEqual(['solo'])
    expect(draft.model.incompletePartNames).toEqual(['Fixture'])
    expect(await priceRevision(mocks.revision as unknown as QuoteRevision, 'workspace')).toBe(
      'not_priced',
    )
    // Once the size lands, both price it.
    mocks.parts = cutFromWasher(['10', '20', '30'])
    expect((await presentationOf()).incompletePartNames).toBeUndefined()
    expect(
      typeof (await priceRevision(mocks.revision as unknown as QuoteRevision, 'workspace')),
    ).toBe('object')
  })

  it('charges at checkout exactly the document’s total', async () => {
    mocks.parts = cutFromWasher(['10', '20', '30'])
    const revision = revisionWith({ mode: 'single', quantities: [1] })
    const [model, priced] = await Promise.all([presentationOf(), pricedRevision(revision)])
    const order = orderOf(priced)
    expect(order.total).toBe(model.grandTotal)
    const fixture = order.lines.find((line) => line.assemblyId === 'fixture')!
    expect(fixture.total).toBe(model.options[1]!.options[0]!.total)
  })
})

describe('setups on machines of their own', () => {
  const holdsOn = (...machines: Array<string | null>) =>
    machines.map((machineProfileId, idx) => ({
      key: `s${idx}`,
      name: `Setup ${idx + 1}`,
      setupIdxs: [idx],
      ...(machineProfileId ? { machineProfileId } : {}),
    }))
  /** The solo part's price on its page, on the documents and at checkout: one figure. */
  const priceOn = async (holds: Array<unknown> | null) => {
    mocks.holds = holds
    const revision = revisionWith({ mode: 'single', quantities: [1] })
    const payload = await getPartEstimate('workspace', 'solo')
    if (typeof payload === 'string') {
      throw new Error(payload)
    }
    const page = resolvePayload(payload).estimate.totals.extended
    const document = (await presentationOf()).options.find((line) => line.id === 'solo')
    const checkout = (await pricedRevision(revision)).lines.find((line) => line.id === 'solo')
    expect(document!.options[0]!.total).toBe(page)
    expect(checkout!.options[0]!.total).toBe(page)
    return page
  }

  beforeEach(() => {
    mocks.untimed = []
    mocks.offers = {}
    mocks.parts = PARTS.map((row) => ({ ...row, machineProfileId: 'mill' }))
    return () => {
      mocks.holds = null
      mocks.parts = null
    }
  })

  it('prices each setup’s tool changes at its own machine, the same on the page, documents and checkout', async () => {
    const onPartMachine = await priceOn(holdsOn('mill', 'mill'))
    expect(await priceOn(holdsOn('mill', 'slow'))).toBeGreaterThan(onPartMachine)
    expect(await priceOn(holdsOn('still', 'still'))).toBeLessThan(onPartMachine)
  })

  it('prices at the part’s machine where a hold names none, or one not the workspace’s', async () => {
    const onPartMachine = await priceOn(holdsOn('mill', 'mill'))
    expect(await priceOn(holdsOn(null, null))).toBe(onPartMachine)
    expect(await priceOn(null)).toBe(onPartMachine)
    expect(await priceOn(holdsOn('theirs', 'gone'))).toBe(onPartMachine)
  })
})

describe('a part at an estimate profile of its own', () => {
  /** The quote at `quoteProfile`, each part at its own where `own` names one. */
  const profiled = (quoteProfile: string, own: Record<string, string> = {}) => {
    mocks.revision.estimateProfileId = quoteProfile
    const parts = PARTS.map((row) => ({ ...row, estimateProfileId: own[row.id] ?? null }))
    mocks.parts = parts
    return parts
  }
  const fixtureTotals = async () =>
    Object.fromEntries(
      (await presentationOf()).options
        .find((line) => line.id === 'fixture')!
        .options[0]!.parts.map((row) => [row.id, row.amount]),
    )

  beforeEach(() => {
    mocks.untimed = []
    mocks.offers = {}
    revisionWith({ mode: 'single', quantities: [1] })
  })

  it('prices it at that profile’s rate, setup and base cost, the assembly’s other parts at the quote’s', async () => {
    profiled('rates')
    const atRates = await fixtureTotals()
    profiled('rush')
    const atRush = await fixtureTotals()
    profiled('rates', { bracket: 'rush' })
    const mixed = await fixtureTotals()
    expect(atRush.bracket).toBeGreaterThan(atRates.bracket!)
    // Its setups charged once at its own setup cost, as quote-scoped lines, in the roll-up.
    expect(mixed).toEqual({ bracket: atRush.bracket, bolt: atRates.bolt })
    const fixture = (await presentationOf()).options.find((line) => line.id === 'fixture')!
    expect(fixture.options[0]!.total).toBe(sumMoney([atRush.bracket!, atRates.bolt!]))
  })

  it('is not a plan input: choosing one leaves the part’s times current, replanning nothing', () => {
    const [bracket] = profiled('rates', { bracket: 'rush' }).filter((row) => row.id === 'bracket')
    expect(partFingerprint(bracket!, null)).toBe(CURRENT)
  })

  it('rolls an assembly of parts at two profiles up the same at every quantity offered', async () => {
    const profile = DEFAULT_PROFILE_DELIVERIES
    const offered = (count: number): PartOffer =>
      setAssemblyQuantities(
        startingOffer({ assemblyQuantity: 3, count, inAssembly: true, profile }),
        count,
        [3, 5],
        profile,
      )
    mocks.offers = { bracket: offered(1), bolt: offered(4) }
    const optionsAt = async (quoteProfile: string, own: Record<string, string> = {}) => {
      profiled(quoteProfile, own)
      return (await presentationOf()).options
        .find((line) => line.id === 'fixture')!
        .options.map((option) =>
          Object.fromEntries(option.parts.map((part) => [part.name, part.amount])),
        )
    }
    const atRates = await optionsAt('rates')
    const atRush = await optionsAt('rush')
    const mixed = await optionsAt('rates', { bracket: 'rush' })
    expect(atRates).toHaveLength(2)
    expect(mixed).toEqual(
      atRates.map((row, at) => ({ Bracket: atRush[at]!.Bracket, Bolt: row.Bolt })),
    )
  })

  it('gives the part page, the documents, checkout and the payment recorded one total', async () => {
    // The fixture alone on the quote, ten of it, its bracket at rush rates.
    const ten = { ...FIXTURE, quantity: 10 }
    const parts = profiled('rates', { bracket: 'rush' })
      .filter((row) => row.assembly === FIXTURE)
      .map((row) => ({ ...row, assembly: ten }))
    mocks.parts = parts
    const model = await presentationOf()
    const [fixture] = model.options[0]!.options
    const priced = await pricedRevision(mocks.revision as unknown as QuoteRevision)
    const order = orderOf(priced)
    const chosen = order.lines
    expect(chosen[0]!.total).toBe(fixture!.total)
    expect(order.total).toBe(model.grandTotal)

    // Each part's page, and the browser's roll-up of them the Estimate page, documents and CSV read.
    const summaries = parts.map(
      (row) =>
        ({
          ...row,
          assemblyQuantity: 10,
          count: row.countOverride ?? row.shapeCount,
        }) as unknown as PartSummary,
    )
    const pages = new Map<string, ReturnType<typeof pricedPartOf>>()
    for (const summary of summaries) {
      const payload = await getPartEstimate('workspace', summary.id)
      if (typeof payload === 'string') {
        throw new Error(payload)
      }
      pages.set(summary.id, pricedPartOf(summary, resolvePayload(payload)))
    }
    expect(pages.get('bracket')).toMatchObject({ total: fixture!.parts[0]!.amount })
    expect(assemblyEstimate(summaries, pages).price?.total).toBe(fixture!.total)

    mocks.createCheckoutSession.mockResolvedValue({ id: 'cs_1', clientSecret: 'secret' })
    await startCheckout('token', { bracket: STARTING_PICK, bolt: STARTING_PICK }, '')
    const [{ lines }] = mocks.createPayment.mock.calls.at(-1) as [{ lines: Array<PaidLine> }]
    expect(lines).toEqual([
      expect.objectContaining({ assemblyId: 'fixture', total: chosen[0]!.total }),
    ])
  })
})
