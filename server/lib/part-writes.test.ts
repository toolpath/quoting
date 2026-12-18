import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  deletePart,
  renamePart,
  savePartEstimate,
  setRowColor,
  storedDirectionColors,
} from './part-estimates'
import { defaultStock } from '@toolpath/quoting/inputs'
import { LAST_MADE_DELETED, type ArtifactState, type PartState } from '@toolpath/quoting'
import { OTHER_KEY, toBaselineLines } from '../../src/estimate/adapter'
import { resolveEstimate } from '../../src/estimate/domain'
import {
  withAddedLine,
  withConvertedLine,
  withDuplicatedLine,
  withMovedLine,
} from '../../src/estimate/line-patch'
import {
  DEFAULT_SETTINGS,
  EMPTY_ESTIMATE_STATE,
  type EstimateState,
} from '../../src/estimate/types'

const mocks = vi.hoisted(() => ({
  findPart: vi.fn(),
  hold: vi.fn(),
  update: vi.fn(),
  save: vi.fn(),
  material: vi.fn(),
  current: vi.fn<() => Promise<unknown>>(),
  estimate: vi.fn<() => Promise<unknown>>(),
  insert: vi.fn(),
  unsend: vi.fn(),
  run: vi.fn(),
  /** A state to read the part as, in place of the one its row gives; undefined for that one. */
  state: vi.fn(),
  /** Whether the part's estimate is of its inputs as they stand; available unless a test says. */
  artifact: vi.fn(),
  /** The part's assembly as it stands under the hold. */
  assembly: vi.fn<() => unknown>(),
  /** The assembly's parts under the hold; the one part unless a test says. */
  members: vi.fn<() => Promise<unknown>>(),
  delete: vi.fn(),
  count: vi.fn(),
  purge: vi.fn(),
  emptied: vi.fn(),
  /** A sent revision asked about: `would_unsend` unless told to unsend; true unless a test says. */
  unsendForChange: vi.fn(),
}))
vi.mock('../data/entities/part', () => ({
  Part: class Part {
    static createQueryBuilder() {
      const query = {
        innerJoinAndSelect: () => query,
        innerJoin: () => query,
        where: () => query,
        andWhere: () => query,
        getOne: mocks.findPart,
      }
      return query
    }
  },
}))
vi.mock('../data/entities/part-estimate', () => ({
  PartEstimate: class PartEstimate {
    static findOne = async () => null
  },
}))
vi.mock('../data/entities/part-flag', () => ({ PartFlag: class PartFlag {} }))
vi.mock('../data/entities/quote-revision', () => ({
  QuoteRevision: { findOne: async () => null },
}))
vi.mock('../data/db', () => ({
  getDb: async () => ({
    manager: {},
    transaction: async (run: (manager: unknown) => unknown) =>
      run({
        update: mocks.update,
        insert: mocks.insert,
        findOneBy: (entity: { name: string }) =>
          entity.name === 'Part'
            ? mocks.current()
            : entity.name === 'Assembly'
              ? mocks.assembly()
              : mocks.estimate(),
        findOneByOrFail: async () => mocks.assembly(),
        // The assembly's parts: the one part, unless a test says.
        find: async () => (await mocks.members()) ?? [await mocks.current()],
        delete: mocks.delete,
        count: mocks.count,
      }),
  }),
}))
vi.mock('./revision-holds', () => ({
  holdRevision: mocks.hold,
  isRevisionOrdered: async () => false,
  unsendRevision: mocks.unsend,
  unsendForChange: mocks.unsendForChange,
  unsendIfEmpty: mocks.emptied,
}))
vi.mock('./part-dfm', () => ({ isDfmStale: () => false, storeDfm: async () => {} }))
vi.mock('./part-artifacts', () => ({ purgePartArtifacts: mocks.purge }))
vi.mock('./profiles', () => ({
  materials: { find: mocks.material },
  cribLibraries: async () => [],
  partsPricing: async (_workspace: string, parts: Array<{ id: string }>) =>
    new Map(
      parts.map((part) => [
        part.id,
        { estimate: null, material: null, machine: null, currency: 'USD' },
      ]),
    ),
  workspaceCurrency: async () => 'USD',
}))
vi.mock('./part-pipeline', async () => {
  // Priced, in its assembly's stage; its estimate of its inputs unless a test says otherwise.
  const standingOf = () => {
    const { stage } = mocks.assembly() as { stage: 'setup' | 'estimate' | 'quote' }
    const artifact: ArtifactState = mocks.artifact() ?? 'available'
    const state: PartState = mocks.state() ?? {
      kind: 'priced',
      review: stage === 'setup' ? 'new' : stage === 'quote' ? 'approved' : 'confirmed',
      edited: artifact !== 'available',
    }
    return { stage, state, plan: artifact, estimate: artifact }
  }
  return {
    partStandingFor: async () => standingOf(),
    partStandingsFor: async (parts: Array<{ id: string }>) =>
      new Map(parts.map((part) => [part.id, standingOf()])),
    partStateFor: async () => standingOf().state,
    runForPart: mocks.run,
  }
})

