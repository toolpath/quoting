import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  applyAssembly,
  recalculatePlan,
  readEnginePlan,
  readPlanDraft,
  retryPart,
  savePlanDraft,
} from './part-plan-drafts'
import { PART_STAGE_COLUMN } from '../data/part-stage-column'
import { log } from '../log'
import { partFingerprint, plannedDraft, type DraftPart } from './plan-hash'
import type { DraftPlan, DraftSetup, PlanDirection } from '@toolpath/plan'
import {
  NO_FIRST_SETUP,
  PART_BODY_LOST,
  REGION_PLAN_REFUSALS,
  STOCK_BODY_LOST,
  STOCK_BODY_MISFIT,
  TILTED_FIRST_SETUP,
} from '@toolpath/quoting/inputs'
import type * as Db from '../data/db'
import type * as Assemblies from './assemblies'
import type * as EngineToolLibraries from './engine-tool-libraries'
import type * as PartPipeline from './part-pipeline'
import type * as RevisionHolds from './revision-holds'
import type * as StockBodies from './stock-bodies'

/** The draft row a save upserts, as these tests read it. */
interface UpsertedDraft {
  setups: Array<unknown>
  plan?: unknown
  version?: unknown
  additionalDirections?: unknown
  threads?: unknown
  holeSplits?: unknown
}

/** The holds a regroup makes of a baseline, as the mocked `withHolds` answers. */
const REGROUPED = vi.hoisted(() => [{ key: 's-1', name: 'Top', setupIdxs: [0] }])
const mocks = vi.hoisted(() => ({
  findWorkspacePart: vi.fn(),
  isClosed: vi.fn(),
  getEnginePlan: vi.fn(),
  findOneBy: vi.fn(),
  estimateFindOne: vi.fn(),
  holdRevision: vi.fn(),
  upsert: vi.fn<(entity: unknown, row: UpsertedDraft, conflictPaths: Array<string>) => unknown>(),
  findOneByOrFail: vi.fn<(entity: unknown, where: unknown) => unknown>(),
  currentPart: vi.fn<(where: { id: string }) => Promise<unknown>>(),
  managerFindOneBy: vi.fn<(entity: unknown, where: unknown) => unknown>(),
  managerUpdate: vi.fn(),
  managerFindOne: vi.fn(),
  managerSave: vi.fn(),
  readPartArtifact: vi.fn(),
  requestRun: vi.fn(),
  runForPart: vi.fn<(workspaceId: string, apiKey: string, part: { id: string }) => unknown>(),
  unsendRevision: vi.fn(),
  recheckChangedRules: vi.fn(),
  material: vi.fn(),
  machine: vi.fn(),
  /** The workspace's machines by id, as a save checks its setups' (`findMany`): none unless set. */
  machines: vi.fn(),
  libraries: vi.fn(),
  stockProfile: vi.fn(),
  ruleSets: vi.fn(),
  /** When the part's assembly was approved, or undefined for not. */
  approvedAt: vi.fn(),
  /** The assembly's parts as its rules read them (`assemblyMembers`). */
  members: vi.fn(),
  /** The assembly's parts as read under the hold. */
  managerFind: vi.fn(),
  resolveStockBody: vi.fn(),
  measureStockBodies: vi.fn(),
  planToolLibraries: vi.fn(),
}))
vi.mock('./engine-tool-libraries', async (importOriginal) => ({
  ...(await importOriginal<typeof EngineToolLibraries>()),
  planToolLibraries: mocks.planToolLibraries,
}))
vi.mock('./stock-bodies', async (importOriginal) => ({
  ...(await importOriginal<typeof StockBodies>()),
  resolveStockBody: mocks.resolveStockBody,
  measureStockBodies: mocks.measureStockBodies,
}))
vi.mock('./assemblies', async (importOriginal) => ({
  ...(await importOriginal<typeof Assemblies>()),
  assemblyMembers: mocks.members,
}))
vi.mock('./part-dfm', () => ({ recheckChangedRules: mocks.recheckChangedRules }))
// The workspace's processes: one, by id; any other is another workspace's.
vi.mock('./processes', () => ({
  processes: {
    find: async (_workspace: string, id: string) =>
      id === '5d6e7f80-9a1b-4c2d-8e3f-405162738495' ? { id } : null,
  },
}))
vi.mock('./profiles', () => ({
  ensureFallbackImplicitToolLibrary: vi.fn(),
  implicitToolLibraries: { findMany: mocks.libraries, list: vi.fn() },
  materials: { find: mocks.material },
  machineProfiles: { find: mocks.machine, findMany: mocks.machines },
  stockProfiles: { find: mocks.stockProfile },
  dfmRuleSets: { findMany: mocks.ruleSets },
}))
vi.mock('./part-estimates', () => ({ isClosed: mocks.isClosed }))
vi.mock('./workspace-records', () => ({ findWorkspacePart: mocks.findWorkspacePart }))
vi.mock('./baseline-holds', () => ({
  withHolds: (baseline: Record<string, unknown>) => ({ ...baseline, holds: REGROUPED }),
}))
vi.mock('./part-pipeline', async (importOriginal) => {
  const { changedFrom, timesChangedFrom } = await importOriginal<typeof PartPipeline>()
  return {
    changedFrom,
    timesChangedFrom,
    requestRun: mocks.requestRun,
    runForPart: mocks.runForPart,
  }
})
vi.mock('../data/entities/part-estimate', () => ({
  PartEstimate: Object.assign(class PartEstimate {}, { findOne: mocks.estimateFindOne }),
}))
vi.mock('../data/entities/part', () => ({ Part: class Part {} }))
vi.mock('./engine', () => ({ getEnginePlan: mocks.getEnginePlan }))
vi.mock('./part-artifacts', () => ({ readPartArtifact: mocks.readPartArtifact }))
// The real unsendForChange: on a sent revision it is an update through the manager. Taking a
// stage back calls unsendRevision itself, which stays mocked.
vi.mock('./revision-holds', async (importOriginal) => ({
  ...(await importOriginal<typeof RevisionHolds>()),
  holdRevision: mocks.holdRevision,
  unsendRevision: mocks.unsendRevision,
}))
vi.mock('../data/entities/part-plan-draft', () => ({
  PartPlanDraft: { findOneBy: mocks.findOneBy, delete: vi.fn() },
}))
/**
 * The part's assembly, in the stage the part as last read under the hold names (`stage`, a
 * convenience of these fixtures), approved as `approvedAt` says.
 */
const assemblyOf = (part: { stage?: string } | null | undefined) => ({
  id: 'assembly-1',
  revisionId: 'rev-1',
  stage: part?.stage ?? 'setup',
  completedAt: (mocks.approvedAt() as Date | undefined) ?? null,
})
vi.mock('../data/db', async (importOriginal) => ({
  ...(await importOriginal<typeof Db>()),
  getDb: async () => {
    let latest: { stage?: string } | null = null
    return {
      transaction: async (run: (manager: unknown) => unknown) =>
        run({
          upsert: mocks.upsert,
          // The part as it stands under the hold, its assembly as that part says; anything else —
          // the revision — as a test says.
          findOneBy: async (entity: { name: string }, where: { id: string }) => {
            if (entity.name === 'Part') {
              latest = (await mocks.currentPart(where)) as { stage?: string } | null
              return latest
            }
            return entity.name === 'Assembly'
              ? assemblyOf(latest)
              : mocks.managerFindOneBy(entity, where)
          },
          update: mocks.managerUpdate,
          find: mocks.managerFind,
          findOneByOrFail: (entity: { name: string }, where: unknown) =>
            entity.name === 'Assembly' ? assemblyOf(latest) : mocks.findOneByOrFail(entity, where),
          findOne: mocks.managerFindOne,
          save: mocks.managerSave,
        }),
    }
  },
}))

const up = { x: 0, y: 0, z: 1 }
const part = {
  id: 'part-1',
  planId: 'plan-1',
  revisionId: 'rev-1',
  assemblyId: 'assembly-1',
  assembly: { stage: 'setup' },
  stage: 'setup',
  pipeline: 'ready',
  pipelineJobId: null,
  plannedJobId: null,
  materialId: 'steel',
  machineProfileId: null,
  machiningStock: null,
  toolCrib: [],
  dfmRuleSetIds: [] as Array<string>,
  stockVersion: 0,
  revision: { sentAt: null as Date | null },
  shapeCount: 1,
  stockBodiesTaken: 0,
  countOverride: null as number | null,
}
/** A part of the assembly as its rules read it: priced, counted once. */
const member = (partId: string, state: { kind: string } = { kind: 'planning' }, count = 1) => ({
  partId,
  state,
  plan: 'pending',
  estimate: 'pending',
  count,
})
/**
 * The fingerprint of the part's inputs with this draft as stored — none for nothing stated — read
 * as the server plans it (`plannedDraft`).
 */
const fingerprintWith = (draft: object | null, of: object = part) =>
  partFingerprint(of as never, plannedDraft(draft as never, of as DraftPart))

/**
 * A 3 axis setup facing `direction` on no machine with no crib, held in a vise, stating `features`.
 */
const setup3 = (
  id: string,
  name: string,
  direction: PlanDirection,
  features: Array<string> = [],
): DraftSetup => ({
  id,
  name,
  machineProfileId: '',
  toolCrib: [],
  workholding: 'syntheticVise',
  process: '3axis',
  direction,
  features: features.map((tag) => ({ tag })),
})

/** A plan of these setups, Toolpath free to add setups after them unless it says not. */
const planOf = (setups: Array<DraftSetup>, mayAddSetups = true): DraftPlan => ({
  mayAddSetups,
  setups,
})

/**
 * A draft saved before `plan` that can't be read as one: seventy setups each held its own
 * way, more than its plan spec takes (`tooManySetups`).
 */
const unreadableRow = () => ({
  plan: null,
  setups: Array.from({ length: 70 }, (_, at) => ({
    id: `s${at}`,
    name: `Setup ${at}`,
    direction: { x: Math.sin(at / 40), y: 0, z: Math.cos(at / 40) },
    features: [],
    groups: [],
  })),
  additionalDirections: null,
  doneRegions: [],
  doneKernelVersion: null,
  kernelVersion: '0.17.0',
  editedAt: new Date('2026-09-29T00:00:00Z'),
  version: 2,
})

/** The copy of the plan kept when the part's times landed, as the artifact store answers. */
const keptPlan = (planId: string) => ({
  body: new TextEncoder().encode(
    JSON.stringify({
      planId,
      jobId: 'job-old',
      kernelVersion: '0.17.0',
      issues: [],
      setups: [{ idx: 0, direction: up, unmachined: [], actions: [] }],
      setupPlan: null,
    }),
  ),
})

beforeEach(() => {
  vi.resetAllMocks()
  mocks.findWorkspacePart.mockResolvedValue(part)
  mocks.currentPart.mockResolvedValue(part)
  mocks.isClosed.mockResolvedValue(false)
  mocks.holdRevision.mockResolvedValue('open')
  mocks.estimateFindOne.mockResolvedValue(null)
  mocks.runForPart.mockResolvedValue(undefined)
  mocks.members.mockResolvedValue([member('part-1')])
  // The assembly's parts under the hold, its stock bodies unchanged unless a test says.
  mocks.managerFind.mockResolvedValue([part])
  mocks.planToolLibraries.mockResolvedValue([])
  mocks.machines.mockResolvedValue(new Map())
})

