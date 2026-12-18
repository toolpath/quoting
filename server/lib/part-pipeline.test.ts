import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  canRetry,
  quotedAssemblyCounts,
  quoteStatus,
  type PartStage,
  type PartState,
} from '@toolpath/quoting'
import { fingerprintText, planInputsOf, PLAN_NOT_QUEUED } from '@toolpath/quoting/pipeline'
import { toBaselineLines, type PartEstimateResponse } from '../../src/estimate/adapter'
import { toCsv } from '../../src/estimate/csv'
import { resolveEstimate } from '../../src/estimate/domain'
import { DEFAULT_SETTINGS, EMPTY_ESTIMATE_STATE } from '../../src/estimate/types'
import {
  NO_FIRST_SETUP,
  REGION_PLAN_REFUSALS,
  SETUP_REFUSALS,
  STOCK_BODY_MISFIT,
  STOCK_BODY_REFUSALS,
  TILTED_FIRST_SETUP,
  UNREADABLE_PLAN,
  isPermanentPlanFailure,
} from '@toolpath/quoting/inputs'
import {
  partStateFor,
  forgetPlanReads,
  reconcile,
  requestRun,
  runForPart,
  standingsFrom,
  startFirstRun,
  startPlan,
  PLANNED_READ_EVERY_MS,
  PLAN_READ_BACK_OFF_MS,
  PLAN_READ_GIVE_UP_MS,
  KEEP_HELD_MS,
  editedPlanKeyOf,
  planKeyOf,
  MESH_LATER,
  NOT_MARKED,
  UNMADE,
  type StatePart,
} from './part-pipeline'
import { PART_STAGE_COLUMN } from '../data/part-stage-column'
import type { ImplicitToolLibrary } from '../data/entities/implicit-tool-library'
import type { DraftSetup, Workholding } from '@toolpath/plan'
import { partFingerprint as fingerprintOfDraft, plannedDraft, type DraftPart } from './plan-hash'
import { engineBudget } from './engine-budget'
import { sendsSettled } from './detached-sends'
import { log } from '../log'
import type * as Engine from './engine'
import type * as EngineToolLibraries from './engine-tool-libraries'
import type * as Profiles from './profiles'
import type * as ShapeMeshes from './shape-meshes'

/** What checking the part's rules found, stored with the times it was checked against. */
const DFM = { rulesKey: 'k', checkedAt: '', geometry: true, flags: [] }
const ADJUSTMENT = { addSeconds: 60, factor: 1, rules: [] }

const mocks = vi.hoisted(() => ({
  estimateFindOne: vi.fn(),
  checkDfm: vi.fn(),
  recheckRules: vi.fn(),
  findWorkspacePart: vi.fn<(...args: Array<unknown>) => unknown>(),
  measureNow: vi.fn(),
  jobAnswer: vi.fn(),
  followJob:
    vi.fn<
      (
        follower: string,
        apiKey: string,
        jobId: string,
        onNews: () => void,
        signal?: AbortSignal,
      ) => void
    >(),
  releaseJobs: vi.fn(),
  getEnginePlan: vi.fn(),
  getPartReport: vi.fn(),
  readPlan: vi.fn(),
  queueToolpaths:
    vi.fn<
      (
        apiKey: string,
        enginePartId: string,
        options: Engine.PlanOptions,
        idempotencyKey?: string,
      ) => unknown
    >(),
  storePartArtifact: vi.fn(),
  update: vi.fn(),
  findOneBy: vi.fn<(entity: { name: string }, where: unknown) => unknown>(),
  save: vi.fn<(row: object) => unknown>(),
  draftFindOneBy: vi.fn(),
  holdRevision: vi.fn(),
  requeueAnalysis: vi.fn(),
  currentPart: vi.fn<() => unknown>(),
  planOptionsFor:
    vi.fn<
      (
        workspaceId: string,
        inputs: { machiningStock?: unknown; machineProfileId?: unknown; toolCrib?: unknown },
        fusion: Array<string>,
      ) => unknown
    >(),
  /**
   * What a setup's settings name that is not the workspace's (`missingSetupProfile`): none unless
   * set.
   */
  missingSetupProfile:
    vi.fn<(workspaceId: string, setup: { machineProfileId: string }) => unknown>(),
  machines: vi.fn<(...args: Array<unknown>) => unknown>(),
  unsendRevision: vi.fn(),
  /** The parts of the assembly cut from a body of the part's shape (`sizeNeeded`); none unless set. */
  cutFrom: vi.fn<() => unknown>(),
  /** The stock shape as stored, its display mesh where it stands (`sizeNeeded`); none unless set. */
  shapeFindOne: vi.fn<() => unknown>(),
  /** The display mesh job that sizes a part free (`sizingMesh`); null unless set. */
  sizingMesh: vi.fn(),
  /** The stock shapes with no part asked their display meshes, by the parts cut from them. */
  askStockShapeMeshes: vi.fn(),
  /** A crib's Fusion libraries at Toolpath (`cribFusion`): none unless set. */
  cribFusion:
    vi.fn<
      (
        workspaceId: string,
        apiKey: string,
        crib: ReadonlyArray<{ id: string }>,
        before?: ReadonlyArray<unknown>,
      ) => unknown
    >(),
  supersede: vi.fn(),
  /**
   * A plan's uploaded libraries read back to the workspace's (`planToolLibraries`): none unless
   * set.
   */
  planToolLibraries: vi.fn(),
  /** What each artifact stored was, as JSON. */
  storedJson: vi.fn(),
  /** A part's stored copy of a file, its report say; none unless set. */
  readPartArtifact: vi.fn(),
}))
vi.mock('./engine-tool-libraries', async (importOriginal) => ({
  ...(await importOriginal<typeof EngineToolLibraries>()),
  cribFusion: mocks.cribFusion,
  supersedeEngineToolLibraries: mocks.supersede,
  planToolLibraries: mocks.planToolLibraries,
}))
vi.mock('./shape-meshes', async (importOriginal) => ({
  ...(await importOriginal<typeof ShapeMeshes>()),
  sizingMesh: mocks.sizingMesh,
  askStockShapeMeshes: mocks.askStockShapeMeshes,
}))
vi.mock('./workspace-records', () => ({ findWorkspacePart: mocks.findWorkspacePart }))
vi.mock('./part-measurements', () => ({ measureNow: mocks.measureNow }))
vi.mock('./baseline-holds', () => ({
  withHolds: (baseline: Record<string, unknown>, setups: ReadonlyArray<unknown> | null) => ({
    ...baseline,
    holds: setups ? 'grouped' : 'ungrouped',
  }),
}))
vi.mock('./engine', async (importOriginal) => ({
  // The SDK client and its error reading are real: machining times are read through fetch below.
  engineClient: (await importOriginal<typeof Engine>()).engineClient,
  refusedStatus: (await importOriginal<typeof Engine>()).refusedStatus,
  unanswered: (await importOriginal<typeof Engine>()).unanswered,
  engineFetch: (url: string, init?: RequestInit) => fetch(url, init),
  getEnginePlan: mocks.getEnginePlan,
  requeueAnalysis: mocks.requeueAnalysis,
  getPartReport: mocks.getPartReport,
  readPlan: mocks.readPlan,
  retryAfterOf: (await importOriginal<typeof Engine>()).retryAfterOf,
  queueToolpaths: mocks.queueToolpaths,
}))
vi.mock('./job-stream', () => ({
  // What a job's stream last said, as the test sets it; one that rejects is a job nothing was
  // heard of. The streams themselves are `job-stream.test.ts`'s.
  followJob: (
    follower: string,
    apiKey: string,
    jobId: string,
    onNews: () => void,
    signal?: AbortSignal,
  ) => {
    mocks.followJob(follower, apiKey, jobId, onNews, signal)
    return Promise.resolve(mocks.jobAnswer(jobId)).catch(() => null)
  },
  releaseJobs: mocks.releaseJobs,
}))
vi.mock('./part-artifacts', () => ({
  jsonBytes: (value: unknown) => {
    mocks.storedJson(value)
    return new Uint8Array()
  },
  storePartArtifact: mocks.storePartArtifact,
  readPartArtifact: mocks.readPartArtifact,
}))
vi.mock('./part-dfm', () => ({
  checkPartOrNull: mocks.checkDfm,
  recheckChangedRules: mocks.recheckRules,
  withAdjustments: (baseline: Record<string, unknown>, dfmAdjustments: unknown) => ({
    ...baseline,
    dfmAdjustments,
  }),
}))
vi.mock('./profiles', () => ({
  planOptionsFor: mocks.planOptionsFor,
  missingSetupProfile: mocks.missingSetupProfile,
  machineProfiles: { findMany: mocks.machines },
}))
vi.mock('./revision-holds', () => ({
  holdRevision: mocks.holdRevision,
  unsendRevision: mocks.unsendRevision,
}))
vi.mock('../data/entities/part', () => ({ Part: class Part {} }))
// No part reader touches the tool library tables: a library's versions never change a part's reading.
vi.mock('../data/entities/explicit-tool-library', () => ({
  get ExplicitToolLibrary(): never {
    throw new Error('A part reader read explicit_tool_libraries')
  },
}))
vi.mock('../data/entities/explicit-tool-library-version', () => ({
  get ExplicitToolLibraryVersion(): never {
    throw new Error('A part reader read explicit_tool_library_versions')
  },
}))
vi.mock('../data/entities/part-estimate', () => ({
  PartEstimate: Object.assign(class PartEstimate {}, { findOne: mocks.estimateFindOne }),
}))
vi.mock('../data/entities/part-plan-draft', () => ({
  PartPlanDraft: Object.assign(class PartPlanDraft {}, { findOneBy: mocks.draftFindOneBy }),
}))
// An assembly read alone (its defaults, `readPlannedDraft`) as under a hold: by `findOneBy`.
vi.mock('../data/entities/assembly', () => ({
  Assembly: Object.assign(class Assembly {}, {
    findOneBy: (where: unknown) => mocks.findOneBy({ name: 'Assembly' }, where),
  }),
}))
vi.mock('../data/db', () => {
  const manager = {
    update: mocks.update,
    find: () => mocks.cutFrom(),
    // The parts cut from a body of a shape (`sizeWanted`), read by their stock.
    createQueryBuilder: () => {
      const builder = {
        where: () => builder,
        andWhere: () => builder,
        getMany: () => mocks.cutFrom(),
      }
      return builder
    },
    findOne: () => mocks.shapeFindOne(),
    findOneBy: (entity: { name: string }, where: unknown) =>
      entity.name === 'Part' ? mocks.currentPart() : mocks.findOneBy(entity, where),
    save: mocks.save,
    create: (_entity: unknown, row: Record<string, unknown>) => ({ ...row }),
  }
  return {
    getDb: async () => ({
      manager,
      transaction: async (run: (m: typeof manager) => unknown) => run(manager),
    }),
  }
})

const waiting = (pipeline: 'analyzing' | 'planning', jobId: string) => ({
  id: 'part-1',
  enginePartId: 'engine-1',
  planId: 'plan-1',
  planJobId: 'job-plan',
  pipeline,
  pipelineJobId: jobId,
  plannedJobId: null,
  runFingerprint: null as string | null,
  assemblyId: 'assembly-1',
  shapeCount: 1,
  stockBodiesTaken: 0,
  countOverride: null as number | null,
  // As a part row holds them: no machine, an empty crib.
  machineProfileId: null as string | null,
  toolCrib: [] as Array<object>,
})

/** A crib with no Fusion library: nothing to put at Toolpath. */
const NO_FUSION = { named: [], versions: [], sent: [] }

/** The plan read beside the times, its details as given; no tree to store. */
const planRead = (details: object) => ({
  state: 'read',
  details,
  plan: { toolLibraries: { reports: [], fromLibrary: new Map() } },
})

/**
 * The fingerprint of a part's inputs with its draft as stored (none for none), read as the server
 * plans it (`plannedDraft`): its assembly has no defaults.
 */
const partFingerprint = (part: object, draft: object | null) =>
  fingerprintOfDraft(part as never, plannedDraft(draft as never, part as DraftPart))

/** A part's inputs as a draft stating nothing is planned from: its own machine and crib. */
const asJob = (part: object) => {
  const { materialId, machineProfileId, toolCrib } = part as {
    materialId?: string | null
    machineProfileId?: string | null
    toolCrib?: ReadonlyArray<object>
  }
  return { materialId, machineProfileId: machineProfileId ?? null, toolCrib: toolCrib ?? [] }
}

/** The part's inputs as they stand, with nothing stated: what a run of it is asked for. */
const fingerprintOf = (part: object) => partFingerprint(part, null)

/** The part's pipeline moves, as `[from job, to]`. */
const moves = () =>
  mocks.update.mock.calls
    .filter(([, where, to]) => 'pipelineJobId' in (where as object) && 'pipeline' in (to as object))
    .map(([, where, to]) => [
      (where as { pipelineJobId: unknown }).pipelineJobId,
      (to as { pipeline: string }).pipeline,
    ])

beforeEach(() => {
  vi.resetAllMocks()
  forgetPlanReads()
  mocks.update.mockResolvedValue({ affected: 1 })
  mocks.measureNow.mockResolvedValue(undefined)
  mocks.checkDfm.mockResolvedValue({ dfm: DFM, adjustments: { a1: ADJUSTMENT } })
  mocks.recheckRules.mockResolvedValue(undefined)
  mocks.storePartArtifact.mockResolvedValue(undefined)
  mocks.getEnginePlan.mockResolvedValue(null)
  mocks.readPlan.mockResolvedValue({ state: 'unread' })
  mocks.holdRevision.mockResolvedValue('open')
  mocks.currentPart.mockImplementation(() => mocks.findWorkspacePart())
  mocks.planOptionsFor.mockResolvedValue({ materialId: 'm' })
  mocks.missingSetupProfile.mockResolvedValue(null)
  mocks.machines.mockResolvedValue(new Map())
  mocks.draftFindOneBy.mockResolvedValue(null)
  mocks.estimateFindOne.mockResolvedValue(null)
  mocks.cutFrom.mockResolvedValue([])
  mocks.shapeFindOne.mockResolvedValue(null)
  mocks.sizingMesh.mockResolvedValue(null)
  mocks.cribFusion.mockResolvedValue(NO_FUSION)
  mocks.supersede.mockResolvedValue(undefined)
  mocks.planToolLibraries.mockResolvedValue([])
  mocks.readPartArtifact.mockResolvedValue(null)
})
afterEach(async () => {
  // A send left behind a test — a settle's run, say — goes before the next test's mocks are set.
  await sendsSettled()
  vi.restoreAllMocks()
})

