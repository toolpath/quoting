import { isDeepStrictEqual } from 'node:util'
import { In, IsNull, Not, type EntityManager, type FindOperator } from 'typeorm'
import { describe, expect, it, vi } from 'vitest'
import { Assembly } from '../data/entities/assembly'
import { Part } from '../data/entities/part'
import { QuotePayment } from '../data/entities/quote-payment'
import { QuotePurchaseOrder } from '../data/entities/quote-purchase-order'
import { QuoteRevision } from '../data/entities/quote-revision'
import { addPart, setQuoteStage } from './quote-writes'
import {
  isRevisionOrdered,
  orderedRevisionIds,
  unsendForChange,
  unsendIfEmpty,
} from './revision-holds'
import { insertShapeParts } from './shape-parts'
import { partFingerprint, plannedDraft } from './plan-hash'
import { quoteStatus } from '@toolpath/quoting'
import { toRevisionSummary } from './quotes'
import type * as PartPipeline from './part-pipeline'

const mocks = vi.hoisted(() => ({ transaction: vi.fn(), partStatesFor: vi.fn() }))
vi.mock('../data/db', () => ({ getDb: async () => ({ transaction: mocks.transaction }) }))
vi.mock('./part-pipeline', async (importOriginal) => ({
  ...(await importOriginal<typeof PartPipeline>()),
  partStatesFor: mocks.partStatesFor,
}))

/**
 * The rule adding a part has to satisfy, stated as the status it produces.
 *
 * `addPart` clears the revision's `sentAt` in the same transaction as the insert; these pin down
 * what that clearing is *for*, without needing a database to say it.
 */
describe('a quote that gains a part', () => {
  const sentWithEverythingEstimated = {
    sentAt: new Date('2026-09-02'),
    outcome: null,
    assemblyCount: 2,
    estimatedAssemblyCount: 2,
  }

  it('reads as sent while nothing has changed', () => {
    expect(quoteStatus(sentWithEverythingEstimated)).toBe('sent')
  })

  it('falls back to new once the stamps are cleared and a part is unestimated', () => {
    // What `addPart` leaves behind: a third part nobody has priced, and no claim that this
    // version was sent — because it was not, it did not exist.
    expect(
      quoteStatus({ sentAt: null, outcome: null, assemblyCount: 3, estimatedAssemblyCount: 2 }),
    ).toBe('new')
  })

  it('reads as new even if the stamp is left alone, which is the second guard', () => {
    // Same three parts, stamp untouched. Clearing it is still what `addPart` does — this says
    // the status would be right anyway, so the dashboard cannot call a quote Sent while it
    // carries a part the customer has never been shown a price for.
    expect(
      quoteStatus({ ...sentWithEverythingEstimated, assemblyCount: 3, estimatedAssemblyCount: 2 }),
    ).toBe('new')
  })

  it('reaches estimated again once the new part is signed off', () => {
    expect(
      quoteStatus({ sentAt: null, outcome: null, assemblyCount: 3, estimatedAssemblyCount: 3 }),
    ).toBe('estimated')
  })
})

/**
 * A manager over a few stored rows, which answers `find` by the conditions it is given — so a
 * condition dropped from the rule shows up as a row wrongly found.
 */
const managerOverOrders = (rows: {
  payments?: Array<{ revisionId: string; paidAt: Date | null }>
  purchaseOrders?: Array<{ revisionId: string; confirmedAt: Date | null }>
}) => {
  const matches = (row: Record<string, unknown>, where: Record<string, unknown>) =>
    Object.entries(where).every(([field, condition]) =>
      isDeepStrictEqual(condition, Not(IsNull()))
        ? row[field] !== null
        : (condition as FindOperator<Array<string>>).value.includes(row[field] as string),
    )
  const find = vi.fn(async (target: unknown, { where }: { where: Record<string, unknown> }) => {
    const stored = target === QuotePayment ? rows.payments : rows.purchaseOrders
    return (stored ?? []).filter((row) => matches(row, where))
  })
  return { manager: { find } as unknown as EntityManager, find }
}