const original = {
  id: 'part-1',
  revisionId: 'revision-1',
  revision: { lockedAt: null },
  machiningStock: defaultStock(),
  stockProfileId: 'flat',
  stockVersion: 2,
  assemblyId: 'assembly-1',
  assembly: { stage: 'estimate', quantity: 1, completedAt: null },
  shapeCount: 1,
  countOverride: null,
  length: null,
  width: null,
  height: null,
  save: mocks.save,
}

/** The part's assembly, in Estimate unless said, unapproved. */
const assembly = (
  stage: 'setup' | 'estimate' | 'quote' = 'estimate',
  completedAt: Date | null = null,
) => ({
  id: 'assembly-1',
  revisionId: 'revision-1',
  stage,
  completedAt,
  quantity: 1,
  noQuote: false,
})

beforeEach(() => {
  vi.resetAllMocks()
  mocks.findPart.mockResolvedValue(original)
  mocks.hold.mockResolvedValue('open')
  mocks.update.mockResolvedValue({ affected: 1 })
  mocks.material.mockResolvedValue({ name: 'Steel' })
  mocks.current.mockResolvedValue(original)
  mocks.assembly.mockReturnValue(assembly())
  mocks.estimate.mockResolvedValue({ baseline: { setups: [] } })
  mocks.run.mockResolvedValue(undefined)
})

describe('estimate writes under the revision hold', () => {
  it('refuses an edit for a part moved back to Plan after the request read it', async () => {
    mocks.assembly.mockReturnValue(assembly('setup'))
    expect(await savePartEstimate('workspace-1', original.id, { patches: {} })).toBe(
      'not_in_estimate',
    )
    expect(mocks.hold).toHaveBeenCalled()
    expect(mocks.current).toHaveBeenCalled()
    expect(mocks.update).not.toHaveBeenCalled()
    expect(mocks.insert).not.toHaveBeenCalled()
    expect(mocks.save).not.toHaveBeenCalled()
  })

  it('edits an estimate whose times are on their way: the edits are of the lines, not the times', async () => {
    mocks.artifact.mockReturnValue('pending')
    await savePartEstimate('workspace-1', original.id, { patches: {} })
    expect(mocks.update).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'PartEstimate' }),
      { partId: original.id },
      { patches: {} },
    )
  })

  it('autosaves only requested fields, never an old approval or baseline, nor its assembly', async () => {
    await savePartEstimate('workspace-1', original.id, { patches: { action: { total: 10 } } })
    // The quantity and the approval are the assembly's, written by its own routes.
    expect(mocks.update.mock.calls).toEqual([
      [
        expect.objectContaining({ name: 'PartEstimate' }),
        { partId: original.id },
        { patches: { action: { total: 10 } } },
      ],
    ])
    expect(mocks.hold.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.current.mock.invocationCallOrder[0]!,
    )
    expect(mocks.save).not.toHaveBeenCalled()
    expect(mocks.unsend).not.toHaveBeenCalled()
  })

  it('inserts a first estimate with only the edits and database defaults', async () => {
    mocks.estimate.mockResolvedValue(null)
    await savePartEstimate('workspace-1', original.id, { patches: { action: { total: 1 } } })
    expect(mocks.insert).toHaveBeenCalledExactlyOnceWith(expect.anything(), {
      partId: original.id,
      patches: { action: { total: 1 } },
    })
    expect(mocks.update).not.toHaveBeenCalled()
  })

  it('refuses an estimate edit for a part still in Plan, or in Quote', async () => {
    for (const stage of ['setup', 'quote'] as const) {
      mocks.assembly.mockReturnValue(assembly(stage))
      expect(await savePartEstimate('workspace-1', original.id, { userLines: [] })).toBe(
        'not_in_estimate',
      )
    }
    expect(mocks.update).not.toHaveBeenCalled()
    expect(mocks.insert).not.toHaveBeenCalled()
  })

  it('refuses an edit if the revision closes while waiting for the hold', async () => {
    mocks.hold.mockResolvedValue('locked')
    expect(await savePartEstimate('workspace-1', original.id, { patches: {} })).toBe('locked')
    expect(mocks.update).not.toHaveBeenCalled()
    expect(mocks.insert).not.toHaveBeenCalled()
  })
})

