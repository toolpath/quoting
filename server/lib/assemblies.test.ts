import { In } from 'typeorm'
import type * as CribInput from './crib-input'
import type * as WorkspaceRecords from './workspace-records'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  LAST_PART_MADE,
  MAX_ASSEMBLY_COUNT,
  UNMARKED_COUNTED,
  MODEL_FAILED,
  MODEL_UNREAD,
  NO_PART_MADE,
  type PartState,
} from '@toolpath/quoting'
import {
  afterPartDeleted,
  assemblyQuantityOf,
  deleteAssembly,
  moveAssemblyToEstimate,
  renameAssembly,
  setAssemblyDefaults,
  setApproval,
  setAssemblyNoQuote,
  setAssemblyQuantity,
  setAssemblyStage,
  setPartCount,
} from './assemblies'
import { withdrawApproval } from './assembly-approvals'
import type { Assembly } from '../data/entities/assembly'

const mocks = vi.hoisted(() => ({
  findAssembly: vi.fn(),
  /** The assembly as it stands under the hold. */
  assembly: vi.fn<() => Assembly>(),
  /** Its parts, as read under the hold. */
  parts: vi.fn<() => Promise<Array<{ id: string } & Record<string, unknown>>>>(),
  /** Each part's state and estimate, by id; priced and available unless a test says. */
  standing: vi.fn(),
  update: vi.fn(),
  delete: vi.fn(),
  count: vi.fn(),
  hold: vi.fn(),
  ordered: vi.fn(),
  unsend: vi.fn(),
  /** A sent revision asked about: `would_unsend` unless told to unsend. */
  unsendForChange:
    vi.fn<
      (manager: unknown, revisionId: string, unsend: boolean) => Promise<true | 'would_unsend'>
    >(),
  findWorkspacePart: vi.fn(),
  runForPart: vi.fn(),
  emptied: vi.fn(),
  purge: vi.fn(),
  machine: vi.fn(),
  parseCrib: vi.fn(),
}))

vi.mock('../data/entities/assembly', () => ({
  Assembly: class Assembly {
    static createQueryBuilder() {
      const query = {
        innerJoinAndSelect: () => query,
        innerJoin: () => query,
        where: () => query,
        andWhere: () => query,
        getOne: mocks.findAssembly,
      }
      return query
    }
  },
}))
vi.mock('../data/entities/part', () => ({ Part: class Part {} }))
vi.mock('../data/entities/part-flag', () => ({ PartFlag: class PartFlag {} }))
const manager = {
  findOneBy: async (entity: { name: string }) =>
    entity.name === 'Assembly' ? mocks.assembly() : null,
  findOneByOrFail: async (_entity: unknown, { id }: { id: string }) =>
    (await mocks.parts()).find((part) => part.id === id),
  find: async () => mocks.parts(),
  update: mocks.update,
  delete: mocks.delete,
  count: mocks.count,
}
vi.mock('../data/db', () => ({
  getDb: async () => ({
    manager,
    transaction: async (run: (m: typeof manager) => unknown) => run(manager),
  }),
}))
vi.mock('./revision-holds', () => ({
  holdRevision: mocks.hold,
  isRevisionOrdered: mocks.ordered,
  unsendRevision: mocks.unsend,
  unsendForChange: mocks.unsendForChange,
  unsendIfEmpty: mocks.emptied,
}))
vi.mock('./part-artifacts', () => ({ purgePartArtifacts: mocks.purge }))
vi.mock('./profiles', () => ({ machineProfiles: { find: mocks.machine } }))
vi.mock('./crib-input', async (importOriginal) => ({
  cribEntries: (await importOriginal<typeof CribInput>()).cribEntries,
  parseCrib: mocks.parseCrib,
}))
vi.mock('./workspace-records', async (importOriginal) => ({
  ...(await importOriginal<typeof WorkspaceRecords>()),
  findWorkspacePart: mocks.findWorkspacePart,
}))
vi.mock('./part-pipeline', () => ({
  partStandingsFor: async (parts: Array<{ id: string }>) =>
    new Map(parts.map((part) => [part.id, mocks.standing(part.id) ?? PRICED])),
  runForPart: mocks.runForPart,
}))