describe('readPlanDraft', () => {
  it('answers no setups with no row, its setups to come adding none, without reading Toolpath’s plan', async () => {
    mocks.findOneBy.mockResolvedValue(null)
    // Nothing planned yet: its times, when they come, will not be of these inputs.
    expect(await readPlanDraft('workspace-1', 'part-1')).toEqual({
      setups: [],
      mayAddSetups: false,
      stated: false,
      unreadable: false,
      done: [],
      doneKernel: null,
      threads: [],
      holeSplits: [],
      kernelVersion: null,
      version: 0,
      editedAt: null,
      changed: true,
      inputs: {
        materialId: 'steel',
        machineProfileId: null,
        toolCrib: [],
        stock: { policy: null, profileId: null },
        dfmRuleSetIds: [],
        processId: null,
      },
    })
    expect(mocks.getEnginePlan).not.toHaveBeenCalled()
    expect(mocks.readPartArtifact).not.toHaveBeenCalled()
  })

  it('reads the edited draft, changed unless the times are of it', async () => {
    const row = {
      setups: [],
      doneRegions: [],
      doneKernelVersion: null,
      kernelVersion: '0.17.0',
      editedAt: new Date('2026-09-29T00:00:00Z'),
    }
    mocks.findOneBy.mockResolvedValue(row)
    expect(await readPlanDraft('workspace-1', 'part-1')).toMatchObject({
      kernelVersion: '0.17.0',
      editedAt: '2026-09-29T00:00:00.000Z',
      changed: true,
    })
    mocks.estimateFindOne.mockResolvedValue({ baseline: { fingerprint: fingerprintWith(row) } })
    expect(await readPlanDraft('workspace-1', 'part-1')).toMatchObject({ changed: false })
  })

  it('reads a plan saved as it is, changed unless the times are of it', async () => {
    const plan = planOf([setup3('s-1', 'Top', up, ['1f'])], false)
    const row = {
      plan: { ...plan, version: 1 },
      version: 1,
      setups: [],
      additionalDirections: null,
      doneRegions: [],
      doneKernelVersion: null,
      kernelVersion: '0.17.0',
      editedAt: new Date('2026-09-29T00:00:00Z'),
    }
    mocks.findOneBy.mockResolvedValue(row)
    expect(await readPlanDraft('workspace-1', 'part-1')).toMatchObject({
      ...plan,
      stated: true,
      changed: true,
    })
    mocks.estimateFindOne.mockResolvedValue({ baseline: { fingerprint: fingerprintWith(row) } })
    expect(await readPlanDraft('workspace-1', 'part-1')).toMatchObject({ ...plan, changed: false })
  })

  it('reads a draft saved before `plan` upgraded, writing nothing, of the times it had', async () => {
    const old = [
      {
        id: 's-1',
        name: 'Top',
        direction: up,
        features: ['1f'],
        groups: [{ id: 'g', name: 'Folder 1', features: ['2a'], groups: [] }],
      },
    ]
    const row = {
      plan: null,
      setups: old,
      additionalDirections: [],
      doneRegions: [],
      doneKernelVersion: null,
      kernelVersion: '0.17.0',
      editedAt: new Date('2026-09-29T00:00:00Z'),
    }
    mocks.findOneBy.mockResolvedValue(row)
    // Its assembly's defaults are no part of it: only what new setups start with.
    const machine = {
      ...part,
      machineProfileId: 'mill',
      assembly: { stage: 'setup', machineProfileId: 'other', workholding: 'thinAir' },
    }
    mocks.findWorkspacePart.mockResolvedValue(machine)
    // Planned from the draft as saved then: the times are still of it.
    mocks.estimateFindOne.mockResolvedValue({
      baseline: { fingerprint: fingerprintWith(row, machine) },
    })
    const read = await readPlanDraft('workspace-1', 'part-1')
    expect(read).toMatchObject({
      changed: false,
      stated: false,
      unreadable: false,
      mayAddSetups: false,
      // On the part's machine, held in a vise, as it was planned then, the folder's pin on it.
      setups: [
        {
          id: 's-1',
          machineProfileId: 'mill',
          workholding: 'syntheticVise',
          direction: up,
          features: [{ tag: '1f' }, { tag: '2a' }],
        },
      ],
    })
    expect(mocks.upsert).not.toHaveBeenCalled()
    expect(mocks.managerUpdate).not.toHaveBeenCalled()
    // The same, saved as read, is the same plan: no change.
    const { setups, mayAddSetups } = read as DraftPlan
    mocks.findOneBy.mockResolvedValue({
      ...row,
      plan: { setups, mayAddSetups, version: 1 },
      version: 1,
      setups: [],
    })
    expect(await readPlanDraft('workspace-1', 'part-1')).toMatchObject({
      changed: false,
      stated: true,
    })
  })

  it('reads a draft that can’t be read as no setups, unreadable, failing no page', async () => {
    const warn = vi.spyOn(log, 'warn').mockImplementation(() => undefined)
    mocks.findOneBy.mockResolvedValue(unreadableRow())
    expect(await readPlanDraft('workspace-1', 'part-1')).toMatchObject({
      setups: [],
      mayAddSetups: false,
      stated: false,
      unreadable: true,
      version: 2,
    })
    expect(warn).toHaveBeenCalledWith('A stored plan draft could not be read', {
      partId: 'part-1',
      invalid: 'tooManySetups',
    })
    warn.mockRestore()
  })

  it('reads a stored `plan` that is not a plan as no setups, unreadable', async () => {
    const warn = vi.spyOn(log, 'warn').mockImplementation(() => undefined)
    mocks.findOneBy.mockResolvedValue({
      ...unreadableRow(),
      plan: { setups: 'x', version: 2 },
      setups: [],
    })
    expect(await readPlanDraft('workspace-1', 'part-1')).toMatchObject({
      setups: [],
      stated: false,
      unreadable: true,
    })
    expect(warn).toHaveBeenCalledWith(
      'A stored plan draft could not be read',
      expect.objectContaining({ partId: 'part-1' }),
    )
    warn.mockRestore()
  })

  it('reads a draft as changed over times priced without a plan, though they are stamped with it', async () => {
    const row = {
      setups: [],
      doneRegions: [],
      doneKernelVersion: null,
      kernelVersion: null,
      editedAt: new Date(),
    }
    mocks.findOneBy.mockResolvedValue(row)
    mocks.estimateFindOne.mockResolvedValue({
      baseline: { fingerprint: fingerprintWith(row), withoutPlan: true },
    })
    // An estimate of these inputs, but no plan of them: the times shown are not of the plan.
    expect(await readPlanDraft('workspace-1', 'part-1')).toMatchObject({ changed: true })
  })

  it('reads a draft as no change once the run asked for it has planned, its times still to come', async () => {
    const row = {
      setups: [],
      doneRegions: [],
      doneKernelVersion: null,
      kernelVersion: '0.17.0',
      editedAt: new Date(),
    }
    mocks.findOneBy.mockResolvedValue(row)
    const run = {
      ...part,
      pipeline: 'planning',
      pipelineJobId: 'job-1',
      runFingerprint: fingerprintWith(row),
    }
    mocks.findWorkspacePart.mockResolvedValue({ ...run, plannedJobId: 'job-1' })
    expect(await readPlanDraft('workspace-1', 'part-1')).toMatchObject({ changed: false })
    // Not planned yet: the page still shows the plan the times came from — none here.
    mocks.findWorkspacePart.mockResolvedValue(run)
    expect(await readPlanDraft('workspace-1', 'part-1')).toMatchObject({ changed: true })
  })
})

describe('readEnginePlan', () => {
  it('reads a live plan’s uploaded tool libraries back to the workspace’s', async () => {
    const libraries = {
      reports: [{ toolLibraryId: 'engine-1' }],
      fromLibrary: new Map([['k1', 'engine-1']]),
    }
    mocks.getEnginePlan.mockResolvedValue({
      planId: 'plan-1',
      setups: [],
      toolLibraries: libraries,
    })
    const read = [{ name: 'Shop tools', version: 2, used: 1, deleted: false, newerVersion: 3 }]
    mocks.planToolLibraries.mockResolvedValue(read)
    expect(await readEnginePlan('workspace-1', part as never, 'tp_key')).toEqual({
      planId: 'plan-1',
      setups: [],
      toolLibraries: read,
    })
    expect(mocks.planToolLibraries).toHaveBeenCalledExactlyOnceWith('workspace-1', libraries)
  })

  it('shows the plan the times came from while a fresh plan Toolpath has not written is on its way', async () => {
    // `planId` moved to the new plan as its job was recorded; Toolpath answers nothing for it until
    // it has planned the setups, so the copy kept when the last times landed stands in.
    mocks.getEnginePlan.mockResolvedValue(null)
    mocks.readPartArtifact.mockResolvedValue(keptPlan('plan-1'))
    for (const pipeline of ['sending', 'planning']) {
      const sending = { ...part, planId: 'plan-2', pipeline, pipelineJobId: 'job-2' }
      expect(await readEnginePlan('workspace-1', sending as never, 'tp_key')).toMatchObject({
        planId: 'plan-1',
        setups: [{ direction: up }],
      })
    }
    expect(mocks.getEnginePlan).toHaveBeenCalledWith('tp_key', 'plan-2')
  })

  it('shows the plan the times came from under a fresh plan that failed before Toolpath planned it', async () => {
    mocks.getEnginePlan.mockResolvedValue(null)
    mocks.readPartArtifact.mockResolvedValue(keptPlan('plan-1'))
    const failed = { ...part, planId: 'plan-2', pipeline: 'plan_failed' }
    expect(await readEnginePlan('workspace-1', failed as never, 'tp_key')).toMatchObject({
      planId: 'plan-1',
    })
    // Planned, then failed timing it: the plan Toolpath wrote is the one to read, not the copy.
    expect(
      await readEnginePlan('workspace-1', { ...failed, plannedJobId: 'job-2' } as never, 'tp_key'),
    ).toBeNull()
  })

  it('shows the plan the times came from while a fresh plan waits on a requeued analysis', async () => {
    // `startPlan` moved `planId` to the new plan and requeued the analysis (a stock edit, Confirm,
    // or a retry without a draft); the part reads Analyzing until `reconcile` moves it to planning.
    mocks.getEnginePlan.mockResolvedValue(null)
    mocks.readPartArtifact.mockResolvedValue(keptPlan('plan-1'))
    const analyzing = { ...part, planId: 'plan-2', pipeline: 'analyzing', pipelineJobId: 'job-2' }
    expect(await readEnginePlan('workspace-1', analyzing as never, 'tp_key')).toMatchObject({
      planId: 'plan-1',
      setups: [{ direction: up }],
    })
    expect(
      await readEnginePlan(
        'workspace-1',
        { ...analyzing, plannedJobId: 'job-2' } as never,
        'tp_key',
      ),
    ).toBeNull()
  })

  it('reads the kept baseline’s plan, as no change, once a stale run’s times are set aside', async () => {
    // Priced at these inputs on `plan-0`; a run of others planned `plan-1`, then they were put
    // back mid-run. Its times landing stale point the part back at `plan-0` (`landTimes`).
    const row = {
      setups: [],
      doneRegions: [],
      doneKernelVersion: null,
      kernelVersion: '0.17.0',
      editedAt: new Date(),
    }
    const kept = { ...part, planId: 'plan-0', runFingerprint: 'fp-other' }
    mocks.findWorkspacePart.mockResolvedValue(kept)
    mocks.findOneBy.mockResolvedValue(row)
    mocks.estimateFindOne.mockResolvedValue({
      baseline: { fingerprint: fingerprintWith(row), artifactRun: { planId: 'plan-0' } },
    })
    expect(await readPlanDraft('workspace-1', 'part-1')).toMatchObject({ changed: false })
    mocks.getEnginePlan.mockResolvedValue({
      planId: 'plan-0',
      setups: [],
      toolLibraries: { reports: [], fromLibrary: new Map() },
    })
    expect(await readEnginePlan('workspace-1', kept as never, 'tp_key')).toMatchObject({
      planId: 'plan-0',
    })
    expect(mocks.getEnginePlan).toHaveBeenCalledWith('tp_key', 'plan-0')
    // Dropped by Toolpath: the copy kept when its times landed is the one read.
    mocks.getEnginePlan.mockResolvedValue(null)
    mocks.readPartArtifact.mockResolvedValue(keptPlan('plan-0'))
    // A copy kept before plans said their uploaded tool libraries says none.
    expect(await readEnginePlan('workspace-1', kept as never, 'tp_key')).toMatchObject({
      planId: 'plan-0',
      toolLibraries: [],
    })
  })

  it('stands no older copy in for a plan Toolpath has dropped, nor once the new one is planned', async () => {
    mocks.getEnginePlan.mockResolvedValue(null)
    mocks.readPartArtifact.mockResolvedValue(keptPlan('plan-1'))
    for (const moved of [
      { pipeline: 'ready', pipelineJobId: null },
      { pipeline: 'planning', pipelineJobId: 'job-2', plannedJobId: 'job-2' },
    ]) {
      expect(
        await readEnginePlan(
          'workspace-1',
          { ...part, planId: 'plan-2', ...moved } as never,
          'tp_key',
        ),
      ).toBeNull()
    }
  })
})