describe('isRevisionOrdered', () => {
  const paid = new Date('2026-10-01T12:00:00Z')

  it('is ordered once paid for', async () => {
    const { manager } = managerOverOrders({ payments: [{ revisionId: 'r1', paidAt: paid }] })

    expect(await isRevisionOrdered(manager, 'r1')).toBe(true)
  })

  it('is ordered once its purchase order is confirmed', async () => {
    const { manager } = managerOverOrders({
      purchaseOrders: [{ revisionId: 'r1', confirmedAt: paid }],
    })

    expect(await isRevisionOrdered(manager, 'r1')).toBe(true)
  })

  it('is open with a purchase order only uploaded, which the shop has not confirmed', async () => {
    const { manager } = managerOverOrders({
      purchaseOrders: [{ revisionId: 'r1', confirmedAt: null }],
    })

    expect(await isRevisionOrdered(manager, 'r1')).toBe(false)
  })

  it('is open with a payment started and never finished', async () => {
    const { manager } = managerOverOrders({ payments: [{ revisionId: 'r1', paidAt: null }] })

    expect(await isRevisionOrdered(manager, 'r1')).toBe(false)
  })

  it('is open when only another revision is ordered', async () => {
    const { manager } = managerOverOrders({ payments: [{ revisionId: 'r2', paidAt: paid }] })

    expect(await isRevisionOrdered(manager, 'r1')).toBe(false)
  })

  it('asks for paid payments and confirmed purchase orders, and nothing less', async () => {
    const { manager, find } = managerOverOrders({})

    await isRevisionOrdered(manager, 'r1')

    expect(find).toHaveBeenCalledWith(QuotePayment, {
      select: { revisionId: true },
      where: { revisionId: In(['r1']), paidAt: Not(IsNull()) },
    })
    expect(find).toHaveBeenCalledWith(QuotePurchaseOrder, {
      select: { revisionId: true },
      where: { revisionId: In(['r1']), confirmedAt: Not(IsNull()) },
    })
  })
})

describe('orderedRevisionIds', () => {
  const at = new Date('2026-10-01T12:00:00Z')

  it('finds each revision ordered either way, among many', async () => {
    const { manager } = managerOverOrders({
      payments: [{ revisionId: 'r1', paidAt: at }],
      purchaseOrders: [
        { revisionId: 'r2', confirmedAt: at },
        { revisionId: 'r3', confirmedAt: null },
      ],
    })

    expect(await orderedRevisionIds(manager, ['r1', 'r2', 'r3'])).toEqual(new Set(['r1', 'r2']))
  })

  it('asks nothing for no revisions', async () => {
    const { manager, find } = managerOverOrders({})

    expect(await orderedRevisionIds(manager, [])).toEqual(new Set())
    expect(find).not.toHaveBeenCalled()
  })
})

describe('toRevisionSummary', () => {
  const revision = { id: 'r1', number: 1, lockedAt: null, createdAt: new Date() } as QuoteRevision

  it('is locked once ordered, though no newer revision has replaced it', () => {
    expect(toRevisionSummary(revision, new Set(['r1'])).locked).toBe(true)
  })

  it('is open while unordered and not revised', () => {
    expect(toRevisionSummary(revision, new Set(['r2'])).locked).toBe(false)
  })
})

describe('unsendForChange', () => {
  /** A manager over one revision: what it reads, and what it writes. */
  const managerOver = (sentAt: Date | null) => {
    const updates: Array<unknown> = []
    const manager = {
      findOneBy: async () => ({ id: 'rev', sentAt }),
      update: async (_entity: unknown, where: unknown, set: unknown) => {
        updates.push([where, set])
      },
    } as unknown as EntityManager
    return { manager, updates }
  }

  it('passes a revision not sent, writing nothing', async () => {
    const { manager, updates } = managerOver(null)
    expect(await unsendForChange(manager, 'rev', false)).toBe(true)
    expect(updates).toEqual([])
  })

  it('refuses to unsend a sent revision unless told to, and unsends it when told', async () => {
    const sent = managerOver(new Date())
    expect(await unsendForChange(sent.manager, 'rev', false)).toBe('would_unsend')
    expect(sent.updates).toEqual([])
    expect(await unsendForChange(sent.manager, 'rev', true)).toBe(true)
    expect(sent.updates).toEqual([[{ id: 'rev' }, { sentAt: null, outcome: null, wonLines: null }]])
  })
})

