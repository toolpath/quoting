import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Customer } from '../data/entities/customer'
import { Workspace } from '../data/entities/workspace'
import { Part } from '../data/entities/part'
import { QuoteRevision } from '../data/entities/quote-revision'
import { createQuote, createRevision } from './quote-writes'

const LEAD_TIME = { businessDays: 15, expedite: [{ daysFaster: 3, markupPercent: 20 }] }

/**
 * A transaction manager that finds what it is told and saves what it is given: `create` hands the
 * fields back, `save` keeps them, and the open revision is the one the test names.
 */
const mocks = vi.hoisted(() => ({
  manager: {
    findOne: vi.fn(),
    find: vi.fn(),
    exists: vi.fn(),
    create: vi.fn(),
    save: vi.fn(),
    update: vi.fn(),
    createQueryBuilder: vi.fn(),
  },
}))

vi.mock('../data/db', () => ({
  getDb: async () => ({
    manager: mocks.manager,
    transaction: (work: (manager: typeof mocks.manager) => unknown) => work(mocks.manager),
  }),
}))

/** A revision row, whose own `save` is watched. */
const revisionRow = (fields: Partial<QuoteRevision>): QuoteRevision =>
  Object.assign(new QuoteRevision(), { save: vi.fn() }, fields)

/** The open revision the quote's lookup finds. */
const opens = (revision: QuoteRevision) => {
  const query = {
    innerJoin: () => query,
    where: () => query,
    andWhere: () => query,
    getOne: async () => revision,
  }
  mocks.manager.createQueryBuilder.mockReturnValue(query)
}

/** Every revision handed to `save` that was made with `create`, in order. */
const savedRevisions = () =>
  mocks.manager.save.mock.calls
    .map(([entity]) => entity as { quoteId?: string; number?: number; leadTime?: unknown })
    .filter((entity) => entity.number !== undefined && entity.quoteId !== undefined)

beforeEach(() => {
  vi.resetAllMocks()
  mocks.manager.create.mockImplementation((_entity: unknown, fields: object) => ({ ...fields }))
  mocks.manager.save.mockImplementation(async (entity: object) => ({ id: 'saved', ...entity }))
  mocks.manager.find.mockResolvedValue([])
  mocks.manager.exists.mockResolvedValue(false)
})

describe('createQuote', () => {
  it('starts the first revision at the shop’s default lead time', async () => {
    mocks.manager.findOne.mockImplementation(async (entity: unknown) =>
      entity === Customer
        ? { id: 'customer-1' }
        : entity === Workspace
          ? { leadTime: LEAD_TIME }
          : null,
    )

    await createQuote('workspace-1', { customerId: 'customer-1' })

    expect(savedRevisions()).toEqual([expect.objectContaining({ number: 1, leadTime: LEAD_TIME })])
  })

  it('quotes none when the shop has no default', async () => {
    mocks.manager.findOne.mockImplementation(async (entity: unknown) =>
      entity === Customer ? { id: 'customer-1' } : entity === Workspace ? { leadTime: null } : null,
    )

    await createQuote('workspace-1', { customerId: 'customer-1' })

    expect(savedRevisions()).toEqual([expect.objectContaining({ number: 1, leadTime: null })])
  })

  it('reports a reference the workspace already uses as a duplicate, not an error', async () => {
    mocks.manager.findOne.mockResolvedValue({ id: 'customer-1' })
    // Postgres' unique violation, as the driver raises it.
    mocks.manager.save.mockRejectedValue(
      Object.assign(new Error('duplicate key'), { code: '23505' }),
    )

    await expect(
      createQuote('workspace-1', { customerId: 'customer-1', reference: 'Q-1' }),
    ).resolves.toBe('duplicate_reference')
  })

  it('still throws any other failure', async () => {
    mocks.manager.findOne.mockResolvedValue({ id: 'customer-1' })
    mocks.manager.save.mockRejectedValue(new Error('connection lost'))

    await expect(createQuote('workspace-1', { customerId: 'customer-1' })).rejects.toThrow(
      'connection lost',
    )
  })
})

