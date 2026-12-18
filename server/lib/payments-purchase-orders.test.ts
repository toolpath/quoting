import { IsNull } from 'typeorm'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Part } from '../data/entities/part'
import { AssemblyShape } from '../data/entities/assembly-shape'
import { Quote } from '../data/entities/quote'
import { PartEstimate } from '../data/entities/part-estimate'
import { QuotePayment } from '../data/entities/quote-payment'
import { QuotePurchaseOrder } from '../data/entities/quote-purchase-order'
import { QuoteRevision } from '../data/entities/quote-revision'
import {
  confirmPurchaseOrder,
  payableQuote,
  purchaseOrderRefusal,
  recordPaidSession,
  uploadPurchaseOrder,
} from './payments'
import { log } from '../log'
import { fakePayouts } from './payouts-test-support'
import type * as StripeModule from './stripe'
import type * as Quoting from '@toolpath/quoting'
import type * as ProfileSettings from '../../src/estimate/profile-settings'

const mocks = vi.hoisted(() => ({
  getDb: vi.fn(),
  /** How the app takes money: `off`, `direct`, or `connect` (payouts, business not set up yet). */
  paymentsMode: vi.fn(),
  purchaseOrderFor: vi.fn(),
  keepPurchaseOrderFile: vi.fn(),
  insertPurchaseOrder: vi.fn(),
  discardPurchaseOrderFile: vi.fn(),
  notifyBusinessOfPurchaseOrder: vi.fn(),
  findWorkspacePurchaseOrder: vi.fn(),
  holdRevision: vi.fn(),
  isRevisionOrdered: vi.fn(),
  retrieveCheckoutSession: vi.fn(),
  refundCheckoutSession: vi.fn(),
  /** What priced the revision read through: the connection each pricing read was given. */
  readWith: vi.fn(),
  manager: {
    findOne: vi.fn(),
    findOneByOrFail: vi.fn(),
    findOneOrFail: vi.fn(),
    find: vi.fn(),
    save: vi.fn(),
    update: vi.fn(),
    exists: vi.fn(),
  },
}))

vi.mock('../data/db', () => ({ getDb: mocks.getDb }))
vi.mock('./stripe', async (importOriginal) => ({
  ...(await importOriginal<typeof StripeModule>()),
  paymentsEnabled: () => mocks.paymentsMode() !== 'off',
  // Hosted: the business has not finished setting up with Stripe.
  installedPayouts: () =>
    mocks.paymentsMode() === 'connect'
      ? fakePayouts({ canCharge: async () => false, refreshCanCharge: async () => false })
      : null,
  retrieveCheckoutSession: mocks.retrieveCheckoutSession,
  refundCheckoutSession: mocks.refundCheckoutSession,
}))
vi.mock('./purchase-orders', () => ({
  purchaseOrderFor: mocks.purchaseOrderFor,
  keepPurchaseOrderFile: mocks.keepPurchaseOrderFile,
  insertPurchaseOrder: mocks.insertPurchaseOrder,
  discardPurchaseOrderFile: mocks.discardPurchaseOrderFile,
  findWorkspacePurchaseOrder: mocks.findWorkspacePurchaseOrder,
  purchaseOrderSummary: (order: QuotePurchaseOrder) => ({
    filename: order.filename,
    confirmedAt: order.confirmedAt?.toISOString() ?? null,
  }),
}))
vi.mock('./quote-writes', () => ({ completeParts: vi.fn() }))
vi.mock('./revision-holds', () => ({
  holdRevision: mocks.holdRevision,
  isRevisionOrdered: mocks.isRevisionOrdered,
}))
vi.mock('./payment-notifications', () => ({ notifyBusinessOfPayment: vi.fn() }))
// The page's template and price details, for reading the page itself.
vi.mock('./templates', () => ({ templateForRevision: async () => ({ costCategories: [] }) }))
vi.mock('../../src/quote-templates/model', () => ({ templateUsesToken: () => false }))
vi.mock('./purchase-order-notifications', () => ({
  notifyBusinessOfPurchaseOrder: mocks.notifyBusinessOfPurchaseOrder,
}))
// A priced revision, without the estimate: signed-off parts at $5 a piece, machining only.
vi.mock('./profiles', () => ({
  workspaceCurrency: async (_workspace: string, manager?: unknown) => {
    mocks.readWith('workspaceCurrency', manager)
    return 'USD'
  },
  partsPricing: async (...args: Array<unknown>) => {
    mocks.readWith('partsPricing', args[5])
    return new Map([['part-1', {}]])
  },
}))
vi.mock('./part-pipeline', () => ({
  partStatesFor: async (_parts: unknown, manager?: unknown) => {
    mocks.readWith('partStatesFor', manager)
    return new Map([['part-1', { kind: 'signed-off' }]])
  },
}))
vi.mock('./part-estimates', () => ({ sizeOf: () => null }))
vi.mock('@toolpath/quoting', async (importOriginal) => ({
  ...(await importOriginal<typeof Quoting>()),
  isSignedOff: () => true,
}))
vi.mock('../../src/estimate/profile-settings', async (importOriginal) => ({
  ...(await importOriginal<typeof ProfileSettings>()),
  settingsFromProfiles: () => ({}),
}))
vi.mock('../../src/quotes/quote-lines', () => {
  const none = { each: 0, run: 0 }
  return {
    optionCostsFor: () => ({
      material: none,
      machining: { each: 5, run: 0 },
      setup: none,
      other: none,
      nre: 0,
      machiningSecondsEach: 0,
    }),
  }
})

