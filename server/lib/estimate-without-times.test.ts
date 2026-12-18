import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { PartState } from '@toolpath/quoting'
import { estimateWithoutTimes } from './part-estimates'
import { partFingerprint, plannedDraft } from './plan-hash'
import type * as AssembliesModule from './assemblies'

/** The fields of an estimate's write that these tests read. */
type EstimateFields = { baseline?: unknown; patches?: Record<string, unknown> }

const mocks = vi.hoisted(() => ({
  findPart: vi.fn(),
  hold: vi.fn(),
  update:
    vi.fn<(entity: { name: string }, where: unknown, fields: EstimateFields) => Promise<unknown>>(),
  insert: vi.fn<(entity: { name: string }, fields: EstimateFields) => Promise<unknown>>(),
  current: vi.fn<() => Promise<unknown>>(),
  estimate: vi.fn<() => Promise<unknown>>(),
  draft: vi.fn<() => Promise<unknown>>(),
  state: vi.fn(),
  move: vi.fn(),
  unsendForChange: vi.fn(),
  toEstimate: vi.fn(),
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
vi.mock('../data/entities/part-plan-draft', () => ({
  PartPlanDraft: class PartPlanDraft {},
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
            : entity.name === 'PartPlanDraft'
              ? mocks.draft()
              : mocks.estimate(),
      }),
  }),
}))
vi.mock('./revision-holds', () => ({
  holdRevision: mocks.hold,
  isRevisionOrdered: async () => false,
  unsendRevision: vi.fn(),
  unsendForChange: mocks.unsendForChange,
}))
// The assembly's move is `moveAssemblyToEstimate`'s (`assemblies.test.ts`): asked here, not redone.
vi.mock('./assemblies', async (importOriginal) => ({
  ...(await importOriginal<typeof AssembliesModule>()),
  moveAssemblyToEstimate: mocks.toEstimate,
}))
vi.mock('./part-dfm', () => ({ isDfmStale: () => false, storeDfm: async () => {} }))
vi.mock('./profiles', () => ({
  materials: { find: vi.fn() },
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
vi.mock('./part-pipeline', () => ({
  partStateFor: mocks.state,
  movePipeline: mocks.move,
  isWaitingPart: () => false,
  reconcile: async () => {},
}))

const part = {
  id: 'part-1',
  revisionId: 'revision-1',
  revision: { lockedAt: null },
  enginePartId: 'engine-1',
  planId: 'plan-1',
  pipelineJobId: 'job-stuck',
  assemblyId: 'assembly-1',
  assembly: { stage: 'setup', quantity: 1, completedAt: null },
  shapeCount: 1,
  countOverride: null,
  materialId: 'steel',
  machineProfileId: null,
  machiningStock: null,
  toolCrib: [],
  length: 10,
  width: 10,
  height: 10,
}
const up = { x: 0, y: 0, z: 1 }
/** Its draft as saved before `plan`: upgraded as read (`readPlannedDraft`). */
const draft = {
  partId: part.id,
  plan: null,
  setups: [{ id: 's1', name: 'Folder 1', direction: up, features: ['a1'], groups: [] }],
  additionalDirections: null,
  version: 1,
  threads: [],
  doneRegions: [],
  doneKernelVersion: null,
  kernelVersion: '0.18.0',
}
const previous = { partId: 'engine-1', planId: 'plan-0', setups: [{ idx: 0, actions: [] }] }
const patches = {
  'group:machining': { durationSeconds: 600 },
  'action:0:1': { durationSeconds: 30 },
  'setup-charge:0': { total: 40 },
  'group:materials': { total: 12 },
  'other:nre': { total: 5 },
}

/** The estimate's write: the fields of its update or insert. */
const estimateWrite = () => {
  const update = mocks.update.mock.calls.find(([entity]) => entity.name === 'PartEstimate')
  return update ? update[2] : mocks.insert.mock.calls[0]?.[1]
}

beforeEach(() => {
  vi.resetAllMocks()
  mocks.findPart.mockResolvedValue(part)
  mocks.current.mockResolvedValue(part)
  mocks.hold.mockResolvedValue('open')
  mocks.unsendForChange.mockResolvedValue(true)
  mocks.move.mockResolvedValue(true)
  mocks.update.mockResolvedValue({ affected: 1 })
  mocks.state.mockResolvedValue({ kind: 'update_failed', error: 'x' } satisfies PartState)
  mocks.estimate.mockResolvedValue({ baseline: previous, patches, completedAt: new Date() })
  mocks.draft.mockResolvedValue(draft)
})

describe('estimateWithoutTimes', () => {
  it.each<PartState['kind']>(['planning', 'plan_failed', 'updating', 'update_failed'])(
    'prices a part stuck %s, off the job it waits on',
    async (kind) => {
      mocks.state.mockResolvedValue({ kind })
      expect(typeof (await estimateWithoutTimes('workspace-1', part.id, 'blank', false))).not.toBe(
        'string',
      )
      // From the stuck job only: nothing Toolpath answers for it later lands on the part.
      expect(mocks.move).toHaveBeenCalledWith(expect.anything(), part.id, 'job-stuck', {
        pipeline: 'ready',
        jobId: null,
      })
    },
  )

  it.each<PartState['kind']>(['analyzing', 'analysis_failed', 'priced', 'gone'])(
    'refuses a part that is not stuck on its plan: %s',
    async (kind) => {
      mocks.state.mockResolvedValue({ kind })
      expect(await estimateWithoutTimes('workspace-1', part.id, 'blank', false)).toBe('not_stuck')
      expect(mocks.move).not.toHaveBeenCalled()
      expect(mocks.update).not.toHaveBeenCalled()
    },
  )

  it('refuses a part whose send is on its way: the hold is not a job to take it off', async () => {
    // The pipeline reads it as updating, which would otherwise be stuck enough.
    mocks.current.mockResolvedValue({ ...part, pipeline: 'sending', pipelineJobId: 'hold-1' })
    mocks.state.mockResolvedValue({ kind: 'updating' })
    expect(await estimateWithoutTimes('workspace-1', part.id, 'blank', false)).toBe('not_stuck')
    expect(mocks.move).not.toHaveBeenCalled()
    expect(mocks.update).not.toHaveBeenCalled()
  })

  it('refuses when a plan landed first, and on a locked revision', async () => {
    mocks.move.mockResolvedValue(false)
    expect(await estimateWithoutTimes('workspace-1', part.id, 'blank', false)).toBe('not_stuck')
    expect(estimateWrite()).toBeUndefined()

    mocks.hold.mockResolvedValue('locked')
    expect(await estimateWithoutTimes('workspace-1', part.id, 'blank', false)).toBe('locked')
  })

  it('asks before unsending a sent quote', async () => {
    mocks.unsendForChange.mockResolvedValue('would_unsend')
    expect(await estimateWithoutTimes('workspace-1', part.id, 'blank', false)).toBe('would_unsend')
    expect(mocks.move).not.toHaveBeenCalled()
  })

  it('starts blank: the plan’s lines go, the person’s stay', async () => {
    await estimateWithoutTimes('workspace-1', part.id, 'blank', false)
    expect(estimateWrite()).toMatchObject({
      baseline: { partId: 'engine-1', planId: 'plan-1', setups: [], withoutPlan: true },
      patches: { 'group:materials': { total: 12 }, 'other:nre': { total: 5 } },
    })
    expect(Object.keys(estimateWrite()?.patches ?? {})).toEqual(['group:materials', 'other:nre'])
  })

  it('keeps the previous estimate whole, marked as priced without a plan', async () => {
    await estimateWithoutTimes('workspace-1', part.id, 'previous', false)
    expect(estimateWrite()).toMatchObject({
      baseline: { ...previous, withoutPlan: true },
      patches,
    })
  })

  it('refuses the previous estimate where there are no earlier times', async () => {
    mocks.state.mockResolvedValue({ kind: 'planning' })
    mocks.estimate.mockResolvedValue(null)
    expect(await estimateWithoutTimes('workspace-1', part.id, 'previous', false)).toBe(
      'no_previous',
    )
  })

  it('stamps the estimate as of the inputs as they stand, and moves its assembly on as its parts allow', async () => {
    await estimateWithoutTimes('workspace-1', part.id, 'blank', false)
    expect(estimateWrite()?.baseline).toMatchObject({
      withoutPlan: true,
      fingerprint: partFingerprint(part, plannedDraft(draft, part)),
    })
    // Through `moveForAssembly`, once the estimate is written: never a stage set by hand.
    expect(mocks.toEstimate).toHaveBeenCalledExactlyOnceWith(expect.anything(), 'assembly-1')
    expect(mocks.toEstimate.mock.invocationCallOrder[0]).toBeGreaterThan(
      mocks.update.mock.invocationCallOrder.at(-1)!,
    )
    expect(mocks.update).not.toHaveBeenCalledWith(
      expect.objectContaining({ name: 'Assembly' }),
      expect.anything(),
      expect.anything(),
    )
    // Nothing is written to the draft: what it was planned from is read by fingerprint.
    expect(mocks.update).not.toHaveBeenCalledWith(
      expect.objectContaining({ name: 'PartPlanDraft' }),
      expect.anything(),
      expect.anything(),
    )
  })
})
