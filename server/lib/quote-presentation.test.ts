import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_TEMPLATE_CONFIG } from '../../src/quote-templates/model'
import { quoteOutputSegments } from '../../src/quote-templates/server'
import { buildQuotePresentation } from './quote-presentation'
import { partFingerprint } from './plan-hash'

/** The fingerprint of the parts' inputs as the tests set them: nothing chosen, nothing stated. */
const CURRENT = partFingerprint(
  { machiningStock: null, materialId: null, machineProfileId: null, toolCrib: null },
  null,
)

const mocks = vi.hoisted(() => ({
  getDb: vi.fn(),
  findQuote: vi.fn(),
  findRevision: vi.fn(),
  findCustomer: vi.fn(),
  findParts: vi.fn(),
  findEstimates: vi.fn(),
  workspaceWithLogo: vi.fn(),
  /** The parts' edited plans; none unless a test says otherwise. */
  drafts: [] as Array<{
    partId: string
    setups: Array<unknown>
    doneRegions: Array<number>
    doneKernelVersion: string | null
    kernelVersion: string | null
  }>,
}))

vi.mock('../data/db', () => ({ getDb: mocks.getDb }))
vi.mock('../data/entities/quote', () => ({ Quote: { findOne: mocks.findQuote } }))
vi.mock('../data/entities/quote-revision', () => ({
  QuoteRevision: { findOne: mocks.findRevision },
}))
vi.mock('../data/entities/customer', () => ({ Customer: { findOne: mocks.findCustomer } }))
vi.mock('../data/entities/part', () => ({ Part: { find: mocks.findParts } }))
vi.mock('../data/entities/part-estimate', () => ({
  PartEstimate: { find: mocks.findEstimates },
}))
vi.mock('../data/entities/part-plan-draft', () => ({
  PartPlanDraft: { find: async () => mocks.drafts },
}))
vi.mock('./workspace-logo', () => ({ workspaceWithLogo: mocks.workspaceWithLogo }))

beforeEach(() => {
  vi.resetAllMocks()
  mocks.drafts = []
  mocks.getDb.mockResolvedValue(undefined)
  mocks.findQuote.mockResolvedValue({
    customerId: 'customer',
    reference: 'Q-42',
    createdAt: new Date('2026-09-22T00:00:00Z'),
    dueAt: null,
  })
  mocks.findRevision.mockResolvedValue({
    number: 1,
    pricing: null,
    customerNote: null,
    lockedAt: null,
    lineItems: [{ id: 'shipping', name: 'Shipping', quantity: 1, unitPrice: 12 }],
  })
  mocks.workspaceWithLogo.mockResolvedValue({
    currency: 'USD',
    fromName: 'Shop',
    fromAddress: null,
    senderEmail: null,
  })
  mocks.findCustomer.mockResolvedValue({
    id: 'customer',
    companyName: 'Acme',
    firstName: null,
    lastName: null,
    email: null,
    phone: null,
    address: null,
  })
  mocks.findParts.mockResolvedValue(partRows({ ready: APPROVED }))
  mocks.findEstimates.mockResolvedValue([
    {
      partId: 'ready',
      baseline: { partId: 'ready', planId: 'plan', setups: [], fingerprint: CURRENT },
      baselineFetchedAt: new Date('2026-09-22T00:00:00Z'),
      patches: {},
      userLines: [],
    },
    {
      partId: 'pending',
      baseline: null,
    },
  ])
})

const APPROVED = new Date('2026-09-22T00:00:00Z')

/**
 * The two parts, each an assembly of one: in Quote unless `stages` says, approved where `approved`
 * gives a date.
 */
const partRows = (
  approved: Partial<Record<'ready' | 'pending', Date>>,
  stages: Partial<Record<'ready' | 'pending', string>> = {},
) =>
  (['ready', 'pending'] as const).map((id) => ({
    id,
    assemblyId: `assembly-${id}`,
    assembly: {
      stage: stages[id] ?? 'quote',
      completedAt: approved[id] ?? null,
      quantity: 1,
      noQuote: false,
    },
    shapeCount: 1,
    stockBodiesTaken: 0,
    countOverride: null,
    name: id === 'ready' ? 'Ready part' : 'Pending part',
    materialId: null,
    machineProfileId: null,
    toolCrib: [],
    estimateProfileId: null,
    material: null,
    length: null,
    width: null,
    height: null,
    runFingerprint: null,
    machiningStock: null,
    pipeline: 'ready',
    pipelineError: null,
  }))