const TOKEN = 'a'.repeat(32)
const FILE = { filename: 'PO-1042.pdf', bytes: new TextEncoder().encode('%PDF-1.7 an order') }
/** The option the one part starts with, its options never saved: its ten pieces, no lead time. */
const PICK = { quantityId: 'q1', deliveryId: 'd2' }
const SELECTION = { 'part-1': PICK }
/** Shops may take a card, a purchase order, or both (`payBy`). */
const CARD_ONLY = { card: true, purchaseOrder: false }
const PURCHASE_ORDER_ONLY = { card: false, purchaseOrder: true }
/** The faster lead time an order could take before quote options: 20% on the one $50 part. */
const EXPEDITE = { daysFaster: 3, markupPercent: 20, businessDays: 12, amount: 10 }
/** The one part, alone in its assembly ×1, as an order kept it before quote options. */
const KEPT_BEFORE_OPTIONS = {
  assemblyId: 'part-1',
  name: 'Bracket',
  quantity: 10,
  priceEach: 5,
  total: 50,
  parts: [{ partId: 'part-1', name: 'Bracket', count: 1, pieces: 10, priceEach: 5, total: 50 }],
}
/** The same as an order keeps it now: with the option chosen, and its delivery as it read. */
const CHOSEN = {
  assemblyId: 'part-1',
  name: 'Bracket',
  quantity: 10,
  total: 50,
  parts: [
    {
      partId: 'part-1',
      name: 'Bracket',
      count: 1,
      pieces: 10,
      total: 50,
      ...PICK,
      delivery: { name: null, businessDays: null },
    },
  ],
}
/** The same, as an order kept it before assemblies: a part, in pieces. */
const LEGACY = { partId: 'part-1', name: 'Bracket', quantity: 10, priceEach: 5, total: 50 }
/** A file's two parts as kept before assemblies, a line each. */
const LEGACY_FILE = [
  LEGACY,
  { partId: 'part-2', name: 'Bolt', quantity: 10, priceEach: 5, total: 50 },
]
/**
 * The parts priced: a bracket and a bolt, both signed off, in one assembly of the bracket's id, as
 * the migration makes of a file's parts. A legacy line of the bolt's names no assembly.
 */
const twoPartAssembly = () => {
  const ids = ['part-1', 'part-2']
  vi.spyOn(Part, 'find').mockResolvedValue(
    ids.map(
      (id) =>
        ({
          id,
          name: id === 'part-1' ? 'Bracket' : 'Bolt',
          assemblyId: 'part-1',
          shapeCount: 1,
          stockBodiesTaken: 0,
          countOverride: null,
          assembly: { id: 'part-1', name: 'bracket.step', quantity: 10, noQuote: false },
        }) as unknown as Part,
    ),
  )
  vi.spyOn(PartEstimate, 'find').mockResolvedValue(
    ids.map((partId) => ({
      partId,
      baseline: {},
      patches: {},
      userLines: [],
    })) as unknown as Array<PartEstimate>,
  )
}

/**
 * The held transaction's reads of what is priced — the parts and their estimates — answered with the
 * rows a test gives the global reads, so a test sets them once for either.
 */
const pricedUnderHold = () =>
  mocks.manager.find.mockImplementation(async (entity: unknown, options: never) =>
    entity === Part
      ? Part.find(options)
      : entity === PartEstimate
        ? PartEstimate.find(options)
        : [],
  )

/**
 * The bracket, cut from a body of the spacer's shape (1), and the spacer, counted 0, that body's
 * shape's part: measured unless told not. Answered only by the held transaction — the global reads
 * refuse — and every other pricing read is recorded with the connection it was given.
 */
const pricedOnlyUnderHold = (spacerMeasured = true) => {
  const assembly = { id: 'part-1', name: 'bracket.step', quantity: 10, noQuote: false }
  const parts = [
    {
      id: 'part-1',
      name: 'Bracket',
      assemblyId: 'part-1',
      shapeIndex: 0,
      shapeCount: 1,
      stockBodiesTaken: 0,
      countOverride: null,
      machiningStock: { mode: 'body' as const, bodyIndex: 3, shapeIndex: 1 },
      length: '100',
      width: '100',
      height: '100',
      assembly,
    },
    {
      id: 'part-2',
      name: 'Spacer',
      assemblyId: 'part-1',
      shapeIndex: 1,
      shapeCount: 1,
      stockBodiesTaken: 1,
      countOverride: null,
      machiningStock: null,
      length: spacerMeasured ? '10' : null,
      width: spacerMeasured ? '10' : null,
      height: spacerMeasured ? '10' : null,
      assembly,
    },
  ]
  const estimates = [{ partId: 'part-1', baseline: {}, patches: {}, userLines: [], stock: null }]
  mocks.manager.find.mockImplementation(async (entity: unknown) =>
    entity === Part ? parts : entity === PartEstimate ? estimates : [],
  )
  vi.spyOn(Part, 'find').mockRejectedValue(new Error('read off the global connection'))
  vi.spyOn(PartEstimate, 'find').mockRejectedValue(new Error('read off the global connection'))
}

/** Every read pricing made went through the held transaction's manager. */
const expectReadUnderHold = () => {
  const entities = mocks.manager.find.mock.calls.map(([entity]) => entity as unknown)
  // The parts priced, their estimates, and the parts and shapes with none their stock bodies'
  // sizes are read off.
  expect(entities).toEqual([Part, PartEstimate, Part, AssemblyShape])
  expect(mocks.readWith.mock.calls).toEqual([
    ['workspaceCurrency', mocks.manager],
    ['partsPricing', mocks.manager],
    ['partStatesFor', mocks.manager],
  ])
}

/** The file as kept in the object store, before its row is written. */
const KEPT = {
  id: 'po-1',
  target: { workspaceId: 'workspace-1', quoteId: 'quote-1', revisionId: 'revision-1' },
  key: 'orgs/workspace-1/quotes/quote-1/purchase-orders/po-1.pdf',
  filename: 'PO-1042.pdf',
  sizeBytes: 17,
}
const SUMMARY = {
  filename: 'PO-1042.pdf',
  sizeBytes: 17,
  uploadedAt: '2026-10-01T12:00:00.000Z',
  currency: 'USD',
  lines: [CHOSEN],
  charges: [],
  total: 50,
}

const revision = (overrides: Partial<QuoteRevision> = {}) =>
  ({
    id: 'revision-1',
    quoteId: 'quote-1',
    lockedAt: null,
    outcome: null,
    lineItems: [],
    payBy: null,
    estimateProfileId: null,
    number: 1,
    customerNote: null,
    quote: {
      id: 'quote-1',
      workspaceId: 'workspace-1',
      reference: 'Q-42',
      createdAt: new Date('2026-09-30T12:00:00Z'),
      workspace: { logoMime: null },
      customer: { companyName: 'Acme', firstName: null, lastName: null, address: null },
    },
    ...overrides,
  }) as unknown as QuoteRevision

/** An expiry date long past, and the revision of a quote that carries it. */
const EXPIRED = new Date('2026-01-01T00:00:00Z')
const expiredRevision = () => {
  const open = revision()
  return revision({ quote: { ...open.quote, expiresAt: EXPIRED } as Quote })
}

/** The held transaction's reads by id: the revision, and the quote it is on — with no expiry. */
const heldReads = (held: QuoteRevision, quote: Partial<Quote> = { expiresAt: null }) =>
  mocks.manager.findOneByOrFail.mockImplementation(async (target: unknown) =>
    target === Quote ? { id: 'quote-1', ...quote } : held,
  )