describe('reconcile', () => {
  it('does not land times read from a different calculation job', async () => {
    mocks.findWorkspacePart.mockResolvedValue(waiting('planning', 'job-plan'))
    mocks.jobAnswer.mockResolvedValue({ status: 'succeeded', error: null })
    mocks.readPlan.mockResolvedValue(
      planRead({ jobId: 'different-job', directions: new Map(), actionTools: new Map() }),
    )
    vi.spyOn(globalThis, 'fetch').mockImplementation(
      async () => new Response(JSON.stringify({ setups: [] })),
    )
    await reconcile('workspace-1', 'part-1', 'tp_key')
    expect(mocks.save).not.toHaveBeenCalled()
    expect(moves()).not.toContainEqual(['job-plan', 'ready'])
  })

  it('reads state facts through the supplied transaction manager', async () => {
    const part: StatePart = {
      id: 'part-1',
      pipeline: 'ready',
      pipelineError: null,
      assemblyId: 'assembly-1',
      runFingerprint: null,
      engineFileId: null,
      enginePartId: null,
      analysisJobId: null,
      plannedJobId: null,
      pipelineJobId: null,
      machiningStock: null,
      materialId: 'steel',
      machineProfileId: null,
      toolCrib: [],
    }
    const selected = vi.fn()
    const query = {
      select: () => query,
      addSelect: (...args: Array<string>) => {
        selected(...args)
        return query
      },
      where: () => query,
      getRawMany: async () => [
        {
          partId: 'part-1',
          timed: true,
          fingerprint: partFingerprint(part, null),
          withoutPlan: false,
        },
      ],
    }
    // Its assembly in Quote, approved; it has no draft.
    const manager = {
      createQueryBuilder: vi.fn(() => query),
      find: vi.fn(async (entity: { name: string }) =>
        entity.name === 'Assembly'
          ? [{ id: 'assembly-1', stage: 'quote', completedAt: new Date() }]
          : [],
      ),
    }
    expect(await partStateFor(part, manager as never)).toEqual({
      kind: 'priced',
      review: 'approved',
      edited: false,
    })
    expect(manager.createQueryBuilder).toHaveBeenCalledWith(expect.anything(), 'estimate')
    // Compared as JSON, not cast: a `withoutPlan` that is no boolean reads false, not as an error.
    expect(selected).toHaveBeenCalledWith(
      `COALESCE(estimate."baseline"->'withoutPlan' = 'true'::jsonb, false)`,
      'withoutPlan',
    )
    expect(manager.find).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        select: expect.objectContaining({ setups: true, doneRegions: true }),
      }),
    )
  })

  it('cannot land old or ignored stock results on a part changed to fixed stock', async () => {
    mocks.findWorkspacePart.mockResolvedValue({
      ...waiting('planning', 'job-plan'),
      machiningStock: {
        mode: 'fixedCylinder',
        diameter: 50,
        length: 20,
        position: 'modelCentered',
      },
    })
    mocks.jobAnswer.mockResolvedValue({ status: 'succeeded', error: null })
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          totalMachiningTimeSeconds: 60,
          setups: [],
          stock: { input: { mode: 'automaticFlatBar' }, resolved: null },
        }),
      ),
    )
    await reconcile('workspace-1', 'part-1', 'tp_key')
    expect(moves()).toEqual([['job-plan', 'plan_failed']])
    expect(mocks.save).not.toHaveBeenCalled()
  })

  it('lands a fixed box’s times only where Toolpath echoes it turned into the frame it placed it in', async () => {
    const box = (x: number, y: number, z: number) => ({
      mode: 'fixedBox',
      dimensions: { x, y, z },
      position: 'modelCentered',
    })
    const land = async (input: unknown) => {
      mocks.update.mockClear()
      const part = { ...waiting('planning', 'job-plan'), machiningStock: box(203.2, 31.75, 82.55) }
      mocks.findWorkspacePart.mockResolvedValue(part)
      mocks.currentPart.mockResolvedValue(part)
      mocks.jobAnswer.mockResolvedValue({ status: 'succeeded', error: null })
      const frame = {
        location: { x: 0, y: 0, z: 0 },
        axis: { x: 0, y: -1, z: 0 },
        refDirection: { x: 1, y: 0, z: 0 },
      }
      const resolved = {
        shape: 'box',
        lower: { x: 0, y: 0, z: 0 },
        upper: { x: 203.2, y: 82.55, z: 31.75 },
        frame,
      }
      vi.spyOn(globalThis, 'fetch').mockResolvedValue(
        new Response(
          JSON.stringify({ totalMachiningTimeSeconds: 60, setups: [], stock: { input, resolved } }),
        ),
      )
      await reconcile('workspace-1', 'part-1', 'tp_key')
      return moves()
    }
    expect(await land(box(203.2, 82.55, 31.75))).toEqual([['job-plan', 'ready']])
    // Echoed as stored, in the part's axes: not what was sent.
    expect(await land(box(203.2, 31.75, 82.55))).toEqual([['job-plan', 'plan_failed']])
  })

  it('lands times matching the stock, stamped with the fingerprint the run was asked for', async () => {
    const stock = { mode: 'fixedCylinder', diameter: 50, length: 20, position: 'modelCentered' }
    mocks.findWorkspacePart.mockResolvedValue({
      ...waiting('planning', 'job-plan'),
      machiningStock: stock,
      runFingerprint: 'fp-run',
    })
    mocks.jobAnswer.mockResolvedValue({ status: 'succeeded', error: null })
    mocks.findOneBy.mockResolvedValue(null)
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          totalMachiningTimeSeconds: 60,
          setups: [],
          stock: { input: stock, resolved: null },
        }),
      ),
    )
    await reconcile('workspace-1', 'part-1', 'tp_key')
    expect(moves()).toEqual([['job-plan', 'ready']])
    expect(mocks.save).toHaveBeenCalledWith(
      expect.objectContaining({
        baseline: expect.objectContaining({
          stock: { input: stock, resolved: null },
          artifactRun: { planId: 'plan-1', jobId: 'job-plan' },
          artifactPartId: 'part-1',
          fingerprint: 'fp-run',
        }),
      }),
    )
  })

  it('never moves the stage as times land', async () => {
    mocks.findWorkspacePart.mockResolvedValue(waiting('planning', 'job-plan'))
    mocks.jobAnswer.mockResolvedValue({ status: 'succeeded', error: null })
    mocks.findOneBy.mockResolvedValue(null)
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ totalMachiningTimeSeconds: 60, setups: [] })),
    )
    await reconcile('workspace-1', 'part-1', 'tp_key')
    expect(moves()).toEqual([['job-plan', 'ready']])
    expect(mocks.save).toHaveBeenCalled()
    expect(mocks.update).not.toHaveBeenCalledWith(
      expect.anything(),
      { id: 'part-1' },
      expect.objectContaining({ stage: expect.anything() }),
    )
  })

  it('leaves a part whose job is still running where it is', async () => {
    mocks.findWorkspacePart.mockResolvedValue(waiting('planning', 'job-plan'))
    mocks.jobAnswer.mockResolvedValue({ status: 'running', error: null })
    await reconcile('workspace-1', 'part-1', 'tp_key')
    expect(mocks.update).not.toHaveBeenCalled()
  })

  describe('while the job runs', () => {
    const planned = { planId: 'plan-1', jobId: 'job-plan', level: 'planned', setups: [] }
    beforeEach(() => {
      mocks.findWorkspacePart.mockResolvedValue(waiting('planning', 'job-plan'))
      mocks.jobAnswer.mockResolvedValue({ status: 'running', error: null })
    })

    it('notes a plan Toolpath has built under the job, its times still to come', async () => {
      mocks.getEnginePlan.mockResolvedValue(planned)
      await reconcile('workspace-1', 'part-1', 'tp_key')
      expect(mocks.getEnginePlan).toHaveBeenCalledExactlyOnceWith('tp_key', 'plan-1')
      expect(mocks.update).toHaveBeenCalledExactlyOnceWith(
        expect.anything(),
        { id: 'part-1', pipelineJobId: 'job-plan', plannedJobId: expect.anything() },
        { plannedJobId: 'job-plan' },
      )
    })

    it('notes a plan timed already under the job: it is past planned', async () => {
      mocks.getEnginePlan.mockResolvedValue({ ...planned, level: 'toolpathed' })
      await reconcile('workspace-1', 'part-1', 'tp_key')
      expect(mocks.update).toHaveBeenCalledExactlyOnceWith(
        expect.anything(),
        { id: 'part-1', pipelineJobId: 'job-plan', plannedJobId: expect.anything() },
        { plannedJobId: 'job-plan' },
      )
    })

    it('notes nothing from another job, or from an Engine that does not say', async () => {
      for (const plan of [{ ...planned, jobId: 'job-older' }, { ...planned, level: null }, null]) {
        forgetPlanReads()
        mocks.getEnginePlan.mockResolvedValue(plan)
        await reconcile('workspace-1', 'part-1', 'tp_key')
      }
      expect(mocks.getEnginePlan).toHaveBeenCalledTimes(3)
      expect(mocks.update).not.toHaveBeenCalled()
    })

    it('reads the plan once in 15 s, however often it is looked at', async () => {
      vi.useFakeTimers({ toFake: ['Date'] })
      try {
        mocks.getEnginePlan.mockResolvedValue({ ...planned, level: null })
        await reconcile('workspace-1', 'part-1', 'tp_key')
        vi.advanceTimersByTime(PLANNED_READ_EVERY_MS - 1)
        await reconcile('workspace-1', 'part-1', 'tp_key')
        expect(mocks.getEnginePlan).toHaveBeenCalledOnce()
        vi.advanceTimersByTime(1)
        await reconcile('workspace-1', 'part-1', 'tp_key')
        expect(mocks.getEnginePlan).toHaveBeenCalledTimes(2)
      } finally {
        vi.useRealTimers()
      }
    })

    it('reads no plan while the key has no requests to spare', async () => {
      engineBudget.pause('tp_key', 10)
      mocks.getEnginePlan.mockResolvedValue(planned)
      await reconcile('workspace-1', 'part-1', 'tp_key')
      expect(mocks.getEnginePlan).not.toHaveBeenCalled()
      expect(mocks.update).not.toHaveBeenCalled()
    })

    it('reads no plan while the job is still queued: Toolpath has written none', async () => {
      mocks.jobAnswer.mockResolvedValue({ status: 'queued', error: null })
      await reconcile('workspace-1', 'part-1', 'tp_key')
      expect(mocks.getEnginePlan).not.toHaveBeenCalled()
      expect(mocks.update).not.toHaveBeenCalled()
    })

    it('reads the plan once noted no further, nor outside planning', async () => {
      mocks.findWorkspacePart.mockResolvedValue({
        ...waiting('planning', 'job-plan'),
        plannedJobId: 'job-plan',
      })
      await reconcile('workspace-1', 'part-1', 'tp_key')
      mocks.findWorkspacePart.mockResolvedValue(waiting('analyzing', 'job-analysis'))
      await reconcile('workspace-1', 'part-1', 'tp_key')
      expect(mocks.getEnginePlan).not.toHaveBeenCalled()
      expect(mocks.update).not.toHaveBeenCalled()
    })
  })

  it('moves an analyzed part on to its plan, measuring it on the way', async () => {
    mocks.findWorkspacePart
      .mockResolvedValueOnce(waiting('analyzing', 'job-analysis'))
      .mockResolvedValueOnce(waiting('planning', 'job-plan'))
    mocks.jobAnswer
      .mockResolvedValueOnce({ status: 'succeeded', error: null })
      .mockResolvedValueOnce({ status: 'running', error: null })
    await reconcile('workspace-1', 'part-1', 'tp_key')
    expect(mocks.measureNow).toHaveBeenCalled()
    expect(moves()).toEqual([['job-analysis', 'planning']])
    expect(mocks.update).toHaveBeenCalledWith(
      expect.anything(),
      { id: 'part-1', pipelineJobId: 'job-analysis' },
      expect.objectContaining({ pipelineJobId: 'job-plan' }),
    )
  })

  describe('when no calculation was queued with the analysis', () => {
    /**
     * The part as its analysis lands, no plan queued with it — Toolpath's answer never came — its
     * run asked for the inputs as they stand.
     */
    const asked = { ...waiting('analyzing', 'job-analysis'), planJobId: null }
    const landed = { ...asked, runFingerprint: fingerprintOf(asked) }

    beforeEach(() => {
      mocks.findWorkspacePart.mockResolvedValueOnce(landed)
      mocks.findWorkspacePart.mockResolvedValue(null)
      mocks.currentPart.mockResolvedValue(landed)
      mocks.jobAnswer.mockResolvedValue({ status: 'succeeded', error: null })
    })

    it('sends the plan under the key made of the analysis’s job, as the one sent with it was', async () => {
      mocks.queueToolpaths.mockResolvedValue({ planJobId: 'job-plan-2', planId: 'plan-2' })

      await reconcile('workspace-1', 'part-1', 'tp_key')
      await sendsSettled()

      expect(mocks.measureNow).toHaveBeenCalled()
      expect(mocks.queueToolpaths).toHaveBeenCalledExactlyOnceWith(
        'tp_key',
        'engine-1',
        { materialId: 'm' },
        planKeyOf('job-analysis'),
      )
      // Straight from its analysis to held, then waiting on the plan Toolpath answered with.
      const [, held] = moves()[0]!
      const [hold, planning] = moves()[1]!
      expect(moves()[0]).toEqual(['job-analysis', 'sending'])
      expect([held, planning]).toEqual(['sending', 'planning'])
      expect(mocks.update).toHaveBeenCalledWith(
        expect.anything(),
        { id: 'part-1', pipelineJobId: 'job-analysis', pipeline: 'analyzing' },
        expect.objectContaining({ pipeline: 'sending', runFingerprint: fingerprintOf(landed) }),
      )
      expect(mocks.update).toHaveBeenCalledWith(
        expect.anything(),
        { id: 'part-1', pipelineJobId: hold },
        expect.objectContaining({ pipelineJobId: 'job-plan-2' }),
      )
      expect(mocks.update).toHaveBeenCalledWith(
        expect.anything(),
        { id: 'part-1' },
        expect.objectContaining({ planId: 'plan-2', planJobId: 'job-plan-2' }),
      )
    })

    it('sends the plan under a key of those inputs where they were edited since the analysis was sent', async () => {
      mocks.queueToolpaths.mockResolvedValue({ planJobId: 'job-plan-2', planId: 'plan-2' })
      mocks.currentPart.mockResolvedValue({ ...landed, runFingerprint: 'fp-sent-with-analysis' })

      await reconcile('workspace-1', 'part-1', 'tp_key')
      await sendsSettled()

      // Told from a plan that followed no analysis by its key, which the hold could not be.
      expect(mocks.queueToolpaths).toHaveBeenCalledExactlyOnceWith(
        'tp_key',
        'engine-1',
        { materialId: 'm' },
        editedPlanKeyOf('job-analysis', fingerprintOf(landed)),
      )
    })

    it('sends once more under a key of the inputs where Toolpath took the key for other inputs', async () => {
      // The workspace's tool library or machine changed meanwhile: outside the fingerprint, not the
      // key's.
      mocks.queueToolpaths
        .mockResolvedValueOnce({
          planJobId: null,
          planId: null,
          status: 409,
          code: 'idempotency_key_reused',
          message: 'This Idempotency-Key was already used for a different operation.',
        })
        .mockResolvedValueOnce({ planJobId: 'job-plan-2', planId: 'plan-2' })

      await reconcile('workspace-1', 'part-1', 'tp_key')
      await sendsSettled()

      expect(mocks.queueToolpaths.mock.calls.map(([, , , key]) => key)).toEqual([
        planKeyOf('job-analysis'),
        editedPlanKeyOf('job-analysis', fingerprintOf(landed)),
      ])
      expect(moves().map(([, to]) => to)).toEqual(['sending', 'planning'])
    })

    describe('with uploaded tool libraries in its crib', () => {
      const shop = {
        id: 'ver-1',
        libraryId: 'lib-1',
        deleted: false,
        name: 'Shop tools',
        number: 2,
        filename: 'shop.json',
        s3Key: 'k',
      }
      const fusion = (sent: Array<string> | object) => ({
        named: ['ver-1'],
        versions: [shop],
        sent,
      })

      it('puts them at Toolpath in the send behind the look, under its hold, never in the look', async () => {
        let resolve: (value: object) => void = () => undefined
        mocks.cribFusion.mockImplementation(
          () =>
            new Promise((settle) => {
              resolve = settle
            }),
        )
        mocks.queueToolpaths.mockResolvedValue({ planJobId: 'job-plan-2', planId: 'plan-2' })
        // The look is answered while the copies are still being made.
        await reconcile('workspace-1', 'part-1', 'tp_key')
        expect(moves()).toEqual([['job-analysis', 'sending']])
        await vi.waitFor(() => expect(mocks.cribFusion).toHaveBeenCalledOnce())
        // Resolved afresh there, not from anything resolved in the look.
        expect(mocks.cribFusion.mock.calls[0]?.[3]).toEqual([])
        expect(mocks.queueToolpaths).not.toHaveBeenCalled()
        resolve(fusion(['engine-1']))
        await sendsSettled()
        expect(mocks.planOptionsFor).toHaveBeenCalledWith('workspace-1', asJob(landed), [
          'engine-1',
        ])
        expect(mocks.queueToolpaths).toHaveBeenCalledExactlyOnceWith(
          'tp_key',
          'engine-1',
          { materialId: 'm' },
          planKeyOf('job-analysis'),
        )
        expect(moves().map(([, to]) => to)).toEqual(['sending', 'planning'])
      })

      it('records a library that can’t be sent there as a failed run, the look not thrown', async () => {
        const message = 'The tool library “Shop tools” could not be sent to Toolpath. Try again.'
        mocks.cribFusion.mockResolvedValue(
          fusion({ unsent: 'not_sent', versionId: 'ver-1', message }),
        )
        await expect(reconcile('workspace-1', 'part-1', 'tp_key')).resolves.toBeUndefined()
        await sendsSettled()
        expect(mocks.queueToolpaths).not.toHaveBeenCalled()
        expect(moves().map(([, to]) => to)).toEqual(['sending', 'plan_failed'])
        expect(mocks.update).toHaveBeenCalledWith(
          expect.anything(),
          expect.objectContaining({ id: 'part-1' }),
          expect.objectContaining({ pipeline: 'plan_failed', pipelineError: message }),
        )
      })

      it('sends three times at most: the key taken, then a copy refused, each once more', async () => {
        const rounds = [fusion(['engine-a']), fusion(['engine-b'])]
        mocks.cribFusion.mockImplementation(
          async (_o, _k, _c, before) => before?.[0] ?? rounds.shift(),
        )
        mocks.queueToolpaths
          .mockResolvedValueOnce({
            planJobId: null,
            planId: null,
            status: 409,
            code: 'idempotency_key_reused',
          })
          .mockResolvedValueOnce({
            planJobId: null,
            planId: null,
            status: 410,
            code: 'tool_library_expired',
            message: 'Tool library engine-a went unused.',
          })
          .mockResolvedValueOnce({ planJobId: 'job-plan-2', planId: 'plan-2' })
        await reconcile('workspace-1', 'part-1', 'tp_key')
        await sendsSettled()
        const other = editedPlanKeyOf('job-analysis', fingerprintOf(landed))
        expect(mocks.queueToolpaths.mock.calls.map(([, , , key]) => key)).toEqual([
          planKeyOf('job-analysis'),
          other,
          other,
        ])
        expect(mocks.supersede).toHaveBeenCalledExactlyOnceWith(
          'workspace-1',
          ['ver-1'],
          ['engine-a'],
        )
        expect(mocks.planOptionsFor).toHaveBeenCalledWith('workspace-1', asJob(landed), [
          'engine-b',
        ])
        expect(moves().map(([, to]) => to)).toEqual(['sending', 'planning'])
      })
    })

    it('answers the look before the plan is sent, sending it behind it', async () => {
      let answer: (queued: { planJobId: string; planId: string }) => void = () => undefined
      mocks.queueToolpaths.mockImplementation(
        () =>
          new Promise((resolve) => {
            answer = resolve
          }),
      )

      await reconcile('workspace-1', 'part-1', 'tp_key')

      await vi.waitFor(() => expect(mocks.queueToolpaths).toHaveBeenCalled())
      expect(moves().map(([, to]) => to)).toEqual(['sending'])
      answer({ planJobId: 'job-plan-2', planId: 'plan-2' })
      await sendsSettled()
      expect(moves().map(([, to]) => to)).toEqual(['sending', 'planning'])
    })

    it('fails the plan with Toolpath’s words where it refuses it again', async () => {
      const slowed =
        'This API key has made too many requests in the current window. Retry in 30 seconds.'
      mocks.queueToolpaths.mockResolvedValue({
        planJobId: null,
        planId: null,
        status: 429,
        message: slowed,
      })

      await reconcile('workspace-1', 'part-1', 'tp_key')
      await sendsSettled()

      expect(moves().map(([, to]) => to)).toEqual(['sending', 'plan_failed'])
      expect(mocks.update).toHaveBeenLastCalledWith(
        expect.anything(),
        { id: 'part-1', pipelineJobId: expect.any(String) },
        expect.objectContaining({
          pipelineError: slowed,
          runFingerprint: fingerprintOf(landed),
        }),
      )
    })

    it('fails the plan as not queued where the revision closed meanwhile, sending nothing', async () => {
      mocks.holdRevision.mockResolvedValue('locked')

      await reconcile('workspace-1', 'part-1', 'tp_key')
      await sendsSettled()

      expect(mocks.queueToolpaths).not.toHaveBeenCalled()
      expect(mocks.update).toHaveBeenCalledWith(
        expect.anything(),
        { id: 'part-1', pipelineJobId: 'job-analysis', pipeline: 'analyzing' },
        expect.objectContaining({ pipeline: 'plan_failed', pipelineError: PLAN_NOT_QUEUED }),
      )
    })

    it('sends nothing where another ask moved the part off its job first', async () => {
      mocks.update.mockResolvedValueOnce({ affected: 0 })

      await reconcile('workspace-1', 'part-1', 'tp_key')
      await sendsSettled()

      expect(mocks.queueToolpaths).not.toHaveBeenCalled()
      expect(moves()).toEqual([['job-analysis', 'sending']])
    })
  })

  it('says why no calculation was queued with the analysis where its stock could not be sent', async () => {
    mocks.findWorkspacePart.mockResolvedValueOnce({
      ...waiting('analyzing', 'job-analysis'),
      planJobId: null,
      machiningStock: {
        mode: 'fixedBox',
        dimensions: { x: 1, y: 2, z: 3 },
        position: 'modelCentered',
      },
    })
    mocks.findWorkspacePart.mockResolvedValue(null)
    mocks.draftFindOneBy.mockResolvedValue(null)
    mocks.jobAnswer.mockResolvedValue({ status: 'succeeded', error: null })
    await reconcile('workspace-1', 'part-1', 'tp_key')
    expect(mocks.update).toHaveBeenCalledWith(
      expect.anything(),
      { id: 'part-1', pipelineJobId: 'job-analysis', pipeline: 'analyzing' },
      expect.objectContaining({ pipeline: 'plan_failed', pipelineError: NO_FIRST_SETUP }),
    )
  })

  it('records a refused plan with Toolpath’s words, leaving the times alone', async () => {
    mocks.findWorkspacePart.mockResolvedValue(waiting('planning', 'job-plan'))
    mocks.jobAnswer.mockResolvedValue({ status: 'failed', error: 'refused_user_plan' })
    await reconcile('workspace-1', 'part-1', 'tp_key')
    expect(mocks.update).toHaveBeenCalledWith(
      expect.anything(),
      { id: 'part-1', pipelineJobId: 'job-plan' },
      expect.objectContaining({ pipeline: 'plan_failed', pipelineError: 'refused_user_plan' }),
    )
    expect(mocks.save).not.toHaveBeenCalled()
  })

  it('words a part standing outside its stock body as its own, and any other failure as Toolpath does', async () => {
    const misfit = 'part_outside_initial_stock: stock body 3'
    mocks.findWorkspacePart.mockResolvedValue({
      ...waiting('planning', 'job-plan'),
      machiningStock: { mode: 'body' as const, bodyIndex: 3, shapeIndex: 1 },
    })
    mocks.jobAnswer.mockResolvedValue({ status: 'failed', error: misfit })
    await reconcile('workspace-1', 'part-1', 'tp_key')
    expect(mocks.update).toHaveBeenCalledWith(
      expect.anything(),
      { id: 'part-1', pipelineJobId: 'job-plan' },
      expect.objectContaining({ pipeline: 'plan_failed', pipelineError: STOCK_BODY_MISFIT }),
    )
    // Not cut from a body: Toolpath's words stand.
    mocks.update.mockClear()
    mocks.findWorkspacePart.mockResolvedValue({
      ...waiting('planning', 'job-plan'),
      machiningStock: null,
    })
    await reconcile('workspace-1', 'part-1', 'tp_key')
    expect(mocks.update).toHaveBeenCalledWith(
      expect.anything(),
      { id: 'part-1', pipelineJobId: 'job-plan' },
      expect.objectContaining({ pipelineError: misfit }),
    )
  })

  it('lands a finished plan’s times, holds grouped and checked, with the run’s fingerprint', async () => {
    const draft = {
      partId: 'part-1',
      setups: [],
      doneRegions: [],
      doneKernelVersion: null,
      kernelVersion: null,
    }
    const fp = partFingerprint(waiting('planning', 'job-plan'), draft)
    mocks.findWorkspacePart.mockResolvedValue({
      ...waiting('planning', 'job-plan'),
      runFingerprint: fp,
    })
    mocks.jobAnswer.mockResolvedValue({ status: 'succeeded', error: null })
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ totalMachiningTimeSeconds: 60, setups: [] })),
    )
    mocks.findOneBy.mockImplementation(async (entity: { name: string }) =>
      entity.name === 'PartPlanDraft' ? draft : { partId: 'part-1', baseline: { old: true } },
    )

    await reconcile('workspace-1', 'part-1', 'tp_key')

    expect(moves()).toEqual([['job-plan', 'ready']])
    expect(mocks.save).toHaveBeenCalledWith(
      expect.objectContaining({
        baseline: {
          totalMachiningTimeSeconds: 60,
          setups: [],
          dfmAdjustments: { a1: ADJUSTMENT },
          holds: 'grouped',
          artifactPartId: 'part-1',
          artifactRun: { planId: 'plan-1', jobId: 'job-plan' },
          fingerprint: fp,
        },
        dfm: DFM,
      }),
    )
  })

  describe('reading the finished plan', () => {
    const times = () => new Response(JSON.stringify({ totalMachiningTimeSeconds: 60, setups: [] }))
    beforeEach(() => {
      mocks.findWorkspacePart.mockResolvedValue(waiting('planning', 'job-plan'))
      mocks.jobAnswer.mockResolvedValue({ status: 'succeeded', error: null })
    })

    it('stores the plan read with its times as the part’s copy, reading it no second time', async () => {
      const tree = {
        planId: 'plan-1',
        jobId: 'job-plan',
        level: 'toolpathed',
        setups: [],
        toolLibraries: { reports: [], fromLibrary: new Map() },
      }
      mocks.readPlan.mockResolvedValue({
        ...planRead({
          jobId: 'job-plan',
          directions: new Map(),
          actionTools: new Map(),
          unmachined: new Map(),
          trimmedFeatures: [],
          preparationId: null,
        }),
        plan: tree,
      })
      vi.spyOn(globalThis, 'fetch').mockImplementation(async () => times())
      await reconcile('workspace-1', 'part-1', 'tp_key')
      expect(moves()).toEqual([['job-plan', 'ready']])
      expect(mocks.readPlan).toHaveBeenCalledOnce()
      expect(mocks.getEnginePlan).not.toHaveBeenCalled()
      expect(mocks.storePartArtifact).toHaveBeenCalledWith(
        'workspace-1',
        'part-1',
        'plan',
        expect.anything(),
        'application/json',
      )
    })

    it('keeps the direction each action’s tool points from, where the plan says, for the viewer', async () => {
      const side = { x: 1, y: 0, z: 0 }
      const action = (actionId: string) => ({
        actionId,
        idx: 0,
        intent: 'Finish',
        toolName: 'Mill',
        featureTags: [],
        machiningTime: 1,
        cuttingLength: 1,
        pathLength: 1,
        empty: false,
        feedSpeed: null,
      })
      mocks.readPlan.mockResolvedValue({
        ...planRead({
          jobId: 'job-plan',
          directions: new Map(),
          actionTools: new Map(),
          // A plan from before 1.53 says none for an action: it reads as its setup's, as before.
          actionDirections: new Map([['a2', side]]),
          unmachined: new Map(),
          trimmedFeatures: [],
          preparationId: null,
        }),
      })
      vi.spyOn(globalThis, 'fetch').mockImplementation(
        async () =>
          new Response(
            JSON.stringify({
              totalMachiningTimeSeconds: 2,
              setups: [{ idx: 0, actions: [action('a1'), action('a2')] }],
            }),
          ),
      )
      await reconcile('workspace-1', 'part-1', 'tp_key')
      const [stored] = mocks.save.mock.calls.at(-1)!
      const { baseline } = stored as { baseline: { setups: Array<{ actions: Array<unknown> }> } }
      const [first, second] = baseline.setups[0]!.actions
      expect(first).not.toHaveProperty('direction')
      expect(second).toMatchObject({ actionId: 'a2', direction: side })
    })

    it('marks each tool an uploaded library’s entry became, and keeps the libraries with the plan', async () => {
      const tool = (key: string) => ({
        name: key,
        key,
        kind: 'FlatEndmill',
        diameter: 6,
        fluteLength: 20,
      })
      const reports = {
        reports: [{ toolLibraryId: 'engine-1' }, { toolLibraryId: 'engine-2' }],
        // As the Engine stores them: a key both libraries list is the first's in crib order, and
        // `k-other` only the second lists.
        fromLibrary: new Map([
          ['k-shop', 'engine-1'],
          ['k-shared', 'engine-1'],
          ['k-other', 'engine-2'],
        ]),
      }
      const libraries = [
        {
          name: 'Shop tools',
          version: 2,
          used: 2,
          deleted: false,
          newerVersion: 3,
        },
        {
          name: 'Uploaded library',
          version: null,
          used: 1,
          deleted: false,
          newerVersion: null,
        },
      ]
      mocks.planToolLibraries.mockResolvedValue(libraries)
      mocks.readPlan.mockResolvedValue({
        state: 'read',
        details: {
          jobId: 'job-plan',
          directions: new Map(),
          actionTools: new Map([
            ['a1', tool('k-shop')],
            ['a2', tool('k-shared')],
            ['a3', tool('k-synth')],
            ['a4', tool('k-other')],
          ]),
          unmachined: new Map(),
          trimmedFeatures: [],
          preparationId: null,
        },
        plan: { planId: 'plan-1', jobId: 'job-plan', setups: [], toolLibraries: reports },
      })
      vi.spyOn(globalThis, 'fetch').mockImplementation(async () => times())
      await reconcile('workspace-1', 'part-1', 'tp_key')
      expect(mocks.planToolLibraries).toHaveBeenCalledExactlyOnceWith('workspace-1', reports)
      const shop = { name: 'Shop tools', version: 2 }
      expect(mocks.save).toHaveBeenCalledWith(
        expect.objectContaining({
          baseline: expect.objectContaining({
            tools: {
              'k-shop': { ...tool('k-shop'), library: shop },
              'k-shared': { ...tool('k-shared'), library: shop },
              'k-synth': tool('k-synth'),
              // Labelled by the library its stored source names, not by re-deriving which library
              // owns the key: the second library's tool reads as the second library.
              'k-other': {
                ...tool('k-other'),
                library: { name: 'Uploaded library', version: null },
              },
            },
          }),
        }),
      )
      // The plan's copy says its libraries as read back, never in Toolpath's terms.
      expect(mocks.storedJson).toHaveBeenCalledWith(
        expect.objectContaining({ planId: 'plan-1', toolLibraries: libraries }),
      )
    })

    it('stores each tool’s assembly with it, beside its library, in the baseline and its copy', async () => {
      const tool = (key: string) => ({
        name: key,
        key,
        kind: 'FlatEndmill',
        diameter: 6,
        fluteLength: 20,
      })
      const assembly = {
        tool: { type: 'solid', kind: 'FlatEndmill', name: 'Shop 6', diameter: 6, fluteLength: 21 },
        holder: null,
        collet: null,
        stickout: 30,
        number: 9,
      }
      mocks.planToolLibraries.mockResolvedValue([
        {
          name: 'Shop tools',
          version: 2,
          used: 1,
          deleted: false,
          newerVersion: null,
        },
      ])
      mocks.readPlan.mockResolvedValue({
        state: 'read',
        details: {
          jobId: 'job-plan',
          directions: new Map(),
          actionTools: new Map<string, object>([
            ['a1', { ...tool('k-shop'), assembly }],
            ['a2', { ...tool('k-synth'), assembly: { ...assembly, number: undefined } }],
            ['a3', tool('k-none')],
          ]),
          unmachined: new Map(),
          trimmedFeatures: [],
          preparationId: null,
        },
        plan: {
          planId: 'plan-1',
          jobId: 'job-plan',
          setups: [],
          toolLibraries: {
            reports: [{ toolLibraryId: 'engine-1' }],
            fromLibrary: new Map([['k-shop', 'engine-1']]),
          },
        },
      })
      vi.spyOn(globalThis, 'fetch').mockImplementation(async () => times())
      await reconcile('workspace-1', 'part-1', 'tp_key')
      const tools = {
        'k-shop': { ...tool('k-shop'), assembly, library: { name: 'Shop tools', version: 2 } },
        'k-synth': { ...tool('k-synth'), assembly: { ...assembly, number: undefined } },
        // A tool the plan states no assembly for is stored as before.
        'k-none': tool('k-none'),
      }
      expect(mocks.save).toHaveBeenCalledWith(
        expect.objectContaining({ baseline: expect.objectContaining({ tools }) }),
      )
      // The machining-time copy is the same baseline.
      expect(mocks.storedJson).toHaveBeenCalledWith(expect.objectContaining({ tools }))
    })

    it('labels a library tool T9 from the plan read to the CSV cell', async () => {
      // The real plan read, through the SDK: the times and the plan each come back from fetch.
      const { readPlan } = await vi.importActual<typeof Engine>('./engine')
      mocks.readPlan.mockImplementation(readPlan)
      mocks.planToolLibraries.mockResolvedValue([
        {
          name: 'Shop tools',
          version: 2,
          used: 1,
          deleted: false,
          newerVersion: null,
        },
      ])
      const name = '1/4" 3FL Square Endmill'
      const summary = { name, key: 'k9', kind: 'FlatEndmill', diameter: 6.35, fluteLength: 19 }
      const assembly = {
        tool: { type: 'solid', kind: 'FlatEndmill', name, diameter: 6.35, fluteLength: 19.05 },
        holder: null,
        collet: null,
        stickout: 25.4,
        number: 9,
      }
      const action = {
        actionId: 'a1',
        idx: 0,
        intent: 'Rough',
        toolName: name,
        featureTags: [],
        machiningTime: 30,
        cuttingLength: 1,
        pathLength: 2,
        empty: false,
      }
      vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) =>
        (input instanceof Request ? input.url : input.toString()).includes('/machining-time')
          ? new Response(
              JSON.stringify({
                totalMachiningTimeSeconds: 30,
                setups: [{ idx: 0, actions: [action] }],
              }),
            )
          : new Response(
              JSON.stringify({
                partId: 'engine-part',
                planId: 'plan-1',
                jobId: 'job-plan',
                kernelVersion: '0.35.0',
                material: 'Aluminum',
                stock: null,
                workholding: 'thinAir',
                level: 'toolpathed',
                issues: [],
                setupPlan: null,
                doneRegions: null,
                trimmedFeatures: null,
                setups: [
                  {
                    idx: 0,
                    direction: null,
                    machine: null,
                    toolCrib: [],
                    workholding: 'thinAir',
                    spoilboardHeight: null,
                    unmachined: [],
                    pinchPoints: [],
                    actions: [{ actionId: 'a1', toolKey: 'k9', tool: summary }],
                  },
                ],
                toolLibraries: [{ toolLibraryId: 'engine-1' }],
                tools: {
                  k9: {
                    key: 'k9',
                    source: { kind: 'fusion', toolLibraryId: 'engine-1', entry: 0 },
                    assembly,
                  },
                },
              }),
            ),
      )
      await reconcile('workspace-1', 'part-1', 'tp_key')
      const saved = mocks.save.mock.calls
        .map(([row]) => (row as { baseline?: Record<string, unknown> }).baseline)
        .find(Boolean)
      // Stored as JSON is, then read back as the browser reads it; `holds` is this file's
      // `withHolds` stand-in's marker, not a grouping, so each setup is its own hold.
      const { holds: _marker, ...stored } = JSON.parse(JSON.stringify(saved)) as Record<
        string,
        unknown
      >
      const baseline = stored as unknown as PartEstimateResponse
      const lines = toBaselineLines(baseline, DEFAULT_SETTINGS)
      const csv = toCsv(resolveEstimate(lines, EMPTY_ESTIMATE_STATE), 'mm')
      expect(csv).toContain('"T9 · 1/4"" 3FL Square Endmill"')
    })

    it('waits, landing nothing, while Toolpath can’t answer for the plan just now', async () => {
      mocks.readPlan.mockResolvedValue({ state: 'waiting', retryAfter: null })
      vi.spyOn(globalThis, 'fetch').mockImplementation(async () => times())
      await reconcile('workspace-1', 'part-1', 'tp_key')
      expect(moves()).toEqual([])
      expect(mocks.save).not.toHaveBeenCalled()
    })

    it('reads nothing again before the wait a 429 named', async () => {
      vi.useFakeTimers({ toFake: ['Date'] })
      try {
        const fetch = vi
          .spyOn(globalThis, 'fetch')
          .mockResolvedValueOnce(
            new Response(JSON.stringify({}), { status: 429, headers: { 'retry-after': '10' } }),
          )
          .mockImplementation(async () => times())
        await reconcile('workspace-1', 'part-1', 'tp_key')
        // Its key paused by the budget as well: let that go, so only the plan's own wait holds it.
        engineBudget.clear()
        vi.advanceTimersByTime(9_999)
        await reconcile('workspace-1', 'part-1', 'tp_key')
        expect(fetch).toHaveBeenCalledOnce()
        expect(moves()).toEqual([])
        vi.advanceTimersByTime(1)
        await reconcile('workspace-1', 'part-1', 'tp_key')
        expect(fetch).toHaveBeenCalledTimes(2)
        expect(moves()).toEqual([['job-plan', 'ready']])

        // A plan read slowed down waits its own wait too.
        forgetPlanReads()
        mocks.update.mockClear()
        fetch.mockClear()
        mocks.readPlan.mockClear()
        mocks.readPlan.mockResolvedValue({ state: 'waiting', retryAfter: 5 })
        await reconcile('workspace-1', 'part-1', 'tp_key')
        vi.advanceTimersByTime(4_999)
        await reconcile('workspace-1', 'part-1', 'tp_key')
        expect(mocks.readPlan).toHaveBeenCalledOnce()
        expect(fetch).toHaveBeenCalledOnce()
      } finally {
        vi.useRealTimers()
      }
    })

    it('reads a plan Toolpath keeps failing ever less often, then lands the times without it', async () => {
      vi.useFakeTimers({ toFake: ['Date'] })
      const warn = vi.spyOn(log, 'warn').mockImplementation(() => undefined)
      try {
        vi.spyOn(globalThis, 'fetch').mockImplementation(async () => times())
        // A 500 each time, naming no wait.
        mocks.readPlan.mockResolvedValue({ state: 'waiting', retryAfter: null })
        await reconcile('workspace-1', 'part-1', 'tp_key')
        expect(mocks.readPlan).toHaveBeenCalledTimes(1)
        // 5 s, then 10, 20, 40 and 60, the cap: not again before each.
        let reads = 1
        for (const wait of [5_000, 10_000, 20_000, 40_000, 60_000]) {
          vi.advanceTimersByTime(wait - 1)
          await reconcile('workspace-1', 'part-1', 'tp_key')
          expect(mocks.readPlan).toHaveBeenCalledTimes(reads)
          vi.advanceTimersByTime(1)
          await reconcile('workspace-1', 'part-1', 'tp_key')
          reads += 1
          expect(mocks.readPlan).toHaveBeenCalledTimes(reads)
        }
        // 135 s since the first unanswered read: past giving up, the last read landed the times.
        expect(PLAN_READ_BACK_OFF_MS).toBe(5_000)
        expect(PLAN_READ_GIVE_UP_MS).toBe(120_000)
        expect(moves()).toEqual([['job-plan', 'ready']])
        expect(mocks.save).toHaveBeenCalledWith(
          expect.objectContaining({
            baseline: expect.not.objectContaining({ tools: expect.anything() }),
          }),
        )
        expect(warn).toHaveBeenCalledWith(
          expect.stringContaining('unanswered'),
          expect.objectContaining({ planId: 'plan-1' }),
        )
      } finally {
        vi.useRealTimers()
      }
    })

    it('reads no plan again before a minute, whatever longer wait Toolpath named', async () => {
      vi.useFakeTimers({ toFake: ['Date'] })
      try {
        vi.spyOn(globalThis, 'fetch').mockImplementation(async () => times())
        mocks.readPlan.mockResolvedValue({ state: 'waiting', retryAfter: 600 })
        await reconcile('workspace-1', 'part-1', 'tp_key')
        vi.advanceTimersByTime(59_999)
        await reconcile('workspace-1', 'part-1', 'tp_key')
        expect(mocks.readPlan).toHaveBeenCalledOnce()
        vi.advanceTimersByTime(1)
        await reconcile('workspace-1', 'part-1', 'tp_key')
        expect(mocks.readPlan).toHaveBeenCalledTimes(2)
      } finally {
        vi.useRealTimers()
      }
    })

    it('gives up on the plan read though the looks come minutes apart', async () => {
      vi.useFakeTimers({ toFake: ['Date'] })
      vi.spyOn(log, 'warn').mockImplementation(() => undefined)
      try {
        vi.spyOn(globalThis, 'fetch').mockImplementation(async () => times())
        mocks.readPlan.mockResolvedValue({ state: 'waiting', retryAfter: null })
        await reconcile('workspace-1', 'part-1', 'tp_key')
        vi.advanceTimersByTime(3 * 60_000)
        await reconcile('workspace-1', 'part-1', 'tp_key')
        expect(mocks.readPlan).toHaveBeenCalledTimes(2)
        expect(moves()).toEqual([['job-plan', 'ready']])
      } finally {
        vi.useRealTimers()
      }
    })

    it('reads a job Toolpath no longer has no sooner than the wait a plan read was told', async () => {
      vi.useFakeTimers({ toFake: ['Date'] })
      vi.spyOn(log, 'warn').mockImplementation(() => undefined)
      try {
        const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => times())
        mocks.readPlan.mockResolvedValue({ state: 'waiting', retryAfter: 30 })
        await reconcile('workspace-1', 'part-1', 'tp_key')
        // Toolpath forgets the job meanwhile: the look still waits the 30 s.
        mocks.jobAnswer.mockResolvedValue({ status: 'gone', error: null })
        vi.advanceTimersByTime(29_999)
        await reconcile('workspace-1', 'part-1', 'tp_key')
        expect(fetch).toHaveBeenCalledOnce()
        expect(moves()).toEqual([])
        vi.advanceTimersByTime(1)
        await reconcile('workspace-1', 'part-1', 'tp_key')
        expect(fetch).toHaveBeenCalledTimes(2)
        expect(moves()).toEqual([['job-plan', 'ready']])
      } finally {
        vi.useRealTimers()
      }
    })

    it('lands the times of a job Toolpath no longer has without the plan it cannot read just now', async () => {
      const warn = vi.spyOn(log, 'warn').mockImplementation(() => undefined)
      mocks.jobAnswer.mockResolvedValue({ status: 'gone', error: null })
      mocks.readPlan.mockResolvedValue({ state: 'waiting', retryAfter: 30 })
      vi.spyOn(globalThis, 'fetch').mockImplementation(async () => times())

      await reconcile('workspace-1', 'part-1', 'tp_key')

      expect(moves()).toEqual([['job-plan', 'ready']])
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('gone'), {
        planId: expect.any(String),
      })
    })
  })

  it('lands a run’s holds ungrouped once the draft has moved on from what it was asked for', async () => {
    // Saved again while the run was timed: the draft's folders are of inputs the run was not.
    mocks.findWorkspacePart.mockResolvedValue({
      ...waiting('planning', 'job-plan'),
      runFingerprint: 'fp-run',
    })
    mocks.jobAnswer.mockResolvedValue({ status: 'succeeded', error: null })
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ totalMachiningTimeSeconds: 60, setups: [] })),
    )
    mocks.findOneBy.mockImplementation(async (entity: { name: string }) =>
      entity.name === 'PartPlanDraft'
        ? { partId: 'part-1', setups: [], doneRegions: [], doneKernelVersion: null }
        : { partId: 'part-1', baseline: { fingerprint: 'fp-older' } },
    )

    await reconcile('workspace-1', 'part-1', 'tp_key')

    expect(mocks.save).toHaveBeenCalledWith(
      expect.objectContaining({
        baseline: expect.objectContaining({ holds: 'ungrouped', fingerprint: 'fp-run' }),
      }),
    )
  })

  it('lands the times though the DFM check failed: unchecked, not stuck planning', async () => {
    mocks.checkDfm.mockResolvedValue(null)
    mocks.findWorkspacePart.mockResolvedValue(waiting('planning', 'job-plan'))
    mocks.jobAnswer.mockResolvedValue({ status: 'succeeded', error: null })
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ totalMachiningTimeSeconds: 60, setups: [] })),
    )
    mocks.findOneBy.mockImplementation(async (entity: { name: string }) =>
      entity.name === 'PartEstimate' ? { partId: 'part-1', baseline: null } : null,
    )

    await reconcile('workspace-1', 'part-1', 'tp_key')

    expect(moves()).toEqual([['job-plan', 'ready']])
    expect(mocks.save).toHaveBeenCalledWith(
      expect.objectContaining({
        baseline: expect.objectContaining({ totalMachiningTimeSeconds: 60 }),
        dfm: null,
      }),
    )
  })

  describe('D-31: times landing while the datasheets cannot be read', () => {
    const UNREAD = {
      dfm: { ...DFM, geometry: false, flags: [] },
      adjustments: { a1: ADJUSTMENT },
      unread: { reason: new Error('429') },
    }
    const land = async (stored: Record<string, unknown>) => {
      mocks.checkDfm.mockResolvedValue(UNREAD)
      mocks.findWorkspacePart.mockResolvedValue(waiting('planning', 'job-plan'))
      mocks.jobAnswer.mockResolvedValue({ status: 'succeeded', error: null })
      vi.spyOn(globalThis, 'fetch').mockResolvedValue(
        new Response(JSON.stringify({ totalMachiningTimeSeconds: 60, setups: [] })),
      )
      mocks.findOneBy.mockImplementation(async (entity: { name: string }) =>
        entity.name === 'PartEstimate' ? stored : null,
      )
      await reconcile('workspace-1', 'part-1', 'tp_key')
    }

    it('keeps a checked part’s previous flags, marked stale, and lands the times', async () => {
      // The rules are unchanged: only the marker makes the kept flags read stale.
      const previous = { ...DFM }
      await land({ partId: 'part-1', baseline: { old: true }, dfm: previous })

      expect(moves()).toEqual([['job-plan', 'ready']])
      expect(mocks.save).toHaveBeenCalledWith(
        expect.objectContaining({
          baseline: expect.objectContaining({
            totalMachiningTimeSeconds: 60,
            dfmAdjustments: { a1: ADJUSTMENT },
          }),
          dfm: { ...previous, timesChanged: true },
        }),
      )
    })

    it('stores the check without datasheets on a part never checked', async () => {
      await land({ partId: 'part-1', baseline: null, dfm: null })

      expect(mocks.save).toHaveBeenCalledWith(expect.objectContaining({ dfm: UNREAD.dfm }))
    })
  })

  it('copies Each Part rows on the first plan and keeps the saved rows on a replacement plan', async () => {
    const current = { ...waiting('planning', 'job-plan'), estimateProfileId: 'profile-1' }
    const defaultItem = { id: 'fee', scope: 'perPart', name: 'Deburring', amount: 5 }
    const stored = {
      partId: 'part-1',
      baseline: null as Record<string, unknown> | null,
      defaultLineItems: [],
    }
    const profile = {
      defaultLineItems: [defaultItem, { id: 'job', scope: 'quote', name: 'Report', amount: 100 }],
    }
    mocks.findWorkspacePart.mockResolvedValue(current)
    mocks.jobAnswer.mockResolvedValue({ status: 'succeeded', error: null })
    vi.spyOn(globalThis, 'fetch').mockImplementation(
      async () => new Response(JSON.stringify({ totalMachiningTimeSeconds: 60, setups: [] })),
    )
    mocks.findOneBy.mockImplementation(async (entity: { name: string }) => {
      if (entity.name === 'PartEstimate') {
        return stored
      }
      return entity.name === 'EstimateProfile' ? profile : null
    })

    await reconcile('workspace-1', 'part-1', 'tp_key')
    expect(mocks.save).toHaveBeenCalledWith(
      expect.objectContaining({ defaultLineItems: [defaultItem] }),
    )
    profile.defaultLineItems = [{ ...defaultItem, amount: 10 }]
    mocks.save.mockClear()
    await reconcile('workspace-1', 'part-1', 'tp_key')
    expect(mocks.save).toHaveBeenCalledWith(
      expect.objectContaining({ defaultLineItems: [defaultItem] }),
    )
  })

  describe('rule sets chosen while the times were checked', () => {
    beforeEach(() => {
      mocks.findWorkspacePart.mockResolvedValue(waiting('planning', 'job-plan'))
      mocks.jobAnswer.mockResolvedValue({ status: 'succeeded', error: null })
      vi.spyOn(globalThis, 'fetch').mockResolvedValue(
        new Response(JSON.stringify({ totalMachiningTimeSeconds: 60, setups: [] })),
      )
      mocks.findOneBy.mockImplementation(async (entity: { name: string }) =>
        entity.name === 'PartEstimate' ? { partId: 'part-1', baseline: null } : null,
      )
    })

    it('checks the landed times again, once committed, against the rules the part has now', async () => {
      mocks.findWorkspacePart.mockResolvedValue({
        ...waiting('planning', 'job-plan'),
        dfmRuleSetIds: ['a'],
      })
      // The part as read under the hold: an Apply chose other sets while the times were checked.
      mocks.currentPart.mockResolvedValue({
        ...waiting('planning', 'job-plan'),
        dfmRuleSetIds: ['a', 'b'],
      })

      await reconcile('workspace-1', 'part-1', 'tp_key')

      expect(mocks.recheckRules).toHaveBeenCalledExactlyOnceWith('workspace-1', 'tp_key', 'part-1')
      expect(mocks.save.mock.invocationCallOrder[0]).toBeLessThan(
        mocks.recheckRules.mock.invocationCallOrder[0]!,
      )
    })

    it('checks nothing again where the part kept its sets, in whatever order, though its rules were edited meanwhile', async () => {
      // A rule edit or other workspace defaults change no price: the flags only read as stale.
      mocks.findWorkspacePart.mockResolvedValue({
        ...waiting('planning', 'job-plan'),
        dfmRuleSetIds: ['a', 'b'],
      })
      mocks.currentPart.mockResolvedValue({
        ...waiting('planning', 'job-plan'),
        dfmRuleSetIds: ['b', 'a'],
      })

      await reconcile('workspace-1', 'part-1', 'tp_key')

      expect(mocks.save).toHaveBeenCalledOnce()
      expect(mocks.recheckRules).not.toHaveBeenCalled()
    })
  })

  it('lands no times on a revision revised or paid for while its part was planned', async () => {
    mocks.findWorkspacePart.mockResolvedValue(waiting('planning', 'job-plan'))
    mocks.jobAnswer.mockResolvedValue({ status: 'succeeded', error: null })
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ setups: [] })))
    mocks.holdRevision.mockResolvedValue('locked')

    await reconcile('workspace-1', 'part-1', 'tp_key')

    expect(moves()).toEqual([])
    expect(mocks.save).not.toHaveBeenCalled()
  })

  it('writes nothing when the part moved on while its job was read — sent again, say', async () => {
    mocks.findWorkspacePart.mockResolvedValue(waiting('planning', 'job-old'))
    mocks.jobAnswer.mockResolvedValue({ status: 'succeeded', error: null })
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ setups: [] })))
    mocks.update.mockResolvedValue({ affected: 0 })

    await reconcile('workspace-1', 'part-1', 'tp_key')

    expect(mocks.save).not.toHaveBeenCalled()
  })

  it('reads the times of a plan whose job Toolpath forgot, rather than stranding the part', async () => {
    mocks.findWorkspacePart.mockResolvedValue(waiting('planning', 'job-plan'))
    mocks.jobAnswer.mockResolvedValue({ status: 'gone', error: null })
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ setups: [] })))
    mocks.findOneBy.mockResolvedValue(null)
    await reconcile('workspace-1', 'part-1', 'tp_key')
    expect(moves()).toEqual([['job-plan', 'ready']])
  })

  it('fails a plan whose job and times Toolpath no longer has, so it can be tried again', async () => {
    mocks.findWorkspacePart.mockResolvedValue(waiting('planning', 'job-plan'))
    mocks.jobAnswer.mockResolvedValue({ status: 'gone', error: null })
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}', { status: 409 }))
    await reconcile('workspace-1', 'part-1', 'tp_key')
    expect(moves()).toEqual([['job-plan', 'plan_failed']])
  })

  it('fails a hold whose request never said how sending went, and only once it is old', async () => {
    const held = { ...waiting('planning', 'hold-1'), pipeline: 'sending' }
    mocks.findWorkspacePart.mockResolvedValue({ ...held, pipelineChangedAt: new Date() })
    await reconcile('workspace-1', 'part-1', 'tp_key')
    expect(mocks.update).not.toHaveBeenCalled()
    expect(mocks.jobAnswer).not.toHaveBeenCalled()

    mocks.findWorkspacePart.mockResolvedValue({ ...held, pipelineChangedAt: new Date(0) })
    await reconcile('workspace-1', 'part-1', 'tp_key')
    expect(moves()).toEqual([['hold-1', 'plan_failed']])
    // Counted, which tells this release's moves from those of the one before.
    const written = mocks.update.mock.calls as Array<[unknown, unknown, Record<string, unknown>]>
    const moved = written.map(([, , to]) => to).find((to) => 'pipeline' in to)!
    expect((moved.pipelineMoves as () => string)()).toBe('"pipelineMoves" + 1')
    // Left for somebody to send again: Toolpath may have taken the job after all.
    expect(mocks.queueToolpaths).not.toHaveBeenCalled()
  })

  it('fails a plan whose times it cannot read, and waits where Toolpath did not answer', async () => {
    mocks.findWorkspacePart.mockResolvedValue(waiting('planning', 'job-plan'))
    mocks.jobAnswer.mockResolvedValue({ status: 'succeeded', error: null })
    // No answer at all: Toolpath may well have them a moment later.
    const fetched = vi.spyOn(globalThis, 'fetch')
    fetched.mockRejectedValueOnce(new TypeError('fetch failed'))
    await reconcile('workspace-1', 'part-1', 'tp_key')
    expect(moves()).toEqual([])

    // An answer without its setups is one the SDK's reader refuses: over, and to be tried again.
    fetched.mockResolvedValueOnce(new Response(JSON.stringify({ totalMachiningTimeSeconds: 1 })))
    await reconcile('workspace-1', 'part-1', 'tp_key')
    expect(moves()).toEqual([['job-plan', 'plan_failed']])
    expect(mocks.update).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.objectContaining({
        pipelineError: 'Toolpath answered with machining times this app cannot read.',
      }),
    )
  })

  describe('the settle re-check', () => {
    const landed = {
      ...waiting('planning', 'job-plan'),
      revisionId: 'rev-1',
      pipeline: 'ready',
      pipelineJobId: null,
      pipelineError: null,
    }
    const current = fingerprintOf(landed)
    beforeEach(() => {
      mocks.queueToolpaths.mockResolvedValue({ planJobId: 'job-next', planId: 'plan-2' })
      vi.spyOn(globalThis, 'fetch').mockResolvedValue(
        new Response(JSON.stringify({ totalMachiningTimeSeconds: 60, setups: [] })),
      )
    })

    it('asks for the newest inputs’ run once the one that landed was not theirs', async () => {
      // Planned from older inputs; by the time the times land the inputs have moved on.
      mocks.findWorkspacePart
        .mockResolvedValueOnce({ ...waiting('planning', 'job-plan'), runFingerprint: 'fp-older' })
        .mockResolvedValue({ ...landed, runFingerprint: 'fp-older' })
      mocks.estimateFindOne.mockResolvedValue({ baseline: { fingerprint: 'fp-older' } })
      mocks.jobAnswer.mockResolvedValue({ status: 'succeeded', error: null })
      await reconcile('workspace-1', 'part-1', 'tp_key')
      await sendsSettled()
      expect(moves()).toContainEqual(['job-plan', 'ready'])
      expect(mocks.queueToolpaths).toHaveBeenCalledOnce()
      expect(mocks.update).toHaveBeenCalledWith(
        expect.anything(),
        { id: 'part-1' },
        { planId: 'plan-2', planJobId: 'job-next', runFingerprint: current },
      )
    })

    it('asks for the inputs applied during the first plan once it lands, its times stamped as its own', async () => {
      // The first plan, of the part as uploaded; another material applied while it ran.
      const uploaded = fingerprintOf({ ...landed, materialId: 'm-uploaded' })
      mocks.findWorkspacePart
        .mockResolvedValueOnce({ ...waiting('planning', 'job-plan'), runFingerprint: uploaded })
        .mockResolvedValue({ ...landed, runFingerprint: uploaded })
      mocks.jobAnswer.mockResolvedValue({ status: 'succeeded', error: null })
      await reconcile('workspace-1', 'part-1', 'tp_key')
      await sendsSettled()
      expect(moves()).toContainEqual(['job-plan', 'ready'])
      // Its times are of the inputs it was asked for, so they read as edited, not as the applied.
      expect(mocks.save).toHaveBeenCalledWith(
        expect.objectContaining({ baseline: expect.objectContaining({ fingerprint: uploaded }) }),
      )
      expect(mocks.queueToolpaths).toHaveBeenCalledOnce()
      expect(mocks.update).toHaveBeenCalledWith(
        expect.anything(),
        { id: 'part-1' },
        { planId: 'plan-2', planJobId: 'job-next', runFingerprint: current },
      )
    })

    it('sends nothing more when the run that landed was theirs', async () => {
      mocks.findWorkspacePart
        .mockResolvedValueOnce({ ...waiting('planning', 'job-plan'), runFingerprint: current })
        .mockResolvedValue({ ...landed, runFingerprint: current })
      mocks.jobAnswer.mockResolvedValue({ status: 'succeeded', error: null })
      await reconcile('workspace-1', 'part-1', 'tp_key')
      await sendsSettled()
      expect(moves()).toContainEqual(['job-plan', 'ready'])
      expect(mocks.queueToolpaths).not.toHaveBeenCalled()
    })

    it('asks again after a run that failed for older inputs, once — as a new plan', async () => {
      const failed = { ...landed, pipeline: 'plan_failed', runFingerprint: 'fp-older' }
      mocks.findWorkspacePart
        .mockResolvedValueOnce({ ...waiting('planning', 'job-plan'), runFingerprint: 'fp-older' })
        .mockResolvedValue(failed)
      mocks.jobAnswer.mockResolvedValue({ status: 'failed', error: 'refused' })
      await reconcile('workspace-1', 'part-1', 'tp_key')
      await sendsSettled()
      expect(moves()).toContainEqual(['job-plan', 'plan_failed'])
      // Never onto the plan that failed, from the inputs as they stand.
      expect(mocks.queueToolpaths).toHaveBeenCalledOnce()
      expect(mocks.update).toHaveBeenCalledWith(
        expect.anything(),
        { id: 'part-1' },
        { planId: 'plan-2', planJobId: 'job-next', runFingerprint: current },
      )
    })

    it('leaves a run that failed for the inputs as they stand for Try again', async () => {
      mocks.findWorkspacePart
        .mockResolvedValueOnce({ ...waiting('planning', 'job-plan'), runFingerprint: current })
        .mockResolvedValue({ ...landed, pipeline: 'plan_failed', runFingerprint: current })
      mocks.jobAnswer.mockResolvedValue({ status: 'failed', error: 'refused' })
      await reconcile('workspace-1', 'part-1', 'tp_key')
      await sendsSettled()
      expect(moves()).toContainEqual(['job-plan', 'plan_failed'])
      expect(mocks.queueToolpaths).not.toHaveBeenCalled()
    })

    it('keeps a baseline of the inputs as they stand, approved, over a stale run’s times — and asks nothing', async () => {
      // Priced at the inputs as they stand and approved; a run of other inputs was in flight when
      // they were persisted back, and lands late: what is there is already of them.
      const approved = { partId: 'part-1', baseline: { fingerprint: current } }
      mocks.findWorkspacePart
        .mockResolvedValueOnce({ ...waiting('planning', 'job-plan'), runFingerprint: 'fp-other' })
        .mockResolvedValue({ ...landed, runFingerprint: 'fp-other' })
      mocks.findOneBy.mockImplementation(async (entity: { name: string }) =>
        entity.name === 'PartEstimate' ? approved : null,
      )
      mocks.estimateFindOne.mockResolvedValue({ baseline: { fingerprint: current } })
      mocks.jobAnswer.mockResolvedValue({ status: 'succeeded', error: null })
      await reconcile('workspace-1', 'part-1', 'tp_key')
      await sendsSettled()
      // Released from the job, but nothing of the late run is kept: not its times, DFM or artifacts.
      expect(moves()).toContainEqual(['job-plan', 'ready'])
      expect(mocks.save).not.toHaveBeenCalled()
      expect(mocks.update).not.toHaveBeenCalledWith(
        expect.objectContaining({ name: 'Assembly' }),
        expect.anything(),
        expect.anything(),
      )
      expect(mocks.storePartArtifact).not.toHaveBeenCalled()
      expect(mocks.queueToolpaths).not.toHaveBeenCalled()
    })

    /** A stale run's times landing over a baseline of the inputs as they stand: this one. */
    const staleOver = (baseline: Record<string, unknown>) => {
      mocks.findWorkspacePart
        .mockResolvedValueOnce({ ...waiting('planning', 'job-plan'), runFingerprint: 'fp-other' })
        .mockResolvedValue({ ...landed, runFingerprint: 'fp-other' })
      mocks.findOneBy.mockImplementation(async (entity: { name: string }) =>
        entity.name === 'PartEstimate' ? { partId: 'part-1', baseline } : null,
      )
      mocks.estimateFindOne.mockResolvedValue({ baseline })
      mocks.jobAnswer.mockResolvedValue({ status: 'succeeded', error: null })
    }

    it('points the part back at the kept baseline’s plan over a stale run’s', async () => {
      // Planned the other inputs (`plan-1`), put back to these mid-run: the page reads their plan.
      staleOver({ fingerprint: current, artifactRun: { planId: 'plan-0', jobId: 'job-0' } })
      await reconcile('workspace-1', 'part-1', 'tp_key')
      await sendsSettled()
      expect(moves()).toContainEqual(['job-plan', 'ready'])
      expect(mocks.update).toHaveBeenCalledWith(
        expect.anything(),
        { id: 'part-1' },
        { planId: 'plan-0', planJobId: 'job-0' },
      )
      expect(mocks.queueToolpaths).not.toHaveBeenCalled()
    })

    it('points the part at no plan over a stale run, where the baseline was priced without one', async () => {
      // An estimate of these inputs but no plan of them: none is shown, and one is asked for.
      staleOver({
        fingerprint: current,
        withoutPlan: true,
        artifactRun: { planId: 'plan-0', jobId: 'job-0' },
      })
      await reconcile('workspace-1', 'part-1', 'tp_key')
      await sendsSettled()
      expect(mocks.update).toHaveBeenCalledWith(
        expect.anything(),
        { id: 'part-1' },
        { planId: null, planJobId: null },
      )
      expect(mocks.save).not.toHaveBeenCalled()
      expect(mocks.queueToolpaths).toHaveBeenCalledOnce()
    })

    /** The part's estimate as stored, its assembly in Quote and approved. */
    const approvedWith = (estimate: Record<string, unknown>) =>
      mocks.findOneBy.mockImplementation(async (entity: { name: string }) =>
        entity.name === 'PartEstimate'
          ? estimate
          : entity.name === 'Assembly'
            ? { id: 'assembly-1', stage: 'quote', completedAt: new Date() }
            : null,
      )
    /** The assembly's approval taken back: out of Quote, to Estimate. */
    const withdrawn: [unknown, unknown, unknown] = [
      expect.objectContaining({ name: 'Assembly' }),
      { id: 'assembly-1' },
      { stage: 'estimate', completedAt: null },
    ]

    it('lands over an approved baseline of other inputs, taking the assembly’s approval back', async () => {
      mocks.findWorkspacePart
        .mockResolvedValueOnce({ ...waiting('planning', 'job-plan'), runFingerprint: current })
        .mockResolvedValue({ ...landed, runFingerprint: current })
      approvedWith({ partId: 'part-1', baseline: { fingerprint: 'fp-older' } })
      mocks.jobAnswer.mockResolvedValue({ status: 'succeeded', error: null })
      await reconcile('workspace-1', 'part-1', 'tp_key')
      await sendsSettled()
      expect(moves()).toContainEqual(['job-plan', 'ready'])
      expect(mocks.save).toHaveBeenCalledWith(
        expect.objectContaining({ baseline: expect.objectContaining({ fingerprint: current }) }),
      )
      // Off the quote: what was approved was priced from a plan these times are not.
      expect(mocks.update).toHaveBeenCalledWith(...withdrawn)
      expect(mocks.unsendRevision).toHaveBeenCalledOnce()
      expect(mocks.queueToolpaths).not.toHaveBeenCalled()
    })

    it('lands a part counted 0 over an approved baseline of other inputs, taking nothing back', async () => {
      // Counted 0 while its run was out: no part of what was approved.
      mocks.findWorkspacePart
        .mockResolvedValueOnce({
          ...waiting('planning', 'job-plan'),
          runFingerprint: current,
          countOverride: 0,
        })
        .mockResolvedValue({ ...landed, runFingerprint: current, countOverride: 0 })
      approvedWith({ partId: 'part-1', baseline: { fingerprint: 'fp-older' } })
      mocks.jobAnswer.mockResolvedValue({ status: 'succeeded', error: null })
      await reconcile('workspace-1', 'part-1', 'tp_key')
      await sendsSettled()
      expect(moves()).toContainEqual(['job-plan', 'ready'])
      expect(mocks.save).toHaveBeenCalledWith(
        expect.objectContaining({ baseline: expect.objectContaining({ fingerprint: current }) }),
      )
      expect(mocks.update).not.toHaveBeenCalledWith(
        expect.objectContaining({ name: 'Assembly' }),
        expect.anything(),
        expect.anything(),
      )
      expect(mocks.unsendRevision).not.toHaveBeenCalled()
    })

    it('lands over an approved estimate priced without a plan, taking the approval back and unsending', async () => {
      // Priced without a plan, stamped with these very inputs, and approved: the run was asked for
      // them, but what was approved was priced from no plan at all.
      mocks.findWorkspacePart
        .mockResolvedValueOnce({
          ...waiting('planning', 'job-plan'),
          revisionId: 'rev-1',
          runFingerprint: current,
        })
        .mockResolvedValue({ ...landed, runFingerprint: current })
      approvedWith({ partId: 'part-1', baseline: { fingerprint: current, withoutPlan: true } })
      mocks.jobAnswer.mockResolvedValue({ status: 'succeeded', error: null })
      await reconcile('workspace-1', 'part-1', 'tp_key')
      await sendsSettled()
      expect(moves()).toContainEqual(['job-plan', 'ready'])
      expect(mocks.save).toHaveBeenCalledWith(
        expect.objectContaining({ baseline: expect.objectContaining({ fingerprint: current }) }),
      )
      expect((mocks.save.mock.calls[0]![0] as { baseline?: unknown }).baseline).not.toHaveProperty(
        'withoutPlan',
      )
      expect(mocks.update).toHaveBeenCalledWith(...withdrawn)
      expect(mocks.unsendRevision).toHaveBeenCalledWith(expect.anything(), 'rev-1')
      expect(mocks.queueToolpaths).not.toHaveBeenCalled()
    })

    it('lands a recalculation of the inputs it was approved on, keeping the approval', async () => {
      mocks.findWorkspacePart
        .mockResolvedValueOnce({ ...waiting('planning', 'job-plan'), runFingerprint: current })
        .mockResolvedValue({ ...landed, runFingerprint: current })
      approvedWith({ partId: 'part-1', baseline: { fingerprint: current } })
      mocks.jobAnswer.mockResolvedValue({ status: 'succeeded', error: null })
      await reconcile('workspace-1', 'part-1', 'tp_key')
      await sendsSettled()
      expect(moves()).toContainEqual(['job-plan', 'ready'])
      expect(mocks.save).toHaveBeenCalledWith(
        expect.objectContaining({ baseline: expect.objectContaining({ fingerprint: current }) }),
      )
      expect(mocks.update).not.toHaveBeenCalledWith(
        expect.objectContaining({ name: 'Assembly' }),
        expect.anything(),
        expect.anything(),
      )
      expect(mocks.unsendRevision).not.toHaveBeenCalled()
    })

    it('lands the features the plan trimmed, and its region space, with its times, keeping an approval of these inputs', async () => {
      // Approved from a baseline cached before trimmed features were: the same inputs, so the
      // times landing with them are no change.
      const trimmed = {
        featureTag: 'a1',
        featureType: 'wall',
        machiningDirection: { x: 0, y: 0, z: 1 },
        regionIdxs: [3],
        fromFeatureTag: 'a',
      }
      mocks.findWorkspacePart
        .mockResolvedValueOnce({ ...waiting('planning', 'job-plan'), runFingerprint: current })
        .mockResolvedValue({ ...landed, runFingerprint: current })
      approvedWith({ partId: 'part-1', baseline: { fingerprint: current } })
      mocks.readPlan.mockResolvedValue(
        planRead({
          jobId: 'job-plan',
          directions: new Map(),
          actionTools: new Map(),
          unmachined: new Map(),
          trimmedFeatures: [trimmed],
          preparationId: 'prep-1',
        }),
      )
      mocks.jobAnswer.mockResolvedValue({ status: 'succeeded', error: null })
      await reconcile('workspace-1', 'part-1', 'tp_key')
      await sendsSettled()
      expect(moves()).toContainEqual(['job-plan', 'ready'])
      expect(mocks.save).toHaveBeenCalledWith(
        expect.objectContaining({
          baseline: expect.objectContaining({
            fingerprint: current,
            trimmedFeatures: [trimmed],
            preparationId: 'prep-1',
          }),
        }),
      )
      expect(mocks.update).not.toHaveBeenCalledWith(
        expect.objectContaining({ name: 'Assembly' }),
        expect.anything(),
        expect.anything(),
      )
      expect(mocks.unsendRevision).not.toHaveBeenCalled()
      expect(mocks.queueToolpaths).not.toHaveBeenCalled()
    })

    it('takes a job from before runs were stamped as a run of the inputs as they stand, and asks nothing more', async () => {
      // In flight since before runs were stamped: nothing says what it was asked for.
      mocks.findWorkspacePart
        .mockResolvedValueOnce(waiting('planning', 'job-plan'))
        .mockResolvedValue({ ...landed, runFingerprint: null })
      // The settle re-check reads the estimate as it landed.
      mocks.estimateFindOne.mockImplementation(async () => mocks.save.mock.calls[0]?.[0] ?? null)
      mocks.jobAnswer.mockResolvedValue({ status: 'succeeded', error: null })
      await reconcile('workspace-1', 'part-1', 'tp_key')
      await sendsSettled()
      expect(moves()).toContainEqual(['job-plan', 'ready'])
      expect(mocks.save).toHaveBeenCalledWith(
        expect.objectContaining({ baseline: expect.objectContaining({ fingerprint: current }) }),
      )
      // Stamped as of these inputs, nothing is billed again for them.
      expect(mocks.queueToolpaths).not.toHaveBeenCalled()
    })
  })

  it('forgets a directions analysis once it ends, keeping the report it added to', async () => {
    const priced = { ...waiting('planning', 'x'), pipeline: 'ready', pipelineJobId: null }
    mocks.findWorkspacePart.mockResolvedValue({ ...priced, directionsJobId: 'job-directions' })
    mocks.jobAnswer.mockResolvedValue({ status: 'running', error: null })
    await reconcile('workspace-1', 'part-1', 'tp_key')
    expect(mocks.update).not.toHaveBeenCalled()
    expect(mocks.getPartReport).not.toHaveBeenCalled()

    // Failed or not, it ended: its report says what it added, and the stored copy — what the next
    // request is checked against — is brought up to it.
    mocks.jobAnswer.mockResolvedValue({ status: 'failed', error: 'geometry' })
    mocks.getPartReport.mockResolvedValue({ candidateDirections: [] })
    await reconcile('workspace-1', 'part-1', 'tp_key')
    expect(mocks.getPartReport).toHaveBeenCalledWith('tp_key', 'engine-1')
    expect(mocks.storePartArtifact).toHaveBeenCalledWith(
      'workspace-1',
      'part-1',
      'report',
      expect.anything(),
      'application/json',
    )
    // Compared on the job, so a newer request made meanwhile is left waiting.
    expect(mocks.update).toHaveBeenCalledExactlyOnceWith(
      expect.anything(),
      { id: 'part-1', directionsJobId: 'job-directions' },
      { directionsJobId: null, directionsAsked: null, directionsVersion: expect.any(Function) },
    )
    expect(moves()).toEqual([])
  })

  it('settles a directions analysis Toolpath no longer has, even without its report', async () => {
    const priced = { ...waiting('planning', 'x'), pipeline: 'ready', pipelineJobId: null }
    mocks.findWorkspacePart.mockResolvedValue({ ...priced, directionsJobId: 'job-directions' })
    mocks.jobAnswer.mockResolvedValue({ status: 'gone', error: null })
    mocks.getPartReport.mockRejectedValue(new Error('Toolpath is down'))
    vi.spyOn(log, 'error').mockImplementation(() => undefined)
    await reconcile('workspace-1', 'part-1', 'tp_key')
    expect(mocks.storePartArtifact).not.toHaveBeenCalled()
    // The version moves regardless: the page reads the report afresh.
    expect(mocks.update).toHaveBeenCalledExactlyOnceWith(
      expect.anything(),
      { id: 'part-1', directionsJobId: 'job-directions' },
      { directionsJobId: null, directionsAsked: null, directionsVersion: expect.any(Function) },
    )
  })

  it('checks times landing as a directions analysis ends against the report it added to', async () => {
    const before = { ...waiting('planning', 'job-plan'), directionsJobId: 'job-directions' }
    // Both jobs ended on one ask. The part is read again once the analysis is forgotten, so the
    // times are checked at the version the database moved to, not the one read before.
    mocks.findWorkspacePart
      .mockResolvedValueOnce({ ...before, directionsVersion: 0 })
      .mockResolvedValue({ ...before, directionsJobId: null, directionsVersion: 1 })
    mocks.jobAnswer.mockResolvedValue({ status: 'succeeded', error: null })
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ setups: [] })))
    await reconcile('workspace-1', 'part-1', 'tp_key')
    expect(mocks.checkDfm).toHaveBeenCalledWith(
      'workspace-1',
      'tp_key',
      expect.objectContaining({ directionsVersion: 1 }),
      expect.anything(),
    )
    expect(moves()).toContainEqual(['job-plan', 'ready'])
  })
})