describe('buildQuotePresentation', () => {
  it('keeps completed parts and charges in draft exports while naming omitted parts', async () => {
    const result = await buildQuotePresentation('workspace', 'quote', 'revision', true)

    expect(typeof result).toBe('object')
    if (typeof result === 'string') {
      throw new Error(result)
    }
    expect(result.model.options.map((line) => line.name)).toEqual(['Ready part'])
    expect(result.model.additionalCharges.map((line) => line.name)).toEqual(['Shipping'])
    expect(result.model.incompletePartNames).toEqual(['Pending part'])
    expect(result.model.grandTotal).toBe(12)
    expect(quoteOutputSegments(DEFAULT_TEMPLATE_CONFIG, result.model)[0]).toMatchObject({
      kind: 'paragraph',
      parts: [{ text: expect.stringContaining('Pending part') }],
    })
  })

  it('leaves out a part whose plan changed since it was priced, however complete it was', async () => {
    // Edited since it was priced: a folder stated, which its times are not of.
    mocks.drafts = [
      {
        partId: 'ready',
        setups: [
          { id: 's-1', name: 'Top', direction: { x: 0, y: 0, z: 1 }, features: [], groups: [] },
        ],
        doneRegions: [],
        doneKernelVersion: null,
        kernelVersion: '0.17.0',
      },
    ]
    const priced = {
      baseline: { planId: 'plan', setups: [], fingerprint: CURRENT },
      baselineFetchedAt: new Date('2026-09-22T00:00:00Z'),
      patches: {},
      userLines: [],
    }
    mocks.findParts.mockResolvedValue(partRows({ ready: APPROVED, pending: APPROVED }))
    mocks.findEstimates.mockResolvedValue([
      { partId: 'ready', ...priced },
      { partId: 'pending', ...priced },
    ])
    const result = await buildQuotePresentation('workspace', 'quote', 'revision', true)
    if (typeof result === 'string') {
      throw new Error(result)
    }
    expect(result.model.options.map((line) => line.name)).toEqual(['Pending part'])
    expect(result.model.incompletePartNames).toEqual(['Ready part'])
  })

  it('leaves out a part whose estimate is complete but which was not moved to Quote', async () => {
    mocks.findParts.mockResolvedValue(
      partRows({ ready: APPROVED, pending: APPROVED }, { ready: 'estimate' }),
    )
    const priced = {
      baseline: { planId: 'plan', setups: [], fingerprint: CURRENT },
      baselineFetchedAt: new Date('2026-09-22T00:00:00Z'),
      patches: {},
      userLines: [],
    }
    mocks.findEstimates.mockResolvedValue([
      { partId: 'ready', ...priced },
      { partId: 'pending', ...priced },
    ])
    const result = await buildQuotePresentation('workspace', 'quote', 'revision', true)
    if (typeof result === 'string') {
      throw new Error(result)
    }
    expect(result.model.incompletePartNames).toEqual(['Ready part'])
  })

  it('leaves a priced part still in Estimate off a draft, as the quote page does', async () => {
    const priced = {
      baseline: { planId: 'plan', setups: [], fingerprint: CURRENT },
      baselineFetchedAt: new Date('2026-09-22T00:00:00Z'),
      patches: {},
      userLines: [],
    }
    // Priced from its confirmed plan, but the pending part's assembly not approved.
    mocks.findParts.mockResolvedValue(partRows({ ready: APPROVED }))
    mocks.findEstimates.mockResolvedValue([
      { partId: 'ready', ...priced },
      { partId: 'pending', ...priced },
    ])
    const result = await buildQuotePresentation('workspace', 'quote', 'revision', true)
    if (typeof result === 'string') {
      throw new Error(result)
    }
    expect(result.model.options.map((line) => line.name)).toEqual(['Ready part'])
    expect(result.model.incompletePartNames).toEqual(['Pending part'])
  })

  it('still refuses a customer email until every part is complete', async () => {
    expect(await buildQuotePresentation('workspace', 'quote', 'revision')).toBe('not_ready')
  })

  it('names a customer with no company and no name "Customer"', async () => {
    mocks.findCustomer.mockResolvedValue({
      id: 'customer',
      companyName: null,
      firstName: null,
      lastName: null,
      email: null,
      phone: null,
      address: null,
    })

    const result = await buildQuotePresentation('workspace', 'quote', 'revision', true)

    if (typeof result === 'string') {
      throw new Error(result)
    }
    expect(result.model.recipient.name).toBe('Customer')
  })
})