/**
 * The held transaction's reads of the parts: these on the revision, each with its assembly in the
 * stage given, approved — every one, unless told otherwise. Each is alone in the assembly of its
 * own id, ×1, unless told otherwise.
 */
const heldParts = (
  parts: Array<{ id: string; stage: string; assemblyId?: string; count?: number }>,
  approved: Array<string> = parts.map((part) => part.id),
) =>
  mocks.manager.find.mockResolvedValue(
    parts.map(({ id, stage, assemblyId = 'part-1', count = null }) => ({
      id,
      assemblyId,
      shapeCount: 1,
      stockBodiesTaken: 0,
      countOverride: count,
      assembly: { stage, completedAt: approved.includes(id) ? new Date() : null },
    })),
  )

/**
 * The token lookup, answering the revision the link names — or none. Given several, it answers
 * them in turn and then keeps answering the last: the quote as it was, then as it is now.
 */
const findsRevision = (...found: Array<QuoteRevision | null>) => {
  let reads = 0
  const next = () => found[Math.min(reads++, found.length - 1)]
  const query = {
    innerJoinAndSelect: () => query,
    where: () => query,
    getOne: () => Promise.resolve(next()),
    getOneOrFail: () => Promise.resolve(next()),
  }
  vi.spyOn(QuoteRevision, 'createQueryBuilder').mockReturnValue(query as never)
}

beforeEach(() => {
  vi.restoreAllMocks()
  vi.resetAllMocks()
  mocks.getDb.mockResolvedValue({
    manager: mocks.manager,
    transaction: (work: (manager: typeof mocks.manager) => unknown) => work(mocks.manager),
  })
  // The app takes no payments, which is where a purchase order is taken.
  mocks.paymentsMode.mockReturnValue('off')
  mocks.purchaseOrderFor.mockResolvedValue(null)
  mocks.keepPurchaseOrderFile.mockResolvedValue(KEPT)
  mocks.insertPurchaseOrder.mockResolvedValue({ id: 'po-1', summary: SUMMARY })
  mocks.holdRevision.mockResolvedValue('open')
  mocks.isRevisionOrdered.mockResolvedValue(false)
  mocks.manager.exists.mockResolvedValue(false)
  mocks.manager.update.mockResolvedValue({ affected: 1 })
  // The revision as the held transaction reads it: open, with the one part on it.
  mocks.manager.findOne.mockResolvedValue(null)
  heldReads(revision())
  mocks.manager.findOneOrFail.mockResolvedValue(revision())
  heldParts([{ id: 'part-1', stage: 'quote' }])
  findsRevision(revision())
  vi.spyOn(QuotePayment, 'findOne').mockResolvedValue(null)
  vi.spyOn(Part, 'find').mockResolvedValue([
    {
      id: 'part-1',
      name: 'Bracket',
      assemblyId: 'part-1',
      shapeCount: 1,
      stockBodiesTaken: 0,
      countOverride: null,
      // Ten of its assembly, signed off: the assembly of one the migration made of it.
      assembly: {
        id: 'part-1',
        name: 'bracket.step',
        quantity: 10,
        stage: 'quote',
        completedAt: new Date(),
        noQuote: false,
      },
    } as unknown as Part,
  ])
  vi.spyOn(PartEstimate, 'find').mockResolvedValue([
    { partId: 'part-1', baseline: {}, patches: {}, userLines: [], stock: null },
  ] as unknown as Array<PartEstimate>)
})