const PRICED = {
  stage: 'estimate',
  state: { kind: 'priced', review: 'confirmed', edited: false } as PartState,
  plan: 'available',
  estimate: 'available',
}

/** The assembly, in a stage, approved or not. */
const assembly = (stage = 'estimate', completedAt: Date | null = null): Assembly =>
  ({
    id: 'assembly-1',
    revisionId: 'rev-1',
    revision: { lockedAt: null },
    name: 'Bracket',
    stage,
    completedAt,
    quantity: 2,
    noQuote: false,
    toolCrib: [],
  }) as unknown as Assembly

/** A part of the assembly, counted as its shape says unless the shop said otherwise. */
const part = (id: string, shapeCount = 1, countOverride: number | null = null) => ({
  id,
  assemblyId: 'assembly-1',
  revisionId: 'rev-1',
  shapeCount,
  stockBodiesTaken: 0,
  countOverride,
  unmarked: false,
})

/** The assembly's approval taken back, as written. */
const assemblyUpdates = () =>
  mocks.update.mock.calls.filter(([entity]) => (entity as { name: string }).name === 'Assembly')

beforeEach(() => {
  vi.resetAllMocks()
  mocks.findAssembly.mockResolvedValue(assembly())
  mocks.assembly.mockReturnValue(assembly())
  mocks.parts.mockResolvedValue([part('a'), part('b')])
  mocks.hold.mockResolvedValue('open')
  mocks.ordered.mockResolvedValue(false)
  mocks.unsendForChange.mockResolvedValue(true)
  mocks.findWorkspacePart.mockImplementation(async (_workspace: string, id: string) =>
    (await mocks.parts()).find((row) => row.id === id),
  )
})

describe('withdrawApproval', () => {
  it('takes an approved assembly in Quote back to Estimate, unapproved', async () => {
    mocks.assembly.mockReturnValue(assembly('quote', new Date()))
    await withdrawApproval(manager as never, 'assembly-1')
    expect(assemblyUpdates()).toEqual([
      [expect.anything(), { id: 'assembly-1' }, { stage: 'estimate', completedAt: null }],
    ])
  })

  it('leaves an assembly in any other stage where it is', async () => {
    mocks.assembly.mockReturnValue(assembly('review'))
    await withdrawApproval(manager as never, 'assembly-1')
    expect(assemblyUpdates()).toEqual([
      [expect.anything(), { id: 'assembly-1' }, { stage: 'review', completedAt: null }],
    ])
  })
})