describe('buildQuotePresentation, by assembly', () => {
  const priced = {
    baseline: { planId: 'plan', setups: [], fingerprint: CURRENT },
    baselineFetchedAt: new Date('2026-09-22T00:00:00Z'),
    patches: {},
    userLines: [],
  }
  /** A fixture of a bracket ×1 and a bolt ×4, approved, and the ready part on its own. */
  const fixtureRows = () => {
    const [ready, bracket] = partRows({ ready: APPROVED, pending: APPROVED })
    const fixture = {
      ...bracket!.assembly,
      id: 'fixture',
      name: 'Fixture',
    }
    return [
      ready,
      { ...bracket, id: 'bracket', name: 'Bracket', assemblyId: 'fixture', assembly: fixture },
      {
        ...bracket,
        id: 'bolt',
        name: 'Bolt',
        assemblyId: 'fixture',
        assembly: fixture,
        shapeCount: 4,
        stockBodiesTaken: 0,
      },
    ]
  }

  beforeEach(() => {
    mocks.findParts.mockResolvedValue(fixtureRows())
    mocks.findEstimates.mockResolvedValue(
      ['ready', 'bracket', 'bolt'].map((partId) => ({ partId, ...priced })),
    )
  })

  it('reads only assemblies not set to No quote', async () => {
    await buildQuotePresentation('workspace', 'quote', 'revision', true)
    expect(mocks.findParts).toHaveBeenCalledWith(
      expect.objectContaining({ where: { revisionId: 'revision', assembly: { noQuote: false } } }),
    )
  })

  it('gives an assembly one line with its parts, and a part alone its own', async () => {
    const result = await buildQuotePresentation('workspace', 'quote', 'revision')
    if (typeof result === 'string') {
      throw new Error(result)
    }
    expect(
      result.model.options.map(({ id, name, kind, options }) => ({
        id,
        name,
        kind,
        parts: options.map((option) =>
          option.parts.map(({ id: partId, pieces }) => [partId, pieces]),
        ),
      })),
    ).toEqual([
      { id: 'ready', name: 'Ready part', kind: 'part', parts: [[]] },
      {
        id: 'fixture',
        name: 'Fixture',
        kind: 'assembly',
        parts: [
          [
            ['bracket', 1],
            ['bolt', 4],
          ],
        ],
      },
    ])
  })

  it('leaves a whole assembly off a draft while any part of it is unsigned, naming it', async () => {
    // The bolt's plan edited since it was priced: its times are not of it.
    mocks.drafts = [
      {
        partId: 'bolt',
        setups: [
          { id: 's-1', name: 'Top', direction: { x: 0, y: 0, z: 1 }, features: [], folders: [] },
        ],
        doneRegions: [],
        doneKernelVersion: null,
        kernelVersion: '0.17.0',
      },
    ]
    const result = await buildQuotePresentation('workspace', 'quote', 'revision', true)
    if (typeof result === 'string') {
      throw new Error(result)
    }
    expect(result.model.options.map((line) => line.name)).toEqual(['Ready part'])
    expect(result.model.incompletePartNames).toEqual(['Fixture'])
    expect(await buildQuotePresentation('workspace', 'quote', 'revision')).toBe('not_ready')
  })

  it('leaves out a part counted 0, and reads an assembly left with one part ×1 as that part', async () => {
    const [ready, bracket, bolt] = fixtureRows()
    mocks.findParts.mockResolvedValue([ready, bracket, { ...bolt, countOverride: 0 }])
    const result = await buildQuotePresentation('workspace', 'quote', 'revision')
    if (typeof result === 'string') {
      throw new Error(result)
    }
    expect(result.model.options.map(({ id, name, kind }) => ({ id, name, kind }))).toEqual([
      { id: 'ready', name: 'Ready part', kind: 'part' },
      { id: 'bracket', name: 'Bracket', kind: 'part' },
    ])
    expect(JSON.stringify(result.model)).not.toContain('Bolt')
  })
})
