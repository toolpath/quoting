import { beforeEach, describe, expect, it, vi } from 'vitest'
import { BRACKET_OFFER } from '../../src/pay/pay-fixtures'
import { changeOption, removeOption, type PartOffer } from '../../src/quotes/offer'
import { Part } from '../data/entities/part'
import { PartEstimate } from '../data/entities/part-estimate'
import { QuotePayment } from '../data/entities/quote-payment'
import { QuotePurchaseOrder } from '../data/entities/quote-purchase-order'
import { QuoteRevision } from '../data/entities/quote-revision'
import { manyWorkspacesAccess } from '../auth/workspace-access-test-support'
import { singleWorkspace } from '../auth/single-workspace'
import { stripePayments } from './payment-setup'
import { businessReady, recordPaidSession, startCheckout } from './payments'
import type { Payouts } from './payouts'
import { fakePayouts } from './payouts-test-support'
import { installPayments } from './stripe'
import type * as StripeModule from './stripe'
import type * as Quoting from '@toolpath/quoting'
import type * as ProfileSettings from '../../src/estimate/profile-settings'

/*
  A card payment for the options chosen: priced on the server when the form opens, and priced again
  when Stripe reports the money, so an option removed or re-priced in between is given back rather
  than kept.
*/

const mocks = vi.hoisted(() => ({
  createCheckoutSession: vi.fn(),
  retrieveCheckoutSession: vi.fn(),
  refundCheckoutSession: vi.fn(),
  holdRevision: vi.fn(),
  isRevisionOrdered: vi.fn(),
  manager: {
    find: vi.fn(),
    findOne: vi.fn(),
    findOneOrFail: vi.fn(),
    save: vi.fn(),
    update: vi.fn(),
    exists: vi.fn(),
  },
}))

vi.mock('../data/db', () => ({
  getDb: async () => ({
    manager: mocks.manager,
    transaction: (work: (manager: typeof mocks.manager) => unknown) => work(mocks.manager),
  }),
}))
vi.mock('./stripe', async (importOriginal) => ({
  ...(await importOriginal<typeof StripeModule>()),
  createCheckoutSession: mocks.createCheckoutSession,
  retrieveCheckoutSession: mocks.retrieveCheckoutSession,
  refundCheckoutSession: mocks.refundCheckoutSession,
  expireCheckoutSession: vi.fn(),
}))
vi.mock('./purchase-orders', () => ({ purchaseOrderFor: async () => null }))
vi.mock('./quote-writes', () => ({ completeParts: vi.fn() }))
vi.mock('./revision-holds', () => ({
  holdRevision: mocks.holdRevision,
  isRevisionOrdered: mocks.isRevisionOrdered,
}))
vi.mock('./payment-notifications', () => ({ notifyBusinessOfPayment: vi.fn() }))
// A priced revision, without the estimate: one signed-off part at $5 a piece, machining only.
vi.mock('./profiles', () => ({
  workspaceCurrency: async () => 'USD',
  partsPricing: async () => new Map([['part-1', {}]]),
}))
vi.mock('./part-pipeline', () => ({
  partStatesFor: async () => new Map([['part-1', { kind: 'signed-off' }]]),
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

const KEYS = { secretKey: 'sk_test', publishableKey: 'pk_test' }

/** Payments as each kind of deployment takes them. */
const takes = {
  payouts: (payouts: Payouts) =>
    installPayments({ ...stripePayments(KEYS), payouts }, manyWorkspacesAccess()),
  direct: () => installPayments(stripePayments(KEYS), singleWorkspace('tp_key')),
  nothing: () => installPayments(null, singleWorkspace('tp_key')),
}

const TOKEN = 'a'.repeat(32)
/** The bracket at 50 · Rush (7 days, +30%): $250 of pieces marked up to $325. */
const FIFTY_RUSH = { 'part-1': { quantityId: 'q4', deliveryId: 'd3' } }
const CHOSEN = {
  assemblyId: 'part-1',
  name: 'Bracket',
  quantity: 50,
  total: 325,
  parts: [
    {
      partId: 'part-1',
      name: 'Bracket',
      count: 1,
      pieces: 50,
      total: 325,
      quantityId: 'q4',
      deliveryId: 'd3',
      delivery: { name: 'Rush', businessDays: 7 },
    },
  ],
}
/** The same order as a session open at the deploy kept it: an assembly at a quantity, no option. */
const KEPT_BEFORE_OPTIONS = {
  ...CHOSEN,
  priceEach: 6.5,
  parts: [{ partId: 'part-1', name: 'Bracket', count: 1, pieces: 50, priceEach: 6.5, total: 325 }],
}

const revision = () =>
  ({
    id: 'revision-1',
    quoteId: 'quote-1',
    lockedAt: null,
    outcome: null,
    lineItems: [],
    payBy: null,
    estimateProfileId: null,
    number: 1,
    quote: {
      id: 'quote-1',
      workspaceId: 'workspace-1',
      reference: 'Q-42',
      workspace: {},
      customer: { companyName: 'Acme', firstName: null, lastName: null, email: null },
    },
  }) as unknown as QuoteRevision

/** Every revision lookup — by token or by id — answers this revision. */
const findsRevision = (found: QuoteRevision) => {
  const query = {
    innerJoinAndSelect: () => query,
    where: () => query,
    getOne: async () => found,
    getOneOrFail: async () => found,
  }
  vi.spyOn(QuoteRevision, 'createQueryBuilder').mockReturnValue(query as never)
}

beforeEach(() => {
  vi.restoreAllMocks()
  vi.resetAllMocks()
  takes.direct()
  mocks.holdRevision.mockResolvedValue('open')
  mocks.isRevisionOrdered.mockResolvedValue(false)
  // No purchase order confirmed against the revision.
  mocks.manager.exists.mockResolvedValue(false)
  // Priced under the hold as it is recorded: the parts and estimates the global reads are given.
  mocks.manager.find.mockImplementation(async (entity: unknown, options: never) =>
    entity === Part ? Part.find(options) : PartEstimate.find(options),
  )
  findsRevision(revision())
  mocks.manager.findOneOrFail.mockResolvedValue(revision())
  vi.spyOn(QuotePayment, 'find').mockResolvedValue([])
  vi.spyOn(QuotePurchaseOrder, 'exists').mockResolvedValue(false)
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
        deliveryMode: null,
      },
    } as unknown as Part,
  ])
  offers(BRACKET_OFFER)
})