describe('savePlanDraft', () => {
  const side = { x: 1, y: 0, z: 0 }
  const MILL = '7a1c2d3e-4a5b-4c6d-8e7f-9a0b1c2d3e4f'
  const plan = planOf([setup3('s-1', 'Top', up), setup3('s-2', 'Side', side)])
  const row = (all: Array<DraftSetup>) => ({
    plan: { ...planOf(all), version: 1 },
    version: 1,
    setups: [],
    additionalDirections: null,
    doneRegions: [],
    doneKernelVersion: null,
    kernelVersion: '0.17.0',
  })
  /** The part's estimate as stored: times of these inputs, with this draft. */
  const plannedFrom = (draft: Parameters<typeof fingerprintWith>[0]) =>
    mocks.managerFindOne.mockImplementation(async (entity: unknown) =>
      typeof entity === 'function'
        ? { partId: 'part-1', baseline: { fingerprint: fingerprintWith(draft) } }
        : null,
    )
  const save = (input: Parameters<typeof savePlanDraft>[3]) =>
    savePlanDraft('workspace-1', 'tp_key', 'part-1', input)

  beforeEach(() => {
    // Stored as saved, so what comes back is what was written.
    mocks.upsert.mockImplementation(async (_entity, saved) => {
      mocks.findOneByOrFail.mockResolvedValue({
        ...saved,
        editedAt: new Date('2026-09-29T00:00:00Z'),
      })
    })
  })

  it('writes the setups in their order, and reads them as a change until planned from', async () => {
    const saved = await save({ ...plan, kernelVersion: '0.17.0' })
    expect(mocks.upsert).toHaveBeenCalledWith(
      expect.anything(),
      // The plan stamped with the version the row is saved at.
      expect.objectContaining({
        partId: 'part-1',
        plan: { ...plan, version: 1 },
        kernelVersion: '0.17.0',
        version: 1,
      }),
      ['partId'],
    )
    expect(saved).toMatchObject({ ...plan, changed: true })
    // Whether Toolpath may add setups is written as sent.
    await save({ ...planOf(plan.setups, false), kernelVersion: '0.17.0' })
    expect(mocks.upsert.mock.calls[1]![1]).toMatchObject({ plan: { mayAddSetups: false } })
  })

  it('states the setups saved before `plan` on every row: none on a new one, an old one’s own', async () => {
    await save({ ...plan, kernelVersion: '0.17.0' })
    expect(mocks.upsert.mock.calls[0]![1]).toMatchObject({ setups: [] })
    expect(mocks.upsert.mock.calls[0]![1]).not.toHaveProperty('additionalDirections')
    // An old draft, upgraded as read until now, is written as a plan.
    const old = [{ id: 's-1', name: 'Top', direction: up, features: [], groups: [] }]
    mocks.managerFindOne.mockImplementation(async (_entity: unknown, options: { lock?: object }) =>
      options.lock ? { setups: old, plan: null, version: 0 } : null,
    )
    await save({ ...plan, kernelVersion: '0.17.0' })
    expect(mocks.upsert.mock.calls[1]![1]).toMatchObject({ plan })
    // The column has no default, so the upsert's row states it or Postgres refuses the save.
    expect(mocks.upsert.mock.calls[1]![1]).toMatchObject({ setups: old })
    expect(mocks.upsert.mock.calls[1]![1]).not.toHaveProperty('additionalDirections')
  })

  it('keeps the threads stated on holes as sent, checked, and as saved where left out', async () => {
    const plain = { regions: [4, 3], preparationId: 'prep-1', threading: null }
    await save({ ...plan, kernelVersion: '0.17.0', threads: [plain, { regions: [5] }] })
    expect(mocks.upsert.mock.calls[0]![1].threads).toEqual([{ ...plain, regions: [3, 4] }])
    mocks.managerFindOne.mockImplementation(async (_entity: unknown, options: { lock?: object }) =>
      options.lock ? { ...row(plan.setups), version: 0, threads: [plain] } : null,
    )
    await save({ ...plan, kernelVersion: '0.17.0' })
    expect(mocks.upsert.mock.calls[1]![1].threads).toEqual([plain])
  })

  it('keeps the holes taken out of their groups as sent, checked, and as saved where left out', async () => {
    const split = { regions: [8, 7], preparationId: 'prep-1', from: 'f1' }
    const saved = await save({
      ...plan,
      kernelVersion: '0.17.0',
      holeSplits: [split, { regions: [] }],
    })
    expect(mocks.upsert.mock.calls[0]![1].holeSplits).toEqual([{ ...split, regions: [7, 8] }])
    expect(saved).toMatchObject({ holeSplits: [{ ...split, regions: [7, 8] }] })
    mocks.managerFindOne.mockImplementation(async (_entity: unknown, options: { lock?: object }) =>
      options.lock ? { ...row(plan.setups), version: 0, holeSplits: [split] } : null,
    )
    await save({ ...plan, kernelVersion: '0.17.0' })
    expect(mocks.upsert.mock.calls[1]![1].holeSplits).toEqual([split])
  })

  it('moves the part’s assembly on to Review Plan with the save, in the same write, and says so', async () => {
    const saved = await save({ ...plan, kernelVersion: '0.17.0' })
    expect(saved).toMatchObject({ stage: 'review' })
    expect(mocks.managerUpdate).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ name: 'Assembly' }),
      { id: 'assembly-1' },
      { stage: 'review' },
    )
    expect(mocks.upsert.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.managerUpdate.mock.invocationCallOrder[0]!,
    )
  })

  it('takes a save for a row whose stored stage is none of the four, which the entity reads as Plan Part', async () => {
    // The column reads it as Plan Part for the gate as for the lanes: one state.
    mocks.currentPart.mockResolvedValueOnce({ ...part, stage: PART_STAGE_COLUMN.from('') })
    expect(await save({ ...plan, kernelVersion: '0.17.0' })).toMatchObject({ stage: 'review' })
  })

  it('refuses a save from Review Plan: the constraints are changed in Plan Part alone', async () => {
    mocks.currentPart.mockResolvedValueOnce({ ...part, stage: 'review' })
    expect(await save({ ...plan, kernelVersion: null })).toBe('not_in_plan')
    expect(mocks.upsert).not.toHaveBeenCalled()
    expect(mocks.managerUpdate).not.toHaveBeenCalled()
  })

  it('applies a part counted 0 without moving its assembly: it is no part of what is made', async () => {
    mocks.currentPart.mockResolvedValue({ ...part, countOverride: 0 })
    expect(await save({ ...plan, kernelVersion: '0.17.0' })).toMatchObject({ stage: 'setup' })
    expect(mocks.upsert).toHaveBeenCalledOnce()
    expect(mocks.managerUpdate).not.toHaveBeenCalled()
    expect(mocks.members).not.toHaveBeenCalled()
  })

  it('applies the save where another part refuses the move, the assembly left in Plan Part, that part named', async () => {
    mocks.members.mockResolvedValue([member('part-1'), member('part-2', { kind: 'gone' })])
    mocks.currentPart.mockImplementation(async (where?: { id: string }) =>
      where?.id === 'part-2' ? { ...part, id: 'part-2', name: 'Bolt' } : part,
    )
    expect(await save({ ...plan, kernelVersion: '0.17.0' })).toMatchObject({
      ...plan,
      stage: 'setup',
      blocked: { partId: 'part-2', message: expect.stringMatching(/^Bolt: /) },
    })
    expect(mocks.upsert).toHaveBeenCalledOnce()
    expect(mocks.managerUpdate).not.toHaveBeenCalled()
    expect(mocks.runForPart).toHaveBeenCalledOnce()
  })

  it('reads a draft as no change once the times are of it — renamed or not — and a change otherwise', async () => {
    plannedFrom(row(plan.setups))
    expect(await save({ ...plan, kernelVersion: '0.17.0' })).toMatchObject({ changed: false })
    // A rename changes nothing stated.
    const [top, under] = plan.setups
    const renamed = planOf([{ ...top!, name: 'Renamed' }, under!])
    expect(await save({ ...renamed, kernelVersion: '0.17.0' })).toMatchObject({
      changed: false,
    })
    // A pin does; so does a setup gone.
    const pinned = planOf([setup3('s-1', 'Top', up, ['1f']), under!])
    expect(await save({ ...pinned, kernelVersion: '0.17.0' })).toMatchObject({
      changed: true,
    })
    expect(await save({ ...planOf([]), kernelVersion: null })).toMatchObject({ changed: true })
  })

  it('reads an old draft saved again unchanged, as a plan, as of the times it had', async () => {
    // Times of the draft as saved before `plan`, then the same draft as the page reads it, saved.
    const old = [{ id: 's-1', name: 'Top', direction: up, features: ['1f'], groups: [] }]
    plannedFrom({ setups: old, doneRegions: [], doneKernelVersion: null, kernelVersion: '0.17.0' })
    const upgraded = planOf([setup3('s-1', 'Top', up, ['1f'])])
    expect(await save({ ...upgraded, kernelVersion: '0.17.0' })).toMatchObject({
      changed: false,
    })
  })

  it('asks for the run the saved inputs need, once the row is written and the hold released', async () => {
    const written = { ...part, stage: 'setup' }
    mocks.findWorkspacePart.mockResolvedValueOnce(part).mockResolvedValue(written)
    await save({ ...plan, kernelVersion: '0.17.0' })
    expect(mocks.runForPart).toHaveBeenCalledExactlyOnceWith('workspace-1', 'tp_key', written)
    expect(mocks.upsert.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.runForPart.mock.invocationCallOrder[0]!,
    )
  })

  it('is kept during a run: the run that ends asks again for the newest inputs', async () => {
    mocks.currentPart.mockResolvedValue({ ...part, pipeline: 'planning', pipelineJobId: 'job-1' })
    expect(await save({ ...plan, kernelVersion: '0.17.0' })).toMatchObject(plan)
    expect(mocks.runForPart).toHaveBeenCalled()
  })

  it('is kept during the first plan, nothing planned or timed yet, and moves on to Review Plan', async () => {
    mocks.currentPart.mockResolvedValue({
      ...part,
      pipeline: 'planning',
      pipelineJobId: 'job-1',
      plannedJobId: null,
      runFingerprint: 'fp-uploaded',
    })
    expect(await save({ ...plan, kernelVersion: '0.17.0' })).toMatchObject({
      ...plan,
      changed: true,
      stage: 'review',
    })
    expect(mocks.runForPart).toHaveBeenCalledOnce()
  })

  it('reads a save as no change while the run asked for it is planned, and as one once it moves on', async () => {
    // Times of an older statement; the run on its way, planned, was asked for this one.
    plannedFrom(row([]))
    mocks.currentPart.mockResolvedValue({
      ...part,
      pipeline: 'planning',
      pipelineJobId: 'job-1',
      plannedJobId: 'job-1',
      runFingerprint: fingerprintWith(row(plan.setups)),
    })
    expect(await save({ ...plan, kernelVersion: '0.17.0' })).toMatchObject({ changed: false })
    // The times are not of it, so the baseline's holds are not regrouped onto its setups.
    expect(mocks.managerSave).not.toHaveBeenCalled()
    const pinned = planOf([setup3('s-1', 'Top', up, ['1f']), plan.setups[1]!])
    expect(await save({ ...pinned, kernelVersion: '0.17.0' })).toMatchObject({
      changed: true,
    })
    // Moved back to what the times are of: the plan shown is still the run's, of other inputs.
    expect(await save({ ...planOf([]), kernelVersion: '0.17.0' })).toMatchObject({ changed: true })
  })

  it('saves a draft over one that can’t be read, as any save', async () => {
    mocks.managerFindOne.mockImplementation(async (_entity: unknown, options: { lock?: object }) =>
      options.lock ? unreadableRow() : null,
    )
    const saved = await save({ ...plan, kernelVersion: '0.17.0', version: 2 })
    expect(saved).toMatchObject({ ...plan, stated: true, unreadable: false, version: 3 })
    expect(mocks.upsert.mock.calls[0]![1]).toMatchObject({ plan, version: 3 })
  })

  it('names a setup or frame sent with no name as a new one is named', async () => {
    const [top, side] = plan.setups
    const unnamed = planOf([{ ...top!, name: '  ' }, side!])
    const saved = await save({ ...unnamed, kernelVersion: '0.17.0' })
    expect(saved).toMatchObject({ setups: [{ ...top, name: 'Setup 1' }, side] })
  })

  it('refuses a plan it can’t read, any write to a closed revision, and one outside Plan', async () => {
    const [top] = plan.setups
    expect(await save({ ...planOf([top!, { ...top!, id: 's-3' }]), kernelVersion: null })).toEqual({
      invalid: expect.any(String),
    })
    expect(
      await save({ ...planOf([top!, setup3('s-3', 'Again', up)]), kernelVersion: null }),
    ).toEqual({
      invalid:
        'Each direction can be cut once among setups in a row on one machine, tool crib, workholding and process type.',
    })
    expect(
      await save({
        ...planOf([setup3('s-1', 'Top', up, ['2a']), setup3('s-2', 'Side', side, ['2a'])]),
        kernelVersion: null,
      }),
    ).toEqual({ invalid: 'A feature can be pinned in one setup only.' })
    // A body of the shape before setups carried their machines: jobs, and no `mayAddSetups`.
    expect(await save({ jobs: [], kernelVersion: null } as never)).toEqual({
      invalid: 'The plan needs a list of setups and whether Toolpath may add setups.',
    })
    // More groups than a plan may have: seventeen setups, each on a machine of its own.
    const groupsMany = Array.from({ length: 17 }, (_, at) => ({
      ...setup3(`s-${at}`, `Setup ${at}`, up),
      machineProfileId: `m-${at}`,
    }))
    expect(await save({ ...planOf(groupsMany), kernelVersion: null })).toEqual({
      invalid:
        'A plan can change machine, tool crib, workholding or process type between setups at most 15 times.',
    })

    mocks.isClosed.mockResolvedValueOnce(true)
    expect(await save({ ...plan, kernelVersion: null })).toBe('locked')

    mocks.holdRevision.mockResolvedValueOnce('locked')
    expect(await save({ ...plan, kernelVersion: null })).toBe('locked')

    mocks.currentPart.mockResolvedValueOnce({ ...part, stage: 'estimate' })
    expect(await save({ ...plan, kernelVersion: null })).toBe('not_in_plan')
    expect(mocks.upsert).not.toHaveBeenCalled()
    expect(mocks.runForPart).not.toHaveBeenCalled()
  })

  describe('a setup’s machine', () => {
    const on = (machineProfileId: string, setups: Array<DraftSetup>) =>
      planOf(setups.map((setup) => ({ ...setup, machineProfileId })))
    const indexed: DraftSetup = { ...setup3('s-2', 'Side', side), process: '3+2' }

    it('takes a setup with no machine, as a part has none, running any milling process', async () => {
      expect(await save({ ...planOf([indexed]), kernelVersion: null })).toMatchObject({
        stage: 'review',
      })
      expect(mocks.machines).toHaveBeenCalledWith('workspace-1', [])
    })

    it('takes a machine of the workspace’s that runs every setup’s process', async () => {
      mocks.machines.mockResolvedValue(new Map([[MILL, { id: MILL, processes: ['3axis', '3+2'] }]]))
      expect(
        await save({ ...on(MILL, [setup3('s-1', 'Top', up), indexed]), kernelVersion: null }),
      ).toMatchObject({ stage: 'review' })
      expect(mocks.machines).toHaveBeenCalledWith('workspace-1', [MILL, MILL])
    })

    it('refuses a machine not the workspace’s, naming the setups on it, before writing anything', async () => {
      const top = setup3('s-1', 'Top', up)
      expect(
        await save({
          ...planOf([top, { ...indexed, machineProfileId: MILL }]),
          kernelVersion: null,
        }),
      ).toEqual({
        error: 'unknown_machine',
        message: 'A machine chosen for Side no longer exists. Choose another machine.',
        setups: [{ id: 's-2', name: 'Side' }],
      })
      // An id that can't be one is looked up by nothing.
      expect(await save({ ...on('not-an-id', [top, indexed]), kernelVersion: null })).toEqual({
        error: 'unknown_machine',
        message: 'A machine chosen for Top, Side no longer exists. Choose another machine.',
        setups: [
          { id: 's-1', name: 'Top' },
          { id: 's-2', name: 'Side' },
        ],
      })
      expect(mocks.machines).toHaveBeenLastCalledWith('workspace-1', [])
      // Setups on two machines gone: the words hold for either.
      expect(
        await save({
          ...planOf([
            { ...top, machineProfileId: MILL },
            { ...indexed, machineProfileId: 'not-an-id' },
          ]),
          kernelVersion: null,
        }),
      ).toMatchObject({
        message: 'A machine chosen for Top, Side no longer exists. Choose another machine.',
      })
      expect(mocks.upsert).not.toHaveBeenCalled()
    })

    it('refuses a machine that can’t run some setups’ process, naming those setups', async () => {
      mocks.machines.mockResolvedValue(new Map([[MILL, { id: MILL, processes: ['3axis'] }]]))
      expect(
        await save({ ...on(MILL, [setup3('s-1', 'Top', up), indexed]), kernelVersion: null }),
      ).toEqual({
        error: 'machine_lacks_process',
        message:
          'A machine chosen for Side can’t run that setup’s process type. Choose another machine or process type.',
        setups: [{ id: 's-2', name: 'Side' }],
      })
      // Setups of two processes refused: the words hold for each.
      mocks.machines.mockResolvedValue(new Map([[MILL, { id: MILL, processes: ['turning'] }]]))
      expect(
        await save({ ...on(MILL, [setup3('s-1', 'Top', up), indexed]), kernelVersion: null }),
      ).toMatchObject({
        message:
          'A machine chosen for Top, Side can’t run that setup’s process type. Choose another machine or process type.',
        setups: [
          { id: 's-1', name: 'Top' },
          { id: 's-2', name: 'Side' },
        ],
      })
      expect(mocks.upsert).not.toHaveBeenCalled()
    })

    it('refuses features beyond a machine’s tilt, naming their setups, before writing anything', async () => {
      const tilted = { x: Math.SQRT1_2, y: 0, z: Math.SQRT1_2 }
      const turned: DraftSetup = {
        ...indexed,
        direction: up,
        features: [{ tag: '2a', direction: tilted }],
      }
      const tilting = (maxTiltDeg: number | null) =>
        mocks.machines.mockResolvedValue(
          new Map([[MILL, { id: MILL, processes: ['3axis', '3+2'], maxTiltDeg }]]),
        )
      tilting(30)
      expect(await save({ ...on(MILL, [turned]), kernelVersion: null })).toEqual({
        error: 'beyond_tilt',
        message:
          'The machine chosen for Side doesn’t tilt to every feature’s or frame’s direction. Move those features or frames, or choose another machine.',
        setups: [{ id: 's-2', name: 'Side' }],
      })
      expect(mocks.upsert).not.toHaveBeenCalled()
      // 45° reaches it, the edge of the tilt included.
      tilting(45)
      expect(await save({ ...on(MILL, [turned]), kernelVersion: null })).toMatchObject({
        stage: 'review',
      })
    })

    it('saves edits beside a feature a machine tilting less since leaves out of reach, refusing only new ones', async () => {
      const tilted = { x: Math.SQRT1_2, y: 0, z: Math.SQRT1_2 }
      const turned: DraftSetup = {
        ...indexed,
        machineProfileId: MILL,
        direction: up,
        features: [{ tag: '2a', direction: tilted }],
      }
      // Saved at 45°; the machine tilts 30° now.
      mocks.findOneBy.mockResolvedValue({
        plan: { ...planOf([turned]), version: 1 },
        version: 1,
        setups: [],
        additionalDirections: null,
        doneRegions: [],
        doneKernelVersion: null,
        kernelVersion: null,
      })
      mocks.machines.mockResolvedValue(
        new Map([[MILL, { id: MILL, processes: ['3axis', '3+2'], maxTiltDeg: 30 }]]),
      )
      expect(
        await save({ ...planOf([{ ...turned, name: 'Renamed' }]), kernelVersion: null }),
      ).toMatchObject({ stage: 'review' })
      const more = { ...turned, features: [...turned.features, { tag: '3b', direction: tilted }] }
      expect(await save({ ...planOf([more]), kernelVersion: null })).toMatchObject({
        error: 'beyond_tilt',
        setups: [{ id: 's-2', name: 'Side' }],
      })
    })
  })
})