describe('uploadPurchaseOrder', () => {
  it('keeps the file for the token’s revision and tells the business, once', async () => {
    expect(await uploadPurchaseOrder(TOKEN, FILE, SELECTION)).toEqual(SUMMARY)

    expect(mocks.keepPurchaseOrderFile).toHaveBeenCalledWith(
      { workspaceId: 'workspace-1', quoteId: 'quote-1', revisionId: 'revision-1' },
      FILE,
    )
    expect(mocks.insertPurchaseOrder).toHaveBeenCalledWith(mocks.manager, KEPT, {
      currency: 'USD',
      lines: [CHOSEN],
      charges: [],
      expedite: null,
    })
    expect(mocks.discardPurchaseOrderFile).not.toHaveBeenCalled()
    expect(mocks.notifyBusinessOfPurchaseOrder).toHaveBeenCalledExactlyOnceWith('po-1')
  })

  it('marks the quote sent, keeping the first time it went out', async () => {
    await uploadPurchaseOrder(TOKEN, FILE, SELECTION)

    // Only where it is not sent already: the condition is in the write, not read before it.
    expect(mocks.manager.update).toHaveBeenCalledWith(
      QuoteRevision,
      { id: 'revision-1', sentAt: IsNull() },
      { sentAt: expect.any(Date) },
    )
  })

  it('holds the revision, then checks it again, before it writes the row and the stamp', async () => {
    const order: Array<string> = []
    mocks.holdRevision.mockImplementation(async () => {
      order.push('hold')
      return 'open'
    })
    mocks.manager.findOneByOrFail.mockImplementation(async (target: unknown) => {
      if (target === Quote) {
        order.push('read quote')
        return { id: 'quote-1', expiresAt: null }
      }
      order.push('read revision')
      return revision()
    })
    mocks.manager.find.mockImplementation(async () => {
      order.push('read parts and approvals')
      return [
        {
          id: 'part-1',
          assemblyId: 'part-1',
          shapeCount: 1,
          stockBodiesTaken: 0,
          countOverride: null,
          assembly: { stage: 'quote', completedAt: new Date() },
        },
      ]
    })
    mocks.insertPurchaseOrder.mockImplementation(async () => {
      order.push('insert')
      return { id: 'po-1', summary: SUMMARY }
    })
    mocks.manager.update.mockImplementation(async () => {
      order.push('stamp sent')
      return { affected: 1 }
    })

    await uploadPurchaseOrder(TOKEN, FILE, SELECTION)

    expect(mocks.holdRevision).toHaveBeenCalledWith(mocks.manager, 'revision-1')
    expect(order).toEqual([
      'hold',
      'read revision',
      'read quote',
      'read parts and approvals',
      'insert',
      'stamp sent',
    ])
  })

  it('reads the parts the quote prices, and their sign-off, through the held transaction', async () => {
    await uploadPurchaseOrder(TOKEN, FILE, SELECTION)

    expect(mocks.manager.find).toHaveBeenCalledExactlyOnceWith(Part, {
      relations: { assembly: true },
      where: { revisionId: 'revision-1', assembly: { noQuote: false } },
    })
  })

  /** Every way the held revision can turn the upload away, by what changed while it was stored. */
  it.each([
    [
      'revised',
      () => mocks.holdRevision.mockResolvedValue('locked'),
      { failure: 'not_accepted', state: { status: 'superseded' } },
    ],
    [
      'marked lost',
      () => heldReads(revision({ outcome: 'lost' })),
      { failure: 'not_accepted', state: { status: 'closed' } },
    ],
    [
      'marked won by hand',
      () => heldReads(revision({ outcome: 'won' })),
      { failure: 'not_accepted', state: { status: 'closed' } },
    ],
    [
      'past its expiry date',
      () => heldReads(revision(), { expiresAt: EXPIRED }),
      {
        failure: 'not_accepted',
        state: { status: 'expired', expiresAt: '2026-01-01T00:00:00.000Z' },
      },
    ],
    [
      'given a purchase order the shop confirmed',
      () => mocks.holdRevision.mockResolvedValue('ordered'),
      { failure: 'already_uploaded' },
    ],
    [
      'given a part in the same assembly',
      () =>
        heldParts([
          { id: 'part-1', stage: 'quote' },
          { id: 'part-2', stage: 'quote' },
        ]),
      { failure: 'not_accepted', state: { status: 'not_ready' } },
    ],
    [
      'given another assembly',
      () =>
        heldParts([
          { id: 'part-1', stage: 'quote' },
          { id: 'part-2', stage: 'quote', assemblyId: 'assembly-2' },
        ]),
      { failure: 'not_accepted', state: { status: 'not_ready' } },
    ],
    [
      'given another count of its part',
      () => heldParts([{ id: 'part-1', stage: 'quote', count: 2 }]),
      { failure: 'not_accepted', state: { status: 'not_ready' } },
    ],
    [
      'left without a part',
      () => heldParts([]),
      { failure: 'not_accepted', state: { status: 'not_ready' } },
    ],
    [
      'given back its assembly’s approval',
      () => heldParts([{ id: 'part-1', stage: 'quote' }], []),
      { failure: 'not_accepted', state: { status: 'not_ready' } },
    ],
    [
      'moved an assembly back out of Quote',
      () => heldParts([{ id: 'part-1', stage: 'estimate' }]),
      { failure: 'not_accepted', state: { status: 'not_ready' } },
    ],
  ])(
    'writes nothing, and removes the file, when the quote was %s meanwhile',
    async (_, change, failure) => {
      change()

      expect(await uploadPurchaseOrder(TOKEN, FILE, SELECTION)).toEqual(failure)
      expect(mocks.insertPurchaseOrder).not.toHaveBeenCalled()
      expect(mocks.manager.update).not.toHaveBeenCalled()
      expect(mocks.discardPurchaseOrderFile).toHaveBeenCalledWith(KEPT)
      expect(mocks.notifyBusinessOfPurchaseOrder).not.toHaveBeenCalled()
    },
  )

  it('writes nothing when a part was taken off the assembly chosen meanwhile', async () => {
    // Chosen as a bracket and a bolt in one assembly; the bolt deleted before the hold.
    twoPartAssembly()
    heldParts([{ id: 'part-1', stage: 'quote' }])
    const both = { 'part-1': PICK, 'part-2': PICK }

    expect(await uploadPurchaseOrder(TOKEN, FILE, both)).toEqual({
      failure: 'not_accepted',
      state: { status: 'not_ready' },
    })
    expect(mocks.insertPurchaseOrder).not.toHaveBeenCalled()
    expect(mocks.discardPurchaseOrderFile).toHaveBeenCalledWith(KEPT)
  })

  it('writes nothing when the shop unticked purchase orders while the file uploaded', async () => {
    // Taken when the file was checked; unticked by the time the revision is held.
    mocks.manager.findOneByOrFail.mockImplementation(async (target: unknown) =>
      target === Quote ? { id: 'quote-1', expiresAt: null } : revision({ payBy: CARD_ONLY }),
    )

    expect(await uploadPurchaseOrder(TOKEN, FILE, SELECTION)).toEqual({
      failure: 'not_accepted',
      state: { status: 'unavailable' },
    })
    expect(mocks.keepPurchaseOrderFile).toHaveBeenCalledOnce()
    expect(mocks.insertPurchaseOrder).not.toHaveBeenCalled()
    expect(mocks.discardPurchaseOrderFile).toHaveBeenCalledWith(KEPT)
    expect(mocks.notifyBusinessOfPurchaseOrder).not.toHaveBeenCalled()
  })

  it('shows the receipt, and writes nothing, when the quote was paid for meanwhile', async () => {
    mocks.holdRevision.mockResolvedValue('ordered')
    mocks.manager.findOne.mockResolvedValue({
      paidAt: new Date('2026-10-01T12:00:00Z'),
      amount: 5000,
      currency: 'USD',
      lines: [CHOSEN],
      charges: [],
      refundedAt: null,
    })

    expect(await uploadPurchaseOrder(TOKEN, FILE, SELECTION)).toMatchObject({
      failure: 'not_accepted',
      state: { status: 'paid' },
    })
    expect(mocks.insertPurchaseOrder).not.toHaveBeenCalled()
    expect(mocks.discardPurchaseOrderFile).toHaveBeenCalledWith(KEPT)
  })

  it('removes the file and rethrows when the row cannot be written', async () => {
    mocks.insertPurchaseOrder.mockRejectedValue(new Error('connection lost'))

    await expect(uploadPurchaseOrder(TOKEN, FILE, SELECTION)).rejects.toThrow('connection lost')
    expect(mocks.discardPurchaseOrderFile).toHaveBeenCalledWith(KEPT)
    expect(mocks.notifyBusinessOfPurchaseOrder).not.toHaveBeenCalled()
  })

  it('takes one for a hosted business that has not finished setting up with Stripe', async () => {
    mocks.paymentsMode.mockReturnValue('connect')

    expect(await uploadPurchaseOrder(TOKEN, FILE, SELECTION)).toEqual(SUMMARY)
  })

  it('finds nothing for a link that names no revision', async () => {
    findsRevision(null)

    expect(await uploadPurchaseOrder(TOKEN, FILE, SELECTION)).toEqual({ failure: 'not_found' })
    expect(mocks.keepPurchaseOrderFile).not.toHaveBeenCalled()
  })

  it('takes one where the quote can also be paid by card, the shop taking both', async () => {
    mocks.paymentsMode.mockReturnValue('direct')
    // No card form is open on the revision to close.
    vi.spyOn(QuotePayment, 'find').mockResolvedValue([])

    expect(await uploadPurchaseOrder(TOKEN, FILE, SELECTION)).toEqual(SUMMARY)
    // The order is made: any card form open on the revision is looked for, to be closed.
    expect(QuotePayment.find).toHaveBeenCalledOnce()
  })

  it('takes one where the shop unticked the card, though a card could be taken', async () => {
    mocks.paymentsMode.mockReturnValue('direct')
    vi.spyOn(QuotePayment, 'find').mockResolvedValue([])
    findsRevision(revision({ payBy: PURCHASE_ORDER_ONLY }))

    expect(await uploadPurchaseOrder(TOKEN, FILE, SELECTION)).toEqual(SUMMARY)
  })

  it.each([
    ['can be paid by card', 'direct', 'payable'],
    ['cannot be paid by card either', 'off', 'unavailable'],
  ] as const)(
    'takes none where the shop unticked purchase orders and the quote %s',
    async (_, mode, status) => {
      mocks.paymentsMode.mockReturnValue(mode)
      findsRevision(revision({ payBy: CARD_ONLY }))

      expect(await uploadPurchaseOrder(TOKEN, FILE, SELECTION)).toEqual({
        failure: 'not_accepted',
        state: { status },
      })
      expect(mocks.keepPurchaseOrderFile).not.toHaveBeenCalled()
    },
  )

  it.each([
    ['revised', { lockedAt: new Date() }, 'superseded'],
    ['marked lost', { outcome: 'lost' as const }, 'closed'],
    ['marked won by hand', { outcome: 'won' as const }, 'closed'],
  ])('takes none for a quote that was %s', async (_, overrides, status) => {
    findsRevision(revision(overrides))

    expect(await uploadPurchaseOrder(TOKEN, FILE, SELECTION)).toEqual({
      failure: 'not_accepted',
      state: { status },
    })
    expect(mocks.keepPurchaseOrderFile).not.toHaveBeenCalled()
  })

  it('takes none for a quote with nothing priced on it', async () => {
    vi.spyOn(Part, 'find').mockResolvedValue([])

    expect(await uploadPurchaseOrder(TOKEN, FILE, SELECTION)).toEqual({
      failure: 'not_accepted',
      state: { status: 'not_ready' },
    })
    expect(mocks.keepPurchaseOrderFile).not.toHaveBeenCalled()
  })

  it.each([
    ['no option chosen', {}],
    ['an option the part does not offer', { 'part-1': { quantityId: 'q9', deliveryId: 'd2' } }],
    ['a quantity for each assembly, as a page open at the deploy sends: read as nothing', null],
  ])('takes none with %s, and keeps no file', async (_, selection) => {
    expect(await uploadPurchaseOrder(TOKEN, FILE, selection)).toEqual({ failure: 'incomplete' })
    expect(mocks.keepPurchaseOrderFile).not.toHaveBeenCalled()
    expect(mocks.notifyBusinessOfPurchaseOrder).not.toHaveBeenCalled()
    expect(mocks.manager.update).not.toHaveBeenCalled()
  })

  it('turns a second upload away without telling the business again', async () => {
    mocks.insertPurchaseOrder.mockResolvedValue('already_uploaded')

    expect(await uploadPurchaseOrder(TOKEN, FILE, SELECTION)).toEqual({
      failure: 'already_uploaded',
    })
    expect(mocks.discardPurchaseOrderFile).toHaveBeenCalledWith(KEPT)
    expect(mocks.manager.update).not.toHaveBeenCalled()
    expect(mocks.notifyBusinessOfPurchaseOrder).not.toHaveBeenCalled()
  })
})