/** The part's stored offer, or null for a part whose options were never saved. */
const offers = (offer: PartOffer | null) =>
  vi
    .spyOn(PartEstimate, 'find')
    .mockResolvedValue([
      { partId: 'part-1', baseline: {}, quantity: 10, patches: {}, userLines: [], offer },
    ] as unknown as Array<PartEstimate>)

describe('startCheckout', () => {
  const opensForm = () => {
    mocks.createCheckoutSession.mockResolvedValue({ id: 'cs_1', clientSecret: 'secret' })
    vi.spyOn(QuotePayment, 'findOne').mockResolvedValue(null)
    const save = vi.fn()
    const create = vi
      .spyOn(QuotePayment, 'create')
      .mockReturnValue({ save } as unknown as QuotePayment)
    return { create, save }
  }

  it('charges the option chosen, priced here, and keeps the option with the payment', async () => {
    const { create, save } = opensForm()

    const started = await startCheckout(TOKEN, FIFTY_RUSH, 'https://quotes.example.com')

    expect(started).toEqual({ clientSecret: 'secret', amount: 325, currency: 'USD' })
    expect(mocks.createCheckoutSession).toHaveBeenCalledWith(
      expect.objectContaining({ amount: 32500, description: '50 × Bracket' }),
    )
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({ amount: 32500, lines: [CHOSEN], expedite: null }),
    )
    expect(save).toHaveBeenCalledOnce()
  })

  it('opens no form for a quote the shop marked won by hand', async () => {
    findsRevision({ ...revision(), outcome: 'won' } as QuoteRevision)
    vi.spyOn(QuotePayment, 'findOne').mockResolvedValue(null)

    expect(await startCheckout(TOKEN, FIFTY_RUSH, 'https://quotes.example.com')).toEqual({
      failure: 'not_payable',
      state: { status: 'closed' },
    })
    expect(mocks.createCheckoutSession).not.toHaveBeenCalled()
  })

  it('charges the payment into the one account, with nothing moved on, for one business', async () => {
    opensForm()

    await startCheckout(TOKEN, FIFTY_RUSH, 'https://quotes.example.com')

    expect(mocks.createCheckoutSession).toHaveBeenCalledWith(
      expect.objectContaining({ destination: null }),
    )
  })

  it('moves a payment on where the payouts send this business’s money', async () => {
    const destination = { accountId: 'acct_shop', applicationFeeAmount: 812 }
    const payouts = fakePayouts({ destinationFor: vi.fn(async () => destination) })
    takes.payouts(payouts)
    opensForm()

    await startCheckout(TOKEN, FIFTY_RUSH, 'https://quotes.example.com')

    expect(payouts.destinationFor).toHaveBeenCalledWith('workspace-1', 32500)
    expect(mocks.createCheckoutSession).toHaveBeenCalledWith(
      expect.objectContaining({ amount: 32500, destination }),
    )
  })

  it('tells the customer the quote cannot be paid when Stripe has stopped charging for the business', async () => {
    takes.payouts(fakePayouts({ refreshCanCharge: vi.fn(async () => false) }))
    const { create } = opensForm()
    mocks.createCheckoutSession.mockRejectedValue(new Error('charges disabled'))

    expect(await startCheckout(TOKEN, FIFTY_RUSH, 'https://quotes.example.com')).toEqual({
      failure: 'not_payable',
      state: { status: 'unavailable' },
    })
    expect(create).not.toHaveBeenCalled()
  })

  it('lets Stripe’s refusal stand for one business, which has no account to ask about', async () => {
    opensForm()
    mocks.createCheckoutSession.mockRejectedValue(new Error('card declined setup'))

    await expect(startCheckout(TOKEN, FIFTY_RUSH, 'https://quotes.example.com')).rejects.toThrow(
      'card declined setup',
    )
  })

  it('lets Stripe’s refusal stand when the payouts still say the business can be charged for', async () => {
    takes.payouts(fakePayouts())
    opensForm()
    mocks.createCheckoutSession.mockRejectedValue(new Error('card declined setup'))

    await expect(startCheckout(TOKEN, FIFTY_RUSH, 'https://quotes.example.com')).rejects.toThrow(
      'card declined setup',
    )
  })

  it('offers a part whose options were never saved at its starting option', async () => {
    offers(null)
    const { create } = opensForm()

    // Ten pieces at Unspecified lead time, as the quote page shows a part with no profile set up.
    const started = await startCheckout(
      TOKEN,
      { 'part-1': { quantityId: 'q1', deliveryId: 'd2' } },
      'https://quotes.example.com',
    )

    expect(started).toMatchObject({ amount: 50 })
    expect(create.mock.calls[0]?.[0]).toMatchObject({
      lines: [{ quantity: 10, parts: [{ delivery: { name: null, businessDays: null } }] }],
    })
  })

  it.each([
    ['an option the shop has since removed', FIFTY_RUSH, removeOption(BRACKET_OFFER, 'q4.d3')],
    ['no option that it can read, as a quantity-keyed body', null, BRACKET_OFFER],
    ['no option of a part made', {}, BRACKET_OFFER],
  ])('opens no form for %s', async (_what, selection, offer) => {
    offers(offer)
    vi.spyOn(QuotePayment, 'findOne').mockResolvedValue(null)

    expect(await startCheckout(TOKEN, selection, 'https://x.test')).toEqual({
      failure: 'incomplete',
    })
    expect(mocks.createCheckoutSession).not.toHaveBeenCalled()
  })
})