describe('applyAssembly', () => {
  const plan = planOf([setup3('s-1', 'Top', up)])
  const second = { ...part, id: 'part-2', name: 'Bolt' }
  const parts: Record<string, typeof part> = { 'part-1': part, 'part-2': second }
  const both = [
    { partId: 'part-1', ...plan, kernelVersion: '0.17.0' },
    { partId: 'part-2', ...plan, kernelVersion: '0.17.0' },
  ]
  const apply = (sent: unknown, unsend = false) =>
    applyAssembly('workspace-1', 'tp_key', 'assembly-1', { parts: sent, unsend })
  /** The review moves of the assembly. */
  const moves = () =>
    mocks.managerUpdate.mock.calls.filter(
      ([entity]) => (entity as { name: string }).name === 'Assembly',
    )

  beforeEach(() => {
    mocks.findWorkspacePart.mockImplementation(
      async (_workspace: string, id: string) => parts[id] ?? null,
    )
    mocks.currentPart.mockImplementation(async ({ id }: { id: string }) => parts[id])
    mocks.members.mockResolvedValue([member('part-1'), member('part-2')])
    mocks.upsert.mockImplementation(async (_entity, saved) => {
      mocks.findOneByOrFail.mockResolvedValue({ ...saved, editedAt: new Date('2026-09-29') })
    })
  })

  it('applies every part, then moves the assembly on to Review Plan once, and asks each for its run', async () => {
    const applied = await apply(both)
    expect(applied).toMatchObject({
      stage: 'review',
      parts: [
        { partId: 'part-1', ...plan },
        { partId: 'part-2', ...plan },
      ],
    })
    expect(mocks.upsert).toHaveBeenCalledTimes(2)
    expect(moves()).toEqual([[expect.anything(), { id: 'assembly-1' }, { stage: 'review' }]])
    expect(mocks.upsert.mock.invocationCallOrder[1]).toBeLessThan(
      mocks.managerUpdate.mock.invocationCallOrder[0]!,
    )
    expect(mocks.runForPart).toHaveBeenCalledTimes(2)
  })

  it('applies nothing where one part is refused: the refusal names it, the assembly stays', async () => {
    // Part 2 was saved since its edits were made: the transaction rolls back part 1's write.
    mocks.managerFindOne.mockImplementation(
      async (_entity: unknown, { where }: { where: { partId: string } }) =>
        where.partId === 'part-2' ? { version: 3 } : null,
    )
    expect(await apply(both)).toEqual({ refusal: 'stale', partId: 'part-2' })
    expect(moves()).toEqual([])
    expect(mocks.runForPart).not.toHaveBeenCalled()
    expect(mocks.recheckChangedRules).not.toHaveBeenCalled()
  })

  it('moves nothing for parts counted 0 alone, and moves once a part made is among them', async () => {
    parts['part-2'] = { ...second, countOverride: 0 }
    try {
      expect(await apply([both[1]])).toMatchObject({ stage: 'setup' })
      expect(moves()).toEqual([])
      expect(await apply(both)).toMatchObject({ stage: 'review' })
      expect(moves()).toHaveLength(1)
    } finally {
      parts['part-2'] = second
    }
  })

  it('applies every part where a part Toolpath let go keeps the assembly in Plan Part, naming it', async () => {
    mocks.members.mockResolvedValue([member('part-1'), member('part-2', { kind: 'gone' })])
    expect(await apply([both[0]])).toMatchObject({
      stage: 'setup',
      parts: [{ partId: 'part-1' }],
      blocked: { partId: 'part-2', message: expect.stringMatching(/^Bolt: /) },
    })
    expect(moves()).toEqual([])
    expect(mocks.runForPart).toHaveBeenCalledOnce()
  })

  it('applies one part ×1 as its own Apply does', async () => {
    mocks.members.mockResolvedValue([member('part-1')])
    const alone = await apply([both[0]])
    expect(alone).toMatchObject({ stage: 'review', parts: [{ partId: 'part-1' }] })
    expect(moves()).toHaveLength(1)
    expect(mocks.runForPart).toHaveBeenCalledOnce()
  })

  it('asks once before unsending a sent quote, and unsends it once told', async () => {
    mocks.managerFindOneBy.mockResolvedValue({ id: 'rev-1', sentAt: new Date() })
    expect(await apply(both)).toEqual({ refusal: 'would_unsend', partId: 'part-1' })
    expect(mocks.upsert).not.toHaveBeenCalled()

    // Told, the first part unsends it; the second finds it unsent and asks nothing.
    mocks.managerFindOneBy
      .mockResolvedValueOnce({ id: 'rev-1', sentAt: new Date() })
      .mockResolvedValue({ id: 'rev-1', sentAt: null })
    expect(await apply(both, true)).toMatchObject({ stage: 'review' })
    expect(mocks.upsert).toHaveBeenCalledTimes(2)
    const unsends = mocks.managerUpdate.mock.calls.filter(
      ([, where]) => (where as { id: string }).id === 'rev-1',
    )
    expect(unsends).toHaveLength(1)
  })

  it('refuses a part not of the assembly, a part sent twice, and nothing sent, before any hold', async () => {
    parts['part-3'] = { ...part, id: 'part-3', assemblyId: 'assembly-2' }
    try {
      expect(await apply([{ ...both[0], partId: 'part-3' }])).toEqual({
        refusal: 'not_found',
        partId: 'part-3',
      })
    } finally {
      delete parts['part-3']
    }
    expect(await apply([both[0], both[0]])).toEqual({
      refusal: { invalid: 'Send each part’s plan once.' },
      partId: null,
    })
    expect(await apply([])).toMatchObject({ refusal: { invalid: expect.any(String) } })
    expect(await apply([{ ...plan }])).toMatchObject({ refusal: { invalid: expect.any(String) } })
    expect(mocks.holdRevision).not.toHaveBeenCalled()
  })
})