describe('setAssemblyStage: moving an assembly between stages', () => {
  it('sets the stage and nothing else, to any stage, sending nothing', async () => {
    for (const to of ['setup', 'review', 'quote'] as const) {
      mocks.update.mockClear()
      expect(await setAssemblyStage('workspace-1', 'assembly-1', to)).toBe(true)
      expect(mocks.update).toHaveBeenCalledExactlyOnceWith(
        expect.anything(),
        { id: 'assembly-1' },
        { stage: to },
      )
    }
    expect(mocks.runForPart).not.toHaveBeenCalled()
    expect(mocks.unsend).not.toHaveBeenCalled()
  })

  it('takes the approval back with an assembly moved out of Quote, unsending the revision', async () => {
    mocks.assembly.mockReturnValue(assembly('quote', new Date()))
    expect(await setAssemblyStage('workspace-1', 'assembly-1', 'estimate')).toBe(true)
    expect(assemblyUpdates()).toEqual([
      [expect.anything(), { id: 'assembly-1' }, { stage: 'estimate' }],
      [expect.anything(), { id: 'assembly-1' }, { completedAt: null }],
    ])
    expect(mocks.unsend).toHaveBeenCalledExactlyOnceWith(expect.anything(), 'rev-1')
  })

  it('refuses the stage it is in already, with why', async () => {
    expect(await setAssemblyStage('workspace-1', 'assembly-1', 'estimate')).toEqual({
      error: 'not_a_move',
      message: 'This assembly is already in Estimate.',
      status: 409,
    })
    expect(mocks.update).not.toHaveBeenCalled()
  })

  it('refuses to price an assembly any of whose parts is unread, as its parts’ moves do', async () => {
    mocks.assembly.mockReturnValue(assembly('review'))
    for (const [state, message] of [
      [{ kind: 'analyzing' }, MODEL_UNREAD],
      [{ kind: 'inspecting' }, MODEL_UNREAD],
      [{ kind: 'analysis_failed', error: 'x' }, MODEL_FAILED],
    ] as const) {
      mocks.standing.mockImplementation((id: string) =>
        id === 'b' ? { ...PRICED, state } : undefined,
      )
      expect(await setAssemblyStage('workspace-1', 'assembly-1', 'estimate')).toEqual({
        error: 'analysis_unavailable',
        message,
        status: 409,
      })
      // The Plan page's stages are open to it.
      expect(await setAssemblyStage('workspace-1', 'assembly-1', 'setup')).toBe(true)
    }
  })

  it('asks no part counted 0, and moves on with none made only back to Plan Part', async () => {
    mocks.assembly.mockReturnValue(assembly('review'))
    mocks.parts.mockResolvedValue([part('a'), part('b', 1, 0)])
    mocks.standing.mockImplementation((id: string) =>
      id === 'b' ? { ...PRICED, state: { kind: 'analyzing' } } : undefined,
    )
    expect(await setAssemblyStage('workspace-1', 'assembly-1', 'estimate')).toBe(true)
    mocks.parts.mockResolvedValue([part('a', 1, 0)])
    expect(await setAssemblyStage('workspace-1', 'assembly-1', 'estimate')).toMatchObject({
      message: NO_PART_MADE,
    })
  })

  it('answers locked, or not found, and writes nothing', async () => {
    mocks.hold.mockResolvedValueOnce('locked')
    expect(await setAssemblyStage('workspace-1', 'assembly-1', 'review')).toBe('locked')
    mocks.ordered.mockResolvedValueOnce(true)
    expect(await setAssemblyStage('workspace-1', 'assembly-1', 'review')).toBe('locked')
    mocks.findAssembly.mockResolvedValueOnce(null)
    expect(await setAssemblyStage('workspace-1', 'assembly-1', 'review')).toBe('not_found')
    expect(mocks.update).not.toHaveBeenCalled()
  })
})

describe('setApproval: one approval for the assembly', () => {
  it('approves once every part made is priced as it stands, moving the assembly to Quote', async () => {
    mocks.parts.mockResolvedValue([part('a'), part('b', 1, 0)])
    // The part counted 0 needs no estimate.
    mocks.standing.mockImplementation((id: string) =>
      id === 'b' ? { ...PRICED, estimate: 'not-requested' } : undefined,
    )
    expect(await setApproval(manager as never, assembly(), true)).toBe(true)
    expect(assemblyUpdates()).toEqual([
      [expect.anything(), { id: 'assembly-1' }, { stage: 'quote', completedAt: expect.any(Date) }],
    ])
  })

  it('keeps when it was first approved, approved again', async () => {
    const first = new Date('2026-11-01T00:00:00Z')
    expect(await setApproval(manager as never, assembly('quote', first), true)).toBe(true)
    expect(assemblyUpdates()).toEqual([
      [expect.anything(), { id: 'assembly-1' }, { stage: 'quote', completedAt: first }],
    ])
  })

  it('refuses while any part made is not priced as it stands', async () => {
    mocks.standing.mockImplementation((id: string) =>
      id === 'b' ? { ...PRICED, estimate: 'pending' } : undefined,
    )
    expect(await setApproval(manager as never, assembly(), true)).toBe('plan_changed')
    expect(mocks.update).not.toHaveBeenCalled()
  })

  it('refuses, naming the part, while a part made is cut from a body whose part has no size', async () => {
    /** Part a cut from a body of part b's shape; b, counted 0 by it, measured as given. */
    const cut = (size: string | null) => [
      {
        ...part('a'),
        name: 'Bracket',
        machiningStock: { mode: 'body' as const, bodyIndex: 4, shapeIndex: 1 },
      },
      {
        ...part('b'),
        name: 'Spacer',
        shapeIndex: 1,
        stockBodiesTaken: 1,
        length: size,
        width: size,
        height: size,
      },
    ]
    mocks.parts.mockResolvedValue(cut(null))
    expect(await setApproval(manager as never, assembly(), true)).toEqual({
      error: 'stock_size_pending',
      message: expect.stringMatching(
        /^Bracket is cut from a body of Spacer, which has no size yet/,
      ),
    })
    expect(mocks.update).not.toHaveBeenCalled()
    // Once the size lands, approved as any other.
    mocks.parts.mockResolvedValue(cut('10'))
    expect(await setApproval(manager as never, assembly(), true)).toBe(true)
  })

  it('takes it back, out of Quote, unsending the revision', async () => {
    mocks.assembly.mockReturnValue(assembly('quote', new Date()))
    expect(await setApproval(manager as never, assembly('quote', new Date()), false)).toBe(true)
    expect(assemblyUpdates()).toEqual([
      [expect.anything(), { id: 'assembly-1' }, { stage: 'estimate', completedAt: null }],
    ])
    expect(mocks.unsend).toHaveBeenCalledWith(expect.anything(), 'rev-1')
  })
})