describe('recordPaidSession', () => {
  /** An unrecorded payment for the bracket at 50 · Rush, at $325. */
  const payment = (lines: Array<unknown> = [CHOSEN]) =>
    Object.assign(new QuotePayment(), {
      id: 'payment-1',
      revisionId: 'revision-1',
      stripeSessionId: 'cs_1',
      amount: 32500,
      currency: 'USD',
      lines,
      charges: [],
      expedite: null,
      paidAt: null,
      refundedAt: null,
      save: vi.fn(),
    })

  const refundsAsChanged = async (paid: QuotePayment) => {
    vi.spyOn(QuotePayment, 'findOne').mockResolvedValue(paid)

    expect(await recordPaidSession('cs_1')).toBe('refunded')
    expect(mocks.refundCheckoutSession).toHaveBeenCalledOnce()
    expect(paid.refundReason).toBe('changed')
  }

  beforeEach(() => {
    mocks.retrieveCheckoutSession.mockResolvedValue({
      id: 'cs_1',
      status: 'complete',
      payment_status: 'paid',
      amount_total: 32500,
      currency: 'usd',
    })
  })

  it('gives the money back when the option’s markup changed while the form was open', async () => {
    offers(changeOption(BRACKET_OFFER, 'q4.d3', (option) => ({ ...option, markupPercent: 35 })))

    await refundsAsChanged(payment())
  })

  it('gives the money back when the option was removed while the form was open', async () => {
    offers(removeOption(BRACKET_OFFER, 'q4.d3'))

    await refundsAsChanged(payment())
  })

  it('gives the money back for a form opened before quote options, which names no option', async () => {
    await refundsAsChanged(payment([KEPT_BEFORE_OPTIONS]))
  })

  it('keeps a payment the quote still comes to', async () => {
    vi.spyOn(QuotePayment, 'findOne').mockResolvedValue(payment())
    mocks.manager.findOne.mockResolvedValue(null)
    mocks.manager.update.mockResolvedValue({ affected: 1 })

    expect(await recordPaidSession('cs_1')).toBe('paid')
    expect(mocks.refundCheckoutSession).not.toHaveBeenCalled()
  })
})

describe('businessReady', () => {
  it('takes no money without Stripe', async () => {
    takes.nothing()

    expect(await businessReady('workspace-1')).toBe(false)
  })

  it('takes money for one business as soon as Stripe is set up', async () => {
    expect(await businessReady('workspace-1')).toBe(true)
  })

  it.each([true, false])(
    'takes money for a business paid out to when the payouts say %s',
    async (canCharge) => {
      const payouts = fakePayouts({ canCharge: vi.fn(async () => canCharge) })
      takes.payouts(payouts)

      expect(await businessReady('workspace-1')).toBe(canCharge)
      expect(payouts.canCharge).toHaveBeenCalledWith('workspace-1')
    },
  )
})