describe('a part’s own estimate profile', () => {
  it('is set under the hold in any stage, writing the part alone: no estimate, approval or unsend', async () => {
    mocks.estimate.mockResolvedValue(null)
    for (const stage of ['setup', 'estimate', 'quote'] as const) {
      mocks.update.mockClear()
      mocks.assembly.mockReturnValue(assembly(stage, stage === 'quote' ? new Date() : null))
      expect(
        await savePartEstimate('workspace-1', original.id, { estimateProfileId: 'rush' }),
      ).toMatchObject({ revisionId: original.revisionId })
      expect(mocks.update.mock.calls).toEqual([
        [
          expect.objectContaining({ name: 'Part' }),
          { id: original.id },
          { estimateProfileId: 'rush' },
        ],
      ])
    }
    expect(mocks.hold).toHaveBeenCalled()
    expect(mocks.insert).not.toHaveBeenCalled()
    expect(mocks.unsend).not.toHaveBeenCalled()
    expect(mocks.unsendForChange).not.toHaveBeenCalled()
  })

  it('is not written beside edits refused outside Estimate', async () => {
    mocks.assembly.mockReturnValue(assembly('quote', new Date()))
    expect(
      await savePartEstimate('workspace-1', original.id, {
        patches: {},
        estimateProfileId: 'rush',
      }),
    ).toBe('not_in_estimate')
    expect(mocks.update).not.toHaveBeenCalled()
  })

  it('is refused on a superseded revision, or one the hold finds locked or ordered', async () => {
    mocks.findPart.mockResolvedValueOnce({ ...original, revision: { lockedAt: new Date() } })
    expect(await savePartEstimate('workspace-1', original.id, { estimateProfileId: 'rush' })).toBe(
      'locked',
    )
    expect(mocks.hold).not.toHaveBeenCalled()
    for (const held of ['locked', 'ordered']) {
      mocks.hold.mockResolvedValue(held)
      expect(
        await savePartEstimate('workspace-1', original.id, { estimateProfileId: 'rush' }),
      ).toBe('locked')
    }
    expect(mocks.update).not.toHaveBeenCalled()
  })
})