describe('purchaseOrderRefusal', () => {
  it('refuses nothing for an open quote that cannot be paid here and has no purchase order', async () => {
    expect(await purchaseOrderRefusal(TOKEN)).toBeNull()
    expect(mocks.purchaseOrderFor).toHaveBeenCalledWith('revision-1')
  })

  it('refuses a link that names no revision', async () => {
    findsRevision(null)

    expect(await purchaseOrderRefusal(TOKEN)).toEqual({ failure: 'not_found' })
  })

  it('refuses nothing where the quote can also be paid by card, the shop taking both', async () => {
    mocks.paymentsMode.mockReturnValue('direct')

    expect(await purchaseOrderRefusal(TOKEN)).toBeNull()
  })

  it('refuses where the shop unticked purchase orders', async () => {
    mocks.paymentsMode.mockReturnValue('direct')
    findsRevision(revision({ payBy: CARD_ONLY }))

    expect(await purchaseOrderRefusal(TOKEN)).toEqual({
      failure: 'not_accepted',
      state: { status: 'payable' },
    })
  })

  it('refuses a revision that already has one', async () => {
    mocks.purchaseOrderFor.mockResolvedValue(SUMMARY)

    expect(await purchaseOrderRefusal(TOKEN)).toEqual({ failure: 'already_uploaded' })
  })

  it('stores nothing and tells nobody', async () => {
    await purchaseOrderRefusal(TOKEN)

    expect(mocks.keepPurchaseOrderFile).not.toHaveBeenCalled()
    expect(mocks.notifyBusinessOfPurchaseOrder).not.toHaveBeenCalled()
  })
})

describe('payableQuote', () => {
  it('offers every line’s options, priced here, with no price per piece or cost lines', async () => {
    const page = await payableQuote(TOKEN)

    expect(page?.purchaseOrder).toBeNull()
    expect(page?.lines).toEqual([
      {
        id: 'part-1',
        name: 'Bracket',
        kind: 'part',
        rows: [],
        options: [
          {
            key: 'q1.d2',
            quantity: 10,
            deliveryName: null,
            businessDays: null,
            total: 50,
            notes: [],
            parts: [],
            picks: SELECTION,
          },
        ],
      },
    ])
    expect(page).not.toHaveProperty('costColumns')
    expect(page).not.toHaveProperty('leadTime')
  })

  it.each([
    ['a purchase order alone where no card can be taken', 'off', null, false, true],
    ['both where the shop takes both', 'direct', null, true, true],
    ['a card alone where the shop unticked purchase orders', 'direct', CARD_ONLY, true, false],
    [
      'a purchase order alone where the shop unticked the card',
      'direct',
      PURCHASE_ORDER_ONLY,
      false,
      true,
    ],
    [
      'nothing where the shop takes cards only and none can be taken',
      'off',
      CARD_ONLY,
      false,
      false,
    ],
  ] as const)('offers %s', async (_, mode, payBy, card, purchaseOrder) => {
    mocks.paymentsMode.mockReturnValue(mode)
    findsRevision(revision({ payBy }))

    const page = await payableQuote(TOKEN)

    expect(page?.ways).toEqual({ card, purchaseOrder })
    expect(page?.state).toEqual({ status: card ? 'payable' : 'unavailable' })
  })

  it('shows the purchase order at its kept figures, and offers no card beside it', async () => {
    mocks.paymentsMode.mockReturnValue('direct')
    mocks.purchaseOrderFor.mockResolvedValue(SUMMARY)

    const page = await payableQuote(TOKEN)

    expect(page?.purchaseOrder).toEqual(SUMMARY)
    expect(page?.state).toEqual({ status: 'unavailable' })
    expect(page?.ways).toEqual({ card: false, purchaseOrder: false })
  })
})