describe('moveAssemblyToEstimate: a part priced without its times', () => {
  it('moves the assembly on to Estimate, its approval taken back', async () => {
    for (const stage of ['review', 'quote'] as const) {
      mocks.update.mockClear()
      mocks.assembly.mockReturnValue(assembly(stage, stage === 'quote' ? new Date() : null))
      await moveAssemblyToEstimate(manager as never, 'assembly-1')
      expect(assemblyUpdates()).toEqual([
        [expect.anything(), { id: 'assembly-1' }, { stage: 'estimate', completedAt: null }],
      ])
    }
  })

  it('leaves it where it is where another part refuses the move, its approval taken back', async () => {
    mocks.assembly.mockReturnValue(assembly('review'))
    mocks.standing.mockImplementation((id: string) =>
      id === 'b' ? { ...PRICED, state: { kind: 'analyzing' } } : undefined,
    )
    await moveAssemblyToEstimate(manager as never, 'assembly-1')
    expect(assemblyUpdates()).toEqual([
      [expect.anything(), { id: 'assembly-1' }, { stage: 'review', completedAt: null }],
    ])
  })
})

describe('the assembly’s quantity and No quote', () => {
  it('sets how many are quoted, in Estimate only, neither asking nor unsending', async () => {
    expect(await setAssemblyQuantity('workspace-1', 'assembly-1', 5.7)).toBe(true)
    expect(mocks.update).toHaveBeenCalledExactlyOnceWith(
      expect.anything(),
      { id: 'assembly-1' },
      { quantity: 5 },
    )
    expect(mocks.unsend).not.toHaveBeenCalled()
    expect(mocks.unsendForChange).not.toHaveBeenCalled()
    mocks.assembly.mockReturnValue(assembly('quote'))
    expect(await setAssemblyQuantity('workspace-1', 'assembly-1', 3)).toBe('not_in_estimate')
  })

  it('stores a quantity of assemblies as a whole number, at least 1 and at most a million', () => {
    expect([0, -2, 1, 2.9, 7].map(assemblyQuantityOf)).toEqual([1, 1, 1, 2, 7])
    expect([MAX_ASSEMBLY_COUNT, MAX_ASSEMBLY_COUNT + 1, 2 ** 31].map(assemblyQuantityOf)).toEqual([
      MAX_ASSEMBLY_COUNT,
      MAX_ASSEMBLY_COUNT,
      MAX_ASSEMBLY_COUNT,
    ])
  })

  it('leaves it off the quote with its parts’ flags, unsending; nothing unsent for no change', async () => {
    expect(await setAssemblyNoQuote('workspace-1', 'assembly-1', true)).toBe(true)
    expect(mocks.update).toHaveBeenCalledWith(
      expect.anything(),
      { id: 'assembly-1' },
      { noQuote: true },
    )
    expect(mocks.delete).toHaveBeenCalledWith(expect.anything(), { partId: In(['a', 'b']) })
    expect(mocks.unsend).toHaveBeenCalledOnce()
    mocks.unsend.mockClear()
    expect(await setAssemblyNoQuote('workspace-1', 'assembly-1', false)).toBe(true)
    expect(mocks.unsend).not.toHaveBeenCalled()
  })
})