describe('unsendIfEmpty', () => {
  const managerWith = (parts: number) => {
    const updates: Array<unknown> = []
    const manager = {
      count: async () => parts,
      update: async (_entity: unknown, where: unknown, set: unknown) => {
        updates.push([where, set])
      },
    } as unknown as EntityManager
    return { manager, updates }
  }

  it('unquotes and unsends a revision with no part left, and leaves one with parts alone', async () => {
    const empty = managerWith(0)
    await unsendIfEmpty(empty.manager, 'rev')
    expect(empty.updates).toEqual([
      [{ id: 'rev' }, { sentAt: null, outcome: null, wonLines: null }],
    ])
    const left = managerWith(2)
    await unsendIfEmpty(left.manager, 'rev')
    expect(left.updates).toEqual([])
  })
})

describe('insertShapeParts', () => {
  /** A manager that records the position shift, the rows saved and the revision written. */
  const recording = () => {
    const shifted: Array<{ set: unknown; where: string; params: unknown }> = []
    const builder = {
      update: () => builder,
      set: (set: unknown) => {
        shifted.push({ set, where: '', params: null })
        return builder
      },
      where: (where: string, params: unknown) => {
        Object.assign(shifted[shifted.length - 1]!, { where, params })
        return builder
      },
      execute: async () => undefined,
    }
    const update = vi.fn(async () => undefined)
    const manager = {
      createQueryBuilder: () => builder,
      create: (_entity: unknown, row: object) => row,
      save: async (rows: Array<object>) => rows,
      update,
      // The upload's assembly, approved in Quote.
      findOneBy: async () => ({ id: 'assembly-1', stage: 'quote', completedAt: new Date() }),
    } as unknown as EntityManager
    return { manager, shifted, update }
  }

  const upload = {
    id: 'part-1',
    revisionId: 'rev-1',
    position: 3,
    material: 'Steel',
    finish: 'Anodize',
    materialId: 'steel',
    machineProfileId: 'mill',
    estimateProfileId: 'rush',
    toolCrib: [{ kind: 'implicit', id: 'lib' }],
    stockProfileId: 'stock',
    machiningStock: { mode: 'automaticFlatBar' },
    dfmRuleSetIds: ['rules'],
    assemblyId: 'assembly-1',
    engineFileId: 'file-1',
    sourceFilename: 'assembly.step',
  } as unknown as Part

  it('adds each further shape right after the upload, in its assembly, with its inputs, held for its first run', async () => {
    const { manager, shifted, update } = recording()

    const stock = {
      stockProfileId: 'default',
      machiningStock: { mode: 'automaticFlatBar' as const },
    }
    const added = await insertShapeParts(
      manager,
      upload,
      [
        {
          name: 'Bolt',
          enginePartId: 'engine-1',
          bodyIndex: 1,
          shapeIndex: 1,
          shapeCount: 2,
          shapeId: 'shape-1',
          hold: 'hold-1',
        },
        {
          name: 'assembly 3',
          enginePartId: 'engine-3',
          bodyIndex: 3,
          shapeIndex: 2,
          shapeCount: 1,
          shapeId: null,
          hold: 'hold-3',
        },
      ],
      stock,
    )

    // The parts after the upload move down two places to make room.
    expect(shifted).toHaveLength(1)
    expect((shifted[0]!.set as { position: () => string }).position()).toBe('"position" + 2')
    expect(shifted[0]!.params).toEqual({ revisionId: 'rev-1', position: 3 })
    expect(added).toEqual([
      expect.objectContaining({
        revisionId: 'rev-1',
        name: 'Bolt',
        position: 4,
        materialId: 'steel',
        machineProfileId: 'mill',
        estimateProfileId: 'rush',
        toolCrib: upload.toolCrib,
        // The stock the caller chose for another body, and the run recorded as asked for it.
        stockProfileId: 'default',
        machiningStock: stock.machiningStock,
        // As a part stating nothing is planned: on the upload's machine and crib.
        runFingerprint: partFingerprint({ ...upload, ...stock }, plannedDraft(null, upload)),
        dfmRuleSetIds: ['rules'],
        assemblyId: 'assembly-1',
        engineFileId: 'file-1',
        enginePartId: 'engine-1',
        bodyIndex: 1,
        shapeIndex: 1,
        shapeCount: 2,
        // The shape it is made of, as stored.
        shapeId: 'shape-1',
        pipeline: 'sending',
        pipelineJobId: 'hold-1',
        sourceFilename: 'assembly.step',
      }),
      expect.objectContaining({
        name: 'assembly 3',
        position: 5,
        pipelineJobId: 'hold-3',
        shapeId: null,
      }),
    ])
    // Adding a part takes its assembly's approval back, and unsends the revision.
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'Assembly' }),
      { id: 'assembly-1' },
      { stage: 'estimate', completedAt: null },
    )
    expect(update).toHaveBeenCalledWith(
      expect.anything(),
      { id: 'rev-1' },
      {
        sentAt: null,
        outcome: null,
        wonLines: null,
      },
    )
  })

  it('adds nothing, and moves nothing, for a file of one shape', async () => {
    const { manager, shifted, update } = recording()

    expect(await insertShapeParts(manager, upload, [], upload)).toEqual([])
    expect(shifted).toEqual([])
    expect(update).not.toHaveBeenCalled()
  })
})

