import { IsNull, Not } from 'typeorm'
import { beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'
import { Customer } from '../data/entities/customer'
import { Quote } from '../data/entities/quote'
import { QuotePayment } from '../data/entities/quote-payment'
import { QuotePurchaseOrder } from '../data/entities/quote-purchase-order'
import { QuoteRevision } from '../data/entities/quote-revision'
import { buildPackingSlip } from './packing-slip'

const mocks = vi.hoisted(() => ({
  workspaceWithLogo: vi.fn(),
  revisionStatus: vi.fn(),
}))

vi.mock('../data/db', () => ({ getDb: async () => undefined }))
vi.mock('./workspace-logo', () => ({ workspaceWithLogo: mocks.workspaceWithLogo }))
vi.mock('./revision-status', () => ({ revisionStatus: mocks.revisionStatus }))

const WORKSPACE_ID = 'workspace-1'
const QUOTE_ID = 'quote-1'
const REVISION_ID = 'revision-1'
const ORDERED_AT = new Date('2026-11-20T15:00:00.000Z')

const WORKSPACE = { id: WORKSPACE_ID, fromName: 'Tool Shop', fromAddress: '1 Mill Road' }
const CUSTOMER = {
  id: 'customer-1',
  firstName: 'Ada',
  lastName: 'Byron',
  companyName: 'Acme',
  address: '9 Dock Street',
}

/** A line as an order keeps it since quote options: the option chosen, named on its part. */
const ORDERED_LINE = {
  assemblyId: 'bracket',
  name: 'Bracket',
  quantity: 50,
  total: 650,
  parts: [
    {
      partId: 'bracket',
      name: 'Bracket',
      count: 1,
      pieces: 50,
      total: 650,
      quantityId: 'q4',
      deliveryId: 'd3',
      delivery: { name: 'Rush', businessDays: 7 },
    },
  ],
}

const findsRevision = (outcome: 'won' | 'lost' | null) =>
  vi
    .spyOn(QuoteRevision, 'findOne')
    .mockResolvedValue({ id: REVISION_ID, number: 2, outcome } as QuoteRevision)

let findQuote: MockInstance<(typeof Quote)['findOne']>
let findPayment: MockInstance<(typeof QuotePayment)['findOne']>
let findPurchaseOrder: MockInstance<(typeof QuotePurchaseOrder)['findOne']>

beforeEach(() => {
  vi.restoreAllMocks()
  mocks.workspaceWithLogo.mockReset().mockResolvedValue(WORKSPACE)
  mocks.revisionStatus.mockReset().mockResolvedValue('won')
  findQuote = vi
    .spyOn(Quote, 'findOne')
    .mockResolvedValue({ id: QUOTE_ID, reference: 'Q-42', customerId: CUSTOMER.id } as Quote)
  findsRevision('won')
  vi.spyOn(Customer, 'findOne').mockResolvedValue(CUSTOMER as Customer)
  findPayment = vi.spyOn(QuotePayment, 'findOne').mockResolvedValue(null)
  findPurchaseOrder = vi.spyOn(QuotePurchaseOrder, 'findOne').mockResolvedValue(null)
})

const build = () => buildPackingSlip(WORKSPACE_ID, QUOTE_ID, REVISION_ID)

describe('buildPackingSlip', () => {
  it('finds nothing for a quote of another organization', async () => {
    findQuote.mockResolvedValue(null)

    expect(await build()).toBe('not_found')
    expect(findQuote).toHaveBeenCalledWith({ where: { id: QUOTE_ID, workspaceId: WORKSPACE_ID } })
    expect(QuoteRevision.findOne).not.toHaveBeenCalled()
  })

  it('finds nothing for a revision of another quote', async () => {
    vi.spyOn(QuoteRevision, 'findOne').mockResolvedValue(null)

    expect(await build()).toBe('not_found')
    expect(QuoteRevision.findOne).toHaveBeenCalledWith({
      where: { id: REVISION_ID, quoteId: QUOTE_ID },
    })
  })

  it.each(['new', 'estimated', 'sent', 'lost'] as const)(
    'refuses a revision whose status is %s',
    async (status) => {
      mocks.revisionStatus.mockResolvedValue(status)

      expect(await build()).toBe('not_won')
      expect(findPayment).not.toHaveBeenCalled()
    },
  )

  // Won as the quote page reads it: a sign-off taken back after Won reads new, and offers no slip.
  it('refuses a revision stamped won whose status is not won', async () => {
    const revision = findsRevision('won')
    mocks.revisionStatus.mockResolvedValue('new')

    expect(await build()).toBe('not_won')
    expect(mocks.revisionStatus).toHaveBeenCalledWith(
      expect.objectContaining({ id: REVISION_ID, outcome: 'won' }),
    )
    expect(revision).toHaveBeenCalled()
    expect(findPayment).not.toHaveBeenCalled()
  })

  it('finds nothing where the quote’s customer is not the organization’s', async () => {
    findPayment.mockResolvedValue({ lines: [ORDERED_LINE], paidAt: ORDERED_AT } as QuotePayment)
    const findCustomer = vi.spyOn(Customer, 'findOne').mockResolvedValue(null)

    expect(await build()).toBe('not_found')
    expect(findCustomer).toHaveBeenCalledWith({
      where: { id: CUSTOMER.id, workspaceId: WORKSPACE_ID },
    })
  })

  it('finds nothing where the organization is gone', async () => {
    findPayment.mockResolvedValue({ lines: [ORDERED_LINE], paidAt: ORDERED_AT } as QuotePayment)
    mocks.workspaceWithLogo.mockResolvedValue(null)

    expect(await build()).toBe('not_found')
    expect(mocks.workspaceWithLogo).toHaveBeenCalledWith(WORKSPACE_ID)
  })

  it('reads a paid order off its payment, addressed from the shop to the customer', async () => {
    findPayment.mockResolvedValue({ lines: [ORDERED_LINE], paidAt: ORDERED_AT } as QuotePayment)

    const built = await build()

    expect(built).toEqual({
      workspace: WORKSPACE,
      slip: {
        reference: 'Q-42',
        revisionNumber: 2,
        orderedAt: ORDERED_AT.toISOString(),
        from: { name: 'Tool Shop', address: '1 Mill Road' },
        shipTo: { name: 'Acme', contact: 'Ada Byron', address: '9 Dock Street' },
        lines: [ORDERED_LINE],
      },
    })
    // A payment given back is no order.
    expect(findPayment).toHaveBeenCalledWith({
      where: { revisionId: REVISION_ID, paidAt: Not(IsNull()), refundedAt: IsNull() },
    })
  })

  it('reads a purchase order once the shop has confirmed it', async () => {
    findPurchaseOrder.mockResolvedValue({
      lines: [ORDERED_LINE],
      confirmedAt: ORDERED_AT,
    } as QuotePurchaseOrder)

    const built = await build()

    expect(built).toMatchObject({
      slip: { orderedAt: ORDERED_AT.toISOString(), lines: [ORDERED_LINE] },
    })
    expect(findPurchaseOrder).toHaveBeenCalledWith({
      where: { revisionId: REVISION_ID, confirmedAt: Not(IsNull()) },
    })
  })

  it('reads the options the shop recorded when it marked the quote won by hand', async () => {
    vi.spyOn(QuoteRevision, 'findOne').mockResolvedValue({
      id: REVISION_ID,
      number: 2,
      outcome: 'won',
      wonLines: [ORDERED_LINE],
    } as QuoteRevision)

    expect(await build()).toMatchObject({ slip: { orderedAt: null, lines: [ORDERED_LINE] } })
  })

  describe('which order it prints', () => {
    const PAID_LINE = { ...ORDERED_LINE, name: 'Paid bracket' }
    const PO_LINE = { ...ORDERED_LINE, name: 'Ordered bracket' }
    const RECORDED_LINE = { ...ORDERED_LINE, name: 'Recorded bracket' }
    const CONFIRMED_AT = new Date('2026-11-21T09:00:00.000Z')

    const recordsWonLines = () =>
      vi.spyOn(QuoteRevision, 'findOne').mockResolvedValue({
        id: REVISION_ID,
        number: 2,
        outcome: 'won',
        wonLines: [RECORDED_LINE],
      } as QuoteRevision)
    const paid = () =>
      findPayment.mockResolvedValue({ lines: [PAID_LINE], paidAt: ORDERED_AT } as QuotePayment)
    const confirmed = () =>
      findPurchaseOrder.mockResolvedValue({
        lines: [PO_LINE],
        confirmedAt: CONFIRMED_AT,
      } as QuotePurchaseOrder)

    // Marked won by hand, then paid: what the customer paid for, not the shop's record.
    it('prints the payment over the options recorded when it was marked won by hand', async () => {
      recordsWonLines()
      paid()

      expect(await build()).toMatchObject({
        slip: { orderedAt: ORDERED_AT.toISOString(), lines: [PAID_LINE] },
      })
    })

    it('prints a confirmed purchase order over the options recorded by hand', async () => {
      recordsWonLines()
      confirmed()

      expect(await build()).toMatchObject({
        slip: { orderedAt: CONFIRMED_AT.toISOString(), lines: [PO_LINE] },
      })
    })

    it('prints the payment over a confirmed purchase order', async () => {
      paid()
      confirmed()

      expect(await build()).toMatchObject({
        slip: { orderedAt: ORDERED_AT.toISOString(), lines: [PAID_LINE] },
      })
    })

    it('prints the payment over both a purchase order and the recorded options', async () => {
      recordsWonLines()
      paid()
      confirmed()

      expect(await build()).toMatchObject({
        slip: { orderedAt: ORDERED_AT.toISOString(), lines: [PAID_LINE] },
      })
    })
  })

  it('has no slip for a quote marked won by hand before its options were kept', async () => {
    expect(await build()).toBe('no_choice')
  })
})