describe('setPartCount: a part’s count per assembly', () => {
  it('keeps the shop’s count as an override, and the shape’s own as none', async () => {
    mocks.parts.mockResolvedValue([part('a', 3), part('b')])
    expect(await setPartCount('workspace-1', 'tp_key', 'a', 5, false)).toBe(true)
    expect(mocks.update).toHaveBeenCalledWith(
      expect.anything(),
      { id: 'a' },
      { shapeCount: 3, stockBodiesTaken: 0, countOverride: 5 },
    )
    mocks.parts.mockResolvedValue([part('a', 3, 5), part('b')])
    expect(await setPartCount('workspace-1', 'tp_key', 'a', 3, false)).toBe(true)
    expect(mocks.update).toHaveBeenLastCalledWith(
      expect.anything(),
      { id: 'a' },
      { shapeCount: 3, stockBodiesTaken: 0, countOverride: null },
    )
  })

  it('leaves the approval standing between two counts above 0, or to 0: the price follows the count', async () => {
    mocks.assembly.mockReturnValue(assembly('quote', new Date()))
    expect(await setPartCount('workspace-1', 'tp_key', 'a', 2, false)).toBe(true)
    expect(await setPartCount('workspace-1', 'tp_key', 'b', 0, false)).toBe(true)
    expect(assemblyUpdates()).toEqual([])
    expect(mocks.runForPart).not.toHaveBeenCalled()
  })

  it('takes the approval back for a part counted again from 0: a part added', async () => {
    mocks.assembly.mockReturnValue(assembly('quote', new Date()))
    mocks.parts.mockResolvedValue([part('a'), part('b', 1, 0)])
    expect(await setPartCount('workspace-1', 'tp_key', 'b', 2, false)).toBe(true)
    expect(assemblyUpdates()).toEqual([
      [expect.anything(), { id: 'assembly-1' }, { stage: 'estimate', completedAt: null }],
    ])
  })

  it('asks before changing what a sent revision offers, and unsends when told to', async () => {
    mocks.unsendForChange.mockImplementation(async (_manager: unknown, _rev: string, unsend) =>
      unsend ? true : 'would_unsend',
    )
    expect(await setPartCount('workspace-1', 'tp_key', 'a', 2, false)).toBe('would_unsend')
    expect(mocks.update).not.toHaveBeenCalled()
    expect(await setPartCount('workspace-1', 'tp_key', 'a', 2, true)).toBe(true)
    expect(mocks.unsendForChange).toHaveBeenLastCalledWith(expect.anything(), 'rev-1', true)
    expect(mocks.update).toHaveBeenCalledWith(
      expect.anything(),
      { id: 'a' },
      { shapeCount: 1, stockBodiesTaken: 0, countOverride: 2 },
    )
  })

  it('asks nothing and writes nothing for the count it has', async () => {
    mocks.unsendForChange.mockResolvedValue('would_unsend')
    expect(await setPartCount('workspace-1', 'tp_key', 'a', 1, false)).toBe(true)
    expect(mocks.unsendForChange).not.toHaveBeenCalled()
    expect(mocks.update).not.toHaveBeenCalled()
  })

  it('counts a part 0, not made, while another part is made', async () => {
    expect(await setPartCount('workspace-1', 'tp_key', 'b', 0, false)).toBe(true)
    expect(mocks.update).toHaveBeenCalledWith(
      expect.anything(),
      { id: 'b' },
      { shapeCount: 1, stockBodiesTaken: 0, countOverride: 0 },
    )
    expect(mocks.runForPart).not.toHaveBeenCalled()
  })

  it('refuses a count above a million in words, before reading anything', async () => {
    mocks.parts.mockResolvedValue([part('a'), part('b')])
    expect(await setPartCount('workspace-1', 'tp_key', 'a', MAX_ASSEMBLY_COUNT + 1, false)).toEqual(
      {
        error: 'invalid_count',
        message: expect.stringContaining('at most 1,000,000'),
        status: 400,
      },
    )
    expect(mocks.update).not.toHaveBeenCalled()
  })

  it('refuses 0 for the last part made: No quote leaves the assembly out', async () => {
    mocks.parts.mockResolvedValue([part('a'), part('b', 1, 0)])
    expect(await setPartCount('workspace-1', 'tp_key', 'a', 0, false)).toEqual({
      error: 'invalid_count',
      message: LAST_PART_MADE,
      status: 409,
    })
    expect(mocks.update).not.toHaveBeenCalled()
  })

  it('refuses any count of a part not marked, and 0 where it is no part made to leave', async () => {
    mocks.parts.mockResolvedValue([part('a'), { ...part('b'), unmarked: true }])
    for (const count of [0, 2]) {
      expect(await setPartCount('workspace-1', 'tp_key', 'b', count, false)).toEqual({
        error: 'invalid_count',
        message: UNMARKED_COUNTED,
        status: 409,
      })
    }
    // The body not marked is no part made: the last part marked can't be counted 0.
    expect(await setPartCount('workspace-1', 'tp_key', 'a', 0, false)).toMatchObject({
      message: LAST_PART_MADE,
    })
    expect(mocks.update).not.toHaveBeenCalled()
  })

  it('refuses a count that is not a whole number of 0 or more', async () => {
    for (const count of [-1, 1.5, '2', null]) {
      expect(await setPartCount('workspace-1', 'tp_key', 'a', count, false)).toMatchObject({
        error: 'invalid_count',
        status: 400,
      })
    }
    expect(mocks.update).not.toHaveBeenCalled()
  })

  it('asks for the run its inputs need once a part counted 0 is counted again', async () => {
    mocks.parts.mockResolvedValue([part('a'), part('b', 1, 0)])
    expect(await setPartCount('workspace-1', 'tp_key', 'b', 2, false)).toBe(true)
    expect(mocks.runForPart).toHaveBeenCalledExactlyOnceWith(
      'workspace-1',
      'tp_key',
      expect.objectContaining({ id: 'b' }),
    )
  })

  it('decides from the count under the hold: of two edits from 0 at once, only the first asks for a run', async () => {
    // The request read the part counted 0; under the hold another edit has counted it 2 already.
    mocks.findWorkspacePart.mockResolvedValueOnce(part('b', 1, 0))
    mocks.parts.mockResolvedValue([part('a'), part('b', 1, 2)])
    mocks.assembly.mockReturnValue(assembly('quote', new Date()))
    expect(await setPartCount('workspace-1', 'tp_key', 'b', 3, false)).toBe(true)
    expect(mocks.runForPart).not.toHaveBeenCalled()
    expect(assemblyUpdates()).toEqual([])
  })

  describe('a part cut from a body of its file', () => {
    /** A casting ×4 (shape 0) and the part machined from it ×4: all four castings are stock. */
    const casting = { ...part('casting', 4), shapeIndex: 0, stockBodiesTaken: 4 }
    const machined = {
      ...part('machined', 4),
      shapeIndex: 1,
      machiningStock: { mode: 'body' as const, bodyIndex: 0, shapeIndex: 0 },
    }
    const partWrites = () =>
      mocks.update.mock.calls
        .filter(([entity]) => (entity as { name: string }).name === 'Part')
        .map(([, { id }, values]) => [id as string, values as unknown])

    it('moves the stock shape’s count with its own, a casting counted again from 0 being a part added', async () => {
      mocks.parts.mockResolvedValue([casting, machined])
      mocks.assembly.mockReturnValue(assembly('quote', new Date()))
      expect(await setPartCount('workspace-1', 'tp_key', 'machined', 2, false)).toBe(true)
      expect(partWrites()).toEqual([
        ['machined', expect.objectContaining({ countOverride: 2 })],
        ['casting', { stockBodiesTaken: 2 }],
      ])
      expect(assemblyUpdates()).not.toEqual([])
      expect(mocks.runForPart).toHaveBeenCalledExactlyOnceWith(
        'workspace-1',
        'tp_key',
        expect.objectContaining({ id: 'casting' }),
      )
    })

    it('counts the part cut 0 where that leaves the castings made', async () => {
      mocks.parts.mockResolvedValue([casting, machined])
      expect(await setPartCount('workspace-1', 'tp_key', 'machined', 0, false)).toBe(true)
      expect(partWrites()).toEqual([
        ['machined', expect.objectContaining({ countOverride: 0 })],
        ['casting', { stockBodiesTaken: 0 }],
      ])
    })
  })
})

