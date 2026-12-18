import type { EntityManager } from 'typeorm'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { BRACKET, PLATE, linesOf } from '../../src/pay/pay-fixtures'
import type { CustomerAssembly } from '../../src/quotes/offer'
import type { PricedRevision } from './payments'
import { markQuoteWon } from './quote-won'
import type * as Payments from './payments'
import type * as Db from '../data/db'

const mocks = vi.hoisted(() => ({
  moveQuoteStage: vi.fn(),
  priceRevision: vi.fn(),
  save: vi.fn(),
  /** How each transaction ended: its answer kept, or its refusal undone. */
  transactions: [] as Array<'committed' | 'rolled back'>,
}))

// Only payments' own pricing runs here; what the rest of the module calls out to is not loaded.
vi.mock('./workspace-logo', () => ({}))
vi.mock('./payment-notifications', () => ({}))
vi.mock('./part-estimates', () => ({}))
vi.mock('./part-pipeline', () => ({}))
vi.mock('./profiles', () => ({}))
vi.mock('./purchase-order-notifications', () => ({}))
vi.mock('./purchase-orders', () => ({}))
vi.mock('./templates', () => ({}))
vi.mock('./quote-writes', () => ({
  moveQuoteStage: mocks.moveQuoteStage,
  isStageRefusal: (moved: unknown) =>
    typeof moved === 'string' || (typeof moved === 'object' && moved !== null && 'error' in moved),
}))
vi.mock('./payments', async (importOriginal) => ({
  ...(await importOriginal<typeof Payments>()),
  priceRevision: mocks.priceRevision,
}))
vi.mock('../data/db', async (importOriginal) => ({
  ...(await importOriginal<typeof Db>()),
  getDb: async () => ({
    transaction: async (run: (manager: EntityManager) => Promise<unknown>) => {
      try {
        const answer = await run(MANAGER)
        mocks.transactions.push('committed')
        return answer
      } catch (error) {
        mocks.transactions.push('rolled back')
        throw error
      }
    },
  }),
}))

const MANAGER = { save: mocks.save } as unknown as EntityManager

/** The revision as `priceRevision` prices it: these assemblies, every option of each. */
const pricedOf = (...assemblies: Array<CustomerAssembly>): PricedRevision => ({
  currency: 'USD',
  lines: linesOf(...assemblies),
  parts: new Map(
    assemblies.flatMap((assembly) =>
      assembly.parts.map((part) => [
        part.partId,
        { assemblyId: assembly.id, name: part.name, count: part.count, offer: part.offer },
      ]),
    ),
  ),
  charges: [],
})

/** The bracket at 50 · Rush: the last of its four options. */
const RUSH_50 = { bracket: { quantityId: 'q4', deliveryId: 'd3' } }

let revision: { id: string; wonLines: unknown }

beforeEach(() => {
  vi.resetAllMocks()
  mocks.transactions.length = 0
  revision = { id: 'rev-1', wonLines: null }
  mocks.moveQuoteStage.mockResolvedValue(revision)
  mocks.priceRevision.mockResolvedValue(pricedOf(PLATE))
})

describe('markQuoteWon', () => {
  it('moves the open revision to Won under the transaction it prices in', async () => {
    await markQuoteWon('workspace-1', 'quote-1', null)

    expect(mocks.moveQuoteStage).toHaveBeenCalledWith(
      MANAGER,
      'workspace-1',
      'quote-1',
      'won',
      undefined,
    )
    expect(mocks.priceRevision).toHaveBeenCalledWith(revision, 'workspace-1', MANAGER)
  })

  it('moves the revision the shop names, not whichever is open', async () => {
    await markQuoteWon('workspace-1', 'quote-1', null, 'rev-1')

    expect(mocks.moveQuoteStage).toHaveBeenCalledWith(
      MANAGER,
      'workspace-1',
      'quote-1',
      'won',
      'rev-1',
    )
  })

  it.each(['not_found', 'ordered', 'not_priced'] as const)(
    'answers a move refused as %s, pricing and keeping nothing',
    async (refusal) => {
      mocks.moveQuoteStage.mockResolvedValue(refusal)

      expect(await markQuoteWon('workspace-1', 'quote-1', null)).toBe(refusal)
      expect(mocks.priceRevision).not.toHaveBeenCalled()
      expect(mocks.save).not.toHaveBeenCalled()
    },
  )

  it('keeps the only option of every line without being told it', async () => {
    expect(await markQuoteWon('workspace-1', 'quote-1', null)).toBe('saved')

    expect(revision.wonLines).toMatchObject([
      { assemblyId: 'plate', quantity: 5, parts: [{ partId: 'plate', pieces: 5 }] },
    ])
    expect(mocks.save).toHaveBeenCalledWith(revision)
    expect(mocks.transactions).toEqual(['committed'])
  })

  it('keeps the option the shop names of a line with more than one', async () => {
    mocks.priceRevision.mockResolvedValue(pricedOf(BRACKET))

    expect(await markQuoteWon('workspace-1', 'quote-1', RUSH_50)).toBe('saved')

    expect(revision.wonLines).toMatchObject([
      {
        assemblyId: 'bracket',
        quantity: 50,
        parts: [{ quantityId: 'q4', deliveryId: 'd3', delivery: { name: 'Rush' } }],
      },
    ])
  })

  it('asks which option where a line has more than one, and undoes the move', async () => {
    const priced = pricedOf(PLATE, BRACKET)
    mocks.priceRevision.mockResolvedValue(priced)

    expect(await markQuoteWon('workspace-1', 'quote-1', null)).toEqual({
      error: 'choice_needed',
      message: 'Choose the option the customer ordered.',
      currency: 'USD',
      lines: priced.lines,
    })
    expect(mocks.save).not.toHaveBeenCalled()
    expect(mocks.transactions).toEqual(['rolled back'])
  })

  it('asks again where the option named is no longer offered', async () => {
    mocks.priceRevision.mockResolvedValue(pricedOf(BRACKET))

    const answer = await markQuoteWon('workspace-1', 'quote-1', {
      bracket: { quantityId: 'gone', deliveryId: 'd3' },
    })

    expect(answer).toMatchObject({ error: 'choice_needed' })
    expect(mocks.transactions).toEqual(['rolled back'])
  })

  it('refuses a revision it cannot price, and undoes the move', async () => {
    mocks.priceRevision.mockResolvedValue('not_priced')

    expect(await markQuoteWon('workspace-1', 'quote-1', null)).toBe('not_priced')
    expect(mocks.transactions).toEqual(['rolled back'])
  })

  it('lets any other failure through', async () => {
    mocks.priceRevision.mockRejectedValue(new Error('connection lost'))

    await expect(markQuoteWon('workspace-1', 'quote-1', null)).rejects.toThrow('connection lost')
  })
})