describe('following the jobs a pass reads', () => {
  it('follows a read’s jobs for that pass alone, and lets go of them once it is done', async () => {
    mocks.findWorkspacePart.mockResolvedValue({
      ...waiting('planning', 'job-plan'),
      directionsJobId: 'job-directions',
    })
    mocks.jobAnswer.mockResolvedValue({ status: 'running', error: null })
    await reconcile('workspace-1', 'part-1', 'tp_key')
    const followers = new Set(mocks.followJob.mock.calls.map(([follower]) => follower))
    expect(followers.size).toBe(1)
    expect(mocks.followJob.mock.calls.map(([, , jobId]) => jobId)).toEqual([
      'job-directions',
      'job-plan',
    ])
    expect(mocks.releaseJobs).toHaveBeenCalledWith([...followers][0])
  })

  it('lets go of a read’s jobs when the pass throws, too', async () => {
    // An analysis that finished, moved on to its plan by a write that fails.
    mocks.findWorkspacePart.mockResolvedValue(waiting('analyzing', 'job-analysis'))
    mocks.jobAnswer.mockResolvedValue({ status: 'succeeded', error: null })
    mocks.update.mockRejectedValue(new Error('db'))
    await expect(reconcile('workspace-1', 'part-1', 'tp_key')).rejects.toThrow('db')
    expect(mocks.releaseJobs).toHaveBeenCalledOnce()
  })

  it('follows a quote stream’s jobs under its name, told of their news, and leaves them to it', async () => {
    mocks.findWorkspacePart.mockResolvedValue(waiting('planning', 'job-plan'))
    mocks.jobAnswer.mockResolvedValue({ status: 'running', error: null })
    const onNews = vi.fn()
    const { signal } = new AbortController()
    await reconcile('workspace-1', 'part-1', 'tp_key', { follower: 'stream:1', onNews, signal })
    expect(mocks.followJob).toHaveBeenCalledWith('stream:1', 'tp_key', 'job-plan', onNews, signal)
    expect(mocks.releaseJobs).not.toHaveBeenCalled()
  })

  it('follows nothing for a hold being sent: it has no job yet', async () => {
    mocks.findWorkspacePart.mockResolvedValue({
      ...waiting('planning', 'hold-1'),
      pipeline: 'sending',
      pipelineChangedAt: new Date(),
    })
    await reconcile('workspace-1', 'part-1', 'tp_key')
    expect(mocks.followJob).not.toHaveBeenCalled()
  })
})