/*
  The documents the estimate table's row actions save, made by the browser's own transforms, so a
  change to their shape shows here: two setups of passes, 144 s and 600 s, then 1200 s.
*/
const pass = (idx: number, machiningTime: number) => ({
  actionId: `a${idx}`,
  idx,
  planCase: 'WholePartRoughing',
  toolName: 'endmill',
  machiningTime,
})
const BASELINE = toBaselineLines(
  {
    partId: 'p',
    planId: 'pl',
    setups: [
      { idx: 0, actions: [pass(0, 144), pass(1, 600)] },
      { idx: 1, actions: [pass(0, 1200)] },
    ],
  },
  DEFAULT_SETTINGS,
)
const LINES = resolveEstimate(BASELINE, EMPTY_ESTIMATE_STATE).lines
const ADDED = withAddedLine(EMPTY_ESTIMATE_STATE, LINES, 'n', OTHER_KEY, 150)
/** Ids `c1`, `c2`… for the copies, in the order they are made. */
let copies = 0
const ROW_ACTIONS: Array<[string, EstimateState, Partial<EstimateState>]> = [
  [
    'a duplicate, its copied child under the copy',
    withDuplicatedLine(EMPTY_ESTIMATE_STATE, LINES, 'setup:0', () => `c${++copies}`),
    {
      userLines: expect.arrayContaining([
        expect.objectContaining({
          id: 'c2',
          patch: expect.objectContaining({ parentSourceKey: 'user:c1' }),
        }),
      ]),
    },
  ],
  [
    'a line added under a pass',
    withAddedLine(EMPTY_ESTIMATE_STATE, LINES, 'n', 'action:0:1', 150),
    {
      userLines: [
        expect.objectContaining({
          id: 'n',
          patch: expect.objectContaining({ parentSourceKey: 'action:0:1' }),
        }),
      ],
    },
  ],
  [
    'a pass switched to $/qty',
    withConvertedLine(EMPTY_ESTIMATE_STATE, LINES, BASELINE, 'action:0:0'),
    { patches: { 'action:0:0': { valueMode: 'price', quantity: 0.04, unitPrice: 150 } } },
  ],
  [
    'a line added by hand moved under the other setup',
    withMovedLine(
      ADDED,
      resolveEstimate(BASELINE, ADDED).lines,
      BASELINE,
      'user:n',
      'setup:1',
      null,
    ),
    {
      userLines: [
        expect.objectContaining({
          id: 'n',
          sortOrder: 112,
          patch: expect.objectContaining({ parentSourceKey: 'setup:1' }),
        }),
      ],
    },
  ],
  [
    'a pass moved before the one ahead of it',
    withMovedLine(EMPTY_ESTIMATE_STATE, LINES, BASELINE, 'action:0:1', 'setup:0', 'action:0:0'),
    { patches: { 'action:0:1': { sortOrder: 10 } } },
  ],
]

describe.each(ROW_ACTIONS)('saving %s', (_, document, shape) => {
  const edits = { patches: document.patches, userLines: document.userLines }

  it('writes the document as it is on an open revision', async () => {
    expect(document).toMatchObject(shape)
    await savePartEstimate('workspace-1', original.id, edits)
    expect(mocks.update).toHaveBeenCalledExactlyOnceWith(
      expect.anything(),
      { partId: original.id },
      edits,
    )
  })

  it.each(['locked', 'ordered'])('writes nothing on a revision the hold finds %s', async (held) => {
    mocks.hold.mockResolvedValue(held)
    expect(await savePartEstimate('workspace-1', original.id, edits)).toBe('locked')
    expect(mocks.update).not.toHaveBeenCalled()
    expect(mocks.insert).not.toHaveBeenCalled()
  })

  it('writes nothing for a part outside the caller’s organization', async () => {
    mocks.findPart.mockResolvedValue(null)
    expect(await savePartEstimate('workspace-2', original.id, edits)).toBe('not_found')
    expect(mocks.hold).not.toHaveBeenCalled()
    expect(mocks.update).not.toHaveBeenCalled()
    expect(mocks.insert).not.toHaveBeenCalled()
  })
})