describe('an expired quote', () => {
  it('takes no purchase order', async () => {
    findsRevision(expiredRevision())

    expect(await purchaseOrderRefusal(TOKEN)).toEqual({
      failure: 'not_accepted',
      state: { status: 'expired', expiresAt: '2026-01-01T00:00:00.000Z' },
    })
  })

  it('takes no payment where the business could take one', async () => {
    mocks.paymentsMode.mockReturnValue('direct')
    findsRevision(expiredRevision())

    expect((await payableQuote(TOKEN))?.state).toEqual({
      status: 'expired',
      expiresAt: '2026-01-01T00:00:00.000Z',
    })
  })

  it('still shows a purchase order sent before it expired', async () => {
    mocks.purchaseOrderFor.mockResolvedValue(SUMMARY)
    findsRevision(expiredRevision())

    const page = await payableQuote(TOKEN)

    expect(page?.state).toEqual({ status: 'unavailable' })
    expect(page?.purchaseOrder).toEqual(SUMMARY)
  })
})

describe('a confirmed purchase order', () => {
  it('keeps the page from taking payment once the business can', async () => {
    mocks.paymentsMode.mockReturnValue('direct')
    mocks.isRevisionOrdered.mockResolvedValue(true)

    expect((await payableQuote(TOKEN))?.state).toEqual({ status: 'unavailable' })
    expect(mocks.isRevisionOrdered).toHaveBeenCalledWith(mocks.manager, 'revision-1')
  })

  it('leaves the page taking payment while the revision is not ordered', async () => {
    mocks.paymentsMode.mockReturnValue('direct')

    expect((await payableQuote(TOKEN))?.state).toEqual({ status: 'payable' })
  })
})

describe('confirmPurchaseOrder', () => {
  /** The stored purchase order: the one part at the quantity chosen, priced as it is now. */
  const stored = (overrides: Partial<QuotePurchaseOrder> = {}) =>
    ({
      id: 'po-1',
      filename: 'PO-1042.pdf',
      currency: 'USD',
      lines: [CHOSEN],
      charges: [],
      expedite: null,
      confirmedAt: null,
      ...overrides,
    }) as QuotePurchaseOrder

  const confirm = () => confirmPurchaseOrder('workspace-1', 'quote-1', 'revision-1')

  beforeEach(() => {
    pricedUnderHold()
    mocks.findWorkspacePurchaseOrder.mockResolvedValue(stored())
    mocks.holdRevision.mockResolvedValue('open')
    mocks.manager.findOne.mockResolvedValue(stored())
    mocks.manager.findOneByOrFail.mockResolvedValue(revision())
    mocks.manager.save.mockResolvedValue(undefined)
    mocks.manager.update.mockResolvedValue({ affected: 1 })
  })

  it('wins the quote, marks it sent, and records when the shop confirmed', async () => {
    expect(await confirm()).toEqual({ filename: 'PO-1042.pdf', confirmedAt: expect.any(String) })

    // Stamped only where it is still there and still unconfirmed.
    expect(mocks.manager.update).toHaveBeenCalledWith(
      QuotePurchaseOrder,
      { id: 'po-1', confirmedAt: IsNull() },
      { confirmedAt: expect.any(Date) },
    )
    const { confirmedAt } = mocks.manager.update.mock.calls[0]![2] as { confirmedAt: Date }
    const [saved] = mocks.manager.save.mock.calls[0] as [QuoteRevision]
    expect(saved).toMatchObject({ outcome: 'won', sentAt: confirmedAt })
    // Held for the check, so no edit lands between the prices read and the lock.
    expect(mocks.holdRevision).toHaveBeenCalledWith(mocks.manager, 'revision-1')
  })

  it('keeps the first time the quote went out', async () => {
    const sentAt = new Date('2026-09-30T12:00:00Z')
    mocks.manager.findOneByOrFail.mockResolvedValue(revision({ sentAt }))

    await confirm()

    expect(mocks.manager.save.mock.calls[0]![0]).toMatchObject({ sentAt })
  })

  it('wins nothing when the shop removed the order since it was read', async () => {
    mocks.manager.update.mockResolvedValue({ affected: 0 })

    expect(await confirm()).toBe('not_found')
    expect(mocks.manager.save).not.toHaveBeenCalled()
  })

  it('refuses a quote the shop marked lost', async () => {
    mocks.manager.findOneByOrFail.mockResolvedValue(revision({ outcome: 'lost' }))

    expect(await confirm()).toBe('closed')
    expect(mocks.manager.update).not.toHaveBeenCalled()
  })

  it('finds nothing for a revision that is not the workspace’s', async () => {
    mocks.findWorkspacePurchaseOrder.mockResolvedValue(null)

    expect(await confirm()).toBe('not_found')
    expect(mocks.holdRevision).not.toHaveBeenCalled()
  })

  it('confirms once: a second press changes nothing', async () => {
    const confirmedAt = new Date('2026-10-01T12:00:00Z')
    mocks.manager.findOne.mockResolvedValue(stored({ confirmedAt }))
    mocks.holdRevision.mockResolvedValue('ordered')

    expect(await confirm()).toEqual({
      filename: 'PO-1042.pdf',
      confirmedAt: confirmedAt.toISOString(),
    })
    expect(mocks.manager.save).not.toHaveBeenCalled()
  })

  it.each([
    ['revised', 'locked', 'superseded'],
    ['paid for', 'ordered', 'ordered'],
  ] as const)('refuses a revision that was %s', async (_, hold, failure) => {
    mocks.holdRevision.mockResolvedValue(hold)

    expect(await confirm()).toBe(failure)
    expect(mocks.manager.update).not.toHaveBeenCalled()
  })

  it('refuses a revision with a part no longer priced', async () => {
    vi.spyOn(Part, 'find').mockResolvedValue([])

    expect(await confirm()).toBe('not_priced')
    expect(mocks.manager.update).not.toHaveBeenCalled()
  })

  it('prices under the hold, every read through its manager rather than the global connection', async () => {
    pricedOnlyUnderHold()
    mocks.manager.find.mockClear()

    expect(await confirm()).toEqual({ filename: 'PO-1042.pdf', confirmedAt: expect.any(String) })
    expectReadUnderHold()
  })

  it('refuses a part cut from a body whose part has no size yet: its material is not priced', async () => {
    pricedOnlyUnderHold(false)

    expect(await confirm()).toBe('not_priced')
    expect(mocks.manager.update).not.toHaveBeenCalled()
  })

  it.each([
    ['as an assembly at a quantity', { lines: [KEPT_BEFORE_OPTIONS] }],
    ['with a faster lead time', { lines: [KEPT_BEFORE_OPTIONS], expedite: EXPEDITE }],
    ['before assemblies, as a part', { lines: [LEGACY] }],
  ])(
    'refuses an order kept before quote options %s: it names no option to price',
    async (_, order) => {
      mocks.manager.findOne.mockResolvedValue(stored(order))

      expect(await confirm()).toBe('changed')
      expect(mocks.manager.update).not.toHaveBeenCalled()
    },
  )

  it('refuses an order of an option the shop has since removed', async () => {
    const removed = { ...CHOSEN, parts: [{ ...CHOSEN.parts[0]!, deliveryId: 'd7' }] }
    mocks.manager.findOne.mockResolvedValue(stored({ lines: [removed] }))

    expect(await confirm()).toBe('changed')
    expect(mocks.manager.update).not.toHaveBeenCalled()
  })

  it('refuses an order made in another currency, though the figures match', async () => {
    mocks.manager.findOne.mockResolvedValue(stored({ currency: 'EUR' }))

    expect(await confirm()).toBe('changed')
    expect(mocks.manager.update).not.toHaveBeenCalled()
  })

  it('refuses an order kept before assemblies of a file’s parts, a line naming no assembly', async () => {
    mocks.manager.findOne.mockResolvedValue(stored({ lines: LEGACY_FILE }))
    twoPartAssembly()

    expect(await confirm()).toBe('changed')
    expect(mocks.manager.update).not.toHaveBeenCalled()
  })

  it('refuses an order of an assembly whose part is counted otherwise now', async () => {
    // Priced the same here, so only what the assembly is made of tells the two apart.
    vi.spyOn(Part, 'find').mockResolvedValue([
      {
        id: 'part-1',
        name: 'Bracket',
        assemblyId: 'part-1',
        shapeCount: 1,
        stockBodiesTaken: 0,
        countOverride: 2,
        assembly: { id: 'part-1', name: 'bracket.step', quantity: 10, noQuote: false },
      } as unknown as Part,
    ])

    expect(await confirm()).toBe('changed')
    expect(mocks.manager.update).not.toHaveBeenCalled()
  })

  it('refuses an order the quote no longer comes to, rather than lock in other prices', async () => {
    mocks.manager.findOne.mockResolvedValue(stored({ lines: [{ ...CHOSEN, total: 60 }] }))

    expect(await confirm()).toBe('changed')
    expect(mocks.manager.update).not.toHaveBeenCalled()
  })
})