describe('savePlanDraft, grouping only', () => {
  const plan = planOf([setup3('s-1', 'Top', up)])
  const input = { ...plan, kernelVersion: '0.17.0', version: 3 }
  const saved = {
    partId: 'part-1',
    plan: { ...plan, version: 3 },
    setups: [],
    doneRegions: [],
    doneKernelVersion: null,
    kernelVersion: '0.17.0',
    editedAt: new Date(),
    version: 3,
  }
  // Planned from this very statement: the save regroups, and states nothing new.
  const planned = { fingerprint: fingerprintWith(saved) }
  /** The draft as stored before this save, and the part's estimate. */
  const stored = (estimate: unknown) =>
    mocks.managerFindOne.mockImplementation(async (entity: unknown) =>
      typeof entity === 'function' ? estimate : saved,
    )
  const save = (edit: Parameters<typeof savePlanDraft>[3]) =>
    savePlanDraft('workspace-1', 'tp_key', 'part-1', edit)

  beforeEach(() => {
    mocks.findOneByOrFail.mockResolvedValue({ ...saved, version: 4 })
  })

  it('charges the holds again from the times the part has — and asks for approval again', async () => {
    mocks.approvedAt.mockReturnValue(new Date())
    stored({ partId: 'part-1', baseline: { ...planned, setups: [] } })
    expect(await save(input)).toMatchObject({ version: 4, changed: false })
    // The holds are what setup charges are counted from: the price moved.
    expect(mocks.managerSave).toHaveBeenCalledWith({
      partId: 'part-1',
      baseline: { ...planned, setups: [], holds: REGROUPED },
    })
    // The assembly's approval taken back, before it moves on.
    expect(mocks.managerUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'Assembly' }),
      { id: 'assembly-1' },
      { stage: 'setup', completedAt: null },
    )
  })

  it('writes holds named anew through without repricing: a name charges nothing', async () => {
    // The same grouping under another name — a setup Toolpath added, named as the page names it.
    const named = [{ ...REGROUPED[0], name: 'Setup 1' }]
    stored({ partId: 'part-1', baseline: { ...planned, setups: [], holds: named } })
    mocks.managerFindOneBy.mockResolvedValue({ id: 'rev-1', sentAt: new Date() })
    expect(await save(input)).toMatchObject({ version: 4 })
    // The stage moves on with the save; the sent revision and the approval stand.
    expect(mocks.managerUpdate).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ name: 'Assembly' }),
      { id: 'assembly-1' },
      { stage: 'review' },
    )
    expect(mocks.managerSave).toHaveBeenCalledWith({
      partId: 'part-1',
      baseline: { ...planned, setups: [], holds: REGROUPED },
    })
  })

  it('reprices a hold moved to another machine, not one that first names the part’s own', async () => {
    const onMill = { ...part, machineProfileId: 'mill' }
    const fingerprint = fingerprintWith(saved, onMill)
    const was = (machineProfileId: string) => {
      const holds = [{ ...REGROUPED[0], machineProfileId }]
      stored({ partId: 'part-1', baseline: { fingerprint, setups: [], holds } })
    }
    mocks.managerFindOneBy.mockResolvedValue({ id: 'rev-1', sentAt: new Date() })
    // A hold that names no machine is charged at the part's, as one that names it is.
    mocks.currentPart.mockResolvedValue(onMill)
    was('mill')
    expect(await save(input)).toMatchObject({ version: 4 })
    was('other')
    expect(await save(input)).toBe('would_unsend')
  })

  it('asks before a regroup changes the price of a sent quote, and unsends it once told', async () => {
    stored({ partId: 'part-1', baseline: { ...planned, setups: [] }, completedAt: new Date() })
    mocks.managerFindOneBy.mockResolvedValue({ id: 'rev-1', sentAt: new Date() })
    expect(await save(input)).toBe('would_unsend')
    expect(mocks.upsert).not.toHaveBeenCalled()
    expect(mocks.managerSave).not.toHaveBeenCalled()

    expect(await save({ ...input, unsend: true })).toMatchObject({ version: 4 })
    expect(mocks.managerUpdate).toHaveBeenCalledWith(
      expect.anything(),
      { id: 'rev-1' },
      { sentAt: null, outcome: null, wonLines: null },
    )
  })

  it('asks before an edit on a sent quote, which reads New until the plan is updated', async () => {
    stored(null)
    mocks.managerFindOneBy.mockResolvedValue({ id: 'rev-1', sentAt: new Date() })
    const pinned = planOf([setup3('s-1', 'Top', up, ['1f'])])
    expect(await save({ ...input, ...pinned })).toBe('would_unsend')
    expect(mocks.upsert).not.toHaveBeenCalled()
  })

  it('refuses a save made from an older copy of the plan', async () => {
    stored(null)
    expect(await save({ ...input, version: 2 })).toBe('stale')
    expect(mocks.upsert).not.toHaveBeenCalled()
  })
})