describe('setQuoteStage', () => {
  /**
   * A manager over one open revision with one part, logging what it is asked in order: the hold,
   * the read of what is priced, and the sign-off. `held` false is the revision revised since it was
   * read, which the hold finds no longer open. `parts` are its parts, priced from their own plans.
   */
  const stageManager = (
    held: boolean,
    parts: Array<Record<string, unknown>> = [
      { id: 'part-1', shapeCount: 1, stockBodiesTaken: 0, countOverride: null },
    ],
    /** The quote's assemblies not set to No quote, as asked for them. */
    assemblies: Array<{ id: string; name: string }> = [],
    /** The revision's stamps as stored before the move. */
    stamps: Record<string, unknown> = { sentAt: null, outcome: null },
  ) => {
    const asked: Array<string> = []
    const revision: Record<string, unknown> = { id: 'rev-1', ...stamps }
    const builder = {
      innerJoin: () => builder,
      where: () => builder,
      andWhere: () => builder,
      getOne: async () => revision,
    }
    const manager = {
      createQueryBuilder: () => builder,
      find: async (target: unknown, options: { where?: Record<string, unknown> }) => {
        if (target === Part) {
          asked.push('priced')
          return parts
        }
        if (target === Assembly) {
          expect(options.where).toEqual({ revisionId: 'rev-1', noQuote: false })
          return assemblies
        }
        return []
      },
      findOne: async (target: unknown, { lock }: { lock?: object }) => {
        if (target === QuoteRevision && lock) {
          asked.push('hold')
        }
        return held ? revision : null
      },
      update: async (target: unknown) => {
        asked.push(target === Assembly ? 'signed' : 'other')
      },
      save: async (saved: Record<string, unknown>) => {
        asked.push('saved')
        return saved
      },
    } as unknown as EntityManager
    mocks.transaction.mockImplementation(async (run: (m: EntityManager) => unknown) => run(manager))
    mocks.partStatesFor.mockResolvedValue(new Map([['part-1', { kind: 'priced', edited: false }]]))
    return { asked, manager, revision }
  }

  it('clears what was chosen with a win on every move', async () => {
    const won = {
      sentAt: new Date('2026-09-02'),
      outcome: 'won',
      wonLines: [{ partId: 'part-1', quantityId: 'q1', deliveryId: 'd1' }],
    }
    for (const stage of ['open', 'estimated', 'sent', 'lost', 'won'] as const) {
      const { asked, revision } = stageManager(true, undefined, [], won)

      expect(await setQuoteStage('workspace-1', 'quote-1', stage)).toBe('saved')

      expect(asked).toContain('saved')
      expect(revision.wonLines).toBeNull()
    }
  })

  it('takes a sent, won or lost quote back to ready to send, clearing its stamps', async () => {
    const stamped = { sentAt: new Date('2026-09-02'), outcome: null, wonLines: null }
    for (const before of [
      stamped,
      { ...stamped, outcome: 'won' },
      { ...stamped, outcome: 'lost' },
    ]) {
      const { asked, revision } = stageManager(true, undefined, [], before)

      expect(await setQuoteStage('workspace-1', 'quote-1', 'estimated')).toBe('saved')

      expect(asked).toContain('saved')
      expect(revision).toMatchObject({ sentAt: null, outcome: null, wonLines: null })
    }
  })

  it('holds the revision before it reads what is priced and signs the parts off', async () => {
    const { asked, manager } = stageManager(true)

    expect(await setQuoteStage('workspace-1', 'quote-1', 'estimated')).toBe('saved')

    expect(asked).toEqual(['hold', 'priced', 'saved', 'signed', 'signed'])
    // Read under the same hold.
    expect(mocks.partStatesFor).toHaveBeenCalledWith(expect.any(Array), manager)
  })

  it('signs nothing off, naming the part, while one is cut from a body whose part has no size', async () => {
    const counted = { assemblyId: 'a', shapeCount: 1, countOverride: null }
    const { asked } = stageManager(true, [
      {
        ...counted,
        id: 'part-1',
        name: 'Bracket',
        stockBodiesTaken: 0,
        machiningStock: { mode: 'body' as const, bodyIndex: 2, shapeIndex: 1 },
      },
      // Its stock body's shape's part, counted 0 by it and never measured.
      {
        ...counted,
        id: 'part-2',
        name: 'Spacer',
        shapeIndex: 1,
        stockBodiesTaken: 1,
        length: null,
      },
    ])

    for (const stage of ['estimated', 'sent', 'won'] as const) {
      expect(await setQuoteStage('workspace-1', 'quote-1', stage)).toEqual({
        error: 'stock_size_pending',
        message: expect.stringMatching(/^Bracket is cut from a body of Spacer/),
      })
    }
    expect(asked).not.toContain('signed')
  })

  it('signs nothing off, naming it, while an assembly on the quote has no part marked and made', async () => {
    const part = (id: string, assemblyId: string, over: Record<string, unknown> = {}) => ({
      id,
      assemblyId,
      shapeCount: 1,
      stockBodiesTaken: 0,
      countOverride: null,
      unmarked: false,
      ...over,
    })
    const { asked } = stageManager(
      true,
      [
        part('part-1', 'a'),
        part('part-2', 'b', { unmarked: true }),
        part('part-3', 'c', { countOverride: 0 }),
      ],
      [
        { id: 'a', name: 'Bracket' },
        { id: 'b', name: 'Frame' },
        { id: 'c', name: 'Plate' },
      ],
    )

    for (const stage of ['estimated', 'sent', 'won'] as const) {
      expect(await setQuoteStage('workspace-1', 'quote-1', stage)).toEqual({
        error: 'no_part_made',
        message: 'Frame has no part marked. Mark one, or set it to No quote.',
      })
    }
    expect(asked).not.toContain('signed')
  })

  it('signs off past an assembly with nothing marked that is set to No quote', async () => {
    // No quote: neither it nor its parts are read.
    const { asked } = stageManager(
      true,
      [{ id: 'part-1', assemblyId: 'a', shapeCount: 1, stockBodiesTaken: 0, countOverride: null }],
      [{ id: 'a', name: 'Bracket' }],
    )

    expect(await setQuoteStage('workspace-1', 'quote-1', 'sent')).toBe('saved')
    expect(asked).toContain('signed')
  })

  it('signs nothing off for a revision revised since it was read', async () => {
    const { asked } = stageManager(false)

    expect(await setQuoteStage('workspace-1', 'quote-1', 'estimated')).toBe('not_found')

    expect(asked).toEqual(['hold'])
  })
})