describe('createRevision', () => {
  it('carries the lead time to the next revision', async () => {
    opens(
      revisionRow({
        id: 'revision-1',
        quoteId: 'quote-1',
        number: 1,
        lineItems: [],
        leadTime: LEAD_TIME,
      }),
    )

    await createRevision('workspace-1', 'quote-1')

    expect(savedRevisions()).toContainEqual(
      expect.objectContaining({ number: 2, leadTime: LEAD_TIME }),
    )
  })

  it('starts a revision with no lead time of its own from the shop’s default', async () => {
    const fallback = { businessDays: 10, expedite: [] }
    mocks.manager.findOne.mockImplementation(async (entity: unknown) =>
      entity === Workspace ? { leadTime: fallback } : null,
    )
    opens(revisionRow({ id: 'revision-1', quoteId: 'quote-1', number: 1, lineItems: [] }))

    await createRevision('workspace-1', 'quote-1')

    expect(savedRevisions()).toContainEqual(
      expect.objectContaining({ number: 2, leadTime: fallback }),
    )
    expect(mocks.manager.findOne).toHaveBeenCalledWith(
      Workspace,
      expect.objectContaining({ where: { id: 'workspace-1' } }),
    )
  })

  it('copies the directions analysis a part waits on, and the report version it has', async () => {
    opens(
      revisionRow({
        id: 'revision-1',
        quoteId: 'quote-1',
        number: 1,
        lineItems: [],
        leadTime: LEAD_TIME,
      }),
    )
    // The same Toolpath part, so the directions being added to it are the copy's too.
    mocks.manager.find.mockImplementation(async (entity: unknown) =>
      entity === Part
        ? [
            {
              id: 'part-1',
              pipeline: 'ready',
              pipelineJobId: null,
              directionsJobId: 'job-directions',
              directionsAsked: [{ x: 1, y: 0, z: 0 }],
              directionsVersion: 3,
            },
          ]
        : [],
    )

    await createRevision('workspace-1', 'quote-1')

    // What that analysis was asked for travels with it, so the copy does not send it again.
    expect(mocks.manager.save).toHaveBeenCalledWith(
      expect.objectContaining({
        revisionId: 'saved',
        directionsJobId: 'job-directions',
        directionsAsked: [{ x: 1, y: 0, z: 0 }],
        directionsVersion: 3,
      }),
    )
  })

  it('copies the DFM rule sets a part chose: it is checked against the same rules', async () => {
    opens(revisionRow({ id: 'revision-1', quoteId: 'quote-1', number: 1, lineItems: [] }))
    mocks.manager.find.mockImplementation(async (entity: unknown) =>
      entity === Part
        ? [
            {
              id: 'part-1',
              pipeline: 'ready',
              pipelineJobId: null,
              dfmRuleSetIds: ['set-1', 'set-2'],
            },
          ]
        : [],
    )

    await createRevision('workspace-1', 'quote-1')

    expect(mocks.manager.save).toHaveBeenCalledWith(
      expect.objectContaining({ revisionId: 'saved', dfmRuleSetIds: ['set-1', 'set-2'] }),
    )
  })

  it('takes the locked part off its job, and off what that job had planned', async () => {
    opens(
      revisionRow({
        id: 'revision-1',
        quoteId: 'quote-1',
        number: 1,
        lineItems: [],
        leadTime: LEAD_TIME,
      }),
    )
    mocks.manager.find.mockImplementation(async (entity: unknown) =>
      entity === Part
        ? [{ id: 'part-1', pipeline: 'planning', pipelineJobId: 'job-1', plannedJobId: 'job-1' }]
        : [],
    )

    await createRevision('workspace-1', 'quote-1')

    expect(mocks.manager.update).toHaveBeenCalledWith(
      Part,
      { id: 'part-1' },
      expect.objectContaining({ pipelineJobId: null, plannedJobId: null }),
    )
    // The copy waits on the same job, and notes what it has planned for itself.
    const copy = mocks.manager.save.mock.calls
      .map(([entity]) => entity as Record<string, unknown>)
      .find((entity) => entity.revisionId === 'saved')
    expect(copy).toMatchObject({ pipelineJobId: 'job-1' })
    expect(copy).not.toHaveProperty('plannedJobId')
  })
})