describe('savePlanDraft, with the inputs held', () => {
  const ALUMINIUM = '0a6f1d2e-3b4c-4d5e-8f60-718293a4b5c6'
  const STEEL = '6f1c2d3e-4a5b-4c6d-8e7f-9a0b1c2d3e4f'
  const MILL = '31f99ed8-899b-49ef-8331-6d58cc4f24d0'
  const LATHE = '42aa0ee9-9a0c-4f00-9442-7e69dd35e5e1'
  const LIBRARY = 'c5f0a3f2-6a8e-4c43-9c0c-7c3c1f2f5c01'
  const STEEL_LIBRARY = 'd2b8e1a4-3f6c-4b9a-8e2d-5a7c9b1e3f02'
  const FLAT_BAR = 'e7a1b2c3-d4e5-4f60-8a7b-9c0d1e2f3a4b'
  const DEEP_RULES = 'f3c4d5e6-a7b8-4c9d-8e0f-1a2b3c4d5e6f'
  const FINE_RULES = 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d'
  /** A set the part chose that has since been deleted. */
  const GONE_RULES = 'b9c8d7e6-f5a4-4b3c-9d2e-1f0a9b8c7d6e'
  const flatBar = { mode: 'automaticFlatBar' as const, oversizeX: 1 }
  const box = {
    mode: 'fixedBox' as const,
    dimensions: { x: 50, y: 40, z: 20 },
    position: 'offsetFromTop' as const,
  }
  const planned = {
    ...part,
    materialId: ALUMINIUM,
    material: 'Aluminium',
    machineProfileId: MILL,
    toolCrib: [{ kind: 'implicit', id: LIBRARY }],
    machiningStock: flatBar,
    stockProfileId: FLAT_BAR,
    stockVersion: 2,
  }
  const saved = {
    materialId: ALUMINIUM,
    machineProfileId: MILL,
    toolCrib: [{ kind: 'implicit' as const, id: LIBRARY }],
    stock: { policy: flatBar, profileId: FLAT_BAR },
    dfmRuleSetIds: [],
  }
  const plan = planOf([setup3('s-1', 'Top', up)])
  const row = {
    partId: 'part-1',
    plan: { ...plan, version: 3 },
    setups: [],
    doneRegions: [],
    doneKernelVersion: null,
    kernelVersion: '0.17.0',
    editedAt: new Date(),
    version: 3,
  }
  /** The draft as stored before this save, and the part's estimate. */
  const stored = (estimate: unknown) =>
    mocks.managerFindOne.mockImplementation(async (entity: unknown) =>
      typeof entity === 'function' ? estimate : row,
    )
  const apply = (inputs: unknown, edit: Partial<Parameters<typeof savePlanDraft>[3]> = {}) =>
    savePlanDraft('workspace-1', 'tp_key', 'part-1', {
      ...plan,
      kernelVersion: '0.17.0',
      version: 3,
      inputs,
      ...edit,
    })
  /** What the save wrote to the part's row. */
  const written = () =>
    mocks.managerUpdate.mock.calls.find(
      ([, where]) => (where as { id?: string }).id === 'part-1',
    )?.[2] as Record<string, unknown> | undefined

  beforeEach(() => {
    mocks.findWorkspacePart.mockResolvedValue(planned)
    mocks.currentPart.mockResolvedValue(planned)
    mocks.findOneByOrFail.mockResolvedValue({ ...row, version: 4 })
    mocks.recheckChangedRules.mockResolvedValue(undefined)
    mocks.material.mockImplementation(async (_workspace: string, id: string) =>
      id === STEEL ? { id, name: 'Steel', family: 'P' } : null,
    )
    mocks.machine.mockImplementation(async (_workspace: string, id: string) =>
      id === LATHE ? { id } : null,
    )
    mocks.libraries.mockImplementation(
      async (_workspace: string, ids: Array<string>) =>
        new Map(ids.filter((id) => id === STEEL_LIBRARY).map((id) => [id, {}])),
    )
    mocks.stockProfile.mockResolvedValue(null)
    // Scoped to the workspace before it is looked up: another workspace's set is not among them.
    mocks.ruleSets.mockImplementation(
      async (_workspace: string, ids: Array<string>) =>
        new Map(
          ids.filter((id) => id === DEEP_RULES || id === FINE_RULES).map((id) => [id, { id }]),
        ),
    )
    stored(null)
  })

  it('applies inputs alone: written to the part, the version moved on, the part to Review Plan, one run', async () => {
    const held = { ...saved, machineProfileId: LATHE }
    expect(await apply(held)).toMatchObject({ version: 4, stage: 'review', inputs: held })
    expect(mocks.upsert).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ version: 4 }),
      ['partId'],
    )
    expect(written()).toEqual({
      materialId: ALUMINIUM,
      machineProfileId: LATHE,
      toolCrib: saved.toolCrib,
      machiningStock: flatBar,
      stockProfileId: FLAT_BAR,
      dfmRuleSetIds: [],
      processId: null,
    })
    expect(mocks.runForPart).toHaveBeenCalledOnce()
    // Another machine, and nothing else: no DFM recheck.
    expect(mocks.recheckChangedRules).not.toHaveBeenCalled()
  })

  it('writes another material with its name and crib, checking it against its DFM rules once written', async () => {
    const held = {
      ...saved,
      materialId: STEEL,
      toolCrib: [{ kind: 'implicit', id: STEEL_LIBRARY }],
    }
    expect(await apply(held)).toMatchObject({ stage: 'review' })
    expect(written()).toMatchObject({
      materialId: STEEL,
      material: 'Steel',
      toolCrib: held.toolCrib,
    })
    expect(mocks.recheckChangedRules).toHaveBeenCalledExactlyOnceWith(
      'workspace-1',
      'tp_key',
      'part-1',
    )
    expect(mocks.recheckChangedRules.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.runForPart.mock.invocationCallOrder[0]!,
    )
  })

  it('writes other DFM rule sets, each once and sorted, checking them once written, then the run', async () => {
    const held = { ...saved, dfmRuleSetIds: [DEEP_RULES, FINE_RULES, DEEP_RULES] }
    expect(await apply(held)).toMatchObject({
      stage: 'review',
      inputs: { dfmRuleSetIds: [FINE_RULES, DEEP_RULES] },
    })
    expect(written()).toMatchObject({
      dfmRuleSetIds: [FINE_RULES, DEEP_RULES],
      materialId: ALUMINIUM,
    })
    // The material is not renamed: only the sets changed.
    expect(written()).not.toHaveProperty('material')
    expect(mocks.recheckChangedRules).toHaveBeenCalledExactlyOnceWith(
      'workspace-1',
      'tp_key',
      'part-1',
    )
    expect(mocks.recheckChangedRules.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.runForPart.mock.invocationCallOrder[0]!,
    )
    // Back to none — every set — is a change too.
    mocks.recheckChangedRules.mockClear()
    mocks.findWorkspacePart.mockResolvedValue({ ...planned, dfmRuleSetIds: [DEEP_RULES] })
    mocks.currentPart.mockResolvedValue({ ...planned, dfmRuleSetIds: [DEEP_RULES] })
    expect(await apply(saved)).toMatchObject({ inputs: { dfmRuleSetIds: [] } })
    expect(mocks.recheckChangedRules).toHaveBeenCalledOnce()
  })

  it('checks nothing again for the same sets in another order', async () => {
    mocks.findWorkspacePart.mockResolvedValue({
      ...planned,
      dfmRuleSetIds: [FINE_RULES, DEEP_RULES],
    })
    mocks.currentPart.mockResolvedValue({ ...planned, dfmRuleSetIds: [DEEP_RULES, FINE_RULES] })
    expect(await apply({ ...saved, dfmRuleSetIds: [DEEP_RULES, FINE_RULES] })).toMatchObject({
      stage: 'review',
    })
    expect(mocks.recheckChangedRules).not.toHaveBeenCalled()
  })

  it('keeps the sets as saved where the inputs sent name none: an older page', async () => {
    mocks.findWorkspacePart.mockResolvedValue({ ...planned, dfmRuleSetIds: [DEEP_RULES] })
    mocks.currentPart.mockResolvedValue({ ...planned, dfmRuleSetIds: [DEEP_RULES] })
    const { dfmRuleSetIds: _, ...older } = saved
    expect(await apply(older)).toMatchObject({ inputs: { dfmRuleSetIds: [DEEP_RULES] } })
    expect(mocks.recheckChangedRules).not.toHaveBeenCalled()
  })

  it('lets a set the part holds stand though it was deleted, as an unchanged input does', async () => {
    mocks.findWorkspacePart.mockResolvedValue({ ...planned, dfmRuleSetIds: [GONE_RULES] })
    mocks.currentPart.mockResolvedValue({ ...planned, dfmRuleSetIds: [GONE_RULES] })
    expect(await apply({ ...saved, dfmRuleSetIds: [GONE_RULES, DEEP_RULES] })).toMatchObject({
      inputs: { dfmRuleSetIds: [GONE_RULES, DEEP_RULES] },
    })
    expect(mocks.ruleSets).toHaveBeenCalledWith('workspace-1', [DEEP_RULES])
  })

  it('moves the stock version on with another stock, and only then', async () => {
    await apply({ ...saved, stock: { policy: box, profileId: null } })
    expect(written()).toMatchObject({ machiningStock: box, stockProfileId: null, stockVersion: 3 })
    mocks.managerUpdate.mockClear()
    await apply(saved)
    expect(written()).not.toHaveProperty('stockVersion')
  })

  it('reads changed inputs as an edit: no regroup, and a sent quote is asked about first', async () => {
    // Times of these setups with the inputs as saved: the constraints alone would regroup.
    stored({
      partId: 'part-1',
      baseline: { fingerprint: fingerprintWith(row, planned), setups: [] },
      completedAt: new Date(),
    })
    mocks.managerFindOneBy.mockResolvedValue({ id: 'rev-1', sentAt: new Date() })
    const held = {
      ...saved,
      materialId: STEEL,
      toolCrib: [{ kind: 'implicit', id: STEEL_LIBRARY }],
    }
    expect(await apply(held)).toBe('would_unsend')
    expect(mocks.upsert).not.toHaveBeenCalled()
    expect(await apply(held, { unsend: true })).toMatchObject({ changed: true })
    expect(mocks.managerSave).not.toHaveBeenCalled()
    expect(mocks.managerUpdate).toHaveBeenCalledWith(
      expect.anything(),
      { id: 'rev-1' },
      { sentAt: null, outcome: null, wonLines: null },
    )
  })

  it('reads the part’s own machine as no change where its draft’s setups name their own', async () => {
    stored({
      partId: 'part-1',
      baseline: { fingerprint: fingerprintWith(row, planned), setups: [] },
      completedAt: new Date(),
    })
    expect(await apply({ ...saved, machineProfileId: LATHE })).toMatchObject({ changed: false })
    expect(written()).toMatchObject({ machineProfileId: LATHE })
  })

  it('writes the process picked, as no change: nothing planned from it, the times still of the part', async () => {
    const PROCESS = '5d6e7f80-9a1b-4c2d-8e3f-405162738495'
    // Times of these setups with the inputs as saved.
    stored({
      partId: 'part-1',
      baseline: { fingerprint: fingerprintWith(row, planned), setups: [] },
      completedAt: new Date(),
    })
    expect(await apply(saved)).toMatchObject({ changed: false })
    mocks.managerUpdate.mockClear()
    expect(await apply({ ...saved, processId: PROCESS })).toMatchObject({
      changed: false,
      inputs: { processId: PROCESS },
    })
    expect(written()).toMatchObject({ processId: PROCESS })
    // The fingerprint the run is asked for is the same either way: nothing is planned again.
    expect(fingerprintWith(row, { ...planned, processId: PROCESS })).toBe(
      fingerprintWith(row, planned),
    )
  })

  it('applies edits begun from a process since deleted, or another workspace’s, holding it as none; one not sent stands as saved', async () => {
    // The part's process was deleted, which set it to none; the edits kept from before still name it.
    const GONE = '00000000-0000-4000-8000-0000000000ee'
    const held = {
      ...saved,
      materialId: STEEL,
      machineProfileId: LATHE,
      toolCrib: [{ kind: 'implicit', id: STEEL_LIBRARY }],
      processId: GONE,
    }
    expect(await apply(held)).toMatchObject({
      stage: 'review',
      inputs: { ...held, processId: null },
    })
    expect(written()).toMatchObject({
      materialId: STEEL,
      machineProfileId: LATHE,
      toolCrib: held.toolCrib,
      processId: null,
    })
    mocks.managerUpdate.mockClear()
    const PROCESS = '5d6e7f80-9a1b-4c2d-8e3f-405162738495'
    mocks.currentPart.mockResolvedValue({ ...planned, processId: PROCESS })
    mocks.findWorkspacePart.mockResolvedValue({ ...planned, processId: PROCESS })
    expect(await apply(saved)).toMatchObject({ inputs: { processId: PROCESS } })
  })

  it('refuses a save from an older copy, and one outside Plan Part, writing no input', async () => {
    const held = { ...saved, machineProfileId: LATHE }
    expect(await apply(held, { version: 2 })).toBe('stale')
    mocks.currentPart.mockResolvedValueOnce({ ...planned, stage: 'review' })
    expect(await apply(held)).toBe('not_in_plan')
    expect(mocks.managerUpdate).not.toHaveBeenCalled()
    expect(mocks.runForPart).not.toHaveBeenCalled()
  })

  it.each([
    ['missing_material', 'material', { materialId: null }],
    ['missing_material', 'material', { materialId: '7d0e8a51-1b2c-4d3e-9f40-5a6b7c8d9e0f' }],
    ['missing_machine', 'machine', { machineProfileId: '7d0e8a51-1b2c-4d3e-9f40-5a6b7c8d9e0f' }],
    // Another workspace's set, an id that is none, a list that is not one.
    [
      'unknown_dfm_rule_set',
      'dfmRules',
      { dfmRuleSetIds: [DEEP_RULES, '7d0e8a51-1b2c-4d3e-9f40-5a6b7c8d9e0f'] },
    ],
    ['invalid_dfm_rule_sets', 'dfmRules', { dfmRuleSetIds: ['not-an-id'] }],
    ['invalid_dfm_rule_sets', 'dfmRules', { dfmRuleSetIds: DEEP_RULES }],
    ['too_many_dfm_rule_sets', 'dfmRules', { dfmRuleSetIds: Array(101).fill(DEEP_RULES) }],
    ['missing_tool_library', 'toolCrib', { toolCrib: [] }],
    ['unknown_tool_library', 'toolCrib', { toolCrib: [{ kind: 'implicit', id: STEEL }] }],
    [
      'unknown_tool_library',
      'toolCrib',
      { toolCrib: [STEEL_LIBRARY, STEEL_LIBRARY].map((id) => ({ kind: 'implicit', id })) },
    ],
    ['invalid_stock', 'stock', { stock: { policy: { mode: 'fixedBox' }, profileId: null } }],
    ['invalid_stock', 'stock', { stock: { policy: box, profileId: FLAT_BAR } }],
    [
      'invalid_stock',
      'stock',
      { stock: { policy: { ...flatBar, oversizeX: 2 }, profileId: null } },
    ],
    [
      'unknown_stock',
      'stock',
      { stock: { policy: { ...flatBar, oversizeX: 2 }, profileId: FLAT_BAR } },
    ],
  ])('refuses %s, naming the %s, before writing anything', async (refused, field, change) => {
    expect(await apply({ ...saved, ...change })).toMatchObject({ refused, field })
    expect(mocks.upsert).not.toHaveBeenCalled()
    expect(mocks.managerUpdate).not.toHaveBeenCalled()
  })

  it('refuses a fixed box it could not send: no first folder, or one facing off the axes', async () => {
    const fixed = { ...saved, stock: { policy: box, profileId: null } }
    const tilted = planOf([setup3('s-1', 'Top', { x: 0, y: 0.6, z: 0.8 })])
    expect(await apply(fixed, planOf([]))).toMatchObject({
      refused: 'unsendable_stock',
      field: 'stock',
      message: NO_FIRST_SETUP,
    })
    expect(await apply(fixed, tilted)).toMatchObject({
      refused: 'unsendable_stock',
      field: 'stock',
      message: TILTED_FIRST_SETUP,
    })
    // The box applied already, and its folders taken away: refused all the same.
    mocks.findWorkspacePart.mockResolvedValue({
      ...planned,
      machiningStock: box,
      stockProfileId: null,
    })
    mocks.currentPart.mockResolvedValue({ ...planned, machiningStock: box, stockProfileId: null })
    expect(await apply(undefined, planOf([]))).toMatchObject({ refused: 'unsendable_stock' })
    expect(mocks.upsert).not.toHaveBeenCalled()
    expect(mocks.managerUpdate).not.toHaveBeenCalled()
    expect(mocks.runForPart).not.toHaveBeenCalled()
    // With a first folder facing along an axis, it is applied.
    expect(await apply(fixed)).toMatchObject({ stage: 'review' })
  })

  it('takes the stock as saved though its profile is gone: an unchanged snapshot stands', async () => {
    expect(await apply(saved)).toMatchObject({ stage: 'review', inputs: saved })
    expect(mocks.stockProfile).not.toHaveBeenCalled()
  })

  it('takes an unchanged snapshot today’s stock rules would refuse: it blocks no constraint Apply', async () => {
    const legacy = { mode: 'automaticFlatBar' as const, oversizeX: 1, retired: true }
    mocks.findWorkspacePart.mockResolvedValue({ ...planned, machiningStock: legacy })
    mocks.currentPart.mockResolvedValue({ ...planned, machiningStock: legacy })
    const held = { ...saved, stock: { policy: legacy, profileId: FLAT_BAR } }
    expect(await apply(held)).toMatchObject({ stage: 'review', inputs: held })
    // Changed to it, it is checked, and refused.
    mocks.findWorkspacePart.mockResolvedValue(planned)
    expect(await apply(held)).toMatchObject({ refused: 'invalid_stock', field: 'stock' })
  })

  it('reads the inputs with the draft', async () => {
    mocks.findOneBy.mockResolvedValue(row)
    expect(await readPlanDraft('workspace-1', 'part-1')).toMatchObject({ inputs: saved })
  })

  describe('a body of the file as the stock', () => {
    /** Bodies 1–3 are the bolt's copies, shape 1; body 4 the block's, shape 2; body 5 shape 0. */
    const SHAPES: Record<number, number> = { 1: 1, 2: 1, 3: 1, 4: 2, 5: 0 }
    const body = (bodyIndex: number) =>
      ({ mode: 'body', bodyIndex, shapeIndex: SHAPES[bodyIndex] ?? null }) as const
    const sent = (bodyIndex: number) => ({
      ...saved,
      stock: { policy: { mode: 'body', bodyIndex }, profileId: null },
    })
    /** The bracket (this part, shape 0), the bolt ×3 (shape 1) and the block (shape 2). */
    const bracket = { ...planned, name: 'Bracket', shapeIndex: 0, bodyIndex: 0 }
    const bolt = { ...part, id: 'part-2', name: 'Bolt', shapeIndex: 1, bodyIndex: 1, shapeCount: 3 }
    const block = { ...part, id: 'part-3', name: 'Block', shapeIndex: 2, bodyIndex: 4 }
    /** The assembly's parts as they stand, each write landing on them. */
    let rows: Map<string, Record<string, unknown>>
    const stand = (...parts: Array<Record<string, unknown>>) => {
      rows = new Map(parts.map((each) => [each.id as string, { ...each }]))
      mocks.findWorkspacePart.mockImplementation(async (_workspace: string, id: string) =>
        rows.get(id),
      )
    }
    const writesTo = (id: string) =>
      mocks.managerUpdate.mock.calls
        .filter(([, where]) => (where as { id?: string }).id === id)
        .map(([, , to]) => to as Record<string, unknown>)

    beforeEach(() => {
      stand(bracket, bolt, block)
      mocks.currentPart.mockImplementation(async ({ id }: { id: string }) => rows.get(id))
      mocks.managerFind.mockImplementation(async () =>
        [...rows.values()].map((each) => ({ ...each })),
      )
      mocks.managerUpdate.mockImplementation(
        async (_entity: unknown, { id }: { id: string }, to: Record<string, unknown>) => {
          const row = rows.get(id)
          if (row) {
            rows.set(id, { ...row, ...to })
          }
        },
      )
      mocks.resolveStockBody.mockImplementation(
        async (_key: string, _part: unknown, index: number) => body(index),
      )
      mocks.measureStockBodies.mockResolvedValue(undefined)
    })

    it('stores the body Apply sends with its shape, in place of the policy, recounting its shape', async () => {
      expect(await apply(sent(2))).toMatchObject({
        stage: 'review',
        inputs: { stock: { policy: body(2), profileId: null } },
      })
      expect(mocks.resolveStockBody).toHaveBeenCalledExactlyOnceWith(
        'tp_key',
        expect.objectContaining({ id: 'part-1' }),
        2,
      )
      expect(writesTo('part-1')[0]).toMatchObject({
        machiningStock: { mode: 'body', bodyIndex: 2, shapeIndex: 1 },
        stockProfileId: null,
        // A stock write, as any: a page showing the part reads its stock again.
        stockVersion: 3,
      })
      expect(writesTo('part-2')).toEqual([{ stockBodiesTaken: 1 }])
      // Its shape's part sized once the Apply has committed; its own run asked.
      expect(mocks.measureStockBodies).toHaveBeenCalledExactlyOnceWith('workspace-1', 'tp_key', [
        'part-1',
      ])
      expect(mocks.runForPart).toHaveBeenCalledExactlyOnceWith(
        'workspace-1',
        'tp_key',
        expect.objectContaining({ id: 'part-1' }),
      )
    })

    it('keeps the body as saved, its shape with it, when Apply sends it again', async () => {
      stand(
        { ...bracket, machiningStock: body(2), stockProfileId: null },
        { ...bolt, stockBodiesTaken: 1 },
        block,
      )
      expect(await apply(sent(2))).toMatchObject({ inputs: { stock: { policy: body(2) } } })
      expect(mocks.resolveStockBody).not.toHaveBeenCalled()
      expect(writesTo('part-2')).toEqual([])
      expect(mocks.measureStockBodies).toHaveBeenCalledExactlyOnceWith('workspace-1', 'tp_key', [])
    })

    it('replaces a body with a fixed box Apply sends, putting the body back on its shape’s count', async () => {
      stand(
        { ...bracket, machiningStock: body(2), stockProfileId: null },
        { ...bolt, stockBodiesTaken: 1 },
        block,
      )
      expect(await apply({ ...saved, stock: { policy: box, profileId: null } })).toMatchObject({
        stage: 'review',
      })
      expect(writesTo('part-1')[0]).toMatchObject({ machiningStock: box, stockVersion: 3 })
      expect(writesTo('part-2')).toEqual([{ stockBodiesTaken: 0 }])
      expect(mocks.resolveStockBody).not.toHaveBeenCalled()
    })

    it('takes the approval back, and asks for its run, for a part counted again from 0', async () => {
      // The block's only body is the bracket's stock: the block is not made, until it is freed.
      stand({ ...bracket, machiningStock: body(4), stockProfileId: null }, bolt, {
        ...block,
        stockBodiesTaken: 1,
      })
      expect(await apply(sent(3))).toMatchObject({ stage: 'review' })
      expect(writesTo('part-3')).toEqual([{ stockBodiesTaken: 0 }])
      // The approval taken back, then the assembly moved on as the Apply moves it.
      expect(writesTo('assembly-1')).toEqual([
        { stage: 'setup', completedAt: null },
        { stage: 'review' },
      ])
      expect(mocks.runForPart.mock.calls.map(([, , each]) => each.id)).toEqual(['part-1', 'part-3'])
    })

    it('refuses, by Toolpath’s code, a body the part’s file can’t give it, writing nothing', async () => {
      const own = { error: 'own_body', message: 'Not its own body.', status: 400 }
      mocks.resolveStockBody.mockResolvedValueOnce(own)
      expect(await apply(sent(0))).toEqual(own)
      expect(mocks.managerUpdate).not.toHaveBeenCalled()
    })

    it('refuses a body of its own shape, one another part is cut from, and one leaving none made', async () => {
      const refusedWith = async (inputs: unknown, error: string) => {
        expect(await apply(inputs)).toMatchObject({ error, status: 409 })
        expect(mocks.runForPart).not.toHaveBeenCalled()
        expect(mocks.measureStockBodies).not.toHaveBeenCalled()
      }
      await refusedWith(sent(5), 'stock_body_own_shape')
      stand(bracket, { ...bolt, machiningStock: body(4) }, { ...block, stockBodiesTaken: 1 })
      expect(await apply(sent(4))).toMatchObject({
        error: 'stock_body_taken',
        message: expect.stringMatching(/already the stock for Bolt/),
      })
      // The bolt counted from all three of its copies (kept from before), the block counted 0:
      // the bracket, counted 0, cut from the block leaves nothing made.
      stand(
        { ...bracket, countOverride: 0 },
        { ...bolt, machiningStock: body(2), stockBodiesTaken: 3 },
        { ...block, countOverride: 0 },
      )
      await refusedWith(sent(4), 'stock_leaves_none_made')
    })

    it('refuses a body past Plan Part, as any Apply', async () => {
      stand({ ...bracket, stage: 'estimate' }, bolt, block)
      expect(await apply(sent(2))).toBe('not_in_plan')
      expect(mocks.managerUpdate).not.toHaveBeenCalled()
    })

    it('refuses a body index that is not one, about the stock', async () => {
      for (const bodyIndex of [-1, 1.5, '2', undefined]) {
        expect(
          await apply({
            ...saved,
            stock: { policy: { mode: 'body', bodyIndex }, profileId: null },
          }),
        ).toMatchObject({ refused: 'invalid_stock_body', field: 'stock' })
      }
      expect(
        await apply({
          ...saved,
          stock: { policy: { mode: 'body', bodyIndex: 2 }, profileId: FLAT_BAR },
        }),
      ).toMatchObject({ refused: 'invalid_stock_body' })
      expect(mocks.resolveStockBody).not.toHaveBeenCalled()
    })
  })
})