describe('addPart', () => {
  /**
   * A manager over one open, won revision, which writes both `save` and `update` of the revision
   * back onto it, so the test reads what is stored whichever way the clearing is written.
   */
  const addManager = ({ closedMeanwhile = false }: { closedMeanwhile?: boolean } = {}) => {
    const revision: Record<string, unknown> = {
      id: 'rev-1',
      sentAt: new Date('2026-09-02'),
      outcome: 'won',
      wonLines: [{ partId: 'part-1', quantityId: 'q1', deliveryId: 'd1' }],
    }
    const builder = {
      innerJoin: () => builder,
      select: () => builder,
      where: () => builder,
      andWhere: () => builder,
      getOne: async () => revision,
      getRawMany: async () => [{ position: 0 }],
    }
    const manager = {
      transaction: async (run: (m: EntityManager) => unknown) => run(manager),
      createQueryBuilder: () => builder,
      // The hold on the revision, which finds nothing of one locked since it was read.
      findOne: async () => (closedMeanwhile ? null : { id: revision.id }),
      find: async () => [],
      create: (_target: unknown, row: Record<string, unknown>) => ({ ...row }),
      save: async (row: Record<string, unknown>) => {
        if (row === revision) {
          Object.assign(revision, row)
        }
        return { id: 'saved', ...row }
      },
      update: async (target: unknown, where: { id: string }, values: Record<string, unknown>) => {
        if (target === QuoteRevision && where.id === revision.id) {
          Object.assign(revision, values)
        }
      },
    } as unknown as EntityManager
    return { manager, revision }
  }

  it('unsends a won revision it adds a part to, and clears what was chosen with the win', async () => {
    const { manager, revision } = addManager()

    expect(await addPart('workspace-1', 'quote-1', { name: 'Bracket' }, manager)).not.toBeNull()

    expect(revision).toMatchObject({ sentAt: null, outcome: null, wonLines: null })
  })

  it('adds nothing to a revision closed between reading it and adding to it', async () => {
    const { manager } = addManager({ closedMeanwhile: true })
    const saves = vi.spyOn(manager, 'save')

    expect(await addPart('workspace-1', 'quote-1', { name: 'Bracket' }, manager)).toBeNull()

    expect(saves).not.toHaveBeenCalled()
  })

  it('makes the file’s machine and crib its assembly’s defaults, and plans the part on them', async () => {
    const { manager } = addManager()
    const saves = vi.spyOn(manager, 'save')
    const toolCrib = [{ kind: 'implicit' as const, id: 'lib' }]
    const inputs = { name: 'Bracket', machineProfileId: 'mill', toolCrib, planJobId: 'job-1' }

    const part = await addPart('workspace-1', 'quote-1', inputs, manager)

    const assembly = saves.mock.calls.map(([row]) => row as object).find((row) => 'quantity' in row)
    expect(assembly).toMatchObject({ machineProfileId: 'mill', toolCrib })
    // Made by this release, for the pods of the one before.
    expect(part).toMatchObject({ pipelineMoves: 1 })
    // Its run is of one job on them, as a part stating nothing is planned.
    expect(part?.runFingerprint).toBe(
      partFingerprint(
        { machiningStock: null, materialId: null, machineProfileId: 'mill', toolCrib },
        null,
      ),
    )
  })
})