describe('field-only part writes', () => {
  beforeEach(() => {
    mocks.findPart.mockResolvedValue(original)
    mocks.current.mockResolvedValue(original)
  })

  it('renames under the revision hold without writing stale stock or stage fields', async () => {
    expect(await renamePart('workspace-1', original.id, 'Renamed')).toBe(true)
    expect(mocks.hold).toHaveBeenCalledWith(expect.anything(), original.revisionId)
    expect(mocks.update).toHaveBeenCalledExactlyOnceWith(
      expect.anything(),
      { id: original.id },
      { name: 'Renamed' },
    )
    expect(mocks.hold.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.update.mock.invocationCallOrder[0]!,
    )
    expect(mocks.save).not.toHaveBeenCalled()
    expect(mocks.run).not.toHaveBeenCalled()
  })

  it('refuses a rename if the revision closes while waiting', async () => {
    mocks.hold.mockResolvedValue('locked')
    expect(await renamePart('workspace-1', original.id, 'Renamed')).toBe('locked')
    expect(mocks.update).not.toHaveBeenCalled()
    expect(mocks.save).not.toHaveBeenCalled()
  })

  it('refuses a rename for a missing part', async () => {
    mocks.findPart.mockResolvedValue(null)
    expect(await renamePart('workspace-1', original.id, 'Renamed')).toBe('not_found')
    expect(mocks.update).not.toHaveBeenCalled()
  })

  it('refuses a rename if the part is removed before the update', async () => {
    mocks.update.mockResolvedValue({ affected: 0 })
    expect(await renamePart('workspace-1', original.id, 'Renamed')).toBe('not_found')
    expect(mocks.save).not.toHaveBeenCalled()
  })

  describe('setRowColor', () => {
    const frame = JSON.stringify(['s1', 1, 0, 0])

    it('picks a row’s colour under the revision hold, writing only the row colours', async () => {
      mocks.current.mockResolvedValue({ ...original, rowColors: [{ row: 's1', color: 0x00ff00 }] })
      const colors = [
        { row: 's1', color: 0x00ff00 },
        { row: frame, color: 0xff0000 },
      ]
      expect(await setRowColor('workspace-1', original.id, frame, 0xff0000)).toEqual(colors)
      expect(mocks.hold).toHaveBeenCalledWith(expect.anything(), original.revisionId)
      expect(mocks.update).toHaveBeenCalledExactlyOnceWith(
        expect.anything(),
        { id: original.id },
        { rowColors: colors },
      )
      expect(mocks.hold.mock.invocationCallOrder[0]).toBeLessThan(
        mocks.update.mock.invocationCallOrder[0]!,
      )
      expect(mocks.run).not.toHaveBeenCalled()
    })

    it('takes a row a plan not saved yet has, and gives a row back its own colour with none', async () => {
      mocks.current.mockResolvedValue({ ...original, rowColors: [{ row: 'new', color: 1 }] })
      expect(await setRowColor('workspace-1', original.id, 'new', null)).toEqual([])
    })

    it('lets the colour set longest ago go past the bound, never refusing one', async () => {
      const full = Array.from({ length: 64 }, (_, i) => ({ row: `s${i}`, color: i }))
      mocks.current.mockResolvedValue({ ...original, rowColors: full })
      const kept = await setRowColor('workspace-1', original.id, 'one-more', 1)
      expect(kept).toEqual([...full.slice(1), { row: 'one-more', color: 1 }])
      // One set again moves to the end, and so is kept longest.
      mocks.current.mockResolvedValue({ ...original, rowColors: full })
      expect(await setRowColor('workspace-1', original.id, 's0', 5)).toEqual([
        ...full.slice(1),
        { row: 's0', color: 5 },
      ])
    })

    it('moves a turned frame’s colour in the one write, the row it was cleared', async () => {
      const turned = JSON.stringify(['s1', 0, -1, 0])
      mocks.current.mockResolvedValue({
        ...original,
        rowColors: [
          { row: frame, color: 9 },
          { row: 's1', color: 2 },
        ],
      })
      const colors = [
        { row: 's1', color: 2 },
        { row: turned, color: 9 },
      ]
      expect(await setRowColor('workspace-1', original.id, turned, 9, frame)).toEqual(colors)
      expect(mocks.update).toHaveBeenCalledExactlyOnceWith(
        expect.anything(),
        { id: original.id },
        { rowColors: colors },
      )
    })

    it('refuses a colour on a revision that closes while waiting', async () => {
      mocks.hold.mockResolvedValue('locked')
      expect(await setRowColor('workspace-1', original.id, 's1', 0xff0000)).toBe('locked')
      expect(mocks.update).not.toHaveBeenCalled()
    })

    it('refuses a colour for a part not the workspace’s', async () => {
      mocks.findPart.mockResolvedValue(null)
      expect(await setRowColor('workspace-1', original.id, 's1', 0xff0000)).toBe('not_found')
      expect(mocks.update).not.toHaveBeenCalled()
    })
  })

  describe('storedDirectionColors', () => {
    const up = { x: 0, y: 0, z: 1 }

    it('answers the part’s direction colours under the revision hold, writing nothing', async () => {
      mocks.current.mockResolvedValue({
        ...original,
        directionColors: [{ direction: up, color: 3 }],
      })
      expect(await storedDirectionColors('workspace-1', original.id)).toEqual([
        { direction: up, color: 3 },
      ])
      expect(mocks.hold).toHaveBeenCalledWith(expect.anything(), original.revisionId)
      expect(mocks.update).not.toHaveBeenCalled()
    })

    it('refuses a locked revision and a part not the workspace’s, as the write did', async () => {
      mocks.hold.mockResolvedValue('locked')
      expect(await storedDirectionColors('workspace-1', original.id)).toBe('locked')
      mocks.findPart.mockResolvedValue(null)
      expect(await storedDirectionColors('workspace-1', original.id)).toBe('not_found')
    })
  })
})