describe('afterPartDeleted', () => {
  it('deletes the assembly with its last part', async () => {
    mocks.count.mockResolvedValue(0)
    await afterPartDeleted(manager as never, 'assembly-1')
    expect(mocks.delete).toHaveBeenCalledExactlyOnceWith(expect.anything(), { id: 'assembly-1' })
    expect(mocks.update).not.toHaveBeenCalled()
  })

  it('takes the approval back where parts are left: what was approved is not what is offered', async () => {
    mocks.count.mockResolvedValue(1)
    mocks.assembly.mockReturnValue(assembly('quote', new Date()))
    await afterPartDeleted(manager as never, 'assembly-1')
    expect(mocks.delete).not.toHaveBeenCalled()
    expect(assemblyUpdates()).toEqual([
      [expect.anything(), { id: 'assembly-1' }, { stage: 'estimate', completedAt: null }],
    ])
  })
})

describe('renameAssembly', () => {
  it('renames it under the hold, the approval standing', async () => {
    mocks.assembly.mockReturnValue(assembly('quote', new Date()))
    expect(await renameAssembly('workspace-1', 'assembly-1', 'Gearbox', false)).toBe(true)
    expect(mocks.hold).toHaveBeenCalledWith(expect.anything(), 'rev-1')
    expect(mocks.update).toHaveBeenCalledExactlyOnceWith(
      expect.anything(),
      { id: 'assembly-1' },
      { name: 'Gearbox' },
    )
  })

  it('asks before changing what a sent revision offers, and unsends when told to', async () => {
    mocks.unsendForChange.mockImplementation(async (_manager: unknown, _rev: string, unsend) =>
      unsend ? true : 'would_unsend',
    )
    expect(await renameAssembly('workspace-1', 'assembly-1', 'Gearbox', false)).toBe('would_unsend')
    expect(mocks.update).not.toHaveBeenCalled()
    expect(await renameAssembly('workspace-1', 'assembly-1', 'Gearbox', true)).toBe(true)
    expect(mocks.unsendForChange).toHaveBeenLastCalledWith(expect.anything(), 'rev-1', true)
    expect(mocks.update).toHaveBeenCalledOnce()
  })

  it('asks nothing and writes nothing for the name it has', async () => {
    mocks.unsendForChange.mockResolvedValue('would_unsend')
    expect(await renameAssembly('workspace-1', 'assembly-1', 'Bracket', false)).toBe(true)
    expect(mocks.unsendForChange).not.toHaveBeenCalled()
    expect(mocks.update).not.toHaveBeenCalled()
  })

  it('answers locked, or not found, and writes nothing', async () => {
    mocks.hold.mockResolvedValueOnce('locked')
    expect(await renameAssembly('workspace-1', 'assembly-1', 'Gearbox', false)).toBe('locked')
    mocks.findAssembly.mockResolvedValueOnce(null)
    expect(await renameAssembly('workspace-1', 'assembly-1', 'Gearbox', false)).toBe('not_found')
    expect(mocks.update).not.toHaveBeenCalled()
  })
})