describe('a part pinning a version of an uploaded library', () => {
  const crib = (version: string) => [
    { kind: 'explicit' as const, id: version },
    { kind: 'implicit' as const, id: 'lib-1' },
  ]
  const pinned: StatePart = {
    id: 'part-1',
    pipeline: 'ready',
    pipelineError: null,
    assemblyId: 'assembly-1',
    runFingerprint: null,
    engineFileId: null,
    enginePartId: null,
    analysisJobId: null,
    plannedJobId: null,
    pipelineJobId: null,
    machiningStock: null,
    materialId: 'steel',
    machineProfileId: null,
    toolCrib: crib('ver-1'),
  }
  const priced = partFingerprint(pinned, null)
  const part = { ...pinned, runFingerprint: priced }

  /** A library table touched by a reader: what no reader may do. */
  const isLibraryTable = (entity: unknown) =>
    /^ExplicitToolLibrary/.test((entity as { name?: string } | undefined)?.name ?? '')
  const untouched = (entity: unknown) => {
    if (isLibraryTable(entity)) {
      throw new Error('A part reader read the tool library tables')
    }
  }
  /** The transaction the readers are given, its assembly in Review Plan; it holds no library rows. */
  const manager = () => {
    const query = {
      select: () => query,
      addSelect: () => query,
      where: () => query,
      getRawMany: async () => [
        { partId: 'part-1', timed: true, fingerprint: priced, withoutPlan: false },
      ],
    }
    return {
      createQueryBuilder: (entity: unknown) => {
        untouched(entity)
        return query
      },
      find: async (entity: { name: string }) => {
        untouched(entity)
        return entity.name === 'Assembly'
          ? [{ id: 'assembly-1', stage: 'review', completedAt: null }]
          : []
      },
      findOne: async (entity: unknown) => {
        untouched(entity)
        return null
      },
      findOneBy: async (entity: unknown) => {
        untouched(entity)
        return null
      },
      getRepository: (entity: unknown) => {
        untouched(entity)
        throw new Error('no repository is read')
      },
    }
  }
  /** The text of a part's inputs stating nothing, as the server plans them. */
  const textOf = (of: typeof part) => fingerprintText(planInputsOf(of, plannedDraft(null, of)))
  /** Everything a reader says of the part. */
  const read = async () => ({
    text: textOf(part),
    standing: standingsFrom(
      [part],
      new Map([['part-1', { baseline: { fingerprint: priced, withoutPlan: false } }]]),
      new Map(),
      new Map([['assembly-1', { stage: 'review', approved: false }]]),
      [],
    ).get('part-1'),
    state: await partStateFor(part, manager() as never),
  })

  it('reads the same once a later version exists and once the library is deleted, reading no library', async () => {
    // As v1 alone stands, priced from it.
    const asPriced = await read()
    expect(asPriced.state).toMatchObject({ kind: 'priced', edited: false })
    expect(asPriced.standing).toMatchObject({ state: { kind: 'priced', edited: false } })
    // v2 uploaded, then the library deleted: rows of tables no reader reads, so each reads the same.
    expect(await read()).toEqual(asPriced)
    expect(await read()).toEqual(asPriced)
  })

  it('reads a crib updated to the later version as a change, needing a new plan', async () => {
    const updated = { ...part, toolCrib: crib('ver-2') }
    expect(textOf(updated)).not.toBe(textOf(part))
    expect(await partStateFor(updated, manager() as never)).toMatchObject({
      kind: 'priced',
      edited: true,
    })
  })
})

describe('where a part stands', () => {
  const part: StatePart = {
    id: 'part-1',
    pipeline: 'ready',
    pipelineError: null,
    assemblyId: 'assembly-1',
    runFingerprint: null,
    engineFileId: null,
    enginePartId: null,
    analysisJobId: null,
    plannedJobId: null,
    pipelineJobId: null,
    machiningStock: null,
    materialId: 'steel',
    machineProfileId: null,
    toolCrib: [{ kind: 'implicit', id: 'lib-1' }],
  }
  const current = partFingerprint(part, null)
  const timed = (fingerprint: string | null, withoutPlan = false) =>
    new Map([['part-1', { baseline: { fingerprint, withoutPlan } }]])
  /** The part's standing, its assembly in `stage` (Plan Part unless said), unapproved. */
  const standing = (
    { stage = 'setup', ...of }: Partial<StatePart> & { stage?: PartStage },
    estimates: ReturnType<typeof timed> = new Map(),
    drafts = new Map(),
  ) =>
    standingsFrom(
      [{ ...part, ...of }],
      estimates,
      drafts,
      new Map([['assembly-1', { stage, approved: false }]]),
      [],
    ).get('part-1')

  it('reads a row whose stored stage is none of the four as Plan Part, through the column', () => {
    // The entity's column reads the stored value once, for every reader of the row.
    expect(
      standing({ stage: PART_STAGE_COLUMN.from(''), runFingerprint: current }, timed(current)),
    ).toEqual({
      stage: 'setup',
      state: { kind: 'priced', review: 'new', edited: false },
      plan: 'available',
      estimate: 'available',
    })
  })

  it('reads edited from the fingerprint: times of the inputs as they stand, or of older ones', () => {
    expect(standing({ runFingerprint: current }, timed(current))).toEqual({
      stage: 'setup',
      state: { kind: 'priced', review: 'new', edited: false },
      plan: 'available',
      estimate: 'available',
    })
    expect(standing({ runFingerprint: 'fp-older' }, timed('fp-older'))).toEqual({
      stage: 'setup',
      state: { kind: 'priced', review: 'new', edited: true },
      plan: 'not-requested',
      estimate: 'not-requested',
    })
  })

  it('reads a part waiting for its stock body’s size as not approved, until the size lands', () => {
    const cut = { ...part, machiningStock: { mode: 'body' as const, bodyIndex: 6, shapeIndex: 2 } }
    const fingerprint = partFingerprint(cut, null)
    /** The washer, the assembly's part of shape 2, measured as given or not yet. */
    const washer = (size: string | null) => ({
      assemblyId: 'assembly-1',
      shapeIndex: 2,
      name: 'Washer',
      length: size,
      width: size,
      height: size,
    })
    const stateWith = (shapes: Parameters<typeof standingsFrom>[4]) =>
      standingsFrom(
        [{ ...cut, runFingerprint: fingerprint }],
        timed(fingerprint),
        new Map(),
        new Map([['assembly-1', { stage: 'quote', approved: true }]]),
        shapes,
      ).get('part-1')?.state
    /** The quote's status with the part's assembly alone on it. */
    const status = (state: PartState | undefined) =>
      quoteStatus({
        sentAt: null,
        outcome: null,
        ...quotedAssemblyCounts([{ noQuote: false, parts: [{ state: state!, count: 1 }] }]),
      })
    // Approved, it would read ready to send while approval and send are refused for want of the size.
    expect(stateWith([washer(null)])).toEqual({
      kind: 'priced',
      review: 'confirmed',
      edited: false,
    })
    expect(stateWith([])).toEqual({ kind: 'priced', review: 'confirmed', edited: false })
    expect(status(stateWith([washer(null)]))).toBe('new')
    expect(stateWith([washer('10')])).toEqual({ kind: 'priced', review: 'approved', edited: false })
    expect(status(stateWith([washer('10')]))).toBe('estimated')
  })

  it('counts a draft among the inputs: one that states something is a change to them', () => {
    const up = { x: 0, y: 0, z: 1 }
    const draft = {
      setups: [{ id: 's-1', name: 'Top', direction: up, features: ['1f'], groups: [] }],
      doneRegions: [],
      doneKernelVersion: null,
      kernelVersion: '0.18.0',
    }
    const drafts = new Map([['part-1', plannedDraft(draft as never, part)]])
    expect(standing({}, timed(current), drafts)?.state).toMatchObject({ edited: true })
    expect(standing({}, timed(partFingerprint(part, draft)), drafts)?.state).toMatchObject({
      edited: false,
    })
  })

  it('reads the stage as stored, with what it needs pending or failed beside it', () => {
    expect(
      standing(
        { stage: 'estimate', pipeline: 'planning', runFingerprint: current },
        timed('fp-older'),
      ),
    ).toEqual({
      stage: 'estimate',
      state: { kind: 'updating' },
      plan: 'pending',
      estimate: 'pending',
    })
    expect(
      standing(
        {
          stage: 'estimate',
          pipeline: 'plan_failed',
          pipelineError: 'no',
          runFingerprint: current,
        },
        timed('fp-older'),
      ),
    ).toMatchObject({ state: { kind: 'update_failed', error: 'no' }, plan: 'failed' })
    expect(standing({ stage: 'quote', runFingerprint: current }, timed(current))?.state).toEqual({
      kind: 'priced',
      review: 'confirmed',
      edited: false,
    })
  })

  it('reads a failed run as the part’s state only while it is the run of the inputs as they stand', () => {
    const failed = { pipeline: 'plan_failed' as const, pipelineError: 'outside the stock' }
    // Moved back to inputs it has times of: priced, not failed — and nothing to try again.
    const back = standing({ ...failed, runFingerprint: 'fp-failed' }, timed(current))
    expect(back).toEqual({
      stage: 'setup',
      state: { kind: 'priced', review: 'new', edited: false },
      plan: 'available',
      estimate: 'available',
    })
    expect(canRetry(back!.state)).toBe(false)
    // Failed for the inputs as they stand: failed.
    expect(standing({ ...failed, runFingerprint: current }, timed(current))).toMatchObject({
      state: { kind: 'update_failed', error: 'outside the stock' },
    })
    // Moved on to inputs with no plan of them: edited times, the plan not asked for — not failed.
    expect(standing({ ...failed, runFingerprint: 'fp-failed' }, timed('fp-older'))).toEqual({
      stage: 'setup',
      state: { kind: 'priced', review: 'new', edited: true },
      plan: 'not-requested',
      estimate: 'not-requested',
    })
  })

  it('reads the plan available once the run for these inputs has planned its setups, the times pending', () => {
    const planning = { pipeline: 'planning' as const, runFingerprint: current, pipelineJobId: 'j1' }
    expect(standing({ ...planning, plannedJobId: 'j1' }, timed('fp-older'))).toMatchObject({
      state: { kind: 'updating' },
      plan: 'available',
      estimate: 'pending',
    })
    // Planned under an earlier job, or not yet: still pending.
    expect(standing({ ...planning, plannedJobId: 'j0' }, timed('fp-older'))).toMatchObject({
      plan: 'pending',
      estimate: 'pending',
    })
    expect(standing(planning, timed('fp-older'))).toMatchObject({ plan: 'pending' })
  })

  it('has planned nothing on a row read without its job columns', () => {
    // A partial select: undefined is not a job, so it is not a planned one either.
    const partial = {
      pipeline: 'planning',
      runFingerprint: current,
      plannedJobId: undefined,
      pipelineJobId: undefined,
    } as unknown as Partial<StatePart>
    expect(standing(partial, timed('fp-older'))).toMatchObject({ plan: 'pending' })
  })

  it('reads a part priced without its plan as estimated, its plan still to ask for', () => {
    expect(standing({ runFingerprint: 'fp-older' }, timed(current, true))).toMatchObject({
      state: { kind: 'priced', review: 'new', edited: false },
      plan: 'not-requested',
      estimate: 'available',
    })
  })
})