describe('retryPart and recalculatePlan', () => {
  it('ask for the run the inputs need, as a persist does', async () => {
    mocks.requestRun.mockResolvedValue({ jobId: 'job-3' })
    expect(await retryPart('workspace-1', 'part-1', 'tp_key')).toEqual({ jobId: 'job-3' })
    expect(await recalculatePlan('workspace-1', 'part-1', 'tp_key')).toEqual({ jobId: 'job-3' })
    expect(mocks.requestRun).toHaveBeenCalledTimes(2)
    expect(mocks.requestRun).toHaveBeenCalledWith('workspace-1', 'tp_key', part)
  })

  it('answer what the run answers: nothing to send, or one on its way', async () => {
    mocks.requestRun.mockResolvedValueOnce('available').mockResolvedValueOnce('pending')
    expect(await retryPart('workspace-1', 'part-1', 'tp_key')).toBe('available')
    expect(await recalculatePlan('workspace-1', 'part-1', 'tp_key')).toBe('pending')
  })

  it('refuse a closed revision, and Recalculate a part past the Plan page', async () => {
    mocks.isClosed.mockResolvedValue(true)
    expect(await retryPart('workspace-1', 'part-1', 'tp_key')).toBe('locked')
    expect(await recalculatePlan('workspace-1', 'part-1', 'tp_key')).toBe('locked')
    mocks.isClosed.mockResolvedValue(false)
    mocks.findWorkspacePart.mockResolvedValue({ ...part, assembly: { stage: 'estimate' } })
    expect(await recalculatePlan('workspace-1', 'part-1', 'tp_key')).toBe('not_in_plan')
    expect(mocks.requestRun).not.toHaveBeenCalled()
    // Request plan is the Review Plan banner's ask.
    mocks.requestRun.mockResolvedValue({ jobId: 'job-4' })
    mocks.findWorkspacePart.mockResolvedValue({ ...part, assembly: { stage: 'review' } })
    expect(await recalculatePlan('workspace-1', 'part-1', 'tp_key')).toEqual({ jobId: 'job-4' })
  })

  it('Try again sends from any stage: a part in Estimate or Quote may still be waiting on its plan', async () => {
    mocks.requestRun.mockResolvedValue({ jobId: 'job-5' })
    for (const stage of ['estimate', 'quote'] as const) {
      mocks.findWorkspacePart.mockResolvedValue({
        ...part,
        assembly: { stage },
        pipeline: 'plan_failed',
      })
      expect(await retryPart('workspace-1', 'part-1', 'tp_key')).toEqual({ jobId: 'job-5' })
    }
    expect(mocks.requestRun).toHaveBeenCalledTimes(2)
  })

  it('Try again refuses a part failed for good, in its words, sending nothing', async () => {
    mocks.requestRun.mockResolvedValue({ jobId: 'job-6' })
    for (const [pipelineError, bodyIndex, words] of [
      [STOCK_BODY_LOST, 2, STOCK_BODY_LOST],
      [STOCK_BODY_MISFIT, 2, STOCK_BODY_MISFIT],
      // Kept as Toolpath gave it, before it was worded: worded now.
      ['body_mismatch: the file’s bodies changed since it was read', null, PART_BODY_LOST],
    ] as const) {
      mocks.findWorkspacePart.mockResolvedValue({
        ...part,
        pipeline: 'plan_failed',
        pipelineError,
        machiningStock: bodyIndex === null ? null : { mode: 'body', bodyIndex, shapeIndex: 1 },
      })
      expect(await retryPart('workspace-1', 'part-1', 'tp_key')).toEqual({
        error: 'failed_for_good',
        message: words,
      })
    }
    expect(mocks.requestRun).not.toHaveBeenCalled()
    // A failure another run can get past is sent again.
    mocks.findWorkspacePart.mockResolvedValue({
      ...part,
      pipeline: 'plan_failed',
      pipelineError: 'Toolpath could not calculate this part.',
    })
    expect(await retryPart('workspace-1', 'part-1', 'tp_key')).toEqual({ jobId: 'job-6' })
  })

  it('Try again sends a plan refused for its setups’ machines again, its inputs unchanged', async () => {
    mocks.requestRun.mockResolvedValue({ jobId: 'job-7' })
    for (const pipelineError of [
      REGION_PLAN_REFUSALS.setupBeyondTilt,
      REGION_PLAN_REFUSALS.setupMachineNoTilt,
      REGION_PLAN_REFUSALS.directionTwice,
    ]) {
      mocks.findWorkspacePart.mockResolvedValue({ ...part, pipeline: 'plan_failed', pipelineError })
      expect(await retryPart('workspace-1', 'part-1', 'tp_key')).toEqual({ jobId: 'job-7' })
    }
  })
})