describe('deletePart', () => {
  /** A part of the assembly with its count, of a shape of its own, cut from its stock policy. */
  const member = (
    id: string,
    countOverride: number | null = null,
    over: Record<string, unknown> = {},
  ) => ({
    id,
    shapeIndex: null as number | null,
    shapeCount: 1,
    countOverride,
    machiningStock: null,
    stockBodiesTaken: 0,
    ...over,
  })
  /** Plate (shape 0, its one body 0), taken whole as stock by Bracket (shape 1): Plate counts 0. */
  const plate = (countOverride: number | null = null) =>
    member('plate', countOverride, { shapeIndex: 0, stockBodiesTaken: 1 })
  const bracket = member('bracket', null, {
    shapeIndex: 1,
    machiningStock: { mode: 'body' as const, bodyIndex: 0, shapeIndex: 0 },
  })
  const remove = (partId: string, unsend = false) =>
    deletePart('workspace-1', 'tp_key', partId, unsend)
  /** The writes made to parts, by id. */
  const partWrites = () =>
    mocks.update.mock.calls
      .filter(([entity]) => (entity as { name: string }).name === 'Part')
      .map(([, { id }, values]) => [id as string, values as unknown])

  beforeEach(() => {
    mocks.count.mockResolvedValue(1)
    mocks.unsendForChange.mockResolvedValue(true)
  })

  it('deletes under the revision hold, taking the assembly’s approval back', async () => {
    mocks.members.mockResolvedValue([member('part-1'), member('part-2')])
    expect(await remove(original.id)).toBe(true)
    expect(mocks.hold.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.delete.mock.invocationCallOrder[0]!,
    )
    expect(mocks.delete).toHaveBeenCalledWith(expect.objectContaining({ name: 'Part' }), {
      id: original.id,
    })
    expect(mocks.update).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'Assembly' }),
      { id: 'assembly-1' },
      { stage: 'estimate', completedAt: null },
    )
    expect(mocks.purge).toHaveBeenCalledWith('workspace-1', [original.id])
  })

  it('refuses a delete that would leave only parts counted 0, deleting nothing', async () => {
    mocks.members.mockResolvedValue([member('part-1'), member('part-2', 0)])
    expect(await remove(original.id)).toEqual({
      error: 'only_unmade_left',
      message: LAST_MADE_DELETED,
    })
    expect(mocks.delete).not.toHaveBeenCalled()
    expect(mocks.purge).not.toHaveBeenCalled()
  })

  it('reads the counts under the hold: a count edited to 0 meanwhile refuses it', async () => {
    // The request read both parts made; under the hold the other one is counted 0.
    mocks.members.mockResolvedValue([member('part-1'), member('part-2', 0)])
    expect(await remove(original.id)).toMatchObject({ error: 'only_unmade_left' })
    expect(mocks.members.mock.invocationCallOrder[0]).toBeGreaterThan(
      mocks.hold.mock.invocationCallOrder[0]!,
    )
  })

  it('deletes the last part with its assembly', async () => {
    mocks.members.mockResolvedValue([member('part-1')])
    mocks.count.mockResolvedValue(0)
    expect(await remove(original.id)).toBe(true)
    expect(mocks.delete).toHaveBeenCalledWith(expect.objectContaining({ name: 'Assembly' }), {
      id: 'assembly-1',
    })
    expect(mocks.emptied).toHaveBeenCalledWith(expect.anything(), original.revisionId)
  })

  it('answers locked for a revision closed while it waited, and not found for a part gone', async () => {
    mocks.hold.mockResolvedValueOnce('locked')
    expect(await remove(original.id)).toBe('locked')
    mocks.members.mockResolvedValue([member('part-2')])
    expect(await remove(original.id)).toBe('not_found')
    expect(mocks.delete).not.toHaveBeenCalled()
  })

  it('asks first on a sent revision, deleting nothing', async () => {
    mocks.members.mockResolvedValue([member('part-1'), member('part-2')])
    mocks.unsendForChange.mockResolvedValue('would_unsend')
    expect(await remove(original.id)).toBe('would_unsend')
    expect(mocks.unsendForChange).toHaveBeenCalledWith(expect.anything(), 'revision-1', false)
    expect(mocks.delete).not.toHaveBeenCalled()
    expect(mocks.update).not.toHaveBeenCalled()
    expect(mocks.purge).not.toHaveBeenCalled()
  })

  it('unsends a sent revision when confirmed, before it deletes', async () => {
    mocks.members.mockResolvedValue([member('part-1'), member('part-2')])
    expect(await remove(original.id, true)).toBe(true)
    expect(mocks.unsendForChange).toHaveBeenCalledWith(expect.anything(), 'revision-1', true)
    expect(mocks.unsendForChange.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.delete.mock.invocationCallOrder[0]!,
    )
    expect(mocks.delete).toHaveBeenCalledWith(expect.objectContaining({ name: 'Part' }), {
      id: original.id,
    })
  })

  it('asks nothing before refusing a delete that would leave none made', async () => {
    mocks.members.mockResolvedValue([member('part-1'), member('part-2', 0)])
    expect(await remove(original.id)).toMatchObject({ error: 'only_unmade_left' })
    expect(mocks.unsendForChange).not.toHaveBeenCalled()
  })

  it('counts a body again once the part cut from it is deleted, taking the approval back', async () => {
    // Bracket is cut from Plate's only body, so Plate counts 0; without Bracket it counts 1.
    mocks.members.mockResolvedValue([plate(), bracket])
    mocks.assembly.mockReturnValue(assembly('quote', new Date()))
    expect(await remove('bracket')).toBe(true)
    expect(partWrites()).toEqual([['plate', { stockBodiesTaken: 0 }]])
    expect(mocks.update).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'Assembly' }),
      { id: 'assembly-1' },
      { stage: 'estimate', completedAt: null },
    )
    // Plate is a part added: asked for its run once the delete is committed.
    expect(mocks.run).toHaveBeenCalledOnce()
    expect(mocks.run.mock.invocationCallOrder[0]).toBeGreaterThan(
      mocks.purge.mock.invocationCallOrder[0]!,
    )
  })

  it('refuses where the body counted again still leaves none made', async () => {
    // Plate's count is the shop's 0, so freeing its body makes nothing.
    mocks.members.mockResolvedValue([plate(0), bracket])
    expect(await remove('bracket')).toEqual({
      error: 'only_unmade_left',
      message: LAST_MADE_DELETED,
    })
    expect(mocks.delete).not.toHaveBeenCalled()
    expect(mocks.update).not.toHaveBeenCalled()
  })

  it('allows a delete the recount leaves a part made by, where the counts before would refuse it', async () => {
    // Before: Plate 0 and Bolt 0 would be left. Without Bracket, Plate counts 1.
    mocks.members.mockResolvedValue([plate(), bracket, member('bolt', 0, { shapeIndex: 2 })])
    expect(await remove('bracket')).toBe(true)
  })

  it('leaves a part cut from a body of the deleted part’s shape its body, its draft unmoved', async () => {
    // Plate is deleted; Bracket keeps its body, priced from Plate's shape, now a body not marked.
    mocks.members.mockResolvedValue([plate(), bracket])
    expect(await remove('plate')).toBe(true)
    expect(partWrites()).toEqual([])
    // No draft's version moved, so no page holding the body is refused its Apply.
    expect(mocks.update).not.toHaveBeenCalledWith(
      expect.objectContaining({ name: 'PartPlanDraft' }),
      expect.anything(),
      expect.anything(),
    )
    expect(mocks.run).not.toHaveBeenCalled()
  })

  it('leaves a stock body of another shape where it is', async () => {
    mocks.members.mockResolvedValue([plate(), bracket, member('bolt', null, { shapeIndex: 2 })])
    expect(await remove('bolt')).toBe(true)
    expect(partWrites()).toEqual([])
  })
})