describe('starting a plan', () => {
  const ready = {
    ...waiting('planning', 'x'),
    revisionId: 'rev-1',
    pipeline: 'ready',
    pipelineJobId: null,
    pipelineError: null,
  }
  const up = { x: 0, y: 0, z: 1 }
  /** The part's draft, as the send reads it under the hold. */
  const drafted = (draft: object | null) =>
    mocks.findOneBy.mockImplementation(async (entity: { name: string }) =>
      entity.name === 'PartPlanDraft' ? draft : null,
    )

  it('holds the part before billing anything, so a second request at once sends nothing', async () => {
    // The part moved on between being read and being held: another request holds it.
    mocks.update.mockResolvedValueOnce({ affected: 0 })
    expect(await startPlan('workspace-1', ready as never, 'tp_key')).toBe('busy')
    expect(mocks.queueToolpaths).not.toHaveBeenCalled()
  })

  it('sends nothing for a revision closed before it was held', async () => {
    mocks.holdRevision.mockResolvedValue('locked')
    expect(await startPlan('workspace-1', ready as never, 'tp_key')).toBe('locked')
    expect(mocks.queueToolpaths).not.toHaveBeenCalled()
  })

  it('holds, sends, then waits on the job — its times left as they are', async () => {
    mocks.queueToolpaths.mockResolvedValue({ planJobId: 'job-2', planId: 'plan-1' })
    expect(await startPlan('workspace-1', ready as never, 'tp_key')).toEqual({ jobId: 'job-2' })
    const [held, started] = moves()
    expect(held).toEqual([expect.anything(), 'sending'])
    expect(started).toEqual([expect.any(String), 'planning'])
    expect(mocks.save).not.toHaveBeenCalled()
  })

  it('sends a new plan, recording what it was asked for', async () => {
    mocks.queueToolpaths.mockResolvedValue({ planJobId: 'job-8', planId: 'plan-2' })
    await startPlan('workspace-1', ready as never, 'tp_key')
    expect(mocks.queueToolpaths).toHaveBeenCalledWith(
      'tp_key',
      'engine-1',
      expect.anything(),
      expect.any(String),
    )
    // The part is planned from the new plan once its times land; nothing of the old one is touched.
    expect(mocks.update).toHaveBeenCalledWith(
      expect.anything(),
      { id: 'part-1' },
      { planId: 'plan-2', planJobId: 'job-8', runFingerprint: fingerprintOf(ready) },
    )
  })

  it('fingerprints the inputs as they are read under the hold, not as the request read them', async () => {
    const current = { ...ready, materialId: 'steel' }
    mocks.currentPart.mockResolvedValue(current)
    mocks.queueToolpaths.mockResolvedValue({ planJobId: 'job-8', planId: 'plan-2' })
    await startPlan('workspace-1', ready as never, 'tp_key')
    expect(mocks.update).toHaveBeenCalledWith(
      expect.anything(),
      { id: 'part-1' },
      expect.objectContaining({ runFingerprint: fingerprintOf(current) }),
    )
    expect(mocks.holdRevision.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.currentPart.mock.invocationCallOrder[0]!,
    )
  })

  it('records the hold as a run of the inputs read under it: pending for them while the request is on its way', async () => {
    mocks.queueToolpaths.mockResolvedValue({ planJobId: 'job-2', planId: 'plan-1' })
    await startPlan('workspace-1', ready as never, 'tp_key')
    const held = mocks.update.mock.calls.find(
      ([, , to]) => (to as { pipeline: string }).pipeline === 'sending',
    )?.[2] as Record<string, unknown>
    expect(held).toMatchObject({ runFingerprint: fingerprintOf(ready) })
    expect(
      standingsFrom(
        [{ ...ready, ...held } as unknown as StatePart],
        new Map(),
        new Map(),
        new Map(),
        [],
      ).get('part-1'),
    ).toMatchObject({ state: { kind: 'planning' }, plan: 'pending', estimate: 'pending' })
  })

  it('puts the part back as read under the hold, its last run with it, when the send gets no answer', async () => {
    // Read ready by the caller; refused by another tab before this one held it.
    mocks.currentPart.mockResolvedValue({
      ...ready,
      pipeline: 'plan_failed',
      pipelineError: 'Refused',
      runFingerprint: 'fp-older',
    })
    mocks.queueToolpaths.mockRejectedValue(new Error('Toolpath is down'))
    await expect(startPlan('workspace-1', ready as never, 'tp_key')).rejects.toThrow(
      'Toolpath is down',
    )
    expect(moves().map(([, to]) => to)).toEqual(['sending', 'plan_failed'])
    // Not a failed run of the inputs just read, nor the caller's stale ready: the refusal recorded.
    expect(mocks.update).toHaveBeenLastCalledWith(
      expect.anything(),
      { id: 'part-1', pipelineJobId: expect.any(String) },
      expect.objectContaining({ pipelineError: 'Refused', runFingerprint: 'fp-older' }),
    )
  })

  describe('with uploaded tool libraries in its crib', () => {
    const shop = {
      id: 'ver-1',
      libraryId: 'lib-1',
      deleted: false,
      name: 'Shop tools',
      number: 2,
      filename: 'shop.json',
      s3Key: 'k',
    }
    const harvey = { ...shop, id: 'ver-2', libraryId: 'lib-2', name: 'Harvey', deleted: true }
    const withLibraries = {
      ...ready,
      toolCrib: [
        { kind: 'explicit', id: 'ver-1' },
        { kind: 'explicit', id: 'ver-2' },
        { kind: 'implicit', id: 'lib-a' },
      ],
    }
    /** The crib's copies at Toolpath as resolved: `engine-a-…` first, `engine-b-…` once made again. */
    const fusion = (round: string) => ({
      named: ['ver-1', 'ver-2'],
      versions: [shop, harvey],
      sent: [`engine-${round}-1`, `engine-${round}-2`],
    })
    const refusedFor = (code: string, message = `Tool library engine-b-1 was refused.`) => ({
      planJobId: null,
      planId: null,
      status: code === 'tool_library_expired' ? 410 : 409,
      message,
      code,
    })
    /** Resolved once before the hold; the same under it; afresh once the copies are superseded. */
    const resolving = () => {
      const rounds = [fusion('a'), fusion('b')]
      mocks.cribFusion.mockImplementation(
        async (_o, _k, _crib, before) => before?.[0] ?? rounds.shift(),
      )
    }
    const holdOrder = () =>
      mocks.update.mock.invocationCallOrder[
        mocks.update.mock.calls.findIndex(
          ([, , to]) => (to as { pipeline?: string }).pipeline === 'sending',
        )
      ]!
    beforeEach(() => {
      mocks.currentPart.mockResolvedValue(withLibraries)
      resolving()
    })

    it('puts them at Toolpath before the hold, and sends their copies, a deleted library’s too', async () => {
      mocks.queueToolpaths.mockResolvedValue({ planJobId: 'job-2', planId: 'plan-2' })
      expect(await startPlan('workspace-1', withLibraries as never, 'tp_key')).toEqual({
        jobId: 'job-2',
      })
      expect(mocks.cribFusion.mock.calls[0]).toEqual([
        'workspace-1',
        'tp_key',
        withLibraries.toolCrib,
        [],
      ])
      expect(mocks.cribFusion.mock.invocationCallOrder[0]).toBeLessThan(holdOrder())
      // Under the hold, the crib read there resolves to what was resolved before it.
      expect(mocks.cribFusion).toHaveBeenLastCalledWith(
        'workspace-1',
        'tp_key',
        withLibraries.toolCrib,
        [fusion('a')],
      )
      expect(mocks.planOptionsFor).toHaveBeenCalledWith('workspace-1', asJob(withLibraries), [
        'engine-a-1',
        'engine-a-2',
      ])
      expect(mocks.supersede).not.toHaveBeenCalled()
      // Nothing of it is the fingerprint's: the run is of the inputs as they are.
      expect(mocks.update).toHaveBeenCalledWith(
        expect.anything(),
        { id: 'part-1' },
        { planId: 'plan-2', planJobId: 'job-2', runFingerprint: fingerprintOf(withLibraries) },
      )
    })

    it.each([
      'tool_library_expired',
      'tool_library_not_found',
      'tool_library_not_uploaded',
      'tool_library_source_changed',
    ])('makes the copies again on %s, sending once more under the same key', async (code) => {
      mocks.queueToolpaths
        .mockResolvedValueOnce(refusedFor(code))
        .mockResolvedValueOnce({ planJobId: 'job-2', planId: 'plan-2' })
      expect(await startPlan('workspace-1', withLibraries as never, 'tp_key')).toEqual({
        jobId: 'job-2',
      })
      expect(mocks.supersede).toHaveBeenCalledExactlyOnceWith(
        'workspace-1',
        ['ver-1', 'ver-2'],
        ['engine-a-1', 'engine-a-2'],
      )
      expect(mocks.planOptionsFor).toHaveBeenCalledWith('workspace-1', asJob(withLibraries), [
        'engine-b-1',
        'engine-b-2',
      ])
      expect(mocks.queueToolpaths).toHaveBeenCalledTimes(2)
      const [, , , first] = mocks.queueToolpaths.mock.calls[0]!
      const [, , , second] = mocks.queueToolpaths.mock.calls[1]!
      expect(second).toBe(first)
      expect(moves().map(([, to]) => to)).toEqual(['sending', 'planning'])
      expect(mocks.update).toHaveBeenCalledWith(
        expect.anything(),
        { id: 'part-1' },
        expect.objectContaining({ runFingerprint: fingerprintOf(withLibraries) }),
      )
    })

    it('records a second refusal as a failed run, naming the library, and sends no third', async () => {
      mocks.queueToolpaths.mockResolvedValue(refusedFor('tool_library_expired'))
      expect(await startPlan('workspace-1', withLibraries as never, 'tp_key')).toMatchObject({
        status: 410,
        message: 'The tool library “Shop tools” could not be sent to Toolpath. Try again.',
      })
      expect(mocks.queueToolpaths).toHaveBeenCalledTimes(2)
      expect(mocks.supersede).toHaveBeenCalledOnce()
      // Failed, not held: nothing is left waiting on the send.
      expect(moves().map(([, to]) => to)).toEqual(['sending', 'plan_failed'])
      expect(mocks.update).toHaveBeenLastCalledWith(
        expect.anything(),
        { id: 'part-1', pipelineJobId: expect.any(String) },
        expect.objectContaining({
          pipeline: 'plan_failed',
          pipelineJobId: null,
          pipelineError: 'The tool library “Shop tools” could not be sent to Toolpath. Try again.',
          runFingerprint: fingerprintOf(withLibraries),
        }),
      )
    })

    it('records a library whose file is gone as a failed run, sending nothing', async () => {
      const message =
        'The tool library “Shop tools” (v2) has no file in this app’s storage. Upload a new version and update it in the tool crib.'
      mocks.cribFusion.mockResolvedValue({
        ...fusion('a'),
        sent: { unsent: 'file_missing', versionId: 'ver-1', message },
      })
      expect(await startPlan('workspace-1', withLibraries as never, 'tp_key')).toMatchObject({
        status: 409,
        message,
      })
      expect(mocks.queueToolpaths).not.toHaveBeenCalled()
      expect(moves().map(([, to]) => to)).toEqual(['sending', 'plan_failed'])
      expect(mocks.update).toHaveBeenLastCalledWith(
        expect.anything(),
        expect.anything(),
        expect.objectContaining({ pipelineError: message }),
      )
    })

    it('records a library too large as a failed run, sending it no second time', async () => {
      mocks.queueToolpaths.mockResolvedValue({
        ...refusedFor('tool_library_too_large', 'Tool library engine-a-2 is over 64 MB.'),
        status: 413,
      })
      expect(await startPlan('workspace-1', withLibraries as never, 'tp_key')).toMatchObject({
        status: 413,
        message:
          'The tool library “Harvey” (v2) is larger than Toolpath plans with. Upload a smaller version and update it in the tool crib.',
      })
      expect(mocks.queueToolpaths).toHaveBeenCalledOnce()
      expect(mocks.supersede).not.toHaveBeenCalled()
      expect(moves().map(([, to]) => to)).toEqual(['sending', 'plan_failed'])
    })

    it('makes the copies again for the plan sent with a model read again, under its key', async () => {
      mocks.requeueAnalysis.mockResolvedValue({ jobId: 'job-analysis-2' })
      mocks.queueToolpaths
        .mockResolvedValueOnce(refusedFor('tool_library_not_uploaded'))
        .mockResolvedValueOnce({ planJobId: 'job-plan-2', planId: 'plan-2' })
      const unread = { ...withLibraries, pipeline: 'analysis_failed' }
      expect(await requestRun('workspace-1', 'tp_key', unread as never)).toEqual({
        jobId: 'job-analysis-2',
      })
      expect(mocks.cribFusion.mock.invocationCallOrder[0]).toBeLessThan(holdOrder())
      expect(mocks.supersede).toHaveBeenCalledOnce()
      expect(mocks.queueToolpaths.mock.calls.map(([, , , key]) => key)).toEqual([
        planKeyOf('job-analysis-2'),
        planKeyOf('job-analysis-2'),
      ])
      expect(mocks.update).toHaveBeenCalledWith(
        expect.anything(),
        { id: 'part-1' },
        expect.objectContaining({ planJobId: 'job-plan-2', analysisJobId: 'job-analysis-2' }),
      )
    })

    it('sends a crib with none as before, resolving nothing', async () => {
      mocks.cribFusion.mockResolvedValue(NO_FUSION)
      mocks.currentPart.mockResolvedValue(ready)
      mocks.queueToolpaths.mockResolvedValue({ planJobId: 'job-2', planId: 'plan-2' })
      await startPlan('workspace-1', ready as never, 'tp_key')
      expect(mocks.planOptionsFor).toHaveBeenCalledWith('workspace-1', asJob(ready), [])
      expect(mocks.queueToolpaths).toHaveBeenCalledExactlyOnceWith(
        'tp_key',
        'engine-1',
        { materialId: 'm' },
        expect.any(String),
      )
      expect(mocks.supersede).not.toHaveBeenCalled()
    })

    /** Resolved `first` before the hold and under it; `then` once a copy is superseded. */
    const resolvingAs = (first: object, then: object) => {
      const rounds = [first, then]
      mocks.cribFusion.mockImplementation(
        async (_o, _k, _crib, before) => before?.[0] ?? rounds.shift(),
      )
    }
    const notSent = {
      unsent: 'not_sent',
      versionId: 'ver-1',
      message: 'The tool library “Shop tools” could not be sent to Toolpath. Try again.',
    }

    it('supersedes only the copy Toolpath named, resending the other as it was', async () => {
      resolvingAs(fusion('a'), { ...fusion('a'), sent: ['engine-new-1', 'engine-a-2'] })
      mocks.queueToolpaths
        .mockResolvedValueOnce(
          refusedFor('tool_library_expired', 'Tool library engine-a-1 expired.'),
        )
        .mockResolvedValueOnce({ planJobId: 'job-2', planId: 'plan-2' })
      expect(await startPlan('workspace-1', withLibraries as never, 'tp_key')).toEqual({
        jobId: 'job-2',
      })
      expect(mocks.supersede).toHaveBeenCalledExactlyOnceWith(
        'workspace-1',
        ['ver-1'],
        ['engine-a-1'],
      )
      expect(mocks.planOptionsFor).toHaveBeenCalledWith('workspace-1', asJob(withLibraries), [
        'engine-new-1',
        'engine-a-2',
      ])
    })

    it('records the resend refused for the other copy as the second refusal', async () => {
      resolvingAs(fusion('a'), { ...fusion('a'), sent: ['engine-new-1', 'engine-a-2'] })
      mocks.queueToolpaths
        .mockResolvedValueOnce(
          refusedFor('tool_library_expired', 'Tool library engine-a-1 expired.'),
        )
        .mockResolvedValueOnce(
          refusedFor('tool_library_expired', 'Tool library engine-a-2 expired.'),
        )
      expect(await startPlan('workspace-1', withLibraries as never, 'tp_key')).toMatchObject({
        status: 410,
        message: 'The tool library “Harvey” could not be sent to Toolpath. Try again.',
      })
      expect(mocks.queueToolpaths).toHaveBeenCalledTimes(2)
      expect(mocks.supersede).toHaveBeenCalledOnce()
      expect(moves().map(([, to]) => to)).toEqual(['sending', 'plan_failed'])
    })

    it('records copies that can’t be made again as a failed run, not left holding', async () => {
      resolvingAs(fusion('a'), { ...fusion('a'), sent: notSent })
      mocks.queueToolpaths.mockResolvedValueOnce(refusedFor('tool_library_not_uploaded'))
      expect(await startPlan('workspace-1', withLibraries as never, 'tp_key')).toMatchObject({
        status: 409,
        message: notSent.message,
      })
      expect(mocks.queueToolpaths).toHaveBeenCalledOnce()
      expect(moves().map(([, to]) => to)).toEqual(['sending', 'plan_failed'])
    })

    it('follows a model read again whose plan’s copies can’t be made again, its plan left null', async () => {
      resolvingAs(fusion('a'), { ...fusion('a'), sent: notSent })
      mocks.requeueAnalysis.mockResolvedValue({ jobId: 'job-analysis-2' })
      mocks.queueToolpaths.mockResolvedValueOnce(refusedFor('tool_library_expired'))
      const unread = { ...withLibraries, pipeline: 'analysis_failed' }
      expect(await requestRun('workspace-1', 'tp_key', unread as never)).toEqual({
        jobId: 'job-analysis-2',
      })
      expect(mocks.queueToolpaths).toHaveBeenCalledOnce()
      expect(moves().map(([, to]) => to)).toEqual(['sending', 'analyzing'])
      expect(mocks.update).toHaveBeenCalledWith(
        expect.anything(),
        { id: 'part-1' },
        expect.objectContaining({ analysisJobId: 'job-analysis-2', planJobId: null }),
      )
    })

    it('reads a model again with a library that can’t be sent, planning it once the model is read', async () => {
      mocks.cribFusion.mockResolvedValue({ ...fusion('a'), sent: notSent })
      mocks.requeueAnalysis.mockResolvedValue({ jobId: 'job-analysis-2' })
      const unread = { ...withLibraries, pipeline: 'analysis_failed' }
      expect(await requestRun('workspace-1', 'tp_key', unread as never)).toEqual({
        jobId: 'job-analysis-2',
      })
      expect(mocks.queueToolpaths).not.toHaveBeenCalled()
      expect(mocks.update).toHaveBeenCalledWith(
        expect.anything(),
        { id: 'part-1' },
        expect.objectContaining({ analysisJobId: 'job-analysis-2', planJobId: null }),
      )

      // The model read, the library sendable again: planned behind the look (`planAnalyzed`).
      const asked = {
        ...withLibraries,
        pipeline: 'analyzing',
        pipelineJobId: 'job-analysis-2',
        analysisJobId: 'job-analysis-2',
        planJobId: null,
      }
      const analyzed = { ...asked, runFingerprint: fingerprintOf(asked) }
      mocks.findWorkspacePart.mockResolvedValueOnce(analyzed).mockResolvedValue(null)
      mocks.currentPart.mockResolvedValue(analyzed)
      mocks.jobAnswer.mockResolvedValue({ status: 'succeeded', error: null })
      mocks.cribFusion.mockResolvedValue(fusion('b'))
      mocks.queueToolpaths.mockResolvedValue({ planJobId: 'job-plan-2', planId: 'plan-2' })
      await reconcile('workspace-1', 'part-1', 'tp_key')
      await sendsSettled()
      expect(mocks.queueToolpaths).toHaveBeenCalledExactlyOnceWith(
        'tp_key',
        'engine-1',
        { materialId: 'm' },
        planKeyOf('job-analysis-2'),
      )
      expect(mocks.planOptionsFor).toHaveBeenCalledWith('workspace-1', asJob(analyzed), [
        'engine-b-1',
        'engine-b-2',
      ])
    })

    it('puts none at Toolpath for a part not made', async () => {
      const unmade = { ...withLibraries, countOverride: 0 }
      mocks.currentPart.mockResolvedValue(unmade)
      await startPlan('workspace-1', unmade as never, 'tp_key')
      await startFirstRun('workspace-1', 'tp_key', unmade as never, 'engine-1', 'hold-1', [])
      expect(mocks.cribFusion).not.toHaveBeenCalled()
      expect(mocks.queueToolpaths).not.toHaveBeenCalled()
    })

    describe('for a part just made of a file', () => {
      const sending = { ...withLibraries, pipeline: 'sending', pipelineJobId: 'hold-1' }
      beforeEach(() => {
        mocks.currentPart.mockResolvedValue(sending)
        mocks.requeueAnalysis.mockResolvedValue({ jobId: 'job-analysis-1' })
      })

      it('keeps its hold, and those behind it, alive while its copies are made', async () => {
        vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
        try {
          let resolve: (value: object) => void = () => undefined
          // Made before its turn; under it, what was made then.
          mocks.cribFusion.mockImplementation(
            (_o, _k, _c, before) =>
              before?.[0] ??
              new Promise((settle) => {
                resolve = settle
              }),
          )
          mocks.queueToolpaths.mockResolvedValue({ planJobId: 'job-plan-1', planId: 'plan-1' })
          const sent = startFirstRun(
            'workspace-1',
            'tp_key',
            sending as never,
            'engine-1',
            'hold-1',
            ['hold-2'],
          )
          await vi.waitFor(() => expect(mocks.cribFusion).toHaveBeenCalledOnce())
          await vi.advanceTimersByTimeAsync(KEEP_HELD_MS)
          const stamped = mocks.update.mock.calls
            .filter(([, , to]) => Object.keys(to as object).join() === 'pipelineChangedAt')
            .map(([, where]) => (where as { pipelineJobId: unknown }).pipelineJobId)
          expect(stamped).toContain('hold-1')
          expect(stamped).toContainEqual(expect.objectContaining({ value: ['hold-2'] }))
          // Nothing billed while they are made.
          expect(mocks.requeueAnalysis).not.toHaveBeenCalled()
          resolve(fusion('a'))
          expect(await sent).toEqual({ jobId: 'job-analysis-1' })
          expect(mocks.planOptionsFor).toHaveBeenCalledWith('workspace-1', asJob(sending), [
            'engine-a-1',
            'engine-a-2',
          ])
        } finally {
          vi.useRealTimers()
        }
      })

      it('sends its analysis all the same where a library can’t be sent, its plan left null', async () => {
        mocks.cribFusion.mockResolvedValue({ ...fusion('a'), sent: notSent })
        expect(
          await startFirstRun('workspace-1', 'tp_key', sending as never, 'engine-1', 'hold-1', []),
        ).toEqual({ jobId: 'job-analysis-1' })
        expect(mocks.requeueAnalysis).toHaveBeenCalledOnce()
        expect(mocks.queueToolpaths).not.toHaveBeenCalled()
        expect(mocks.update).toHaveBeenCalledWith(
          expect.anything(),
          { id: 'part-1' },
          expect.objectContaining({ analysisJobId: 'job-analysis-1', planJobId: null }),
        )
        expect(moves().map(([, to]) => to)).not.toContain('analysis_failed')
      })
    })
  })

  it('records a refusal as a failed run of the inputs refused, with Toolpath’s words', async () => {
    mocks.queueToolpaths.mockResolvedValue({
      planJobId: null,
      planId: null,
      status: 402,
      message: 'Out of credits',
    })
    expect(await startPlan('workspace-1', ready as never, 'tp_key')).toMatchObject({ status: 402 })
    expect(moves().map(([, to]) => to)).toEqual(['sending', 'plan_failed'])
    expect(mocks.update).toHaveBeenLastCalledWith(
      expect.anything(),
      { id: 'part-1', pipelineJobId: expect.any(String) },
      expect.objectContaining({
        pipelineError: 'Out of credits',
        runFingerprint: fingerprintOf(ready),
      }),
    )
    expect(mocks.save).not.toHaveBeenCalled()
  })

  it('sends a part cut from a body of its file with that body, and words Toolpath refusing it', async () => {
    const cut = { ...ready, machiningStock: { mode: 'body' as const, bodyIndex: 3, shapeIndex: 1 } }
    mocks.queueToolpaths.mockResolvedValue({
      planJobId: null,
      planId: null,
      status: 400,
      message: 'The part’s file has no body at index 3.',
      code: 'unknown_body',
    })
    expect(await startPlan('workspace-1', cut as never, 'tp_key')).toMatchObject({
      status: 400,
      message: STOCK_BODY_REFUSALS.unknown_body,
    })
    // By its index alone: its shape is this app's, never sent.
    expect(mocks.queueToolpaths.mock.calls[0]![2].stock).toEqual({ mode: 'body', bodyIndex: 3 })
    expect(mocks.update).toHaveBeenLastCalledWith(
      expect.anything(),
      { id: 'part-1', pipelineJobId: expect.any(String) },
      expect.objectContaining({
        pipelineError: STOCK_BODY_REFUSALS.unknown_body,
        runFingerprint: fingerprintOf(cut),
      }),
    )
    expect(fingerprintOf(cut)).not.toBe(fingerprintOf(ready))
  })

  it('records nothing for a revision closed while Toolpath was asked', async () => {
    mocks.queueToolpaths.mockResolvedValue({ planJobId: 'job-5', planId: 'plan-1' })
    mocks.holdRevision.mockResolvedValueOnce('open').mockResolvedValueOnce('ordered')
    expect(await startPlan('workspace-1', ready as never, 'tp_key')).toBe('locked')
    expect(moves().map(([, to]) => to)).toEqual(['sending', 'ready'])
    expect(mocks.update).not.toHaveBeenCalledWith(
      expect.anything(),
      { id: 'part-1' },
      expect.objectContaining({ runFingerprint: expect.anything() }),
    )
  })

  it('records a saved plan that can’t be read as a failed run, planning nothing in its place', async () => {
    const warn = vi.spyOn(log, 'warn').mockImplementation(() => undefined)
    // Seventy setups each held its own way: more than a plan spec takes.
    const draft = {
      partId: 'part-1',
      setups: Array.from({ length: 70 }, (_, at) => ({
        id: `s${at}`,
        name: `Setup ${at}`,
        direction: { x: Math.sin(at / 40), y: 0, z: Math.cos(at / 40) },
        features: [],
        groups: [],
      })),
      doneRegions: [],
    }
    drafted(draft)
    expect(await startPlan('workspace-1', ready as never, 'tp_key')).toEqual({
      error: 'analysis_unavailable',
      message: UNREADABLE_PLAN,
      status: 409,
      fingerprint: partFingerprint(ready, draft),
    })
    expect(mocks.queueToolpaths).not.toHaveBeenCalled()
    expect(mocks.getPartReport).not.toHaveBeenCalled()
    expect(moves().map(([, to]) => to)).toEqual(['sending', 'plan_failed'])
    // Failed for good: the same inputs can only fail again.
    expect(isPermanentPlanFailure(UNREADABLE_PLAN)).toBe(true)
    warn.mockRestore()
  })

  it('records a saved `plan` that is not a plan as a failed run, as one that can’t be read', async () => {
    const warn = vi.spyOn(log, 'warn').mockImplementation(() => undefined)
    drafted({
      partId: 'part-1',
      plan: { setups: 'x', version: 1 },
      version: 1,
      setups: [],
      doneRegions: [],
    })
    expect(await startPlan('workspace-1', ready as never, 'tp_key')).toMatchObject({
      message: UNREADABLE_PLAN,
    })
    expect(mocks.queueToolpaths).not.toHaveBeenCalled()
    expect(moves().map(([, to]) => to)).toEqual(['sending', 'plan_failed'])
    warn.mockRestore()
  })

  describe('where its report numbers its regions (`preparationId`)', () => {
    const report = {
      preparationId: 'b2',
      kernelVersion: '0.34.0',
      features: [
        { featureTag: '1f', regionIdxs: [3, 4], featureType: 'pocket', machiningDirection: up },
      ],
    }
    /** Toolpath's report, as the analysis left it. */
    const reported = (body: object) => mocks.getPartReport.mockResolvedValue(body)
    /** The copy stored here as a report last passed through: it can be older than the analysis. */
    const reportStored = (body: object) =>
      mocks.readPartArtifact.mockResolvedValue({
        body: new TextEncoder().encode(JSON.stringify(body)),
      })
    /** A draft saved before `plan`, pinning `features` in one folder, beside its own `custom` ones. */
    const byRegion = (custom: Array<object>, features: Array<string> = ['1f']) => ({
      partId: 'part-1',
      setups: [{ id: 's-1', name: 'Top', direction: up, features, custom, groups: [] }],
      doneRegions: [7],
      doneKernelVersion: '0.34.0',
      kernelVersion: '0.34.0',
      threads: [],
    })
    /** The pocket pinned in a setup facing up, held in a vise, as a plan spec states it. */
    const pocket = {
      direction: up,
      workholding: 'syntheticVise',
      features: [{ regions: [3, 4], featureType: 'pocket' }],
    }
    beforeEach(() => {
      mocks.queueToolpaths.mockResolvedValue({ planJobId: 'job-3', planId: 'plan-1' })
      reported(report)
    })

    it('sends a draft saved before `plan` as one plan spec, and fingerprints it with the rest of the inputs', async () => {
      const draft = { ...byRegion([]), doneRegions: [] }
      drafted(draft)
      await startPlan('workspace-1', ready as never, 'tp_key')
      const body = mocks.queueToolpaths.mock.calls[0]![2]
      expect(body).toEqual({
        materialId: 'm',
        planSpec: { preparationId: 'b2', setups: [pocket] },
      })
      // Stated by region alone: never as a statement, nor its faces done beside it.
      expect(body).not.toHaveProperty('setupPlan')
      expect(body).not.toHaveProperty('doneRegions')
      expect(mocks.update).toHaveBeenCalledWith(
        expect.anything(),
        { id: 'part-1' },
        expect.objectContaining({ runFingerprint: partFingerprint(ready, draft) }),
      )
      expect(partFingerprint(ready, draft)).not.toBe(fingerprintOf(ready))
    })

    it('states custom features and faces done in the plan spec', async () => {
      drafted(byRegion([{ regions: [9], preparationId: 'b2' }]))
      await startPlan('workspace-1', ready as never, 'tp_key')
      const body = mocks.queueToolpaths.mock.calls[0]![2]
      expect(body.planSpec).toEqual({
        preparationId: 'b2',
        skippedRegions: [7],
        setups: [
          {
            direction: up,
            workholding: 'syntheticVise',
            exclusiveRegions: [9],
            features: [{ regions: [3, 4], featureType: 'pocket' }, { regions: [9] }],
          },
        ],
      })
      expect(body).not.toHaveProperty('doneRegions')
    })

    it('sends a body stock beside the plan spec', async () => {
      const cut = {
        ...ready,
        machiningStock: { mode: 'body' as const, bodyIndex: 3, shapeIndex: 1 },
      }
      mocks.currentPart.mockResolvedValue(cut)
      drafted(byRegion([]))
      await startPlan('workspace-1', cut as never, 'tp_key')
      const body = mocks.queueToolpaths.mock.calls[0]![2]
      expect(body.stock).toEqual({ mode: 'body', bodyIndex: 3 })
      expect(body.planSpec).toMatchObject({ preparationId: 'b2' })
    })

    it('refuses a custom feature made on another analysis, as a failed run that says so', async () => {
      const draft = byRegion([{ regions: [9], preparationId: 'b1' }])
      drafted(draft)
      expect(await startPlan('workspace-1', ready as never, 'tp_key')).toEqual({
        error: 'analysis_unavailable',
        message: REGION_PLAN_REFUSALS.staleCustom,
        status: 409,
        fingerprint: partFingerprint(ready, draft),
      })
      expect(mocks.queueToolpaths).not.toHaveBeenCalled()
      expect(moves().map(([, to]) => to)).toEqual(['sending', 'plan_failed'])
    })

    it('refuses a pin its report does not have, rather than leave it out', async () => {
      drafted(byRegion([], ['1f', '2e']))
      expect(await startPlan('workspace-1', ready as never, 'tp_key')).toMatchObject({
        message: REGION_PLAN_REFUSALS.unstatedPins,
      })
      expect(mocks.queueToolpaths).not.toHaveBeenCalled()
    })

    it('refuses a draft stating a setup where the report has no `preparationId`', async () => {
      reported({ ...report, preparationId: undefined })
      drafted({ ...byRegion([]), doneRegions: [] })
      expect(await startPlan('workspace-1', ready as never, 'tp_key')).toMatchObject({
        message: REGION_PLAN_REFUSALS.notAnalyzedByRegion,
      })
      expect(mocks.queueToolpaths).not.toHaveBeenCalled()
    })

    it('lets Toolpath add no setup where the draft says so', async () => {
      // Saved before `plan` as letting Toolpath add none: a plan that may add none.
      drafted({ ...byRegion([]), doneRegions: [], additionalDirections: [] })
      await startPlan('workspace-1', ready as never, 'tp_key')
      expect(mocks.queueToolpaths.mock.calls[0]![2].planSpec).toEqual({
        preparationId: 'b2',
        setups: [pocket],
        additionalDirections: [],
      })
    })

    it('plans a draft stating nothing freely, with the part’s own inputs, reading no report', async () => {
      for (const draft of [null, { partId: 'part-1', setups: [], doneRegions: [] }]) {
        mocks.queueToolpaths.mockClear()
        drafted(draft)
        await startPlan('workspace-1', ready as never, 'tp_key')
        expect(mocks.queueToolpaths.mock.calls[0]![2]).toEqual({ materialId: 'm' })
      }
      expect(mocks.getPartReport).not.toHaveBeenCalled()
      expect(mocks.readPartArtifact).not.toHaveBeenCalled()
    })

    describe('a plan refused as of an earlier preparation (`stale_regions`)', () => {
      const STALE = 'stale_regions: the plan spec’s regions are those of preparation b1'
      /** The part as stored: moved and recorded on as the pipeline writes it. */
      let row: Record<string, unknown>
      /** Why each job failed, by job; a job not named succeeded. */
      let failed: Map<string, string>
      /** Look at the part, and let what was sent behind the look go. */
      const look = async () => {
        await reconcile('workspace-1', 'part-1', 'tp_key')
        await sendsSettled()
      }
      const planned = () => mocks.queueToolpaths.mock.calls.length
      beforeEach(async () => {
        failed = new Map()
        row = { ...ready, analysisJobId: null, materialId: 'steel' }
        mocks.update.mockImplementation(
          async (_entity: unknown, where: Record<string, unknown>, to: object) => {
            if ('pipelineJobId' in where) {
              const from = typeof where.pipelineJobId === 'string' ? where.pipelineJobId : null
              if (row.pipelineJobId !== from) {
                return { affected: 0 }
              }
            }
            row = { ...row, ...to }
            return { affected: 1 }
          },
        )
        mocks.findWorkspacePart.mockImplementation(async () => ({ ...row }))
        mocks.currentPart.mockImplementation(async () => ({ ...row }))
        mocks.jobAnswer.mockImplementation(async (jobId: string) =>
          failed.has(jobId)
            ? { status: 'failed', error: failed.get(jobId) }
            : { status: 'succeeded', error: null },
        )
        // As the Engine answers: a UUID key is the job's id.
        mocks.queueToolpaths.mockImplementation(async (_key, _part, _options, jobId = 'none') => ({
          planJobId: jobId,
          planId: `plan-of-${jobId}`,
        }))
        let analyses = 0
        mocks.requeueAnalysis.mockImplementation(async () => {
          analyses += 1
          return { jobId: `job-analysis-${analyses}` }
        })
        // Read under the hold, and alone as a run settles.
        drafted(byRegion([]))
        mocks.draftFindOneBy.mockResolvedValue(byRegion([]))
        // The part was read by an earlier kernel: its stored regions are that preparation's.
        reported({ ...report, preparationId: 'b1' })
        await startPlan('workspace-1', { ...row } as never, 'tp_key')
        failed.set(row.pipelineJobId as string, STALE)
      })

      it('reads the part again once, and plans it from the fresh report', async () => {
        reported(report)
        await look()
        expect(mocks.requeueAnalysis).toHaveBeenCalledOnce()
        expect(row).toMatchObject({ pipeline: 'analyzing', pipelineJobId: 'job-analysis-1' })
        expect(planned()).toBe(1)
        await look()
        expect(planned()).toBe(2)
        expect(mocks.queueToolpaths.mock.calls[1]![2].planSpec).toMatchObject({
          preparationId: 'b2',
        })
        expect(row).toMatchObject({ pipeline: 'planning' })
      })

      it('leaves a plan sent after that read, refused so again, for Try again', async () => {
        await look()
        await look()
        failed.set(row.pipelineJobId as string, STALE)
        await look()
        await look()
        expect(mocks.requeueAnalysis).toHaveBeenCalledOnce()
        expect(planned()).toBe(2)
        expect(row).toMatchObject({
          pipeline: 'plan_failed',
          pipelineJobId: null,
          pipelineError: STALE,
        })
      })

      it('leaves it so where the inputs were edited between the read and its plan', async () => {
        await look()
        row = { ...row, materialId: 'brass' }
        await look()
        expect(planned()).toBe(2)
        failed.set(row.pipelineJobId as string, STALE)
        await look()
        await look()
        expect(mocks.requeueAnalysis).toHaveBeenCalledOnce()
        expect(planned()).toBe(2)
        expect(row).toMatchObject({ pipeline: 'plan_failed', pipelineJobId: null })
      })

      it('leaves it so where Toolpath had seen the plan’s first key', async () => {
        await look()
        mocks.queueToolpaths.mockResolvedValueOnce({
          planJobId: null,
          planId: null,
          status: 409,
          code: 'idempotency_key_reused',
          message: 'This Idempotency-Key was already used for a different operation.',
        })
        await look()
        expect(planned()).toBe(3)
        expect(row).toMatchObject({ pipeline: 'planning' })
        failed.set(row.pipelineJobId as string, STALE)
        await look()
        await look()
        expect(mocks.requeueAnalysis).toHaveBeenCalledOnce()
        expect(planned()).toBe(3)
        expect(row).toMatchObject({ pipeline: 'plan_failed', pipelineJobId: null })
      })

      it('reads it once for two looks at the same failed job', async () => {
        await Promise.all([
          reconcile('workspace-1', 'part-1', 'tp_key'),
          reconcile('workspace-1', 'part-1', 'tp_key'),
        ])
        await sendsSettled()
        expect(mocks.requeueAnalysis).toHaveBeenCalledOnce()
      })

      it('leaves the part failed as it was where the read could not be sent', async () => {
        mocks.requeueAnalysis.mockResolvedValue({ status: 402, message: 'Out of credits' })
        await look()
        await look()
        expect(mocks.requeueAnalysis).toHaveBeenCalledOnce()
        expect(row).toMatchObject({
          pipeline: 'plan_failed',
          pipelineJobId: null,
          pipelineError: STALE,
        })
      })

      it('asks once for the inputs edited while the plan ran', async () => {
        row = { ...row, materialId: 'brass' }
        await look()
        expect(mocks.requeueAnalysis).toHaveBeenCalledOnce()
        expect(row).toMatchObject({ pipeline: 'analyzing', pipelineJobId: 'job-analysis-1' })
        expect(planned()).toBe(1)
      })

      it('reads nothing again for a part counted 0 meanwhile', async () => {
        row = { ...row, countOverride: 0 }
        await look()
        expect(mocks.requeueAnalysis).not.toHaveBeenCalled()
      })

      it('sends nothing after any other failure', async () => {
        failed.set(row.pipelineJobId as string, 'no_machinable_features: nothing to machine')
        await look()
        await look()
        expect(mocks.requeueAnalysis).not.toHaveBeenCalled()
        expect(planned()).toBe(1)
        expect(row).toMatchObject({ pipeline: 'plan_failed' })
      })
    })

    describe('a plan of setups', () => {
      const down = { x: 0, y: 0, z: -1 }
      const side = { x: 1, y: 0, z: 0 }
      /** The part's inputs as Toolpath plans them, read off what they name. */
      beforeEach(() => {
        mocks.planOptionsFor.mockImplementation(
          async (_workspace: string, inputs: Record<string, unknown>) => ({
            material: 'aluminium',
            toolCrib: (inputs.toolCrib as Array<{ id: string }>).map(({ id }) => ({
              kind: 'implicit',
              name: id,
            })),
            // A machine not the workspace's resolves to none, as `resolveInputs` reads it.
            ...(inputs.machineProfileId === 'mill-2' ? { machine: { name: 'Mill 2' } } : {}),
            fallbackTools: true,
            workholding: 'syntheticVise',
          }),
        )
      })
      const part = {
        ...ready,
        machineProfileId: null,
        toolCrib: [{ kind: 'implicit', id: 'shop' }],
      }
      const fine = [{ kind: 'implicit' as const, id: 'fine' }]
      const coarse = [{ kind: 'implicit' as const, id: 'coarse' }]
      /**
       * A 3 axis setup facing `direction`, held as `workholding`, its frame pinning `features`, on
       * no machine with no crib unless `on` names them.
       */
      const setup = (
        id: string,
        direction: typeof up,
        workholding: Workholding = 'syntheticVise',
        features: Array<string> = [],
        on: Partial<Pick<DraftSetup, 'machineProfileId' | 'toolCrib' | 'viseGrip'>> = {},
      ): DraftSetup => ({
        id,
        name: id,
        machineProfileId: '',
        toolCrib: [],
        ...on,
        workholding,
        process: '3axis',
        direction,
        features: features.map((tag) => ({ tag })),
      })
      const planDraft = (
        setups: Array<DraftSetup>,
        doneRegions: Array<number> = [7],
        mayAddSetups = true,
      ) => ({
        partId: 'part-1',
        plan: { mayAddSetups, setups, version: 1 },
        version: 1,
        setups: [],
        doneRegions,
        doneKernelVersion: '0.34.0',
        kernelVersion: '0.34.0',
      })
      const sent = async (
        setups: Array<DraftSetup>,
        doneRegions?: Array<number>,
        mayAddSetups?: boolean,
      ) => {
        mocks.currentPart.mockResolvedValue(part)
        drafted(planDraft(setups, doneRegions, mayAddSetups))
        const answer = await startPlan('workspace-1', part as never, 'tp_key')
        return { answer, body: mocks.queueToolpaths.mock.calls[0]?.[2] }
      }
      const onMill = { machineProfileId: 'mill-2', toolCrib: fine }

      /** The machine and crib a setup on the mill states, as `planOptionsFor` resolves them. */
      const mill2 = { machine: { name: 'Mill 2' }, toolCrib: [{ kind: 'implicit', name: 'fine' }] }

      it('sends two setups of the same settings as one spec, each setup stating them', async () => {
        const { body } = await sent(
          [
            setup('top', up, 'syntheticVise', ['1f'], onMill),
            setup('under', down, 'syntheticVise', [], onMill),
          ],
          [7],
          false,
        )
        // Nothing at the top a setup states: no machine, crib or workholding.
        expect(body).toEqual({
          material: 'aluminium',
          fallbackTools: true,
          planSpec: {
            preparationId: 'b2',
            skippedRegions: [7],
            setups: [
              { ...pocket, ...mill2 },
              { direction: down, workholding: 'syntheticVise', ...mill2 },
            ],
            additionalDirections: [],
          },
        })
        // Resolved once for the group they make.
        expect(mocks.planOptionsFor).toHaveBeenCalledWith(
          'workspace-1',
          expect.objectContaining({ machineProfileId: 'mill-2', toolCrib: fine }),
          [],
        )
        expect(
          mocks.planOptionsFor.mock.calls.filter(
            ([, inputs]) => inputs.machineProfileId === 'mill-2',
          ),
        ).toHaveLength(1)
      })

      it('sends setups on two machines in one spec, each stating its own, none at the top', async () => {
        const { body } = await sent([
          setup('top', up, 'syntheticVise', ['1f']),
          setup('under', down, 'vacuumTable', [], onMill),
          setup('side', side, 'thinAir', [], onMill),
        ])
        expect(body).toEqual({
          material: 'aluminium',
          fallbackTools: true,
          planSpec: {
            preparationId: 'b2',
            skippedRegions: [7],
            setups: [
              // A setup on no machine states none: the request has none either.
              { ...pocket, toolCrib: [] },
              { direction: down, workholding: 'vacuumTable', ...mill2 },
              { direction: side, workholding: 'thinAir', ...mill2 },
            ],
          },
        })
      })

      it('refuses, sending nothing, groups that resolve alike holding one direction', async () => {
        // A crib that only adds a library resolving to nothing more: the same crib to Toolpath.
        mocks.planOptionsFor.mockImplementation(async () => ({
          material: 'aluminium',
          toolCrib: [{ kind: 'implicit', name: 'fine' }],
          fallbackTools: true,
          workholding: 'syntheticVise',
        }))
        const top = setup('top', up, 'syntheticVise', [], { toolCrib: fine })
        const again = setup('again', up, 'syntheticVise', [], { toolCrib: [...fine, ...coarse] })
        expect(await sent([top, again], [])).toMatchObject({
          answer: { message: REGION_PLAN_REFUSALS.directionTwice, status: 409 },
          body: undefined,
        })
        // Held other ways, they plan as one group: nothing to refuse.
        mocks.queueToolpaths.mockClear()
        expect((await sent([top, { ...again, direction: down }], [])).body).toBeDefined()
        // Gripped otherwise, they are two groups to Toolpath too.
        mocks.queueToolpaths.mockClear()
        const gripped = { ...again, viseGrip: { min: 3, max: 5 } }
        expect((await sent([top, gripped], [])).body).toBeDefined()
        // The default's grip stated is the grip of none stated: one group again.
        mocks.queueToolpaths.mockClear()
        const asDefault = { ...again, viseGrip: { min: 3, max: 10 } }
        expect(await sent([top, asDefault], [])).toMatchObject({
          answer: { message: REGION_PLAN_REFUSALS.directionTwice, status: 409 },
          body: undefined,
        })
      })

      describe('on a machine that tilts', () => {
        const deg30 = { x: 0.5, y: 0, z: Math.sqrt(3) / 2 }
        const back30 = { x: 0, y: 0.5, z: Math.sqrt(3) / 2 }
        const own = (regions: Array<number>) => ({ regions, preparationId: 'b2' })
        /** A 3+2 setup on the mill held from above: the pocket its own, two features tilted. */
        const tilting: DraftSetup = {
          ...setup('tilt', up, 'syntheticVise', [], onMill),
          process: '3+2',
          features: [
            { tag: '1f' },
            { custom: own([5]), direction: deg30 },
            { custom: own([6]), direction: back30 },
          ],
        }
        const tilts = (maxTiltDeg: number | null, processes = ['3axis', '3+2']) =>
          mocks.machines.mockResolvedValue(
            new Map([['mill-2', { id: 'mill-2', processes, maxTiltDeg }]]),
          )

        it('sends a 3+2 setup its machine with its tilt, each tilted feature with its direction', async () => {
          tilts(45)
          const { body } = await sent([tilting], [])
          expect(body).toEqual({
            material: 'aluminium',
            fallbackTools: true,
            planSpec: {
              preparationId: 'b2',
              setups: [
                {
                  direction: up,
                  workholding: 'syntheticVise',
                  // Its own features' regions are its alone, as any setup's.
                  exclusiveRegions: [5, 6],
                  features: [
                    { regions: [3, 4], featureType: 'pocket' },
                    { regions: [5], direction: deg30 },
                    { regions: [6], direction: back30 },
                  ],
                  machine: { name: 'Mill 2', maxTiltDeg: 45 },
                  toolCrib: [{ kind: 'implicit', name: 'fine' }],
                },
              ],
            },
          })
        })

        it('states a feature picked from a tilt direction by its faces, from that direction, in its fingerprint', async () => {
          tilts(45)
          // As the checklist stores one of the report's `tiltDirections`: by its faces, never its tag.
          const picked = { custom: { ...own([5]), featureType: 'blind_hole' }, direction: deg30 }
          const stated: DraftSetup = { ...tilting, features: [{ tag: '1f' }, picked] }
          const { body } = await sent([stated], [])
          expect(body!.planSpec!.setups![0]!.features).toContainEqual(
            expect.objectContaining({ regions: [5], direction: deg30 }),
          )
          const fingerprint = (features: DraftSetup['features']) =>
            partFingerprint(part, planDraft([{ ...stated, features }]))
          expect(fingerprint(stated.features)).not.toBe(fingerprint([{ tag: '1f' }]))
          expect(fingerprint(stated.features)).not.toBe(
            fingerprint([{ tag: '1f' }, { ...picked, direction: back30 }]),
          )
        })

        it('sends a 3+2 machine of no tilt stated, as an older release inserted one, at 90°', async () => {
          tilts(null)
          const { body } = await sent([tilting], [])
          expect(body!.planSpec!.setups![0]!.machine).toEqual({ name: 'Mill 2', maxTiltDeg: 90 })
        })

        it('sends a 3 axis setup on that machine no tilt, as a group apart from a 3+2 one', async () => {
          tilts(45)
          const { body } = await sent(
            [setup('top', down, 'syntheticVise', [], onMill), tilting],
            [],
          )
          expect(body!.planSpec!.setups!.map((each) => each.machine)).toEqual([
            { name: 'Mill 2' },
            { name: 'Mill 2', maxTiltDeg: 45 },
          ])
          // Resolved once for each group: one machine, two groups.
          expect(
            mocks.planOptionsFor.mock.calls.filter(
              ([, inputs]) => inputs.machineProfileId === 'mill-2',
            ),
          ).toHaveLength(2)
        })

        it('refuses, sending nothing, a feature beyond the tilt, or a 3+2 setup its machine no longer tilts', async () => {
          tilts(20)
          expect(await sent([tilting], [])).toMatchObject({
            answer: { message: REGION_PLAN_REFUSALS.setupBeyondTilt, status: 409 },
            body: undefined,
          })
          tilts(null, ['3axis'])
          const untilted = { ...tilting, features: [{ tag: '1f' }] }
          expect(await sent([untilted], [])).toMatchObject({
            answer: { message: REGION_PLAN_REFUSALS.setupMachineNoTilt, status: 409 },
            body: undefined,
          })
        })
      })

      it('sends setups differing only in workholding each with its own', async () => {
        const { body } = await sent(
          [
            setup('top', up, 'syntheticVise', ['1f'], onMill),
            setup('under', down, 'vacuumTable', [], onMill),
          ],
          [],
        )
        expect(body).toEqual({
          material: 'aluminium',
          fallbackTools: true,
          planSpec: {
            preparationId: 'b2',
            setups: [
              { ...pocket, ...mill2 },
              { direction: down, workholding: 'vacuumTable', ...mill2 },
            ],
          },
        })
      })

      it('sends a vise grip only with a setup stating one', async () => {
        const viseGrip = { min: 4, max: 12 }
        const { body } = await sent(
          [
            setup('top', up, 'syntheticVise', ['1f'], onMill),
            setup('under', down, 'syntheticVise', [], { ...onMill, viseGrip }),
          ],
          [],
        )
        expect(body).toEqual({
          material: 'aluminium',
          fallbackTools: true,
          planSpec: {
            preparationId: 'b2',
            setups: [
              { ...pocket, ...mill2 },
              { direction: down, workholding: 'syntheticVise', viseGrip, ...mill2 },
            ],
          },
        })
      })

      it('sends setups on one machine with their cribs in another order each with its own', async () => {
        const { body } = await sent(
          [
            setup('top', up, 'syntheticVise', ['1f'], {
              machineProfileId: 'mill-2',
              toolCrib: [...fine, ...coarse],
            }),
            setup('under', down, 'syntheticVise', [], {
              machineProfileId: 'mill-2',
              toolCrib: [...coarse, ...fine],
            }),
          ],
          [],
        )
        expect(body!.planSpec!.setups).toEqual([
          {
            ...pocket,
            machine: { name: 'Mill 2' },
            toolCrib: [
              { kind: 'implicit', name: 'fine' },
              { kind: 'implicit', name: 'coarse' },
            ],
          },
          {
            direction: down,
            workholding: 'syntheticVise',
            machine: { name: 'Mill 2' },
            toolCrib: [
              { kind: 'implicit', name: 'coarse' },
              { kind: 'implicit', name: 'fine' },
            ],
          },
        ])
      })

      it('lets Toolpath add setups after the last only where the plan says so', async () => {
        const two = [
          setup('top', up, 'syntheticVise', ['1f']),
          setup('under', down, 'syntheticVise', [], onMill),
        ]
        const additional = async (mayAddSetups: boolean) => {
          mocks.queueToolpaths.mockClear()
          const { body } = await sent(two, [], mayAddSetups)
          return body!.planSpec!
        }
        const on = await additional(true)
        expect(on).toEqual({
          preparationId: 'b2',
          setups: [
            { ...pocket, toolCrib: [] },
            { direction: down, workholding: 'syntheticVise', ...mill2 },
          ],
        })
        expect(on).not.toHaveProperty('additionalDirections')
        expect((await additional(false)).additionalDirections).toEqual([])
      })

      it('plans a draft of no setups with the part’s own inputs, freely, as it always was', async () => {
        for (const mayAddSetups of [true, false]) {
          mocks.queueToolpaths.mockClear()
          const { body } = await sent([], [], mayAddSetups)
          // The request a part stating nothing was sent: its own machine and crib, in a vise,
          // Toolpath free to add setups.
          expect(body).toEqual({
            material: 'aluminium',
            toolCrib: [{ kind: 'implicit', name: 'shop' }],
            fallbackTools: true,
            workholding: 'syntheticVise',
          })
        }
        expect(mocks.getPartReport).not.toHaveBeenCalled()
      })

      it('states the faces ignored by a draft of no setups in a spec of no setups', async () => {
        const { body } = await sent([], [7], false)
        expect(body).toEqual({
          material: 'aluminium',
          toolCrib: [{ kind: 'implicit', name: 'shop' }],
          fallbackTools: true,
          workholding: 'syntheticVise',
          planSpec: { preparationId: 'b2', skippedRegions: [7] },
        })
      })

      /** A draft of no setups stating a thread on each of `holes` holes, and nothing else. */
      const threadsOnly = (holes: number) => {
        mocks.currentPart.mockResolvedValue(part)
        drafted({
          ...planDraft([], []),
          threads: Array.from({ length: holes }, (_, i) => ({
            regions: [2 * i + 1, 2 * i],
            preparationId: 'b2',
            threading: null,
          })),
        })
        return startPlan('workspace-1', part as never, 'tp_key')
      }

      it('states the threads of a draft of no setups in a spec of no setups', async () => {
        await threadsOnly(1)
        const body = mocks.queueToolpaths.mock.calls[0]![2]
        expect(body.toolCrib).toEqual([{ kind: 'implicit', name: 'shop' }])
        expect(body.planSpec).toEqual({
          preparationId: 'b2',
          regionThreading: [{ region: 0, threading: null }],
        })
      })

      it('refuses a draft of no setups over the regions Toolpath takes, before sending anything', async () => {
        expect(await threadsOnly(401)).toMatchObject({
          message: REGION_PLAN_REFUSALS.tooManyRegions,
        })
        expect(mocks.queueToolpaths).not.toHaveBeenCalled()
      })

      it('refuses a setup’s machine or library no longer the workspace’s, before sending anything', async () => {
        const gone = [
          setup('top', up),
          setup('under', down, 'syntheticVise', [], { machineProfileId: 'mill-gone' }),
        ]
        mocks.missingSetupProfile.mockImplementation(
          async (_workspace: string, stated: { machineProfileId: string }) =>
            stated.machineProfileId ? 'machine' : null,
        )
        expect((await sent(gone)).answer).toMatchObject({
          message: REGION_PLAN_REFUSALS.setupMachineGone,
        })
        expect(mocks.missingSetupProfile).toHaveBeenCalledWith(
          'workspace-1',
          expect.objectContaining({ machineProfileId: 'mill-gone', id: 'under' }),
        )
        mocks.missingSetupProfile.mockResolvedValue('library')
        mocks.queueToolpaths.mockClear()
        expect((await sent(gone)).answer).toMatchObject({
          message: REGION_PLAN_REFUSALS.setupLibraryGone,
        })
        expect(mocks.queueToolpaths).not.toHaveBeenCalled()
        expect(mocks.planOptionsFor).not.toHaveBeenCalledWith(
          'workspace-1',
          expect.objectContaining({ machineProfileId: 'mill-gone' }),
          expect.anything(),
        )
      })

      it('says a refusal of the setups as stated in terms of setups, for good', async () => {
        for (const [code, words] of Object.entries(SETUP_REFUSALS)) {
          mocks.queueToolpaths.mockReset()
          mocks.queueToolpaths.mockResolvedValue({
            planJobId: null,
            planId: null,
            status: 400,
            code,
            message: 'these setups make 17 groups (job words)',
          })
          const { answer } = await sent([setup('top', up, 'syntheticVise', ['1f'])])
          expect(answer).toMatchObject({ message: words, status: 400 })
          expect(isPermanentPlanFailure(words)).toBe(true)
        }
      })

      it('sends a saved plan of no setups on a part whose machine is gone: it states nothing', async () => {
        mocks.missingSetupProfile.mockResolvedValue('machine')
        mocks.currentPart.mockResolvedValue({ ...part, machineProfileId: 'mill-gone' })
        drafted(planDraft([], []))
        await startPlan(
          'workspace-1',
          { ...part, machineProfileId: 'mill-gone' } as never,
          'tp_key',
        )
        expect(mocks.missingSetupProfile).not.toHaveBeenCalled()
        expect(mocks.queueToolpaths).toHaveBeenCalledOnce()
      })

      it('plans setups read from the part, a draft saved before `plan`, without what is gone, as the part did', async () => {
        mocks.missingSetupProfile.mockResolvedValue('library')
        mocks.currentPart.mockResolvedValue(part)
        drafted(byRegion([]))
        await startPlan('workspace-1', part as never, 'tp_key')
        expect(mocks.missingSetupProfile).not.toHaveBeenCalled()
        expect(mocks.queueToolpaths).toHaveBeenCalledOnce()
      })

      it('refuses a setup’s uploaded library its crib no longer resolves', async () => {
        mocks.cribFusion.mockImplementation(
          async (_o: string, _k: string, crib: ReadonlyArray<{ id: string }>) =>
            crib.some(({ id }) => id === 'gone-version')
              ? { named: ['gone-version'], versions: [], sent: [] }
              : NO_FUSION,
        )
        const { answer } = await sent([
          setup('top', up),
          setup('under', down, 'syntheticVise', [], {
            toolCrib: [{ kind: 'explicit', id: 'gone-version' }],
          }),
        ])
        expect(answer).toMatchObject({ message: REGION_PLAN_REFUSALS.setupLibraryGone })
        expect(mocks.queueToolpaths).not.toHaveBeenCalled()
      })

      it('refuses setups on an analysis that numbers no regions', async () => {
        reported({ ...report, preparationId: undefined })
        const { answer } = await sent([setup('top', up)], [7], false)
        expect(answer).toMatchObject({ message: REGION_PLAN_REFUSALS.notAnalyzedByRegion })
        expect(mocks.queueToolpaths).not.toHaveBeenCalled()
      })

      it('refuses a pin its report does not have in any job', async () => {
        const { answer } = await sent([
          setup('top', up),
          setup('in', up, 'thinAir', ['2e'], onMill),
        ])
        expect(answer).toMatchObject({ message: REGION_PLAN_REFUSALS.unstatedPins })
      })
    })

    describe('threads stated on holes', () => {
      const m6 = {
        name: 'ISO M6x1 6H Coarse',
        dimensions: {
          basicDiameter: 6,
          threadPitch: 1,
          minMinorDiameter: 4.917,
          maxMinorDiameter: 5.153,
          minMajorDiameter: 6,
        },
        percentage: 75,
        process: 'formTap' as const,
        leftHand: false,
      }
      const threaded = (preparationId = 'b2') => ({
        ...byRegion([]),
        doneRegions: [],
        threads: [{ regions: [3, 4], preparationId, threading: m6 }],
      })
      it('states each threaded hole in the plan spec, once, by its smallest region', async () => {
        drafted(threaded())
        await startPlan('workspace-1', ready as never, 'tp_key')
        const spec = { ...m6.dimensions, threadPercentage: 75, handedness: 'Right' }
        expect(mocks.queueToolpaths.mock.calls[0]![2].planSpec?.regionThreading).toEqual([
          { region: 3, threading: { spec, process: 'FormTap' } },
        ])
      })

      it('refuses threads stated under another analysis, as a failed run that says so', async () => {
        drafted(threaded('b1'))
        expect(await startPlan('workspace-1', ready as never, 'tp_key')).toMatchObject({
          message: REGION_PLAN_REFUSALS.staleThreads,
        })
        expect(mocks.queueToolpaths).not.toHaveBeenCalled()
      })
    })

    it('refuses to add no folder where the report has no `preparationId`, rather than drop it', async () => {
      reported({ ...report, preparationId: undefined })
      drafted({ ...byRegion([]), doneRegions: [], additionalDirections: [] })
      expect(await startPlan('workspace-1', ready as never, 'tp_key')).toMatchObject({
        message: REGION_PLAN_REFUSALS.notAnalyzedByRegion,
      })
      expect(mocks.queueToolpaths).not.toHaveBeenCalled()
    })

    it('refuses faces ignored under another kernel, as a failed run that says so', async () => {
      drafted({ ...byRegion([]), doneKernelVersion: '0.33.0' })
      expect(await startPlan('workspace-1', ready as never, 'tp_key')).toMatchObject({
        message: REGION_PLAN_REFUSALS.staleIgnored,
      })
      expect(mocks.queueToolpaths).not.toHaveBeenCalled()
      expect(moves().map(([, to]) => to)).toEqual(['sending', 'plan_failed'])
    })

    it('refuses a custom feature on a part analyzed before `preparationId`, as a failed run', async () => {
      reported({ ...report, preparationId: undefined })
      drafted(byRegion([{ regions: [9], preparationId: 'b2' }]))
      expect(await startPlan('workspace-1', ready as never, 'tp_key')).toMatchObject({
        message: REGION_PLAN_REFUSALS.notAnalyzedByRegion,
      })
      expect(mocks.queueToolpaths).not.toHaveBeenCalled()
      expect(moves().map(([, to]) => to)).toEqual(['sending', 'plan_failed'])
    })

    it('reads its copy where Toolpath has the report no longer', async () => {
      drafted(byRegion([{ regions: [9], preparationId: 'b1' }]))
      reportStored({ ...report, preparationId: 'b1' })
      mocks.getPartReport.mockResolvedValue(null)
      await startPlan('workspace-1', ready as never, 'tp_key')
      expect(mocks.queueToolpaths.mock.calls[0]![2].planSpec).toMatchObject({
        preparationId: 'b1',
      })
    })

    it('puts the part back, never stating the plan on its copy, where Toolpath can’t be reached', async () => {
      // The copy may be of an earlier analysis: stated on it, the plan would be billed and refused.
      drafted(byRegion([{ regions: [9], preparationId: 'b1' }]))
      reportStored({ ...report, preparationId: 'b1' })
      mocks.getPartReport.mockRejectedValue(new Error('Toolpath is down'))
      await expect(startPlan('workspace-1', ready as never, 'tp_key')).rejects.toThrow(
        'Toolpath is down',
      )
      expect(mocks.queueToolpaths).not.toHaveBeenCalled()
      expect(mocks.readPartArtifact).not.toHaveBeenCalled()
      expect(moves().map(([, to]) => to)).toEqual(['sending', 'ready'])
    })

    describe('a draft of no setups ignoring faces, as origin/main sent it', () => {
      /** What origin/main sent for these faces where it could not state them by region. */
      const asBefore = {
        materialId: 'm',
        doneRegions: { kernelVersion: '0.34.0', regions: [7] },
      }
      const ignoring = {
        partId: 'part-1',
        setups: [],
        doneRegions: [7],
        doneKernelVersion: '0.34.0',
      }

      it('sends them as `doneRegions` where no report can be read, saying so in the log', async () => {
        const warn = vi.spyOn(log, 'warn').mockImplementation(() => undefined)
        drafted(ignoring)
        mocks.getPartReport.mockRejectedValue(new Error('Toolpath is down'))
        await startPlan('workspace-1', ready as never, 'tp_key')
        expect(mocks.queueToolpaths.mock.calls[0]![2]).toEqual(asBefore)
        expect(warn).toHaveBeenCalledWith(
          expect.stringContaining('its ignored faces go as before'),
          expect.anything(),
        )
        warn.mockRestore()
      })

      it('sends them as `doneRegions` where the analysis numbers no regions', async () => {
        reported({ ...report, preparationId: undefined })
        drafted(ignoring)
        await startPlan('workspace-1', ready as never, 'tp_key')
        expect(mocks.queueToolpaths.mock.calls[0]![2]).toEqual(asBefore)
      })

      it('refuses threads where the analysis numbers no regions, as origin/main did', async () => {
        reported({ ...report, preparationId: undefined })
        drafted({ ...ignoring, threads: [{ regions: [3], preparationId: 'b2', threading: null }] })
        expect(await startPlan('workspace-1', ready as never, 'tp_key')).toMatchObject({
          message: REGION_PLAN_REFUSALS.notAnalyzedByRegion,
        })
        expect(mocks.queueToolpaths).not.toHaveBeenCalled()
      })
    })

    it('refuses a plan spec holding more regions than Toolpath takes in one', async () => {
      const many = Array.from({ length: 10_001 }, (_, i) => 100 + i)
      drafted(byRegion([{ regions: many, preparationId: 'b2' }]))
      expect(await startPlan('workspace-1', ready as never, 'tp_key')).toMatchObject({
        message: REGION_PLAN_REFUSALS.tooManyRegions,
      })
      expect(mocks.queueToolpaths).not.toHaveBeenCalled()
    })

    it('puts the part back, recording no failure, where its report is not there to read now', async () => {
      // No stored copy, and Toolpath answers 404 or 409: still analyzing, say.
      mocks.readPartArtifact.mockResolvedValue(null)
      mocks.getPartReport.mockResolvedValue(null)
      drafted(byRegion([{ regions: [9], preparationId: 'b2' }]))
      await expect(startPlan('workspace-1', ready as never, 'tp_key')).rejects.toThrow(
        /report is not available to state its plan by region/,
      )
      expect(mocks.queueToolpaths).not.toHaveBeenCalled()
      expect(moves().map(([, to]) => to)).toEqual(['sending', 'ready'])
    })

    it('sends a plan stated by region once, after the analysis it is stated against lands', async () => {
      // Pins and ignored faces; the part read again, its report not there until it lands. The copy
      // stored here is the earlier analysis's, which the spec must not be stated against.
      const draft = byRegion([])
      drafted(draft)
      reportStored({ ...report, preparationId: 'b1' })
      mocks.getPartReport.mockResolvedValue(null)
      mocks.requeueAnalysis.mockResolvedValue({ jobId: 'job-analysis-2' })
      const unread = { ...ready, pipeline: 'analysis_failed' }
      mocks.currentPart.mockResolvedValue(unread)
      await requestRun('workspace-1', 'tp_key', unread as never)
      // Built now, from no report, it would differ from the one built as it lands, under one key.
      expect(mocks.queueToolpaths).not.toHaveBeenCalled()

      const analyzing = {
        ...unread,
        pipeline: 'analyzing',
        pipelineJobId: 'job-analysis-2',
        planJobId: null,
        runFingerprint: partFingerprint(unread, draft),
      }
      mocks.findWorkspacePart.mockResolvedValueOnce(analyzing).mockResolvedValue(null)
      mocks.currentPart.mockResolvedValue(analyzing)
      mocks.jobAnswer.mockResolvedValue({ status: 'succeeded', error: null })
      reported(report)
      await reconcile('workspace-1', 'part-1', 'tp_key')
      await sendsSettled()
      expect(mocks.queueToolpaths).toHaveBeenCalledExactlyOnceWith(
        'tp_key',
        'engine-1',
        expect.objectContaining({
          planSpec: expect.objectContaining({ preparationId: 'b2' }),
        }),
        planKeyOf('job-analysis-2'),
      )
    })

    describe('with an uploaded tool library in its crib', () => {
      const shop = {
        id: 'ver-1',
        libraryId: 'lib-1',
        deleted: false,
        name: 'Shop tools',
        number: 2,
        filename: 'shop.json',
        s3Key: 'k',
      }
      const endmills = { id: 'lib-a', name: 'Endmills', settings: {} } as ImplicitToolLibrary
      const unread = {
        ...ready,
        pipeline: 'analysis_failed',
        toolCrib: [
          { kind: 'explicit', id: 'ver-1' },
          { kind: 'implicit', id: 'lib-a' },
        ],
      }
      const draft = byRegion([])
      const analyzing = {
        ...unread,
        pipeline: 'analyzing',
        pipelineJobId: 'job-analysis-2',
        planJobId: null,
        runFingerprint: partFingerprint(unread, draft),
      }
      const spec = { preparationId: 'b2', skippedRegions: [7], setups: [pocket] }
      beforeEach(async () => {
        // The crib as `profiles` sends it: the copies at Toolpath first, then the implicit libraries.
        const { planOptions } = await vi.importActual<typeof Profiles>('./profiles')
        mocks.planOptionsFor.mockImplementation(async (_o, _p, sent: Array<string>) =>
          planOptions({ material: null, machine: null, libraries: [endmills] }, sent),
        )
        // The copy at Toolpath, `engine-a` however often resolved, until it is superseded.
        let copy = 'engine-a'
        mocks.supersede.mockImplementation(async () => {
          copy = 'engine-b'
        })
        mocks.cribFusion.mockImplementation(
          async (_o, _k, _c, before) =>
            before?.[0] ?? { named: ['ver-1'], versions: [shop], sent: [copy] },
        )
        drafted(draft)
        mocks.requeueAnalysis.mockResolvedValue({ jobId: 'job-analysis-2' })
        mocks.currentPart.mockResolvedValue(unread)
        await requestRun('workspace-1', 'tp_key', unread as never)
        // The model read: its plan goes behind the look (`planAnalyzed`).
        mocks.findWorkspacePart.mockResolvedValueOnce(analyzing).mockResolvedValue(null)
        mocks.currentPart.mockResolvedValue(analyzing)
        mocks.jobAnswer.mockResolvedValue({ status: 'succeeded', error: null })
      })

      it('sends its plan once the analysis lands, by region, the copy ahead of the implicit libraries', async () => {
        // Not with the analysis, though the copy was made and the report could be read.
        expect(mocks.requeueAnalysis).toHaveBeenCalledOnce()
        expect(mocks.queueToolpaths).not.toHaveBeenCalled()

        await reconcile('workspace-1', 'part-1', 'tp_key')
        await sendsSettled()
        expect(mocks.queueToolpaths).toHaveBeenCalledExactlyOnceWith(
          'tp_key',
          'engine-1',
          expect.anything(),
          planKeyOf('job-analysis-2'),
        )
        const body = mocks.queueToolpaths.mock.calls[0]![2]
        const { setups = [], ...rest } = body.planSpec!
        const [sentSetup] = setups
        expect({ ...rest, setups: [pocket] }).toEqual(spec)
        expect(body).not.toHaveProperty('setupPlan')
        expect(body).not.toHaveProperty('doneRegions')
        // The crib on the setup, none at the top.
        expect(body).not.toHaveProperty('toolCrib')
        expect(sentSetup).toMatchObject(pocket)
        expect(sentSetup!.toolCrib).toEqual([
          { kind: 'fusion', toolLibraryId: 'engine-a' },
          expect.objectContaining({ kind: 'implicit', name: 'Endmills' }),
        ])
        expect(moves().map(([, to]) => to)).toEqual(['sending', 'analyzing', 'sending', 'planning'])
      })

      it('makes the copy again where Toolpath refuses it expired, resending the same spec under the same key', async () => {
        mocks.queueToolpaths
          .mockResolvedValueOnce({
            planJobId: null,
            planId: null,
            status: 410,
            code: 'tool_library_expired',
            message: 'Tool library engine-a expired.',
          })
          .mockResolvedValueOnce({ planJobId: 'job-plan-2', planId: 'plan-2' })

        await reconcile('workspace-1', 'part-1', 'tp_key')
        await sendsSettled()
        expect(mocks.supersede).toHaveBeenCalledExactlyOnceWith(
          'workspace-1',
          ['ver-1'],
          ['engine-a'],
        )
        expect(mocks.planOptionsFor).toHaveBeenCalledWith('workspace-1', asJob(analyzing), [
          'engine-b',
        ])
        const [, , first, firstKey] = mocks.queueToolpaths.mock.calls[0]!
        const [, , second, secondKey] = mocks.queueToolpaths.mock.calls[1]!
        expect(mocks.queueToolpaths).toHaveBeenCalledTimes(2)
        expect([firstKey, secondKey]).toEqual([
          planKeyOf('job-analysis-2'),
          planKeyOf('job-analysis-2'),
        ])
        expect(first.planSpec!.setups![0]).toMatchObject(pocket)
        expect({ ...second.planSpec, setups: [] }).toEqual({ ...first.planSpec, setups: [] })
        expect(second.planSpec!.setups![0]!.toolCrib).toEqual([
          { kind: 'fusion', toolLibraryId: 'engine-b' },
          expect.objectContaining({ kind: 'implicit', name: 'Endmills' }),
        ])
        expect(moves().map(([, to]) => to)).toEqual(['sending', 'analyzing', 'sending', 'planning'])
      })
    })
  })

  it('states a setup with nothing pinned too: every setup is one Toolpath is held to', async () => {
    mocks.queueToolpaths.mockResolvedValue({ planJobId: 'job-4', planId: 'plan-1' })
    mocks.getPartReport.mockResolvedValue({
      preparationId: 'b2',
      kernelVersion: '0.18.0',
      features: [],
    })
    drafted({
      partId: 'part-1',
      setups: [{ id: 's-1', name: 'Top', direction: up, features: [], groups: [] }],
      doneRegions: [],
    })
    await startPlan('workspace-1', ready as never, 'tp_key')
    expect(mocks.queueToolpaths.mock.calls[0]![2].planSpec).toEqual({
      preparationId: 'b2',
      setups: [{ direction: up, workholding: 'syntheticVise' }],
    })
  })

  it('states done faces by region, on the analysis of the kernel that numbered them, and no setup with none', async () => {
    mocks.queueToolpaths.mockResolvedValue({ planJobId: 'job-6', planId: 'plan-2' })
    mocks.getPartReport.mockResolvedValue({
      preparationId: 'b2',
      kernelVersion: '0.18.0',
      features: [],
    })
    drafted({
      partId: 'part-1',
      // Every folder removed after being planned from a statement: nothing to state now.
      setups: [],
      doneRegions: [4, 9],
      doneKernelVersion: '0.18.0',
      kernelVersion: '0.18.0',
    })
    await startPlan('workspace-1', ready as never, 'tp_key')
    const body = mocks.queueToolpaths.mock.calls[0]![2]
    expect(body.planSpec).toEqual({ preparationId: 'b2', skippedRegions: [4, 9] })
    expect(body).not.toHaveProperty('doneRegions')
    expect(body).not.toHaveProperty('setupPlan')
  })

  describe('a fixed box, kept in the part’s axes', () => {
    const box = (x: number, y: number, z: number) => ({
      mode: 'fixedBox' as const,
      dimensions: { x, y, z },
      position: 'offsetFromTop' as const,
      positionOffset: 1,
    })
    const boxed = { ...ready, machiningStock: box(203.2, 31.75, 82.55) }
    const facing = (direction: { x: number; y: number; z: number }) =>
      drafted({
        partId: 'part-1',
        setups: [{ id: 's-1', name: 'Side', direction, features: [], groups: [] }],
        doneRegions: [],
      })
    beforeEach(() => {
      mocks.currentPart.mockResolvedValue(boxed)
      mocks.planOptionsFor.mockImplementation(async (_workspace, inputs) => ({
        stock: inputs.machiningStock,
      }))
      // Its setup stated by region, on its analysis.
      mocks.getPartReport.mockResolvedValue({
        preparationId: 'b2',
        kernelVersion: null,
        features: [],
      })
    })

    it('is sent turned into the first folder’s frame, its offset as it is', async () => {
      mocks.queueToolpaths.mockResolvedValue({ planJobId: 'job-8', planId: 'plan-2' })
      facing({ x: 0, y: -1, z: 0 })
      await startPlan('workspace-1', boxed as never, 'tp_key')
      expect(mocks.queueToolpaths.mock.calls[0]![2]).toMatchObject({
        stock: box(203.2, 82.55, 31.75),
      })
    })

    it('is not sent without a first folder facing along an axis: a failed run says why', async () => {
      for (const draft of [null, { partId: 'part-1', setups: [], doneRegions: [] }]) {
        mocks.update.mockClear()
        drafted(draft)
        expect(await startPlan('workspace-1', boxed as never, 'tp_key')).toEqual({
          error: 'analysis_unavailable',
          message: NO_FIRST_SETUP,
          status: 409,
          fingerprint: partFingerprint(boxed as never, draft as never),
        })
        expect(moves().map(([, to]) => to)).toEqual(['sending', 'plan_failed'])
      }
      facing({ x: 0, y: 0.6, z: 0.8 })
      expect(await startPlan('workspace-1', boxed as never, 'tp_key')).toMatchObject({
        message: TILTED_FIRST_SETUP,
      })
      expect(mocks.queueToolpaths).not.toHaveBeenCalled()
    })

    it('a model read again queues no plan it can’t send: the part fails its plan once read', async () => {
      mocks.requeueAnalysis.mockResolvedValue({ jobId: 'job-analysis-2' })
      drafted(null)
      const unread = { ...boxed, pipeline: 'analysis_failed' }
      expect(await requestRun('workspace-1', 'tp_key', unread as never)).toEqual({
        jobId: 'job-analysis-2',
      })
      expect(mocks.queueToolpaths).not.toHaveBeenCalled()
      expect(mocks.update).toHaveBeenCalledWith(
        expect.anything(),
        { id: 'part-1' },
        expect.objectContaining({ analysisJobId: 'job-analysis-2', planJobId: null }),
      )
    })
  })

  it.each([
    [
      'refused as stated on another analysis',
      'stale_regions: the plan spec’s regions are those of preparation 1a',
    ],
    ['not sent for an analysis that numbers no regions', REGION_PLAN_REFUSALS.notAnalyzedByRegion],
  ])('reads the model again on Try again of a plan %s', async (_, pipelineError) => {
    mocks.requeueAnalysis.mockResolvedValue({ jobId: 'job-analysis-2' })
    mocks.queueToolpaths.mockResolvedValue({ planJobId: 'job-3', planId: 'plan-1' })
    const stale = { ...ready, pipeline: 'plan_failed', pipelineError }
    mocks.currentPart.mockResolvedValue(stale)
    expect(await requestRun('workspace-1', 'tp_key', stale as never)).toEqual({
      jobId: 'job-analysis-2',
    })
    expect(mocks.requeueAnalysis).toHaveBeenCalledWith('tp_key', 'engine-1')
  })

  it('sends under the hold as its Idempotency-Key, so a resend of it is not billed twice', async () => {
    mocks.queueToolpaths.mockResolvedValue({ planJobId: 'job-7', planId: 'plan-1' })
    await startPlan('workspace-1', ready as never, 'tp_key')
    const held = mocks.update.mock.calls.find(
      ([, , to]) => (to as { pipeline: string }).pipeline === 'sending',
    )
    const hold = (held?.[2] as { pipelineJobId: string } | undefined)?.pipelineJobId
    expect(hold).toEqual(expect.any(String))
    expect(mocks.queueToolpaths).toHaveBeenCalledWith('tp_key', 'engine-1', expect.anything(), hold)
  })

  it('keeps the hold alive while a slowed send waits, and lets it go once the send has gone', async () => {
    vi.useFakeTimers()
    try {
      let answer: (queued: { planJobId: string; planId: string }) => void = () => undefined
      mocks.queueToolpaths.mockImplementation(
        () =>
          new Promise((resolve) => {
            answer = resolve
          }),
      )
      const started = startPlan('workspace-1', ready as never, 'tp_key')
      await vi.waitFor(() => expect(mocks.queueToolpaths).toHaveBeenCalled())
      const hold = mocks.queueToolpaths.mock.calls[0]?.[3] as string
      /** The hold's stamps: its send still under way. */
      const stamps = () =>
        mocks.update.mock.calls.filter(
          ([, where, to]) =>
            (where as { pipelineJobId?: string }).pipelineJobId === hold &&
            Object.keys(to as object).join() === 'pipelineChangedAt',
        ).length

      // Past `SENDING_MS` in all, a stamp each quarter of it.
      await vi.advanceTimersByTimeAsync(KEEP_HELD_MS * 5)
      expect(stamps()).toBe(5)
      answer({ planJobId: 'job-7', planId: 'plan-7' })
      expect(await started).toEqual({ jobId: 'job-7' })
      await vi.advanceTimersByTimeAsync(KEEP_HELD_MS * 2)
      expect(stamps()).toBe(5)
    } finally {
      vi.useRealTimers()
    }
  })

  it('stops stamping a hold found gone: the part was failed as a lost send meanwhile', async () => {
    vi.useFakeTimers()
    try {
      let answer: (queued: { planJobId: string; planId: string }) => void = () => undefined
      mocks.queueToolpaths.mockImplementation(
        () =>
          new Promise((resolve) => {
            answer = resolve
          }),
      )
      const started = startPlan('workspace-1', ready as never, 'tp_key')
      await vi.waitFor(() => expect(mocks.queueToolpaths).toHaveBeenCalled())
      const calls = mocks.update.mock.calls.length
      mocks.update.mockResolvedValue({ affected: 0 })
      await vi.advanceTimersByTimeAsync(KEEP_HELD_MS * 3)
      // One stamp found it gone; none after.
      expect(mocks.update.mock.calls.length).toBe(calls + 1)
      answer({ planJobId: 'job-7', planId: 'plan-7' })
      // The job Toolpath took finds no hold to record it on.
      expect(await started).toBe('busy')
    } finally {
      vi.useRealTimers()
    }
  })

  it('makes the key of a plan sent with an analysis from its job: a UUID, the same each time', () => {
    expect(planKeyOf('job-analysis')).toBe('f085ed82-51ad-5dac-98ea-198191cd60c7')
    expect(planKeyOf('job-analysis')).toBe(planKeyOf('job-analysis'))
    expect(planKeyOf('job-other')).not.toBe(planKeyOf('job-analysis'))
    expect(planKeyOf('job-other')).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    )
  })

  describe('the run the inputs need', () => {
    const current = fingerprintOf(ready)

    it('asks, on Try again, the mesh of a stock body with no part that the part is cut from', async () => {
      // Asked whatever the run then needs: here, counted 0, nothing.
      const cut = {
        ...ready,
        pipeline: 'plan_failed',
        countOverride: 0,
        machiningStock: { mode: 'body' as const, bodyIndex: 3, shapeIndex: 1 },
      }
      await requestRun('workspace-1', 'tp_key', cut as never)
      expect(mocks.askStockShapeMeshes).toHaveBeenCalledWith('tp_key', [cut])
    })

    it('says a part not marked is not marked, not counted 0', async () => {
      const body = { ...ready, pipeline: 'plan_failed', unmarked: true }
      expect(await requestRun('workspace-1', 'tp_key', body as never)).toEqual({
        error: 'analysis_unavailable',
        message: NOT_MARKED,
        status: 409,
      })
      expect(mocks.requeueAnalysis).not.toHaveBeenCalled()
    })

    it('is nothing for a part counted 0 in its assembly, asked or not: it is not made', async () => {
      const unmade = { ...ready, pipeline: 'plan_failed', countOverride: 0 }
      expect(await requestRun('workspace-1', 'tp_key', unmade as never)).toEqual({
        error: 'analysis_unavailable',
        message: UNMADE,
        status: 409,
      })
      await runForPart('workspace-1', 'tp_key', { ...unmade, runFingerprint: 'fp-older' } as never)
      expect(mocks.queueToolpaths).not.toHaveBeenCalled()
      expect(mocks.requeueAnalysis).not.toHaveBeenCalled()
      expect(mocks.update).not.toHaveBeenCalled()
    })

    describe('a part counted 0 whose size a part made is priced from', () => {
      /** Shape 1 of its file, counted 0 — its only body is another part's stock — unmeasured. */
      const source = {
        ...ready,
        pipeline: 'analysis_failed',
        pipelineError: UNMADE,
        shapeIndex: 1,
        stockBodiesTaken: 1,
        length: null,
        width: null,
        height: null,
      }
      /** A part made, cut from a body of its shape. */
      const bracket = { shapeCount: 1, stockBodiesTaken: 0, countOverride: null }
      beforeEach(() => {
        mocks.currentPart.mockResolvedValue(source)
        mocks.requeueAnalysis.mockResolvedValue({ jobId: 'job-measure' })
      })

      it('has its model read on Try again, to measure it: billed, no plan, no run recorded', async () => {
        mocks.cutFrom.mockResolvedValue([bracket])

        expect(await requestRun('workspace-1', 'tp_key', source as never)).toEqual({
          jobId: 'job-measure',
        })

        expect(mocks.requeueAnalysis).toHaveBeenCalledWith('tp_key', 'engine-1')
        expect(mocks.queueToolpaths).not.toHaveBeenCalled()
        expect(mocks.planOptionsFor).not.toHaveBeenCalled()
        // Read only to measure it: none of its crib's tool libraries is put at Toolpath.
        expect(mocks.cribFusion).not.toHaveBeenCalled()
        // Held and recorded with no run of its inputs, so a count above 0 asks for its plan.
        const held = mocks.update.mock.calls.find(
          ([, , to]) => (to as { pipeline?: string }).pipeline === 'sending',
        )
        expect(held?.[2]).toMatchObject({ runFingerprint: null })
        expect(mocks.update).toHaveBeenCalledWith(
          expect.anything(),
          { id: 'part-1' },
          expect.objectContaining({
            analysisJobId: 'job-measure',
            planJobId: null,
            runFingerprint: null,
          }),
        )
      })

      it('is sized from its shape’s free display mesh on Try again, billing nothing', async () => {
        mocks.cutFrom.mockResolvedValue([bracket])
        mocks.sizingMesh.mockResolvedValue({ meshJobId: 'mesh-1' })

        expect(await requestRun('workspace-1', 'tp_key', source as never)).toEqual({
          jobId: 'mesh-1',
        })

        expect(mocks.sizingMesh).toHaveBeenCalledWith('tp_key', source)
        expect(mocks.requeueAnalysis).not.toHaveBeenCalled()
        expect(mocks.update).not.toHaveBeenCalled()
      })

      it('is sent nothing while its shape’s mesh is read, being read, or still to ask', async () => {
        mocks.cutFrom.mockResolvedValue([bracket])
        for (const meshStatus of ['pending', 'ready', null]) {
          mocks.shapeFindOne.mockResolvedValue({ enginePartId: 'engine-1', meshStatus })
          expect(await requestRun('workspace-1', 'tp_key', source as never)).toMatchObject({
            message: UNMADE,
          })
        }
        expect(mocks.requeueAnalysis).not.toHaveBeenCalled()
        expect(mocks.update).not.toHaveBeenCalled()
      })

      it('has its model read where no mesh will size it: none, failed, no Toolpath part', async () => {
        mocks.cutFrom.mockResolvedValue([bracket])
        for (const shape of [
          { enginePartId: 'engine-1', meshStatus: 'none' },
          { enginePartId: 'engine-1', meshStatus: 'failed' },
          { enginePartId: null, meshStatus: null },
        ]) {
          mocks.shapeFindOne.mockResolvedValue(shape)
          expect(await requestRun('workspace-1', 'tp_key', source as never)).toEqual({
            jobId: 'job-measure',
          })
        }
        expect(mocks.requeueAnalysis).toHaveBeenCalledTimes(3)
      })

      it('is available where its mesh, read already, sizes it now, and refused for now where Toolpath could not be asked', async () => {
        mocks.cutFrom.mockResolvedValue([bracket])
        mocks.sizingMesh.mockResolvedValueOnce('sized')
        expect(await requestRun('workspace-1', 'tp_key', source as never)).toBe('available')
        mocks.sizingMesh.mockResolvedValueOnce('later')
        expect(await requestRun('workspace-1', 'tp_key', source as never)).toEqual({
          error: 'analysis_unavailable',
          message: MESH_LATER,
          status: 429,
        })
        expect(mocks.requeueAnalysis).not.toHaveBeenCalled()
        expect(mocks.update).not.toHaveBeenCalled()
      })

      it('is sent nothing on a save', async () => {
        mocks.cutFrom.mockResolvedValue([bracket])

        await runForPart('workspace-1', 'tp_key', source as never)

        expect(mocks.requeueAnalysis).not.toHaveBeenCalled()
        expect(mocks.update).not.toHaveBeenCalled()
      })

      it('is sent nothing where only parts counted 0 are cut from it, or it is measured', async () => {
        mocks.cutFrom.mockResolvedValue([{ ...bracket, countOverride: 0 }])
        expect(await requestRun('workspace-1', 'tp_key', source as never)).toMatchObject({
          message: UNMADE,
        })
        mocks.cutFrom.mockResolvedValue([bracket])
        const measured = { ...source, length: '10', width: '10', height: '10' }
        mocks.currentPart.mockResolvedValue(measured)
        expect(await requestRun('workspace-1', 'tp_key', measured as never)).toMatchObject({
          message: UNMADE,
        })
        expect(mocks.requeueAnalysis).not.toHaveBeenCalled()
        expect(mocks.update).not.toHaveBeenCalled()
      })

      it('lands its analysis measured and planned nothing, failing its plan as not made', async () => {
        const analyzing = {
          ...source,
          pipeline: 'analyzing',
          pipelineJobId: 'job-measure',
          planJobId: null,
        }
        mocks.findWorkspacePart.mockResolvedValue(analyzing)
        mocks.jobAnswer.mockResolvedValue({ status: 'succeeded', error: null })

        await reconcile('workspace-1', 'part-1', 'tp_key')

        expect(mocks.measureNow).toHaveBeenCalledWith(analyzing, 'tp_key')
        expect(mocks.update).toHaveBeenCalledWith(
          expect.anything(),
          expect.objectContaining({ id: 'part-1', pipelineJobId: 'job-measure' }),
          expect.objectContaining({ pipeline: 'plan_failed', pipelineError: UNMADE }),
        )
        expect(mocks.queueToolpaths).not.toHaveBeenCalled()
        expect(mocks.requeueAnalysis).not.toHaveBeenCalled()
      })
    })

    it('is nothing while a run is on its way: the settle re-check asks for the newest inputs', async () => {
      for (const pipeline of ['sending', 'analyzing', 'planning']) {
        const part = { ...ready, pipeline, pipelineJobId: 'job-1', runFingerprint: 'fp-older' }
        expect(await requestRun('workspace-1', 'tp_key', part as never)).toBe('pending')
      }
      expect(mocks.queueToolpaths).not.toHaveBeenCalled()
      expect(mocks.requeueAnalysis).not.toHaveBeenCalled()
    })

    it('is nothing when the plan is of the inputs as they stand', async () => {
      mocks.estimateFindOne.mockResolvedValue({ baseline: { fingerprint: current } })
      expect(await requestRun('workspace-1', 'tp_key', ready as never)).toBe('available')
      expect(mocks.queueToolpaths).not.toHaveBeenCalled()
    })

    it('is a plan when there is none of them: never asked, or asked of older inputs', async () => {
      mocks.queueToolpaths.mockResolvedValue({ planJobId: 'job-9', planId: 'plan-2' })
      mocks.estimateFindOne.mockResolvedValue({ baseline: { fingerprint: 'fp-older' } })
      expect(
        await requestRun('workspace-1', 'tp_key', {
          ...ready,
          runFingerprint: 'fp-older',
        } as never),
      ).toEqual({ jobId: 'job-9' })
      expect(mocks.queueToolpaths).toHaveBeenCalledOnce()
    })

    it('sends again after a run of them that failed: failed is not pending', async () => {
      mocks.queueToolpaths.mockResolvedValue({ planJobId: 'job-9', planId: 'plan-2' })
      const failed = { ...ready, pipeline: 'plan_failed', planId: null, runFingerprint: current }
      expect(await requestRun('workspace-1', 'tp_key', failed as never)).toEqual({ jobId: 'job-9' })
    })

    it('sends nothing when, under the hold, the plan is of the inputs as they stand after all', async () => {
      // Decided from inputs moved on from the plan's; put back to them by the time the part is
      // held — a run landed, or an edit undone. Nothing is billed for a plan there already.
      mocks.estimateFindOne.mockResolvedValue({ baseline: { fingerprint: 'fp-older' } })
      mocks.findOneBy.mockImplementation(async (entity: { name: string }) =>
        entity.name === 'PartEstimate' ? { baseline: { fingerprint: current } } : null,
      )
      expect(await requestRun('workspace-1', 'tp_key', ready as never)).toBe('available')
      expect(mocks.queueToolpaths).not.toHaveBeenCalled()
      expect(moves()).toEqual([])
      // Priced without a plan of them under the hold: an estimate of the inputs is no plan of them.
      mocks.findOneBy.mockImplementation(async (entity: { name: string }) =>
        entity.name === 'PartEstimate'
          ? { baseline: { fingerprint: current, withoutPlan: true } }
          : null,
      )
      mocks.queueToolpaths.mockResolvedValue({ planJobId: 'job-9', planId: 'plan-2' })
      expect(await requestRun('workspace-1', 'tp_key', ready as never)).toEqual({ jobId: 'job-9' })
    })

    it('sends nothing for a part counted 0 under the hold, though it was made when the run was decided', async () => {
      // Try again decided on the part made; a count edit set it to 0 before the part was held.
      mocks.currentPart.mockResolvedValue({ ...ready, pipeline: 'plan_failed', countOverride: 0 })
      const failed = { ...ready, pipeline: 'plan_failed', planId: null, runFingerprint: current }
      expect(await requestRun('workspace-1', 'tp_key', failed as never)).toEqual({
        error: 'analysis_unavailable',
        message: UNMADE,
        status: 409,
      })
      expect(mocks.queueToolpaths).not.toHaveBeenCalled()
      expect(moves()).toEqual([])
      // Nor for a model read again.
      const unread = { ...ready, pipeline: 'analysis_failed', runFingerprint: current }
      expect(await requestRun('workspace-1', 'tp_key', unread as never)).toMatchObject({
        message: UNMADE,
      })
      expect(mocks.requeueAnalysis).not.toHaveBeenCalled()
    })

    it('sends for a part priced without its plan: an estimate of its inputs, but no plan of them', async () => {
      mocks.estimateFindOne.mockResolvedValue({
        baseline: { setups: [], withoutPlan: true, fingerprint: current },
      })
      mocks.queueToolpaths.mockResolvedValue({ planJobId: 'plan-new', planId: 'plan-2' })
      expect(await requestRun('workspace-1', 'tp_key', ready as never)).toEqual({
        jobId: 'plan-new',
      })
    })

    it('sends the draft as a new plan when the plan that failed was never written', async () => {
      // Refused before Toolpath wrote its plan (a stock refusal in validation): the part holds a
      // plan id with no plan behind it, so only a new plan gets past it.
      const failed = { ...ready, pipeline: 'plan_failed', analysisJobId: null }
      mocks.currentPart.mockResolvedValue(failed)
      const draft = {
        partId: 'part-1',
        setups: [{ id: 's-1', name: 'Top', direction: up, features: ['1f'], groups: [] }],
        doneRegions: [],
      }
      mocks.draftFindOneBy.mockResolvedValue(draft)
      drafted(draft)
      mocks.getPartReport.mockResolvedValue({
        preparationId: 'b2',
        kernelVersion: null,
        features: [
          { featureTag: '1f', regionIdxs: [3], featureType: 'pocket', machiningDirection: up },
        ],
      })
      mocks.queueToolpaths.mockResolvedValue({ planJobId: 'job-9', planId: 'plan-2' })
      expect(await requestRun('workspace-1', 'tp_key', failed as never)).toEqual({ jobId: 'job-9' })
      expect(mocks.queueToolpaths).toHaveBeenCalledWith(
        'tp_key',
        'engine-1',
        expect.objectContaining({ planSpec: expect.anything() }),
        expect.any(String),
      )
      expect(mocks.update).toHaveBeenCalledWith(
        expect.anything(),
        { id: 'part-1' },
        expect.objectContaining({ planId: 'plan-2', planJobId: 'job-9' }),
      )
    })

    it('plans afresh when the plan that failed is the one the part’s times came from', async () => {
      // The request died after Toolpath took the job, or its result did not match the stock: the
      // plan keeps its times until the new one's land.
      const failed = { ...ready, pipeline: 'plan_failed', analysisJobId: null }
      mocks.currentPart.mockResolvedValue(failed)
      mocks.estimateFindOne.mockResolvedValue({
        baseline: { setups: [], artifactRun: { planId: 'plan-1', jobId: 'job-old' } },
      })
      mocks.queueToolpaths.mockResolvedValue({ planJobId: 'job-10', planId: 'plan-2' })
      expect(await requestRun('workspace-1', 'tp_key', failed as never)).toEqual({
        jobId: 'job-10',
      })
      expect(mocks.queueToolpaths).toHaveBeenCalled()
    })

    it('reads a model Toolpath could not read again, with its plan, and waits on the analysis', async () => {
      mocks.requeueAnalysis.mockResolvedValue({ jobId: 'job-analysis-2' })
      mocks.queueToolpaths.mockResolvedValue({ planJobId: 'job-plan-2', planId: 'plan-2' })
      const unread = { ...ready, pipeline: 'analysis_failed' }
      expect(await requestRun('workspace-1', 'tp_key', unread as never)).toEqual({
        jobId: 'job-analysis-2',
      })
      expect(moves().map(([, to]) => to)).toEqual(['sending', 'analyzing'])
      expect(mocks.update).toHaveBeenCalledWith(
        expect.anything(),
        { id: 'part-1' },
        {
          analysisJobId: 'job-analysis-2',
          planJobId: 'job-plan-2',
          planId: 'plan-2',
          runFingerprint: current,
        },
      )
    })

    it('retries analysis using the current stock read after acquiring the sending hold', async () => {
      const stale = {
        ...ready,
        pipeline: 'analysis_failed',
        machiningStock: { mode: 'automaticFlatBar' },
      }
      const current = { ...stale, machiningStock: { mode: 'automaticRoundStock' } }
      mocks.currentPart.mockResolvedValue(current)
      mocks.planOptionsFor.mockImplementation(async (_workspace, inputs) => ({
        stock: inputs.machiningStock,
      }))
      mocks.requeueAnalysis.mockResolvedValue({ jobId: 'analysis-new' })
      mocks.queueToolpaths.mockResolvedValue({ planJobId: 'plan-new', planId: 'plan-2' })
      await requestRun('workspace-1', 'tp_key', stale as never)
      expect(mocks.queueToolpaths).toHaveBeenCalledWith(
        'tp_key',
        'engine-1',
        { stock: current.machiningStock },
        expect.any(String),
      )
      expect(mocks.holdRevision.mock.invocationCallOrder[0]).toBeLessThan(
        mocks.currentPart.mock.invocationCallOrder[0]!,
      )
    })

    it('sends a fresh plan for a failed part with no plan', async () => {
      const failed = { ...ready, pipeline: 'plan_failed', planId: null, analysisJobId: null }
      mocks.queueToolpaths.mockResolvedValue({ planJobId: 'job-4', planId: 'plan-2' })
      expect(await requestRun('workspace-1', 'tp_key', failed as never)).toEqual({ jobId: 'job-4' })
    })
  })

  describe('the run a persist asks for', () => {
    const current = fingerprintOf(ready)
    const refusal = { planJobId: null, planId: null, status: 402, message: 'Out of credits' }
    /** Times of older inputs, from the part's plan. */
    const older = {
      baseline: { fingerprint: 'fp-older', artifactRun: { planId: 'plan-1', jobId: 'job-old' } },
    }
    /** How the part reads, timed from older inputs, with the columns of its last pipeline move. */
    const reads = (part: object, moved = true) => {
      const to = moved
        ? mocks.update.mock.calls
            .filter(([, where]) => 'pipelineJobId' in (where as object))
            .at(-1)![2]
        : {}
      return standingsFrom(
        [{ ...part, ...(to as object) } as StatePart],
        new Map([['part-1', { baseline: { fingerprint: 'fp-older', withoutPlan: false } }]]),
        new Map(),
        new Map(),
        [],
      ).get('part-1')
    }
    beforeEach(() => {
      vi.spyOn(log, 'warn').mockImplementation(() => undefined)
      vi.spyOn(log, 'error').mockImplementation(() => undefined)
      mocks.estimateFindOne.mockResolvedValue(older)
    })

    it('records a refusal as a failed run of the inputs, which reads failed with Toolpath’s words', async () => {
      mocks.queueToolpaths.mockResolvedValue(refusal)
      mocks.findWorkspacePart.mockResolvedValue({
        ...ready,
        pipeline: 'plan_failed',
        pipelineError: 'Out of credits',
        runFingerprint: current,
      })
      await runForPart('workspace-1', 'tp_key', { ...ready, runFingerprint: 'fp-older' } as never)
      await sendsSettled()
      expect(mocks.queueToolpaths).toHaveBeenCalledOnce()
      expect(reads(ready)).toMatchObject({
        state: { kind: 'update_failed', error: 'Out of credits' },
        plan: 'failed',
      })
    })

    it('asks once more for inputs persisted during the refused send’s hold, then stops', async () => {
      const moved = { ...ready, materialId: 'brass' }
      const movedTo = fingerprintOf(moved)
      // Refused for the inputs read under the hold; by then a persist had moved them on.
      mocks.queueToolpaths
        .mockResolvedValueOnce(refusal)
        .mockResolvedValueOnce({ planJobId: 'job-2', planId: 'plan-2' })
      mocks.findWorkspacePart.mockResolvedValue({
        ...moved,
        pipeline: 'plan_failed',
        pipelineError: 'Out of credits',
        runFingerprint: current,
      })
      mocks.currentPart.mockResolvedValueOnce(ready).mockResolvedValue(moved)
      await runForPart('workspace-1', 'tp_key', ready as never)
      await sendsSettled()
      expect(mocks.queueToolpaths).toHaveBeenCalledTimes(2)
      expect(mocks.update).toHaveBeenCalledWith(
        expect.anything(),
        { id: 'part-1' },
        expect.objectContaining({ runFingerprint: movedTo }),
      )

      // Refused again: recorded for the newest inputs, which the re-check then finds are the run's.
      vi.clearAllMocks()
      mocks.update.mockResolvedValue({ affected: 1 })
      mocks.holdRevision.mockResolvedValue('open')
      mocks.planOptionsFor.mockResolvedValue({ materialId: 'm' })
      mocks.draftFindOneBy.mockResolvedValue(null)
      mocks.estimateFindOne.mockResolvedValue(older)
      mocks.queueToolpaths.mockResolvedValue(refusal)
      mocks.findWorkspacePart
        .mockResolvedValueOnce({ ...moved, pipeline: 'plan_failed', runFingerprint: current })
        .mockResolvedValue({ ...moved, pipeline: 'plan_failed', runFingerprint: movedTo })
      mocks.currentPart.mockResolvedValueOnce(ready).mockResolvedValue(moved)
      await runForPart('workspace-1', 'tp_key', ready as never)
      await sendsSettled()
      expect(mocks.queueToolpaths).toHaveBeenCalledTimes(2)
      expect(reads(moved)).toMatchObject({ plan: 'failed' })
    })

    it('sends nothing for a persist that left a failed run’s inputs as they were: Try again does', async () => {
      const failed = {
        ...ready,
        pipeline: 'plan_failed',
        pipelineError: 'Out of credits',
        runFingerprint: current,
      }
      await runForPart('workspace-1', 'tp_key', failed as never)
      await sendsSettled()
      expect(mocks.queueToolpaths).not.toHaveBeenCalled()
      expect(mocks.update).not.toHaveBeenCalled()
      expect(reads(failed, false)).toMatchObject({
        state: { kind: 'update_failed', error: 'Out of credits' },
        plan: 'failed',
      })

      mocks.queueToolpaths.mockResolvedValue({ planJobId: 'job-3', planId: 'plan-3' })
      expect(await requestRun('workspace-1', 'tp_key', failed as never)).toEqual({ jobId: 'job-3' })
      expect(mocks.queueToolpaths).toHaveBeenCalledOnce()
    })

    it('returns before the send resolves, sending it behind the persist', async () => {
      let answer: (queued: { planJobId: string; planId: string }) => void = () => undefined
      mocks.queueToolpaths.mockImplementation(
        () =>
          new Promise((resolve) => {
            answer = resolve
          }),
      )
      await runForPart('workspace-1', 'tp_key', { ...ready, runFingerprint: 'fp-older' } as never)
      await vi.waitFor(() => expect(mocks.queueToolpaths).toHaveBeenCalled())
      expect(moves().map(([, to]) => to)).toEqual(['sending'])
      answer({ planJobId: 'job-9', planId: 'plan-9' })
      await sendsSettled()
      expect(moves().map(([, to]) => to)).toEqual(['sending', 'planning'])
    })

    it('never throws: a persist stands though its run could not be asked for', async () => {
      mocks.queueToolpaths.mockRejectedValue(new Error('Toolpath is down'))
      await expect(
        runForPart('workspace-1', 'tp_key', { ...ready, runFingerprint: 'fp-older' } as never),
      ).resolves.toBeUndefined()
      await sendsSettled()
      expect(log.error).toHaveBeenCalled()
      // Put back as it was: nothing was recorded of a send that never got an answer.
      expect(moves().map(([, to]) => to)).toEqual(['sending', 'ready'])
    })
  })
})