describe('a plan saved across releases', () => {
  const old = (feature: string) => [
    { id: 's-1', name: 'Top', direction: up, features: [feature], groups: [] },
  ]
  /** The row as Postgres holds it, each upsert merged into it. */
  let row: Record<string, unknown> | null = null
  const save = (plan: DraftPlan, version: number) =>
    savePlanDraft('workspace-1', 'tp_key', 'part-1', { ...plan, kernelVersion: '0.17.0', version })
  /** A save by a release from before `plan`: its setups, the version moved on, `plan` as it was. */
  const savedByOldPod = (setups: Array<unknown>) => {
    row = { ...row, setups, version: (typeof row?.version === 'number' ? row.version : 0) + 1 }
  }
  const featuresRead = async () => {
    const draft = await readPlanDraft('workspace-1', 'part-1')
    return draft === 'not_found' ? draft : draft.setups.map((each) => each.features)
  }

  beforeEach(() => {
    row = null
    mocks.upsert.mockImplementation(async (_entity, saved) => {
      row = { ...row, ...saved, editedAt: new Date('2026-09-29T00:00:00Z') }
    })
    mocks.findOneByOrFail.mockImplementation(async () => row)
    mocks.findOneBy.mockImplementation(async () => row)
    mocks.managerFindOne.mockImplementation(async (_entity: unknown, options: { lock?: object }) =>
      options.lock ? row : null,
    )
  })

  it('reads a plan saved by this release as saved', async () => {
    await save(planOf([setup3('s-1', 'Top', up, ['2f'])], false), 0)
    expect(await readPlanDraft('workspace-1', 'part-1')).toMatchObject({
      mayAddSetups: false,
      stated: true,
      version: 1,
    })
    expect(await featuresRead()).toEqual([[{ tag: '2f' }]])
  })

  it('reads the edits a release from before `plan` saved since, not the plan they passed', async () => {
    await save(planOf([setup3('s-1', 'Top', up, ['2f'])], false), 0)
    savedByOldPod(old('1f'))
    expect(await readPlanDraft('workspace-1', 'part-1')).toMatchObject({
      mayAddSetups: true,
      stated: false,
      version: 2,
    })
    expect(await featuresRead()).toEqual([[{ tag: '1f' }]])
    // Saved again by this release, its plan is read once more.
    await save(planOf([setup3('s-1', 'Top', up, ['3f'])], false), 2)
    expect(await readPlanDraft('workspace-1', 'part-1')).toMatchObject({
      mayAddSetups: false,
      stated: true,
      version: 3,
    })
    expect(await featuresRead()).toEqual([[{ tag: '3f' }]])
  })
})