describe('deleteAssembly', () => {
  it('deletes it with its parts under the hold, then their stored artifacts', async () => {
    expect(await deleteAssembly('workspace-1', 'assembly-1', false)).toBe(true)
    expect(mocks.delete).toHaveBeenCalledExactlyOnceWith(expect.anything(), { id: 'assembly-1' })
    expect(mocks.hold.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.delete.mock.invocationCallOrder[0]!,
    )
    // The last assembly off the revision leaves it unsent, as the last part does.
    expect(mocks.emptied).toHaveBeenCalledWith(expect.anything(), 'rev-1')
    expect(mocks.purge).toHaveBeenCalledExactlyOnceWith('workspace-1', ['a', 'b'])
    expect(mocks.purge.mock.invocationCallOrder[0]).toBeGreaterThan(
      mocks.delete.mock.invocationCallOrder[0]!,
    )
  })

  it('asks before changing what a sent revision offers, and unsends when told to', async () => {
    mocks.unsendForChange.mockImplementation(async (_manager: unknown, _rev: string, unsend) =>
      unsend ? true : 'would_unsend',
    )
    expect(await deleteAssembly('workspace-1', 'assembly-1', false)).toBe('would_unsend')
    expect(mocks.delete).not.toHaveBeenCalled()
    expect(mocks.purge).not.toHaveBeenCalled()
    expect(await deleteAssembly('workspace-1', 'assembly-1', true)).toBe(true)
    expect(mocks.unsendForChange).toHaveBeenLastCalledWith(expect.anything(), 'rev-1', true)
    expect(mocks.delete).toHaveBeenCalledOnce()
  })

  it('answers locked, or not found, and deletes nothing', async () => {
    mocks.ordered.mockResolvedValueOnce(true)
    expect(await deleteAssembly('workspace-1', 'assembly-1', false)).toBe('locked')
    mocks.findAssembly.mockResolvedValueOnce(null)
    expect(await deleteAssembly('workspace-1', 'assembly-1', false)).toBe('not_found')
    expect(mocks.delete).not.toHaveBeenCalled()
    expect(mocks.purge).not.toHaveBeenCalled()
  })
})