describe('a card payment after a purchase order', () => {
  /** The checkout the customer opened before the shop confirmed: one part at 10, $50. */
  const session = {
    id: 'cs_1',
    status: 'complete',
    payment_status: 'paid',
    amount_total: 5000,
    currency: 'usd',
  }
  const pending = () =>
    ({
      id: 'payment-1',
      revisionId: 'revision-1',
      stripeSessionId: 'cs_1',
      amount: 5000,
      currency: 'USD',
      lines: [CHOSEN],
      charges: [],
      paidAt: null,
      refundedAt: null,
      expiredAt: null,
      save: vi.fn(),
    }) as unknown as QuotePayment

  beforeEach(() => {
    pricedUnderHold()
    mocks.retrieveCheckoutSession.mockResolvedValue(session)
    mocks.refundCheckoutSession.mockResolvedValue(undefined)
    vi.spyOn(log, 'warn').mockImplementation(() => {})
  })

  it('is refunded as a duplicate when a purchase order, not yet confirmed, arrived before the form finished', async () => {
    const payment = pending()
    // Held open: no payment and no confirmed order. The order that arrived awaits the shop.
    mocks.holdRevision.mockResolvedValue('open')
    vi.spyOn(QuotePayment, 'findOne').mockResolvedValue(payment)
    mocks.manager.exists.mockResolvedValue(true)

    expect(await recordPaidSession('cs_1')).toBe('refunded')
    expect(mocks.refundCheckoutSession).toHaveBeenCalledWith(session)
    expect(payment.refundReason).toBe('duplicate')
    expect(mocks.manager.exists).toHaveBeenCalledWith(QuotePurchaseOrder, {
      where: { revisionId: 'revision-1' },
    })
  })

  it('is refunded as changed when the shop unticked Card while the form was open', async () => {
    const payment = pending()
    vi.spyOn(QuotePayment, 'findOne').mockResolvedValue(payment)
    mocks.manager.findOneOrFail.mockResolvedValue(revision({ payBy: PURCHASE_ORDER_ONLY }))

    expect(await recordPaidSession('cs_1')).toBe('refunded')
    expect(mocks.refundCheckoutSession).toHaveBeenCalledWith(session)
    expect(payment.refundReason).toBe('changed')
    expect(mocks.manager.update).not.toHaveBeenCalled()
    expect(mocks.manager.save).not.toHaveBeenCalled()
  })

  it.each([
    ['revised', () => mocks.holdRevision.mockResolvedValue('locked'), 'superseded'],
    [
      'marked lost',
      () => mocks.manager.findOneOrFail.mockResolvedValue(revision({ outcome: 'lost' })),
      'closed',
    ],
    [
      'marked won by hand',
      () => mocks.manager.findOneOrFail.mockResolvedValue(revision({ outcome: 'won' })),
      'closed',
    ],
  ] as const)(
    'is refunded when the quote was %s while it was being recorded',
    async (_, change, reason) => {
      const payment = pending()
      vi.spyOn(QuotePayment, 'findOne').mockResolvedValue(payment)
      change()

      expect(await recordPaidSession('cs_1')).toBe('refunded')
      expect(payment.refundReason).toBe(reason)
      expect(mocks.manager.update).not.toHaveBeenCalled()
      expect(mocks.manager.save).not.toHaveBeenCalled()
    },
  )

  it('keeps a payment the other report recorded, though the quote was revised since', async () => {
    const payment = pending()
    vi.spyOn(QuotePayment, 'findOne').mockResolvedValue(payment)
    mocks.holdRevision.mockResolvedValue('locked')
    mocks.manager.findOne.mockResolvedValue({ ...payment, id: 'payment-1' })

    expect(await recordPaidSession('cs_1')).toBe('already_paid')
    expect(mocks.refundCheckoutSession).not.toHaveBeenCalled()
  })

  it('keeps a session for the options chosen, when the quote still comes to them', async () => {
    const payment = pending()
    vi.spyOn(QuotePayment, 'findOne').mockResolvedValue(payment)
    // No other session open on the revision to close once it is paid.
    vi.spyOn(QuotePayment, 'find').mockResolvedValue([])
    mocks.manager.findOne.mockResolvedValue(null)
    mocks.manager.update.mockResolvedValue({ affected: 1 })

    expect(await recordPaidSession('cs_1')).toBe('paid')
    expect(mocks.refundCheckoutSession).not.toHaveBeenCalled()
    // Kept as it was charged: the stored lines are never rewritten.
    expect(payment.lines).toEqual([CHOSEN])
  })

  it.each([
    ['as an assembly at a quantity', KEPT_BEFORE_OPTIONS],
    ['before assemblies, as a part', LEGACY],
  ])(
    'still reads a session opened before quote options %s, and refunds it as changed',
    async (_, line) => {
      const payment = { ...pending(), lines: [line] } as unknown as QuotePayment
      vi.spyOn(QuotePayment, 'findOne').mockResolvedValue(payment)

      expect(await recordPaidSession('cs_1')).toBe('refunded')
      expect(payment.refundReason).toBe('changed')
      expect(mocks.manager.update).not.toHaveBeenCalled()
      // Kept as it was charged: the stored lines are never rewritten.
      expect(payment.lines).toEqual([line])
    },
  )

  it('prices under the hold as it is recorded, every read through its manager', async () => {
    const payment = pending()
    vi.spyOn(QuotePayment, 'findOne').mockResolvedValue(payment)
    vi.spyOn(QuotePayment, 'find').mockResolvedValue([])
    mocks.manager.findOne.mockResolvedValue(null)
    pricedOnlyUnderHold()
    mocks.manager.find.mockClear()

    expect(await recordPaidSession('cs_1')).toBe('paid')
    expectReadUnderHold()
  })

  it('is refunded as changed when a part cut from a body has lost its stock body’s size', async () => {
    const payment = pending()
    vi.spyOn(QuotePayment, 'findOne').mockResolvedValue(payment)
    pricedOnlyUnderHold(false)

    expect(await recordPaidSession('cs_1')).toBe('refunded')
    expect(payment.refundReason).toBe('changed')
  })

  it('is refunded as changed when paid before assemblies for a file’s parts, a line each', async () => {
    const payment = { ...pending(), amount: 10000, lines: LEGACY_FILE } as unknown as QuotePayment
    vi.spyOn(QuotePayment, 'findOne').mockResolvedValue(payment)
    mocks.retrieveCheckoutSession.mockResolvedValue({ ...session, amount_total: 10000 })
    twoPartAssembly()

    expect(await recordPaidSession('cs_1')).toBe('refunded')
    expect(payment.refundReason).toBe('changed')
    expect(mocks.manager.update).not.toHaveBeenCalled()
    // Kept as it was charged.
    expect(payment.lines).toEqual(LEGACY_FILE)
  })

  it('is refunded as changed when a part of the assembly paid for is counted otherwise', async () => {
    const payment = pending()
    vi.spyOn(QuotePayment, 'findOne').mockResolvedValue(payment)
    vi.spyOn(Part, 'find').mockResolvedValue([
      {
        id: 'part-1',
        name: 'Bracket',
        assemblyId: 'part-1',
        shapeCount: 3,
        stockBodiesTaken: 0,
        countOverride: null,
        assembly: { id: 'part-1', name: 'bracket.step', quantity: 10, noQuote: false },
      } as unknown as Part,
    ])

    expect(await recordPaidSession('cs_1')).toBe('refunded')
    expect(payment.refundReason).toBe('changed')
  })

  /** The assembly paid for, its part at the count given, beside any further parts given. */
  const assemblyOf = (count: number | null, ...more: Array<string>) =>
    ['part-1', ...more].map(
      (id) =>
        ({
          id,
          name: 'Bracket',
          assemblyId: 'part-1',
          shapeCount: 1,
          stockBodiesTaken: 0,
          countOverride: id === 'part-1' ? count : null,
          assembly: { id: 'part-1', name: 'bracket.step', quantity: 10, noQuote: false },
        }) as unknown as Part,
    )

  it.each([
    ['a part counted otherwise', assemblyOf(2)],
    ['a part added to the assembly', assemblyOf(null, 'part-2')],
  ])(
    'is refunded as changed, and recorded as nothing, for %s just before the hold',
    async (_, parts) => {
      const payment = pending()
      vi.spyOn(QuotePayment, 'findOne').mockResolvedValue(payment)
      // The edit commits after the session was paid and before the revision is held.
      mocks.holdRevision.mockImplementation(async () => {
        vi.spyOn(Part, 'find').mockResolvedValue(parts)
        return 'open'
      })

      expect(await recordPaidSession('cs_1')).toBe('refunded')
      expect(payment.refundReason).toBe('changed')
      // Never claimed paid at the old price.
      expect(mocks.manager.update).not.toHaveBeenCalled()
      expect(mocks.manager.save).not.toHaveBeenCalled()
    },
  )

  it('is refunded as a duplicate when the confirm landed while it was being recorded', async () => {
    const payment = pending()
    vi.spyOn(QuotePayment, 'findOne').mockResolvedValue(payment)
    // Confirmed by the time the revision is held: asked only under the hold.
    mocks.holdRevision.mockImplementation(async () => {
      mocks.manager.exists.mockResolvedValue(true)
      return 'open'
    })

    expect(await recordPaidSession('cs_1')).toBe('refunded')
    expect(mocks.holdRevision).toHaveBeenCalledWith(mocks.manager, 'revision-1')
    expect(payment.refundReason).toBe('duplicate')
    expect(mocks.manager.save).not.toHaveBeenCalled()
  })
})
