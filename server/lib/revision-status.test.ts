import type { PartState } from '@toolpath/quoting'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Part } from '../data/entities/part'
import type { QuoteRevision } from '../data/entities/quote-revision'
import { revisionStatus } from './revision-status'

const mocks = vi.hoisted(() => ({ partStandingsFor: vi.fn() }))

vi.mock('./part-pipeline', () => ({ partStandingsFor: mocks.partStandingsFor }))

const SIGNED_OFF: PartState = { kind: 'priced', review: 'approved', edited: false }
const UNSIGNED: PartState = { kind: 'priced', review: 'confirmed', edited: false }

const WON = {
  id: 'revision-1',
  sentAt: new Date('2026-11-01T00:00:00Z'),
  outcome: 'won',
} as Pick<QuoteRevision, 'id' | 'sentAt' | 'outcome'>

/** The revision's parts, one assembly each, standing as `states` says. */
const hasParts = (...states: Array<PartState>) => {
  const parts = states.map((_, index) => ({
    id: `part-${index}`,
    assemblyId: `assembly-${index}`,
    assembly: { noQuote: false },
    shapeCount: 1,
    stockBodiesTaken: 0,
    countOverride: null,
    unmarked: false,
  }))
  const builder = {
    innerJoinAndSelect: () => builder,
    where: vi.fn(() => builder),
    orderBy: () => builder,
    addOrderBy: () => builder,
    getMany: async () => parts,
  }
  vi.spyOn(Part, 'createQueryBuilder').mockReturnValue(builder as never)
  mocks.partStandingsFor.mockResolvedValue(
    new Map(states.map((state, index) => [`part-${index}`, { state }])),
  )
  return builder
}

afterEach(() => {
  vi.restoreAllMocks()
  mocks.partStandingsFor.mockReset()
})

describe('revisionStatus', () => {
  it('reads a revision won with every assembly signed off as won', async () => {
    const builder = hasParts(SIGNED_OFF, SIGNED_OFF)

    expect(await revisionStatus(WON)).toBe('won')
    expect(builder.where).toHaveBeenCalledWith('part.revisionId IN (:...revisionIds)', {
      revisionIds: [WON.id],
    })
  })

  // The stamp alone is not the status: a sign-off taken back reads new, as the quote page shows.
  it('reads a revision stamped won with an assembly not signed off as new', async () => {
    hasParts(SIGNED_OFF, UNSIGNED)

    expect(await revisionStatus(WON)).toBe('new')
  })

  it('reads a revision stamped won with no parts as new', async () => {
    hasParts()

    expect(await revisionStatus(WON)).toBe('new')
  })
})