describe('setAssemblyDefaults', () => {
  const MILL = '9c3e4f5a-6b7c-4d8e-9f0a-1b2c3d4e5f6a'
  const crib = [{ kind: 'implicit', id: '8b2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f' }]
  const defaults = { machineProfileId: MILL, toolCrib: crib, workholding: 'vacuumTable' }

  beforeEach(() => {
    mocks.machine.mockImplementation(async (_workspace: string, id: string) =>
      id === MILL ? { id } : null,
    )
    mocks.parseCrib.mockImplementation(async (_workspace: string, entries: unknown) => entries)
  })

  it('writes the machine, crib and workholding under the hold, never unsending', async () => {
    expect(await setAssemblyDefaults('workspace-1', 'assembly-1', defaults)).toBe(true)
    expect(mocks.hold).toHaveBeenCalledWith(expect.anything(), 'rev-1')
    expect(mocks.machine).toHaveBeenCalledWith('workspace-1', MILL)
    expect(mocks.update).toHaveBeenCalledExactlyOnceWith(
      expect.anything(),
      { id: 'assembly-1' },
      defaults,
    )
    expect(mocks.unsendForChange).not.toHaveBeenCalled()
    // None chosen: no machine, no crib, a vise.
    const none = { machineProfileId: null, toolCrib: [], workholding: null }
    expect(await setAssemblyDefaults('workspace-1', 'assembly-1', none)).toBe(true)
    expect(mocks.update).toHaveBeenLastCalledWith(expect.anything(), { id: 'assembly-1' }, none)
  })

  it('checks the crib as a part’s, against the crib it has, allowing none', async () => {
    await setAssemblyDefaults('workspace-1', 'assembly-1', defaults)
    expect(mocks.parseCrib).toHaveBeenCalledWith('workspace-1', crib, {
      saved: [],
      unchanged: 'stands',
      repeats: 'refuse',
      empty: 'allow',
    })
  })

  it('refuses a machine not the workspace’s, a workholding Toolpath does not name, or a crib refused', async () => {
    expect(
      await setAssemblyDefaults('workspace-1', 'assembly-1', {
        ...defaults,
        machineProfileId: 'theirs',
      }),
    ).toMatchObject({ refused: 'unknown_machine', field: 'machine' })
    expect(
      await setAssemblyDefaults('workspace-1', 'assembly-1', { ...defaults, workholding: 'clamp' }),
    ).toMatchObject({ refused: 'invalid_workholding' })
    mocks.parseCrib.mockResolvedValueOnce({ refused: 'unknown_tool_library', message: 'Gone.' })
    expect(await setAssemblyDefaults('workspace-1', 'assembly-1', defaults)).toMatchObject({
      refused: 'unknown_tool_library',
    })
    expect(mocks.update).not.toHaveBeenCalled()
  })

  it('refuses a write leaving any of the three out, rather than clear it', async () => {
    const { toolCrib: _crib, ...noCrib } = defaults
    const { machineProfileId: _machine, ...noMachine } = defaults
    const { workholding: _held, ...noHold } = defaults
    for (const input of [noCrib, noMachine, noHold, { ...defaults, toolCrib: null }]) {
      expect(await setAssemblyDefaults('workspace-1', 'assembly-1', input)).toMatchObject({
        refused: 'missing_defaults',
      })
    }
    expect(mocks.update).not.toHaveBeenCalled()
  })

  it('answers not found for another workspace’s assembly, writing nothing', async () => {
    mocks.findAssembly.mockResolvedValueOnce(null)
    expect(await setAssemblyDefaults('workspace-2', 'assembly-1', defaults)).toBe('not_found')
    expect(mocks.update).not.toHaveBeenCalled()
  })
})
