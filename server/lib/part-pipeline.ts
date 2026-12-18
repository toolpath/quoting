import { createHash, randomUUID } from 'node:crypto'
import { ResponseError, type PlanSpec } from '@toolpath/api'
import {
  type DraftPlanSpec,
  outOfReach,
  sameDirection,
  sendsTilt,
  type DraftSetup,
  gripHeld,
  type Workholding,
  planSpecOf,
  setupGroupsOf,
  staleCustomOf,
  staleThreadsOf,
  type SpecFeature,
} from '@toolpath/plan'
import { In, IsNull, LessThan, type EntityManager } from 'typeorm'
import {
  holdingOf,
  landingWithdrawsApproval,
  partMade,
  type ArtifactRun,
  type ArtifactState,
  partArtifactsOf,
  type PartPipeline,
  type PartStage,
  type AssemblyApproval,
  type PartState,
  partStateOf,
  runStatusOf,
} from '@toolpath/quoting'
import {
  baselineFacts,
  changedFrom as changedFromRule,
  draftDone,
  hasPlanned,
  inspectedStep,
  jobStep,
  MODEL_SEND_LOST,
  notQueued,
  runDecision,
  type RunFacts,
  SENDING_MS,
  stockOf,
  stockSent,
  timesChangedFrom as timesChangedFromRule,
  timesStep,
  toolpathHas,
  type DoneRegions,
} from '@toolpath/quoting/pipeline'
import {
  echoesStock,
  planFailureWords,
  REGION_PLAN_REFUSALS,
  SETUP_REFUSALS,
  STOCK_BODY_REFUSALS,
  UNREADABLE_PLAN,
  stockBodyIndexOf,
  tiltByProfile,
  type SentStock,
} from '@toolpath/quoting/inputs'
import type { EnginePlanWithLibraries } from '../../src/plan/plan-tool-library'
import { sameRuleSetIds } from '../../src/common/dfm-rule-sets'
import { getDb } from '../data/db'
import { Assembly } from '../data/entities/assembly'
import { Part } from '../data/entities/part'
import { PartEstimate } from '../data/entities/part-estimate'
import {
  engineClient,
  getEnginePlan,
  getPartReport,
  readPlan,
  retryAfterOf,
  inspectFile,
  makeFileParts,
  readFile,
  requeueAnalysis,
  queueToolpaths,
  unanswered,
  isTransient,
  UploadError,
  type EngineMachine,
  type EngineToolLibrary,
  type JobUpdate,
  type PlanOptions,
  type QueuedPlan,
  type SyntheticTool,
} from './engine'
import {
  COPY_REFUSALS,
  cribFusion,
  joinedFusion,
  planToolLibraries,
  refusedCopies,
  supersedeEngineToolLibraries,
  toolLibraryLabels,
  toolLibraryRefusalWords,
  type CribFusion,
} from './engine-tool-libraries'
import { sendDetached } from './detached-sends'
import { followJob, releaseJobs } from './job-stream'
import { engineBudget, SLOWED_WAIT_MAX_MS } from './engine-budget'
import { jsonBytes, readPartArtifact, storePartArtifact } from './part-artifacts'
import { findWorkspacePart } from './workspace-records'
import { measureNow } from './part-measurements'
import { withHolds } from './baseline-holds'
import { assemblyApprovals, NO_ASSEMBLY, withdrawApproval } from './assembly-approvals'
import { shapeNameOf, shapesOf, uploadName } from './part-files'
import {
  defaultMarks,
  linkShapes,
  shapeRowsOf,
  writeShapes,
  type ShapeMark,
} from './assembly-shapes'
import { askStockShapeMeshes, requestShapeMeshes, sizingMesh } from './shape-meshes'
import { awaitsStockSize, sizeNeeded, stockBodyParts, type Shaped } from './stock-body-size'
import { checkPartOrNull, recheckChangedRules, withAdjustments } from './part-dfm'
import {
  partFingerprint,
  plannedDraft,
  plannedDraftsFor,
  readPlannedDraft,
  type DraftRow,
  type FingerprintPart,
  type DraftPart,
  type PlannedDraft,
  sentDraft,
} from './plan-hash'

export {
  baselineFacts,
  hasPlanned,
  isWaitingPart,
  SENDING_MS,
  toolpathHas,
} from '@toolpath/quoting/pipeline'
import {
  fallbackStock,
  machineProfiles,
  missingSetupProfile,
  planOptionsFor,
  type PartInputs,
  type PartPlanOptions,
} from './profiles'
import { partDefaultsFor } from './profile-line-items'
import { baselineRun } from '../../src/common/playback-artifacts'
import { holdRevision, unsendRevision } from './revision-holds'
import { insertShapeParts } from './shape-parts'
import { failure, log } from '../log'
import { UUID } from './uuid'
import { isObject } from '../../src/common/is-record'

/*
  A part's pipeline at Toolpath, as one stored state (see `@toolpath/quoting`, part-state).

  Only this file moves it, and every move names the job it moves from: a part sent again has a new
  job, so the answer to an old one finds nothing to move. Nothing here runs on its own — a part is
  moved on when somebody asks about it (`reconcile`), which the quote's stream does whenever a job
  it covers has news, and every few seconds while anybody has the quote open, and every read of a
  waiting part does too. What Toolpath says of a job is heard on its event stream
  (`job-stream.ts`), followed only while somebody asks: the quote's stream for as long as it is
  open and the part waits on the job, a read for as long as it reads.

  What is sent is the part's inputs as they stand — its constraints, ignored faces, stock, material,
  machine and tool crib — fingerprinted (`fingerprintOf`); the run records the fingerprint, and the
  times it lands are stamped with it. One metered run per persisted fingerprint, never two in
  flight: a persist asks for a run (`requestRun`), which sends only when nothing is on its way and
  no times are there for those inputs, and a run that settles asks again for the newest inputs.
*/

/** Why Toolpath would not start a plan: its words, and the status to answer with. */
export interface AnalysisUnavailable {
  error: 'analysis_unavailable'
  message: string
  status: number
  /**
   * The fingerprint of the inputs refused, recorded as a failed run of them (`runFingerprint`);
   * absent where the refusal came before anything was sent, and nothing was recorded.
   */
  fingerprint?: string
}

/**
 * A part's pipeline refused a move: somebody else moved it first, or it is waiting already — or its
 * revision closed.
 */
export type PipelineRefusal = 'busy' | 'locked'

interface Move {
  pipeline: PartPipeline
  jobId: string | null
  error?: string | null
  /**
   * The run the move records: the fingerprint it was asked for, or null for one from before runs
   * were stamped. Left as it is when absent.
   */
  runFingerprint?: string | null
}

/**
 * Move the part's pipeline, only from the job it is waiting on (null: waiting on nothing). False
 * when the part has moved on — sent again, or answered by another reader first.
 */
export const movePipeline = async (
  manager: EntityManager,
  partId: string,
  from: string | null,
  to: Move,
  /**
   * What else must still hold: the pipeline it waits in, where waiting on the job alone could be
   * another; and that it has not moved, or been stamped, since `changedBefore` — a lost send only
   * while it is still lost.
   */
  guard: { pipeline?: PartPipeline; changedBefore?: Date } = {},
): Promise<boolean> => {
  const result = await manager.update(
    Part,
    {
      id: partId,
      pipelineJobId: from ?? IsNull(),
      ...(guard.pipeline ? { pipeline: guard.pipeline } : {}),
      ...(guard.changedBefore ? { pipelineChangedAt: LessThan(guard.changedBefore) } : {}),
    },
    {
      pipeline: to.pipeline,
      pipelineJobId: to.jobId,
      pipelineError: to.error ?? null,
      pipelineChangedAt: new Date(),
      // Says this release moved it, while pods of the one before still run.
      pipelineMoves: () => '"pipelineMoves" + 1',
      // Every move is to a new job, or to none: what the old one had planned is no longer news.
      plannedJobId: null,
      ...(to.runFingerprint === undefined ? {} : { runFingerprint: to.runFingerprint }),
    },
  )
  return (result.affected ?? 0) > 0
}

/**
 * What a held send is asked for: the part and its draft as planned (`plannedDraft`), as they stand
 * under the hold — read there rather than from a stale tab — and their fingerprint, which the hold
 * is recorded as asked for.
 */
interface HeldRequest {
  current: Part
  draft: PlannedDraft
  fingerprint: string
  /**
   * Its model read only, to measure it: a part counted 0 whose size a part made is priced from
   * (`sizeNeeded`). Nothing is planned, and no run of its inputs is recorded, so a count above 0
   * asks for its plan.
   */
  measureOnly: boolean
}

/** A plan's options, and the Fusion libraries at Toolpath they name: its cribs', in turn. */
interface PlanSent {
  options: PlanOptions
  fusion: CribFusion
}

/**
 * The request's options, from the inputs read under the hold: one plan spec, each of its setups
 * stating its machine, crib and workholding (`sentSetups`), or — a draft of no setups — the part's
 * own machine and crib, as a part was always planned (`resolvedOptions`). A plan is always new, so
 * it is told only what there is. The stock is sent as Toolpath reads it (`stockRequest`): a fixed
 * box, kept in the part's axes, turned into the frame of the first setup — or, where it can't be,
 * why, and nothing is sent. The plan spec is stated by region (`specOf`). Each crib's Fusion
 * libraries go as their copies at Toolpath, resolved before the hold was taken (`before`,
 * `cribFusion`) — again here only where a crib read under the hold names others — or, where one
 * could not be sent, why, and nothing is sent. A draft that can't be read is refused
 * (`UNREADABLE_PLAN`), never planned as stating nothing.
 */
const optionsOf = async (
  workspaceId: string,
  apiKey: string,
  { current, draft: held }: HeldRequest,
  before: ReadonlyArray<CribFusion> = [],
): Promise<PlanSent | string> => {
  // Never planned as stating nothing, as it is read: the person's plan is not that.
  if (held.unreadable) {
    return UNREADABLE_PLAN
  }
  const draft = sentDraft(held) ?? held
  const stock = stockSent(current, draft)
  if (typeof stock === 'string') {
    return stock
  }
  const spec = await specOf(current, apiKey, draft)
  if (typeof spec === 'string') {
    return spec
  }
  if (spec !== null && 'setups' in spec) {
    return sentSetups(workspaceId, apiKey, current, draft, spec, stock, before)
  }
  const own = await resolvedOptions(
    workspaceId,
    apiKey,
    {
      materialId: current.materialId,
      machineProfileId: current.machineProfileId,
      toolCrib: current.toolCrib,
    },
    before,
  )
  return typeof own === 'string'
    ? own
    : {
        options: {
          ...own.options,
          ...(stock ? { stock } : {}),
          ...(spec === null ? {} : 'doneRegions' in spec ? spec : { planSpec: spec }),
        },
        fusion: own.fusion,
      }
}

/**
 * The draft's plan spec (`planSpecOf`), stated by region on the part's analysis (`preparationId`) —
 * or none, where the draft states nothing (`statesByRegion`): the part plans freely. A draft of no
 * setups that ignores faces or states threads says them in a spec of no setups, which lets Toolpath
 * add any. Refused where its analysis numbers no regions (`notAnalyzedByRegion`), where ignored
 * faces, custom features or threads were made under another analysis, and as `specRefusal` says. A
 * report that can't be read throws, for the send to be tried again rather than stated on an older
 * one. Except a draft of no setups that ignores faces and states nothing else, sent as it always
 * was where its analysis can't state them by region — one that numbers no regions, or a report that
 * can't be read, logged — as the request's `doneRegions` (`OldDone`).
 */
const specOf = async (
  current: Part,
  apiKey: string,
  draft: DraftRow,
): Promise<PlanSpec | null | string | OldDone> => {
  if (!statesByRegion(draft)) {
    return null
  }
  const doneAlone = draft.setups.length === 0 && (draft.threads?.length ?? 0) === 0
  const analysis = doneAlone
    ? await regionsOf(current, apiKey).catch((error: unknown) => {
        log.warn('A part’s report could not be read; its ignored faces go as before', {
          partId: current.id,
          ...failure(error),
        })
        return null
      })
    : await regionsOf(current, apiKey)
  if (!analysis) {
    const done = draftDone(draft)
    return doneAlone && done ? { doneRegions: done } : REGION_PLAN_REFUSALS.notAnalyzedByRegion
  }
  // Ignored faces carry the kernel that numbered them, not a `preparationId`: under another
  // kernel's analysis they'd name other faces, which the Engine can't tell from the spec (it checks
  // only its `preparationId`), so the plan is refused here.
  const done = draftDone(draft)
  if (
    done &&
    analysis.kernelVersion &&
    done.kernelVersion &&
    done.kernelVersion !== analysis.kernelVersion
  ) {
    return REGION_PLAN_REFUSALS.staleIgnored
  }
  // So are custom features made under another analysis (D-44).
  if (staleCustomOf(draft.setups, analysis.preparationId).length > 0) {
    return REGION_PLAN_REFUSALS.staleCustom
  }
  // And threads stated under another analysis: their regions name other faces now.
  if (staleThreadsOf(draft.threads, analysis.preparationId).length > 0) {
    return REGION_PLAN_REFUSALS.staleThreads
  }
  const stated = planSpecOf(
    {
      setups: [...draft.setups],
      mayAddSetups: draft.mayAddSetups,
      done: [...draft.doneRegions],
      threads: draft.threads ? [...draft.threads] : [],
    },
    analysis.preparationId,
    analysis.features,
  )
  // Its `featureType` is the report's string, which the SDK types as its enum.
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the SDK types featureType as its enum; the report's own string is sent back as Toolpath wrote it, a type newer than the SDK included
  return specRefusal(stated) ?? (stated.spec as PlanSpec)
}

/** Faces ignored, sent as Toolpath took them before plan specs: the request's `doneRegions`. */
interface OldDone {
  doneRegions: DoneRegions
}

/**
 * Inputs as Toolpath plans them (`planOptionsFor`), their crib's Fusion libraries resolved to their
 * copies at Toolpath (`cribFusion`, one of `before` where it names the same), or why one could not
 * be sent.
 */
const resolvedOptions = async (
  workspaceId: string,
  apiKey: string,
  inputs: PartInputs,
  before: ReadonlyArray<CribFusion>,
): Promise<{ options: PartPlanOptions; fusion: CribFusion } | string> => {
  const fusion = await cribFusion(workspaceId, apiKey, inputs.toolCrib, before)
  const { sent } = fusion
  if ('unsent' in sent) {
    return sent.message
  }
  return { options: await planOptionsFor(workspaceId, inputs, sent), fusion }
}

/**
 * Why a plan spec can't be sent, or null: a pin the report doesn't have can't be stated by its
 * regions — left out, the plan would quietly drop it — and a spec of more regions than Toolpath
 * takes is refused.
 */
const specRefusal = (spec: Pick<DraftPlanSpec, 'unstated' | 'tooManyRegions'>): string | null => {
  if (spec.unstated.length > 0) {
    return REGION_PLAN_REFUSALS.unstatedPins
  }
  return spec.tooManyRegions ? REGION_PLAN_REFUSALS.tooManyRegions : null
}

/**
 * The draft's plan spec, one stated setup per draft setup (`planSpecOf`), each stating its machine,
 * crib, workholding and any vise grip — machine and crib resolved as a part's are (`resolvedOptions`), once for each
 * group of setups (`setupGroupsOf`) — with the libraries of every crib sent (`joinedFusion`). A 3+2
 * setup's machine goes with its `maxTiltDeg` (`sendsTilt`), a 3 axis setup's without, or Toolpath
 * would tilt it on its own: a group is one or the other. At the top only the part's material, the
 * fallback tools and its stock: no setup takes the request's machine, crib or workholding. A machine
 * or tool library that is not the workspace's, named by a setup a person saved (`stated`), refuses
 * the plan before anything is sent (`missingSetupProfile`): the setup names it on purpose. Setups
 * read from the part plan without what is gone, as the part always did. So does a feature stated
 * from a direction its setup's machine does not tilt to (`outOfReach`; `setupBeyondTilt`), and a
 * 3+2 setup whose machine runs 3+2 no more (`setupMachineNoTilt`), and groups one after another
 * resolving to the same settings that hold one direction between them (`joinsDirectionTwice`),
 * which Toolpath would plan, billed, only to refuse or to plan otherwise than grouped here.
 */
const sentSetups = async (
  workspaceId: string,
  apiKey: string,
  current: Part,
  draft: PlannedDraft,
  spec: PlanSpec,
  stock: SentStock | null,
  before: ReadonlyArray<CribFusion>,
): Promise<PlanSent | string> => {
  const groups = setupGroupsOf(draft.setups)
  const machines = await machineProfiles.findMany(
    workspaceId,
    draft.setups.flatMap((setup) =>
      UUID.test(setup.machineProfileId) ? [setup.machineProfileId] : [],
    ),
  )
  if (draft.stated) {
    for (const group of groups) {
      const missing = await missingSetupProfile(workspaceId, group[0]!)
      if (missing) {
        return missing === 'machine'
          ? REGION_PLAN_REFUSALS.setupMachineGone
          : REGION_PLAN_REFUSALS.setupLibraryGone
      }
    }
  }
  if (outOfReach(draft.setups, tiltByProfile(machines)).length > 0) {
    return REGION_PLAN_REFUSALS.setupBeyondTilt
  }
  const settings: Array<{
    machine?: EngineMachine
    toolCrib: Array<EngineToolLibrary>
    workholding: Workholding
  }> = []
  const fusions: Array<CribFusion> = []
  for (const group of groups) {
    const first = group[0]!
    const own = await resolvedOptions(
      workspaceId,
      apiKey,
      {
        materialId: current.materialId,
        machineProfileId: first.machineProfileId === '' ? null : first.machineProfileId,
        toolCrib: first.toolCrib,
      },
      [...before, ...fusions],
    )
    if (typeof own === 'string') {
      return own
    }
    // An uploaded library not the workspace's is left out where its crib resolves: refused, as
    // above.
    if (draft.stated && own.fusion.versions.length < own.fusion.named.length) {
      return REGION_PLAN_REFUSALS.setupLibraryGone
    }
    fusions.push(own.fusion)
    const { machine, toolCrib } = own.options
    const maxTiltDeg = sendsTilt(first) ? tiltByProfile(machines)(first.machineProfileId) : null
    if (maxTiltDeg === 0) {
      return REGION_PLAN_REFUSALS.setupMachineNoTilt
    }
    settings.push({
      ...(machine
        ? { machine: maxTiltDeg !== null && maxTiltDeg > 0 ? { ...machine, maxTiltDeg } : machine }
        : {}),
      toolCrib,
      workholding: first.workholding,
    })
  }
  // Compared with the grip each group is held with, as the Engine groups: none stated is the default.
  const held = groups.map((group, at) => ({ ...settings[at], grip: gripHeld(group[0]!) }))
  if (joinsDirectionTwice(groups, held)) {
    return REGION_PLAN_REFUSALS.directionTwice
  }
  const groupOf = groups.flatMap((members, group) => members.map(() => group))
  // The part's own inputs, planned with no machine, and no crib or workholding any setup takes.
  const {
    toolCrib: _crib,
    workholding: _held,
    machine: _none,
    ...part
  } = await planOptionsFor(workspaceId, {
    materialId: current.materialId,
    machineProfileId: null,
    toolCrib: [],
  })
  return {
    options: {
      ...part,
      ...(stock ? { stock } : {}),
      // Each setup's crib and machine are the Engine's own shapes, which the SDK types as its own.
      planSpec: {
        ...spec,
        setups: (spec.setups ?? []).map((setup, at) => ({ ...setup, ...settings[groupOf[at]!] })),
      },
    },
    fusion: joinedFusion(fusions),
  }
}

/**
 * Whether groups one after another that resolve to the same settings — a crib that only gains the
 * workspace's fallback library, say, resolving as another — hold one direction between them: the
 * Engine groups by the settings sent, so it would plan them as one group and refuse the job,
 * billed. Each group is `settings` at its place.
 */
const joinsDirectionTwice = (
  groups: ReadonlyArray<ReadonlyArray<DraftSetup>>,
  settings: ReadonlyArray<unknown>,
): boolean => {
  let held: Array<DraftSetup> = []
  return groups.some((members, at) => {
    held =
      at > 0 && JSON.stringify(settings[at]) === JSON.stringify(settings[at - 1])
        ? [...held, ...members]
        : [...members]
    return held.some((setup, index) =>
      held.slice(index + 1).some((other) => sameDirection(other.direction, setup.direction)),
    )
  })
}

/**
 * The Fusion libraries of each crib the part plans with, at Toolpath (`cribFusion`), resolved
 * before a hold is taken: unmetered, but it can take a while. Its setups' cribs, a group's at a
 * time (`setupGroupsOf`), or with none the part's own. A crib whose library could not be sent is
 * resolved again under the hold, and refused there.
 */
const planFusions = async (
  workspaceId: string,
  apiKey: string,
  part: Part,
): Promise<Array<CribFusion>> => {
  const { setups } = await readPlannedDraft(part)
  const cribs =
    setups.length > 0 ? setupGroupsOf(setups).map((group) => group[0]!.toolCrib) : [part.toolCrib]
  const fusions: Array<CribFusion> = []
  for (const crib of cribs) {
    fusions.push(await cribFusion(workspaceId, apiKey, crib, [...fusions]))
  }
  return fusions
}

/**
 * A plan Toolpath refused for a copy of one of its cribs' tool libraries it can no longer plan with
 * (`COPY_REFUSALS`: expired, gone, never uploaded, uploaded again), sent once more: the copy it
 * names superseded — every copy sent, where it names none (`refusedCopies`) — new ones made — or why one could not be — and the plan sent again under the
 * same key, which Toolpath refused before recording anything under it. A second such refusal is
 * answered as it came, never sent again. Any other answer is as it came. With the libraries the
 * answer was to: a refusal names one by them (`toolLibraryRefusalWords`).
 */
const withNewCopies = async (
  workspaceId: string,
  apiKey: string,
  enginePartId: string,
  request: HeldRequest,
  { fusion }: PlanSent,
  queued: QueuedPlan,
  key: string,
): Promise<{ queued: QueuedPlan; fusion: CribFusion } | string> => {
  if (!queued.code || !COPY_REFUSALS.has(queued.code)) {
    return { queued, fusion }
  }
  const refused = refusedCopies(queued.message, fusion)
  await supersedeEngineToolLibraries(workspaceId, refused.versionIds, refused.toolLibraryIds)
  const again = await optionsOf(workspaceId, apiKey, request)
  if (typeof again === 'string') {
    return again
  }
  return {
    queued: await queueToolpaths(apiKey, enginePartId, again.options, key),
    fusion: again.fusion,
  }
}

/**
 * Whether the draft states anything a plan spec, numbered by a part's analysis, says — a setup,
 * ignored faces, threads — so the plan sent depends on its report (`regionsOf`), not on the inputs
 * alone. One stating none plans the part freely, with its own machine and crib.
 */
const statesByRegion = (draft: DraftRow): boolean =>
  draft.setups.length > 0 || draft.doneRegions.length > 0 || (draft.threads?.length ?? 0) > 0

/** A part's analysis as region plans read it. */
interface RegionAnalysis {
  preparationId: string
  kernelVersion: string | null
  features: Array<SpecFeature>
}

/**
 * The analysis a part's regions are numbered by: its report's `preparationId`, kernel and
 * features — Toolpath's, as the analysis the send waited for left it, else the copy stored here
 * where Toolpath has none now (404, 409), as `GET /api/parts/:id/report` reads it. The stored copy
 * is written only as a report passes through, so it can be older than the analysis: Toolpath not
 * answering throws instead, for the send to be tried again rather than stated on an older one.
 * Null for a report with no `preparationId`, a part analyzed before them, which stays so; with
 * neither report nor copy, it throws too.
 */
/** A feature of the report as a plan by region states it: its tag, regions, type and direction. */
const isSpecFeature = (value: unknown): value is SpecFeature =>
  isObject(value) &&
  typeof value.featureTag === 'string' &&
  Array.isArray(value.regionIdxs) &&
  typeof value.featureType === 'string' &&
  isObject(value.machiningDirection)

const regionsOf = async (part: Part, apiKey: string): Promise<RegionAnalysis | null> => {
  const read = (report: unknown): RegionAnalysis | null => {
    const body = isObject(report) ? report : {}
    const features: unknown = body.features
    if (
      typeof body.preparationId !== 'string' ||
      !body.preparationId ||
      !Array.isArray(features) ||
      !features.every(isSpecFeature)
    ) {
      return null
    }
    return {
      preparationId: body.preparationId,
      kernelVersion: typeof body.kernelVersion === 'string' ? body.kernelVersion : null,
      features,
    }
  }
  const report = part.enginePartId ? await getPartReport(apiKey, part.enginePartId) : null
  if (report) {
    return read(report)
  }
  const artifact = await readPartArtifact(part.id, 'report')
  if (!artifact) {
    throw new Error(`Part ${part.id}'s report is not available to state its plan by region`)
  }
  return read(JSON.parse(new TextDecoder().decode(artifact.body)))
}

/**
 * Send the part to Toolpath to be planned from its inputs as they stand, and wait on the job. Its
 * times stay as they are until the job's land: a refused plan leaves the part priced as it was.
 *
 * A new plan each time (`POST /parts/{id}/toolpaths`): the part's plan, its times and its playback
 * artifacts (`artifactRun`) stay as they were until the new one's land, and `part.planId` moves to
 * the new plan as the job is recorded. Toolpath writes a new plan's setups as soon as it has planned
 * them, before their times (`plannedJobId`, noted by `reconcile`). Never the part's plan again, even
 * one Toolpath refused or lost: a run that failed before Toolpath wrote its plan leaves the part a
 * plan id with no plan behind it, which only a new plan gets past.
 *
 * The part is held before anything is billed: a hold is a compare-and-set from waiting on nothing,
 * so of two requests at once — a double press, two tabs, a persist and a retry — one sends and the
 * other is refused `busy`, having cost nothing. The revision is checked open as the part is held
 * and again as the job is recorded: a quote revised or paid while Toolpath was asked is left as it
 * is. A refusal is recorded as a failed run of the inputs it was asked for; a throw puts the part
 * back.
 */
export const startPlan = async (
  workspaceId: string,
  part: Part,
  apiKey: string,
): Promise<{ jobId: string } | 'available' | PipelineRefusal | AnalysisUnavailable> => {
  const enginePartId = part.enginePartId
  if (!enginePartId) {
    return {
      error: 'analysis_unavailable',
      message: 'This part has no CAD file, so there is nothing to machine.',
      status: 409,
    }
  }
  // Its cribs' tool libraries put at Toolpath before the hold: unmetered, but it can take a
  // while. None for a part not made, which is sent nothing.
  const fusion = partMade(part) ? await planFusions(workspaceId, apiKey, part) : []
  return sendHeld(part, planSend(workspaceId, apiKey, part, enginePartId, fusion))
}

/**
 * A plan's send under a hold: the part's plan from the inputs read under it, with the hold as its
 * `Idempotency-Key` — which is what the send is, so Toolpath knows a resend of it by it — or, for a
 * plan that follows an analysis, the analysis's `keys` (`planKeyOf`, `editedPlanKeyOf`): one
 * Toolpath refuses as `idempotency_key_reused` sends the plan once more under the next. Never under
 * the hold then: its job could not be told from a plan that followed none (`followsItsAnalysis`).
 * Its crib's tool libraries go as the copies resolved before the
 * hold (`fusion`), or — given none — resolved under it; a copy Toolpath can no longer plan with is made again and the plan sent once more
 * (`withNewCopies`). A refusal is recorded as a failed run of the inputs.
 */
const planSend =
  (
    workspaceId: string,
    apiKey: string,
    part: Pick<Part, 'id' | 'planId'>,
    enginePartId: string,
    fusion: ReadonlyArray<CribFusion>,
    keys: ReadonlyArray<string> = [],
  ) =>
  async (hold: string, request: HeldRequest): Promise<Sent | AnalysisUnavailable> => {
    const { fingerprint } = request
    const refused = (message: string): AnalysisUnavailable =>
      // Recorded as a failed run of these inputs, so the page says why nothing was planned.
      ({ error: 'analysis_unavailable', message, status: 409, fingerprint })
    const sent = await optionsOf(workspaceId, apiKey, request, fusion)
    if (typeof sent === 'string') {
      return refused(sent)
    }
    const [key = hold, ...others] = keys
    let sentKey = key
    let first = await queueToolpaths(apiKey, enginePartId, sent.options, sentKey)
    for (const other of others) {
      if (first.code !== 'idempotency_key_reused') {
        break
      }
      // The key's plan was of other inputs: sent once more, under the next.
      sentKey = other
      first = await queueToolpaths(apiKey, enginePartId, sent.options, sentKey)
    }
    const answered = await withNewCopies(
      workspaceId,
      apiKey,
      enginePartId,
      request,
      sent,
      first,
      sentKey,
    )
    if (typeof answered === 'string') {
      return refused(answered)
    }
    const { queued } = answered
    const jobId = queued.planJobId
    if (!jobId) {
      return {
        error: 'analysis_unavailable',
        // A stock body or the setups Toolpath refused is said by its code (`STOCK_BODY_REFUSALS`,
        // `SETUP_REFUSALS`), and a tool library by its name.
        message:
          (queued.code
            ? (STOCK_BODY_REFUSALS[queued.code] ?? SETUP_REFUSALS[queued.code])
            : undefined) ??
          toolLibraryRefusalWords(queued.code, queued.message, answered.fusion) ??
          queued.message ??
          'Could not start the machining-time calculation for this part.',
        status: queued.status ?? 502,
        fingerprint,
      }
    }
    return {
      jobId,
      pipeline: 'planning',
      record: async (manager) => {
        await manager.update(
          Part,
          { id: part.id },
          { planId: queued.planId ?? part.planId, planJobId: jobId, runFingerprint: fingerprint },
        )
      },
    }
  }

/**
 * The `Idempotency-Key` of the plan sent with an analysis, made from the analysis's job: a UUID
 * (version 5, SHA-1 of {@link PLAN_KEY_NAMESPACE} and the job id), so the same analysis always
 * names the same plan, and the Engine takes it as the plan job's id as it takes any UUID key.
 *
 * Sent with the analysis (`queueAnalysis`), and again under it where the analysis lands with no
 * plan recorded beside it (`planAnalyzed`) — first there for a plan stated by region: a plan send
 * that got no answer, twice, may have been queued all the same, and a key of its own would bill
 * that plan a second time. The Engine
 * answers a key it has seen on the same route, part and inputs with the job it queued then
 * (`preparePartJob` in engine-api's `queue-part-job.ts`), 202, billing nothing more; the same key
 * with other inputs it refuses, 409 `idempotency_key_reused`, billing nothing.
 */
export const planKeyOf = (analysisJobId: string): string =>
  namedKey(PLAN_KEY_NAMESPACE, analysisJobId)

/**
 * The key of a plan that follows an analysis but can't go under {@link planKeyOf}: its inputs were
 * edited since the analysis was sent, or Toolpath had that key for other inputs. Made from the
 * analysis's job and the fingerprint of the inputs sent, so the plan is still known to follow that
 * analysis (`followsItsAnalysis`).
 */
export const editedPlanKeyOf = (analysisJobId: string, fingerprint: string): string =>
  namedKey(PLAN_KEY_NAMESPACE, `${analysisJobId}:${fingerprint}`)

/**
 * Whether the part's plan job was sent as its analysis landed, from that analysis's report: the
 * Engine takes a UUID `Idempotency-Key` as the job's id, so the job is named by the keys
 * `planAnalyzed` sends under. Read off what the part stores, so it holds across restarts and pods.
 */
const followsItsAnalysis = (
  part: Pick<Part, 'analysisJobId' | 'runFingerprint'>,
  planJobId: string,
): boolean =>
  part.analysisJobId !== null &&
  (planJobId === planKeyOf(part.analysisJobId) ||
    (part.runFingerprint !== null &&
      planJobId === editedPlanKeyOf(part.analysisJobId, part.runFingerprint)))

/** A UUID named by `name` in `namespace` (version 5: SHA-1 of the two), the same for the same name. */
export const namedKey = (namespace: string, name: string): string => {
  const hash = createHash('sha1')
    .update(Buffer.from(namespace.replaceAll('-', ''), 'hex'))
    .update(name)
    .digest()
  // Version 5, RFC 4122 variant.
  hash[6] = (hash[6]! & 0x0f) | 0x50
  hash[8] = (hash[8]! & 0x3f) | 0x80
  const hex = hash.subarray(0, 16).toString('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

/** The namespace {@link planKeyOf} and {@link editedPlanKeyOf} make keys in: any fixed UUID, never to change. */
const PLAN_KEY_NAMESPACE = '5f0c2e8a-3b7d-4d1e-9a64-2c8f1b0e7d35'

/** What a held send asked Toolpath for: the job to wait on, and what to record once it is taken. */
interface Sent {
  jobId: string
  pipeline: PartPipeline
  /** Written in the transaction that records the job Toolpath took. */
  record: (manager: EntityManager) => Promise<void>
}

/**
 * A part held for a send (`takeHold`): the hold, what is asked for under it, and where a send not
 * made after all puts the part back.
 */
interface Held {
  hold: string
  request: HeldRequest
  /** The part as it is put back: as read under the hold, its last run with it. */
  back: Pick<Part, 'pipeline' | 'pipelineError' | 'runFingerprint'>
}

/** What is sent under a hold: the job Toolpath took, why not, or `busy` — the hold lost meanwhile. */
type HeldSend = (hold: string, request: HeldRequest) => Promise<Sent | AnalysisUnavailable | 'busy'>

/**
 * Send something billed to Toolpath for the part, held first (`takeHold`, then `sendUnderHold`).
 * The hold is a compare-and-set from waiting on nothing, so of two requests at once — a double
 * press, two tabs, a persist and a retry — one sends and the other is refused `busy`, having cost
 * nothing. The inputs are read and
 * fingerprinted under the revision hold, and the hold is recorded as a run asked for them, so the
 * part reads pending for them while the request is on its way; a plan of those very inputs found
 * there — landed, or the inputs put back to what the baseline is of, since the send was decided —
 * is `available`, and nothing is sent. The revision is checked open as the part is held and again
 * as the job is recorded, in the transaction that writes `record`: a quote revised or paid while
 * Toolpath was asked is left as it is. A refusal that names what it refused is recorded as a
 * failed run of those inputs, with Toolpath's words, so the part reads failed rather than never
 * asked; any other refusal, or a throw, puts the part back as it was, its last run with it.
 */
const sendHeld = async (
  part: Part,
  send: HeldSend,
  /** A model read (`reanalyze`), which a part counted 0 is sent where its size is needed. */
  measure = false,
): Promise<{ jobId: string } | 'available' | PipelineRefusal | AnalysisUnavailable> => {
  const held = await takeHold(part, measure)
  return typeof held === 'object' && 'hold' in held ? sendUnderHold(part, held, send) : held
}

/**
 * Hold the part for a send (`sendHeld`), in one transaction under the revision hold: its inputs
 * read and fingerprinted, and the hold recorded as a run asked for them. Nothing is sent here.
 */
const takeHold = async (
  part: Part,
  measure: boolean,
): Promise<Held | 'available' | PipelineRefusal | AnalysisUnavailable> => {
  const db = await getDb()
  const hold = randomUUID()
  const held = await db.transaction(
    async (manager): Promise<HeldRequest | 'locked' | 'busy' | 'available' | 'unmade'> => {
      if ((await holdRevision(manager, part.revisionId)) !== 'open') {
        return 'locked'
      }
      const current = (await manager.findOneBy(Part, { id: part.id })) ?? part
      // Whether it is made at all is the part's as it stands under the hold, as a count edit decides
      // it: a part counted 0 since the run was decided is sent nothing — but its model read, where a
      // part made is priced from its size.
      const measureOnly = !partMade(current)
      if (measureOnly && !(measure && (await sizeNeeded(manager, current)))) {
        return 'unmade'
      }
      const draft = await readPlannedDraft(current, manager)
      const fingerprint = partFingerprint(current, draft)
      const estimate = await manager.findOneBy(PartEstimate, { partId: part.id })
      const baseline = baselineFacts(estimate?.baseline ?? null)
      if (!measureOnly && baseline?.fingerprint === fingerprint && !baseline.withoutPlan) {
        return 'available'
      }
      const moved = await movePipeline(manager, part.id, null, {
        pipeline: 'sending',
        jobId: hold,
        runFingerprint: measureOnly ? null : fingerprint,
      })
      return moved ? { current, draft, fingerprint, measureOnly } : 'busy'
    },
  )
  if (held === 'unmade') {
    return { error: 'analysis_unavailable', message: unmadeWords(part), status: 409 }
  }
  if (typeof held === 'string') {
    return held
  }
  return { hold, request: held, back: held.current }
}

/**
 * Send under a hold taken (`takeHold`, `planAnalyzed`), the hold kept alive while the send is on
 * its way (`keepHeld`), and record what came of it: the job Toolpath took, from the hold; a refusal
 * naming what it refused as a failed run of those inputs; anything else, or a throw, puts the part
 * back (`back`). A hold lost meanwhile — taken as a lost send, the part failed already — records
 * nothing: `busy`.
 */
const sendUnderHold = async (
  part: Pick<Part, 'id' | 'revisionId'>,
  { hold, request, back }: Held,
  send: HeldSend,
): Promise<{ jobId: string } | PipelineRefusal | AnalysisUnavailable> => {
  const db = await getDb()
  // Back where it was, as read under the hold — not as the caller read it, which a refusal
  // recorded since would be erased by: a refusal changes nothing about the part.
  const release = () =>
    movePipeline(db.manager, part.id, hold, {
      pipeline: back.pipeline,
      jobId: null,
      error: back.pipelineError,
      runFingerprint: back.runFingerprint,
    })

  let sent
  const letGo = keepHeld(part.id, hold)
  try {
    sent = await send(hold, request)
  } catch (err) {
    await release()
    throw err
  } finally {
    letGo()
  }
  if (sent === 'busy') {
    return sent
  }
  if ('error' in sent) {
    if (sent.fingerprint === undefined) {
      await release()
    } else {
      await movePipeline(db.manager, part.id, hold, {
        pipeline: 'plan_failed',
        jobId: null,
        error: sent.message,
        runFingerprint: sent.fingerprint,
      })
    }
    return sent
  }
  const started = await recordSent(part, hold, sent)
  if (started !== 'started') {
    await release()
    return started
  }
  return { jobId: sent.jobId }
}

/** How often a hold is stamped while its send is on its way: well within {@link SENDING_MS}. */
export const KEEP_HELD_MS = SENDING_MS / 4

/** Stamp the part's hold as a send still under way (`pipelineChangedAt`); false where it is gone. */
const stampHold = async (partId: string, hold: string): Promise<boolean> => {
  const db = await getDb()
  const stamped = await db.manager.update(
    Part,
    { id: partId, pipelineJobId: hold },
    { pipelineChangedAt: new Date() },
  )
  return (stamped.affected ?? 0) > 0
}

/**
 * Keep a hold alive while its send is on its way: stamped every {@link KEEP_HELD_MS}, with the holds
 * of the parts `waiting` behind it, until the returned function lets go. A billed send can outlast
 * {@link SENDING_MS} — waiting its turn in the key's budget, a 429's wait (`resendSlowed`), a
 * request unanswered for 30 s and sent again — past which a look takes the hold as a lost send and
 * fails the part, and the send, though billed, would find nothing to record its job on. A stamp
 * that finds the hold gone stops stamping it — the part was failed or deleted meanwhile, and its
 * send records nothing (`recordSent` moves only from the hold) — but goes on stamping the parts
 * waiting behind it, which are still to be sent.
 */
const keepHeld = (
  partId: string,
  hold: string,
  waiting: ReadonlyArray<string> = [],
): (() => void) => {
  /** Whether its own hold still stands: once gone, only the parts waiting behind it are stamped. */
  let held = true
  const timer = setInterval(() => {
    void (async () => {
      held &&= await stampHold(partId, hold)
      if (!held && waiting.length === 0) {
        clearInterval(timer)
        return
      }
      if (waiting.length > 0) {
        const db = await getDb()
        await db.manager.update(
          Part,
          { pipelineJobId: In([...waiting]) },
          { pipelineChangedAt: new Date() },
        )
      }
    })().catch((error: unknown) => {
      log.warn('A part’s send could not be stamped under way', { partId, ...failure(error) })
    })
  }, KEEP_HELD_MS)
  return () => clearInterval(timer)
}

/**
 * Record the job Toolpath took for a held part, from its hold, in the transaction that writes
 * `record` — the revision checked open there: a quote revised or paid while Toolpath was asked is
 * left as it is, and the job is not followed.
 */
const recordSent = async (
  part: Pick<Part, 'id' | 'revisionId'>,
  hold: string,
  { jobId, pipeline, record }: Sent,
): Promise<'started' | 'locked' | 'busy'> => {
  const db = await getDb()
  const started = await db.transaction(async (manager) => {
    if ((await holdRevision(manager, part.revisionId)) !== 'open') {
      return 'locked' as const
    }
    if (!(await movePipeline(manager, part.id, hold, { pipeline, jobId }))) {
      return 'busy' as const
    }
    await record(manager)
    return 'started' as const
  })
  if (started !== 'started') {
    log.warn('A part could not take its job, which is not followed', {
      partId: part.id,
      jobId,
      started,
    })
  }
  return started
}

/**
 * Read a part's model again after Toolpath could not, or after it refused the part's plan as of an
 * earlier preparation (`stale_regions:`), and queue its plan with it, as an upload does — both
 * metered, and asked for by somebody pressing Try again, by inputs edited since, or, after such a
 * refusal, by the server itself (`readAgain`). A plan Toolpath will not start is
 * sent again once its model is read (`reconcile`), its refusal then said. A part counted 0
 * whose size a part made is priced from has its model read alone, to measure it (`sizeNeeded`).
 */
const reanalyze = async (
  workspaceId: string,
  part: Part,
  apiKey: string,
): Promise<{ jobId: string } | 'available' | PipelineRefusal | AnalysisUnavailable> => {
  const enginePartId = part.enginePartId
  if (!enginePartId) {
    return {
      error: 'analysis_unavailable',
      message: 'This part has no CAD file, so there is nothing to analyze.',
      status: 409,
    }
  }
  // Its cribs' tool libraries put at Toolpath before the hold, for the plan sent with the
  // analysis: none for a part not made, whose model is read only to measure it, with no plan.
  const fusion = partMade(part) ? await planFusions(workspaceId, apiKey, part) : []
  return sendHeld(
    part,
    (hold, request) =>
      queueAnalysis(workspaceId, apiKey, part, enginePartId, request, hold, fusion),
    true,
  )
}

/**
 * Queue the part's analysis and, with it, its plan from the inputs read under its hold — both
 * billed, the plan under a key made from the analysis's job (`planKeyOf`), so a plan that went
 * unanswered is sent under it again once the analysis lands (`planAnalyzed`), billed once. The
 * hold is checked still held before the plan goes: one taken as a lost send meanwhile sends no
 * plan, `busy` — the analysis, billed already, is left unrecorded. A stock that can't be sent yet
 * — a fixed box with no first folder, which needs the model read to be stated — queues no plan:
 * the part fails its plan once read, saying why (`reconcile`). A plan Toolpath would not start is
 * sent again once the model is read, from the inputs as they stand then (`planAnalyzed`), as is
 * a plan stated by region, sent only then. A part read only to measure it (`measureOnly`) queues
 * no plan, and records no run of its inputs. An analysis Toolpath will not start is its
 * refusal. The plan's crib's tool libraries go as the copies resolved before the hold (`fusion`),
 * as a plan sent alone does (`planSend`): a crib whose library could not be sent queues no plan,
 * which is sent again — and its refusal recorded — once the model is read (`planAnalyzed`).
 */
const queueAnalysis = async (
  workspaceId: string,
  apiKey: string,
  part: Pick<Part, 'id' | 'planId'>,
  enginePartId: string,
  request: HeldRequest,
  hold: string,
  fusion: ReadonlyArray<CribFusion>,
): Promise<Sent | AnalysisUnavailable | 'busy'> => {
  const { fingerprint, measureOnly } = request
  // A plan stated by region is of the report this analysis makes, so it goes once that lands
  // (`planAnalyzed`), built there once: built here from the report before, then again there under
  // the same key, Toolpath would refuse the key and the plan go twice, billed twice.
  const sent =
    measureOnly || statesByRegion(request.draft)
      ? null
      : await optionsOf(workspaceId, apiKey, request, fusion)
  // Under a key of its own: Toolpath keeps one job per key in an organization.
  const analysis = await requeueAnalysis(apiKey, enginePartId)
  if (!('jobId' in analysis)) {
    return { error: 'analysis_unavailable', ...analysis }
  }
  const sendsPlan = sent !== null && typeof sent !== 'string'
  // The hold stamped again between the two sends, and checked: the analysis may have waited out a
  // key slowed down past `SENDING_MS`, and a look taken the hold as lost (`reconcile`).
  if (sendsPlan && !(await stampHold(part.id, hold))) {
    return 'busy'
  }
  const key = planKeyOf(analysis.jobId)
  const answered = sendsPlan
    ? await withNewCopies(
        workspaceId,
        apiKey,
        enginePartId,
        request,
        sent,
        await queueToolpaths(apiKey, enginePartId, sent.options, key),
        key,
      )
    : null
  const plan =
    answered !== null && typeof answered !== 'string'
      ? answered.queued
      : { planJobId: null, planId: null }
  return {
    jobId: analysis.jobId,
    pipeline: 'analyzing',
    record: async (manager) => {
      await manager.update(
        Part,
        { id: part.id },
        {
          analysisJobId: analysis.jobId,
          planJobId: plan.planJobId,
          planId: plan.planId ?? part.planId,
          runFingerprint: measureOnly ? null : fingerprint,
        },
      )
    },
  }
}

/** Why making parts of a file stopped, as the part's failure says it and the request answers. */
const fileRefusal = (message: string, status: number = 409): AnalysisUnavailable => ({
  error: 'analysis_unavailable',
  message,
  status,
})

/**
 * The stock a file's further shapes start with: the upload's — unless it is fixed, a box or a
 * cylinder sized for the upload's own body, or a body of the file, which only one part may be cut
 * from, when they take the stock a new part would (`fallbackStock`): the upload's process's
 * stock profile, else the workspace's first stock profile by name.
 */
export const shapeStock = async (
  workspaceId: string,
  part: Pick<Part, 'stockProfileId' | 'machiningStock' | 'processId'>,
): Promise<Pick<Part, 'stockProfileId' | 'machiningStock'>> => {
  const mode = part.machiningStock?.mode
  return mode === 'fixedBox' || mode === 'fixedCylinder' || mode === 'body'
    ? ((await fallbackStock(workspaceId, part.processId)) ?? {
        stockProfileId: null,
        machiningStock: null,
      })
    : { stockProfileId: part.stockProfileId, machiningStock: part.machiningStock }
}

/**
 * Make parts of the part's file once Toolpath has read it (`from`, the inspection job it waited on)
 * — or, asked to try again (`from` null), read it again first where Toolpath listed none of its
 * bodies. Its bodies are grouped by shape (`shapesOf`), and `inspectedStep` says whether they are
 * made parts at Toolpath. The file's shapes are stored with their bodies (`writeShapes`), and
 * which are marked parts is the default (`defaultMarks`): one shape is the part; two, the inner
 * body cut from the outer where the two-body rule reads them so (`twoBodyLayout`), else neither;
 * three or more, none. The part becomes its file's first shape, flagged `unmarked` where that is
 * not marked; a part of each further shape marked is added after it, on its revision, and a shape
 * not marked has none. Each part names its shape (`shapeId`), so its bodies are not read again.
 * Then each is sent its first analysis and plan, as an upload used to be — a part not marked is
 * counted 0, so nothing (`startFirstRun`).
 *
 * Inspecting, reading and making parts of a file are not billed; Toolpath answers a body made a part
 * already with that part, so a file tried again makes nothing twice. The analyses and plans are
 * billed, and only go out once the parts are recorded. Held first, as a send is (`sending`, from the
 * pipeline it waits in), so of two asks at once one makes the parts and the other is refused `busy`,
 * having made nothing; the hold records the inputs the runs are asked for, so a lost send is a
 * failed run of them that a save does not send again. On a look, a read Toolpath may get past by
 * itself — no answer, 429, 5xx — puts the part back on its inspection for the next look; anything
 * else, and anything on Try again, fails the file (`inspection_failed`) saying why, for a person to
 * try again.
 *
 * On a look, the first runs are sent behind it (`pending`); on Try again, the person waits for
 * every part's, and the request answers with the first part's.
 */
const makeParts = async (
  workspaceId: string,
  apiKey: string,
  part: Part,
  from: string | null,
): Promise<{ jobId: string } | 'pending' | PipelineRefusal | AnalysisUnavailable> => {
  const engineFileId = part.engineFileId
  if (!engineFileId) {
    return fileRefusal('This part has no CAD file, so there is nothing to read.')
  }
  /** Asked by a look at the file's ended inspection; else by a person trying it again. */
  const looked = from !== null
  const db = await getDb()
  const hold = randomUUID()
  const fingerprint = partFingerprint(part, await readPlannedDraft(part))
  const held = await db.transaction(async (manager): Promise<'held' | PipelineRefusal> => {
    if ((await holdRevision(manager, part.revisionId)) !== 'open') {
      return 'locked'
    }
    const moved = await movePipeline(
      manager,
      part.id,
      from,
      { pipeline: 'sending', jobId: hold, runFingerprint: fingerprint },
      { pipeline: looked ? 'inspecting' : 'inspection_failed' },
    )
    return moved ? 'held' : 'busy'
  })
  if (held !== 'held') {
    return held
  }
  const fail = async (message: string, status?: number): Promise<AnalysisUnavailable> => {
    await movePipeline(db.manager, part.id, hold, {
      pipeline: 'inspection_failed',
      jobId: null,
      error: message,
    })
    return fileRefusal(message, status)
  }
  /**
   * Toolpath's refusal, in its words and status — on a look, one that may pass by itself puts the
   * part back on its inspection for the next look. Anything not Toolpath's fails the file and is
   * thrown on.
   */
  const failWith = async (error: unknown): Promise<AnalysisUnavailable> => {
    if (!(error instanceof UploadError)) {
      await fail('Making parts of this file failed. Try again.')
      throw error instanceof Error
        ? error
        : new Error('Making parts of a file failed', { cause: error })
    }
    if (looked && isTransient(error)) {
      await movePipeline(db.manager, part.id, hold, { pipeline: 'inspecting', jobId: from })
      return fileRefusal(error.message, error.status)
    }
    return fail(error.message, error.status)
  }

  let bodies
  let hasMesh
  try {
    ;({ bodies, hasMesh } = await readFile(apiKey, engineFileId))
    if (bodies.length === 0 && !looked) {
      // Tried again with none of its bodies listed: its inspection failed, or was lost. Read again.
      const inspected = await inspectFile(apiKey, engineFileId)
      if ('status' in inspected) {
        return await fail(inspected.message, inspected.status)
      }
      await movePipeline(db.manager, part.id, hold, {
        pipeline: 'inspecting',
        jobId: inspected.jobId,
      })
      return { jobId: inspected.jobId }
    }
  } catch (error) {
    return failWith(error)
  }
  const shapes = shapesOf(bodies)
  const step = inspectedStep({ bodies: bodies.length, shapes: shapes.length })
  if (step.step === 'fail') {
    return fail(step.error)
  }
  let recorded
  try {
    const fileParts = await makeFileParts(
      apiKey,
      engineFileId,
      shapes.map((shape) => shape.bodyIndex),
    )
    // `makeFileParts` answers one part for each body asked for, in order.
    const [first, ...others] = shapes.map((shape, index) => ({ ...shape, ...fileParts[index]! }))
    if (first === undefined) {
      throw new Error('A file with bodies has no shapes')
    }
    // A free display mesh of each, to draw and measure it by (`landShapeMeshes`). No key: these
    // Toolpath parts are new, made under this hold, so nothing else asks theirs yet.
    const meshes = await requestShapeMeshes(
      apiKey,
      hasMesh,
      fileParts.map((made) => ({ enginePartId: made.partId })),
    )
    const shapeRows = shapeRowsOf(bodies, shapes, fileParts).map((row, index) => ({
      ...row,
      ...(meshes[index] ?? { meshJobId: null, meshStatus: null, meshFailure: null }),
    }))
    const [firstMark, ...otherMarks] = defaultMarks(shapeRows)
    const markedOthers = others.flatMap((shape, index) => {
      const mark = otherMarks[index]
      return mark?.marked ? [{ shape, mark, index }] : []
    })
    const stock = markedOthers.length > 0 ? await shapeStock(workspaceId, part) : null
    recorded = await db.transaction(
      async (
        manager,
      ): Promise<Array<{ part: Part; hold: string; enginePartId: string }> | PipelineRefusal> => {
        if ((await holdRevision(manager, part.revisionId)) !== 'open') {
          return 'locked'
        }
        // Named as its shape (`shapeNameOf`) only while it keeps the name its upload gave it: one
        // renamed while its file was read keeps the person's name. Read under the hold a rename
        // takes too.
        const named = await manager.findOneBy(Part, { id: part.id })
        const renamed =
          named !== null &&
          part.sourceFilename !== null &&
          named.name !== uploadName(part.sourceFilename)
        const written = await manager.update(
          Part,
          { id: part.id, pipelineJobId: hold },
          {
            ...(renamed ? {} : { name: shapeNameOf(first, shapes, part.name) }),
            enginePartId: first.partId,
            bodyIndex: first.bodyIndex,
            shapeIndex: first.shapeIndex,
            shapeCount: first.count,
            ...marking(firstMark),
          },
        )
        const current = await manager.findOneBy(Part, { id: part.id })
        if ((written.affected ?? 0) === 0 || !current) {
          return 'busy'
        }
        // The file's shapes stored; each named its part once that is made (`linkShapes`), the
        // upload's the first's, so a file made parts of again never unlinks one.
        const [firstShapeId, ...shapeIds] = await writeShapes(manager, part.assemblyId, shapeRows)
        current.shapeId = firstShapeId ?? null
        await manager.update(Part, { id: part.id }, { shapeId: current.shapeId })
        const added = markedOthers.map(({ shape, index }) => ({
          name: shapeNameOf(shape, shapes, part.name),
          enginePartId: shape.partId,
          bodyIndex: shape.bodyIndex,
          shapeIndex: shape.shapeIndex,
          shapeCount: shape.count,
          shapeId: shapeIds[index] ?? null,
          hold: randomUUID(),
        }))
        const siblings = stock ? await insertShapeParts(manager, current, added, stock) : []
        // A sibling cut from a body of the file (the two-body rule) takes it as it is inserted.
        for (const [index, sibling] of siblings.entries()) {
          const own = marking(markedOthers[index]?.mark)
          if (own.machiningStock || own.stockBodiesTaken > 0) {
            Object.assign(sibling, own)
            await manager.update(Part, { id: sibling.id }, own)
          }
        }
        await linkShapes(
          manager,
          [current, ...siblings].flatMap((each) =>
            each.shapeId ? [{ shapeId: each.shapeId, partId: each.id }] : [],
          ),
        )
        return [
          { part: current, hold, enginePartId: first.partId },
          // `insertShapeParts` inserts one part for each shape given, in order.
          ...siblings.map((sibling, index) => ({ part: sibling, ...added[index]! })),
        ]
      },
    )
  } catch (error) {
    return failWith(error)
  }
  if (recorded === 'busy') {
    return 'busy'
  }
  if (recorded === 'locked') {
    // A quote revised or ordered while its file was read: no parts on it. A revised part has moved
    // off the hold already (`createRevision`); its copy on the new revision fails as a lost send,
    // for a person to try again there.
    await fail('The quote was revised or ordered while this file was read.')
    return 'locked'
  }
  // As recorded, for the sends below.
  const parts = recorded
  // One at a time, each billed once and recorded before the next; one that fails fails alone.
  const sendRuns = async () => {
    let firstRun: Awaited<ReturnType<typeof startFirstRun>> | null = null
    for (const [index, row] of parts.entries()) {
      const waiting = parts.slice(index + 1).map((later) => later.hold)
      const run = await startFirstRun(
        workspaceId,
        apiKey,
        row.part,
        row.enginePartId,
        row.hold,
        waiting,
      )
      firstRun ??= run
    }
    return firstRun ?? 'busy'
  }
  if (looked) {
    // Behind the look (`sendDetached`): each part stands `sending` under its hold already, and the
    // sends can take minutes, which a quote's read or stream must not wait on.
    sendDetached(sendRuns, 'Sending the parts made of a file failed', { engineFileId })
    return 'pending'
  }
  return sendRuns()
}

/**
 * What a shape's default mark (`defaultMarks`) writes to its part: a body it is cut from in place
 * of the stock it starts with, and no profile: a body is none.
 */
const marking = (
  mark: ShapeMark | undefined,
): Pick<Part, 'unmarked' | 'stockBodiesTaken'> &
  Partial<Pick<Part, 'machiningStock' | 'stockProfileId'>> => ({
  unmarked: !(mark?.marked ?? true),
  ...(mark?.stockBody ? { machiningStock: mark.stockBody, stockProfileId: null } : {}),
  stockBodiesTaken: mark?.stockBodiesTaken ?? 0,
})

/**
 * Send a part just made of a file its first analysis and plan, from the hold it was made under —
 * billed, once. Its hold is stamped as its turn comes, so the time it waited behind the file's other
 * parts is not taken as a lost send, and checked still held: one taken as lost meanwhile is not
 * sent. While its sends are on their way its hold is kept alive, with those of the parts after it
 * (`keepHeld`). The part, its draft and their fingerprint are read again under the revision hold, as
 * `sendHeld` reads them: an edit made while it waited — a stock body chosen, say — is what is sent,
 * and a part counted 0 meanwhile is sent nothing, taken off its hold as a run never asked for, so a
 * count back above 0 asks for its run (`runDecision`) — unless a part made is priced from its size,
 * when its model alone is read to measure it (`sizeNeeded`), no run recorded. A part not marked is
 * counted 0 too, so sent nothing as it is made, its failure saying so (`NOT_MARKED`); marked, it
 * is asked for its run. A refusal fails its model with Toolpath's words, recorded as a failed run
 * of its inputs, so a save does not send it again; Try again reads it again (`reanalyze`). A revision closed meanwhile takes it off the hold,
 * as `sendHeld` does. Never throws: what went wrong is the part's failure, and the file's next part
 * is sent all the same.
 */
export const startFirstRun = async (
  workspaceId: string,
  apiKey: string,
  part: Part,
  enginePartId: string,
  hold: string,
  /** The holds of the file's parts still to be sent after it, stamped with it. */
  waiting: ReadonlyArray<string>,
): Promise<{ jobId: string } | PipelineRefusal | AnalysisUnavailable> => {
  const db = await getDb()
  let fingerprint = part.runFingerprint
  /** Why it was sent nothing, not made: counted 0, or not marked. */
  let unmade = UNMADE
  const failed = (error: string) =>
    movePipeline(db.manager, part.id, hold, {
      pipeline: 'analysis_failed',
      jobId: null,
      error,
      runFingerprint: fingerprint,
    })
  try {
    // Its crib's tool libraries put at Toolpath before its turn is read, its hold and those behind
    // it kept alive meanwhile: unmetered, but it can take a while. None for a part not made. One
    // that can't be sent sends its analysis all the same, its plan left for once it is read.
    let fusion: ReadonlyArray<CribFusion> = []
    if (partMade(part)) {
      const letGoEarly = keepHeld(part.id, hold, waiting)
      fusion = await planFusions(workspaceId, apiKey, part).finally(letGoEarly)
    }
    const turn = await db.transaction(
      async (manager): Promise<HeldRequest | 'unmade' | PipelineRefusal> => {
        if ((await holdRevision(manager, part.revisionId)) !== 'open') {
          return 'locked'
        }
        const now = new Date()
        const stamped = await manager.update(
          Part,
          { id: part.id, pipelineJobId: hold },
          { pipelineChangedAt: now },
        )
        if ((stamped.affected ?? 0) === 0) {
          return 'busy'
        }
        // The parts after it wait their turn behind it: not lost meanwhile.
        if (waiting.length > 0) {
          await manager.update(
            Part,
            { pipelineJobId: In([...waiting]) },
            { pipelineChangedAt: now },
          )
        }
        const current = (await manager.findOneBy(Part, { id: part.id })) ?? part
        // Counted 0, it is read alone to measure it where a part made is priced from its size.
        const measureOnly = !partMade(current)
        if (measureOnly && !(await sizeNeeded(manager, current))) {
          // Never asked for a run: its fingerprint left unrecorded, so its count back above 0 sends
          // it its analysis and plan.
          unmade = unmadeWords(current)
          await movePipeline(manager, part.id, hold, {
            pipeline: 'analysis_failed',
            jobId: null,
            error: unmade,
            runFingerprint: null,
          })
          return 'unmade'
        }
        const draft = await readPlannedDraft(current, manager)
        return { current, draft, fingerprint: partFingerprint(current, draft), measureOnly }
      },
    )
    if (turn === 'unmade') {
      return fileRefusal(unmade)
    }
    if (turn === 'locked') {
      await failed('The quote was revised or ordered before this part was sent.')
    }
    if (typeof turn === 'string') {
      return turn
    }
    fingerprint = turn.measureOnly ? null : turn.fingerprint
    // Kept alive, with the file's parts waiting behind it, while the sends are on their way.
    const letGo = keepHeld(part.id, hold, waiting)
    const sent = await queueAnalysis(
      workspaceId,
      apiKey,
      turn.current,
      enginePartId,
      turn,
      hold,
      fusion,
    ).finally(letGo)
    if (sent === 'busy') {
      return sent
    }
    if ('error' in sent) {
      await failed(sent.message)
      return sent
    }
    const started = await recordSent(part, hold, sent)
    if (started === 'locked') {
      await failed('The quote was revised or ordered while this part was sent.')
    }
    return started === 'started' ? { jobId: sent.jobId } : started
  } catch (error) {
    log.error('A part could not be sent its first analysis', { partId: part.id, ...failure(error) })
    await failed(MODEL_SEND_LOST).catch(() => undefined)
    return fileRefusal(MODEL_SEND_LOST, 502)
  }
}

/** Why a part counted 0 whose shape's mesh Toolpath could not be asked for just now is sent nothing. */
export const MESH_LATER =
  'Toolpath could not be asked for this body’s display mesh just now, which sizes it free. Try again in a moment.'

/** Why a part counted 0 in its assembly is sent nothing. */
export const UNMADE =
  'This part is counted 0 in its assembly, so it is not made. Give it a count to plan it.'

/** Why a body the shop has not marked a part is sent nothing. */
export const NOT_MARKED =
  'This body is not marked as a part, so it is not quoted. Mark it to plan it.'

/** Why a part not made is sent nothing: not marked ({@link NOT_MARKED}), or counted 0. */
export const unmadeWords = (part: Pick<Part, 'unmarked'>): string =>
  part.unmarked ? NOT_MARKED : UNMADE

/** The part's last run, as its artifacts are read against it. */
export const runOf = (part: Pick<Part, 'pipeline' | 'runFingerprint'>): ArtifactRun => ({
  fingerprint: part.runFingerprint,
  status: runStatusOf(part.pipeline),
})

/** What `runDecision` reads of the part, its draft and its baseline. */
const runFacts = (
  part: Part,
  draft: DraftRow | null,
  baseline: Record<string, unknown> | null,
  tryAgain: boolean,
  /** Counted 0, but measured for a part made (`sizeNeeded`): only a person asking reads it. */
  needed = false,
): RunFacts => ({
  current: partFingerprint(part, draft),
  pipeline: part.pipeline,
  runFingerprint: part.runFingerprint,
  baseline: baselineFacts(baseline),
  planned: hasPlanned(part),
  error: part.pipelineError,
  tryAgain,
  made: partMade(part),
  sizeNeeded: needed,
})

/**
 * The run the part's inputs need, if any: nothing when its plan is already of them (and so its
 * estimate; one priced without a plan has an estimate of them but no plan, and gets one), or a
 * run is in flight (the settle re-check asks again for the newest inputs once it ends); otherwise
 * a plan from the inputs as they stand (billed). A failed run is sent again: failed is not
 * pending — by Try again and Request plan, which ask here; a persist asks through `runForPart`,
 * which leaves it. A model Toolpath could not read is read again with its plan. Any other failed
 * run is planned afresh (`startPlan`), never onto the plan that failed. A part counted 0 is sent
 * nothing, unless a part made is priced from its size, not measured yet: its shape's free display
 * mesh sizes it (`sizingMesh`) — its job answered where it is being read or asked now, the part
 * `available` where it was read already, refused for now where Toolpath could not be asked — else
 * its model alone is read (`sizeNeeded`), billed.
 */
export const requestRun = async (
  workspaceId: string,
  apiKey: string,
  part: Part,
): Promise<{ jobId: string } | 'available' | 'pending' | PipelineRefusal | AnalysisUnavailable> => {
  // A stock body with no part it is cut from, never asked its mesh: asked now, free, so it lands.
  await askStockShapeMeshes(apiKey, [part])
  const sizing = await sizingMesh(apiKey, part)
  if (sizing === 'sized') {
    return 'available'
  }
  if (sizing === 'later') {
    return { error: 'analysis_unavailable', message: MESH_LATER, status: 429 }
  }
  if (sizing) {
    return { jobId: sizing.meshJobId }
  }
  const draft = await readPlannedDraft(part)
  const estimate = await PartEstimate.findOne({
    where: { partId: part.id },
    select: { baseline: true },
  })
  const needed = await sizeNeeded((await getDb()).manager, part)
  const decision = runDecision(runFacts(part, draft, estimate?.baseline ?? null, true, needed))
  switch (decision) {
    case 'available':
    case 'pending':
      return decision
    case 'reinspect':
      return makeParts(workspaceId, apiKey, part, null)
    case 'reanalyze':
    case 'measure':
      return reanalyze(workspaceId, part, apiKey)
    case 'start':
      return startPlan(workspaceId, part, apiKey)
    case 'wait':
      // Only a save waits; a request asks with `tryAgain`, and is never told to.
      return 'pending'
    case 'unmade':
      return { error: 'analysis_unavailable', message: unmadeWords(part), status: 409 }
  }
}

/**
 * Ask for the run the part's inputs need, as a persist does once its row is written — never
 * raising: the persist stood whether or not the run could start. A run of these same inputs that
 * failed is left for Try again, not sent again by a persist that did not change them. Toolpath's
 * refusal is recorded as that failed run (`sendHeld`), then the settle re-check asks again for the
 * inputs as they stand, should a persist have moved them meanwhile — once: a second refusal records
 * the newest fingerprint, which the re-check then finds is the run's.
 *
 * Sent behind the caller (`sendDetached`), which never waits on it: a billed send can wait out a
 * key slowed down for a minute, and its callers — a persist's request, a look's settle re-check,
 * a change of marks — must not. The part stands `sending` under its hold meanwhile (`takeHold`).
 * A person asking for a run (Try again, Request plan) asks `requestRun`, which they wait on.
 */
export const runForPart = (workspaceId: string, apiKey: string, part: Part): Promise<void> => {
  sendDetached(
    async () => {
      const draft = await readPlannedDraft(part)
      const decision = runDecision(runFacts(part, draft, null, false))
      if (decision === 'wait' || decision === 'unmade') {
        return
      }
      const result = await requestRun(workspaceId, apiKey, part)
      if (typeof result === 'object' && 'error' in result) {
        log.warn('A part was not sent to Toolpath', { partId: part.id, status: result.status })
        if (result.fingerprint !== undefined) {
          await settle(workspaceId, part.id, apiKey)
        }
      }
    },
    'A part could not be sent to Toolpath',
    { partId: part.id },
  )
  return Promise.resolve()
}

/**
 * The settle re-check: a run landed or failed, so the newest inputs get their run if that one was
 * not theirs — once, for the fingerprint as it stands. A run that was theirs is left as it ended.
 */
const settle = async (
  workspaceId: string,
  partId: string,
  apiKey: string,
  /** What to do instead where the run was of the inputs as they stand. */
  unchanged?: (part: Part) => void,
): Promise<void> => {
  const part = await findWorkspacePart(workspaceId, partId)
  if (!part) {
    return
  }
  const draft = await readPlannedDraft(part)
  if (partFingerprint(part, draft) !== part.runFingerprint) {
    await runForPart(workspaceId, apiKey, part)
  } else {
    unchanged?.(part)
  }
}

/**
 * Read the part again, its plan to follow, after Toolpath refused the plan as stated on an earlier
 * preparation of it (`stale_regions:`): a kernel released since numbers its regions afresh, so no
 * plan of the stored report can run. The part recovers by itself, since Toolpath charges it once
 * while its coverage lasts; only a part whose coverage has run out is charged for the read. Once, so
 * nothing loops: the plan that follows the read is told by its job (`followsItsAnalysis`), and left
 * failed for Try again should it be refused so too. Sent behind the look, as `runForPart`
 * sends; a read that can't be sent leaves the part failed as it was. Nothing for a part not made,
 * which only a person asks to read.
 */
const readAgain = (workspaceId: string, apiKey: string, part: Part): void => {
  if (!partMade(part)) {
    return
  }
  sendDetached(
    async () => {
      const result = await reanalyze(workspaceId, part, apiKey)
      if (typeof result === 'object' && 'error' in result) {
        log.warn('A part was not read again by Toolpath', {
          partId: part.id,
          status: result.status,
        })
      }
    },
    'A part could not be read again by Toolpath',
    { partId: part.id },
  )
}

/**
 * How reading a finished plan's machining times went: ready, with the plan read beside them where
 * it could be (`plan`, stored as the part's copy).
 */
type TimesRead =
  | { state: 'ready'; baseline: Record<string, unknown>; plan: EnginePlanWithLibraries | null }
  | { state: 'waiting' }
  | { state: 'failed'; message: string }

/** The first wait before reading again a plan Toolpath could not answer for, naming no wait. */
export const PLAN_READ_BACK_OFF_MS = 5_000

/** The longest of those waits: each doubles the one before, up to this. */
export const PLAN_READ_BACK_OFF_MAX_MS = 60_000

/**
 * How long a landed plan's read may go unanswered, from the first read that was not, before its
 * times land without it — without its tools and directions, as an unreadable plan's do.
 */
export const PLAN_READ_GIVE_UP_MS = 120_000

/** How each plan Toolpath could not answer for is read again. */
interface PlanReads {
  /** Not read before then (ms since the epoch): a `Retry-After`, or the back-off. */
  readAfter: number
  /** The wait after the next plan read unanswered naming none. */
  backOffMs: number
  /** When the plan read first went unanswered; null while it has not. */
  waitingSince: number | null
}

/** By plan. Pruned as it is touched, and forgotten as the plan lands or fails (`forgetPlan`). */
const planReads = new Map<string, PlanReads>()

/**
 * How long a plan read gone unanswered is remembered with nobody reading it again: long past any
 * look's pace, so looks however sparse still give up on it (`planReadGivenUp`) rather than start
 * its clock again, but not for good — a part deleted, say.
 */
const PLAN_READS_KEPT_MS = 60 * 60_000

/**
 * Forget the waits that have passed with nothing to keep, and the plans nobody has read again for
 * {@link PLAN_READS_KEPT_MS} past theirs.
 */
const prunePlanReads = (now: number): void => {
  for (const [planId, reads] of planReads) {
    if (
      reads.readAfter <= now &&
      (reads.waitingSince === null || now - reads.readAfter >= PLAN_READS_KEPT_MS)
    ) {
      planReads.delete(planId)
    }
  }
}

/** A plan read's `Retry-After` (seconds), as a wait: at most {@link SLOWED_WAIT_MAX_MS}. */
const retryAfterMs = (retryAfter: number): number => Math.min(retryAfter * 1000, SLOWED_WAIT_MAX_MS)

/** The plan's reads as they stand, or none yet. */
const planReadsOf = (planId: string): PlanReads =>
  planReads.get(planId) ?? {
    readAfter: 0,
    backOffMs: PLAN_READ_BACK_OFF_MS,
    waitingSince: null,
  }

/** Wait the `Retry-After` Toolpath named (seconds) before reading the plan again, where it named one. */
const readAgainAfter = (planId: string, retryAfter: number | null): void => {
  if (retryAfter !== null) {
    planReads.set(planId, {
      ...planReadsOf(planId),
      readAfter: Date.now() + retryAfterMs(retryAfter),
    })
  }
}

/**
 * A plan read Toolpath could not answer: read again after the wait it named, else after the
 * back-off — {@link PLAN_READ_BACK_OFF_MS}, doubling to {@link PLAN_READ_BACK_OFF_MAX_MS} — unless
 * it has gone unanswered {@link PLAN_READ_GIVE_UP_MS} already: true then, and the times land
 * without it.
 */
const planReadGivenUp = (planId: string, retryAfter: number | null): boolean => {
  const now = Date.now()
  const reads = planReadsOf(planId)
  const since = reads.waitingSince ?? now
  if (now - since >= PLAN_READ_GIVE_UP_MS) {
    planReads.delete(planId)
    return true
  }
  planReads.set(planId, {
    readAfter: now + (retryAfter === null ? reads.backOffMs : retryAfterMs(retryAfter)),
    backOffMs:
      retryAfter === null
        ? Math.min(reads.backOffMs * 2, PLAN_READ_BACK_OFF_MAX_MS)
        : reads.backOffMs,
    waitingSince: since,
  })
  return false
}

/**
 * Whether the plan's times may be read now: not before a wait Toolpath named, or the back-off. A
 * look before then waits, whether or not Toolpath still has the job — it would only wait its turn
 * in the key's budget, and be refused again.
 */
const planReadDue = (planId: string): boolean => {
  const now = Date.now()
  prunePlanReads(now)
  return planReadsOf(planId).readAfter <= now
}

/**
 * A finished plan's machining times, with which way each setup is held and which tool each action
 * uses merged in, so the cached document answers all three — and the plan read for them, once.
 * Toolpath slowing us down or failing, on either read, or not having the times ready a moment after
 * the job ended, is waiting rather than failing; a 429 is not asked again before its `Retry-After`.
 *
 * A plan read that goes unanswered — 429, 5xx, no answer — is read again after its wait or a
 * back-off (`planReadGivenUp`), and the times land without it once it has gone unanswered
 * {@link PLAN_READ_GIVE_UP_MS}: a Toolpath that keeps failing the plan's read must not keep the
 * part from landing. For a job Toolpath no longer has (`gone`) a plan that can't be read just now
 * is not waited on: no later look would find the job either, so the times land without it. Not
 * read at all before a wait Toolpath named (`planReadDue`), gone or not.
 */
const readMachiningTime = async (
  workspaceId: string,
  apiKey: string,
  planId: string,
  gone: boolean,
): Promise<TimesRead> => {
  let times
  try {
    times = await engineClient(apiKey).toolpaths.getMachiningTime({ planId })
  } catch (error) {
    // A refusal says why; no answer is waited for; anything else is one the SDK could not read.
    if (!(error instanceof ResponseError)) {
      return unanswered(error)
        ? { state: 'waiting' }
        : {
            state: 'failed',
            message: 'Toolpath answered with machining times this app cannot read.',
          }
    }
    const { status } = error.response
    if ([409, 429].includes(status) || status >= 500) {
      readAgainAfter(planId, status === 429 ? retryAfterOf(error.response) : null)
      return { state: 'waiting' }
    }
    const problem: unknown = await error.response.json().catch(() => null)
    const detail = isObject(problem) ? problem.detail : undefined
    return {
      state: 'failed',
      message:
        typeof detail === 'string'
          ? detail
          : 'Toolpath could not calculate this part, so it has no machining times.',
    }
  }
  // Stored as JSON, as Toolpath sent it: the SDK's object, with what it left undefined dropped.
  const copy: unknown = JSON.parse(JSON.stringify(times))
  const baseline = isObject(copy) ? copy : {}
  const read = await readPlan(apiKey, planId)
  if (read.state === 'waiting') {
    // Landed without its tools and directions, it would keep none: the times are read again with it,
    // for a while.
    if (!gone && !planReadGivenUp(planId, read.retryAfter)) {
      return { state: 'waiting' }
    }
    log.warn(
      gone
        ? 'A plan’s job is gone and the plan could not be read; its times land without it'
        : 'A plan went unanswered too long; its times land without it',
      { planId, ...(gone ? {} : { waitedMs: PLAN_READ_GIVE_UP_MS }) },
    )
  }
  const plan = read.state === 'read' ? read.details : null
  // The plan's uploaded tool libraries, read back to the workspace's: what the page and its stored
  // copy say of them, and which tools came from which.
  const reports =
    read.state === 'read' ? read.plan.toolLibraries : { reports: [], fromLibrary: new Map() }
  const libraries = await planToolLibraries(workspaceId, reports)
  const fromLibrary = toolLibraryLabels(reports, libraries)
  if (plan?.jobId) {
    baseline.artifactRun = { planId, jobId: plan.jobId }
  }
  if (plan?.preparationId) {
    // The region space the stock's material-free regions are in (`materialFreeRegions`).
    baseline.preparationId = plan.preparationId
  }
  if (plan && Array.isArray(baseline.setups)) {
    // Each distinct tool stored once, keyed by its plan-scoped `key`; actions reference the key. A
    // tool an uploaded library's entry became says which library; one the plan states an assembly
    // for carries it (`readPlan`), beside the planned summary rather than in place of it.
    const tools: Record<string, SyntheticTool> = {}
    for (const tool of plan.actionTools.values()) {
      const library = fromLibrary.get(tool.key)
      tools[tool.key] = library ? { ...tool, library } : tool
    }
    baseline.tools = tools
    // What the passes' trimmed tags were cut from, so DFM and coverage can read them.
    baseline.trimmedFeatures = plan.trimmedFeatures
    baseline.issues = plan.issues
    const setups: Array<unknown> = Array.isArray(baseline.setups) ? baseline.setups : []
    baseline.setups = setups.map((setup) => {
      if (!isObject(setup)) {
        return setup
      }
      const direction = typeof setup.idx === 'number' ? plan.directions.get(setup.idx) : undefined
      const actions = Array.isArray(setup.actions)
        ? setup.actions.map((action: unknown) => {
            if (!isObject(action)) {
              return action
            }
            const id = typeof action.actionId === 'string' ? action.actionId : undefined
            const toolKey = id ? plan.actionTools.get(id)?.key : undefined
            // The direction its tool points from (API 1.53): a 3+2 setup's tilt, for the viewer.
            const direction = id ? plan.actionDirections?.get(id) : undefined
            return {
              ...action,
              ...(toolKey ? { toolKey } : {}),
              ...(direction ? { direction } : {}),
            }
          })
        : setup.actions
      const unmachined = typeof setup.idx === 'number' ? plan.unmachined.get(setup.idx) : undefined
      // The stated setup it came from: its hold is that setup (`holdsFor`).
      const statedSetup =
        typeof setup.idx === 'number' ? plan.statedSetups?.get(setup.idx) : undefined
      return {
        ...setup,
        ...(direction ? { direction } : {}),
        ...(unmachined ? { unmachined } : {}),
        ...(statedSetup === undefined ? {} : { statedSetup }),
        actions,
      }
    })
  }
  return {
    state: 'ready',
    baseline,
    plan: read.state === 'read' ? { ...read.plan, toolLibraries: libraries } : null,
  }
}

/**
 * The plan's times, landed: cached, stamped with the fingerprint of the inputs the run was asked
 * for, and the part ready — in one transaction, and only if the part is still waiting on this job.
 * A job from before runs were stamped is taken as a run of the inputs as they stand, so the settle
 * re-check does not bill a second run for them. Landing never moves the assembly's stage: what each
 * stage needs reads from the stamp — except that a made part's times replacing an approved estimate
 * of other inputs, or one priced without a plan, take its assembly's approval with them
 * (`landingWithdrawsApproval`, `withdrawApproval`, the revision unsent): what was approved was
 * priced from a plan these are not. A run the inputs moved on from,
 * and back to what the baseline is already of, is stale: the part is released from its job but
 * keeps the baseline, its DFM and its artifacts — its plan pointer put back on the baseline's plan —
 * and the settle re-check asks nothing — unless the baseline is `withoutPlan`, whose plan pointer
 * is null, and the re-check asks for a plan.
 */
const landTimes = async (
  workspaceId: string,
  apiKey: string,
  part: Part,
  /** The job the times are from. */
  jobId: string,
  baseline: Record<string, unknown>,
  /** The plan read with the times, stored as the part's copy; null where it could not be read. */
  plan: EnginePlanWithLibraries | null,
): Promise<boolean> => {
  const db = await getDb()
  // Checked before the transaction: it may ask Toolpath for the part's datasheets.
  // A DFM check that fails never holds up the times: they land unchecked and unadjusted, and
  // Check is offered.
  const checked = await checkPartOrNull(workspaceId, apiKey, part, baseline)
  const dfm = checked?.dfm ?? null
  const adjustments = checked?.adjustments ?? {}
  /** Whether the part chose other rule sets after it was checked, before it landed. */
  const moved = { rules: false }
  const landed = await db.transaction(async (manager): Promise<'landed' | 'stale' | false> => {
    // A revision revised or paid for while its part was planned keeps what it had.
    if ((await holdRevision(manager, part.revisionId)) !== 'open') {
      return false
    }
    const run: unknown = baseline.artifactRun
    const runJobId = isObject(run) ? run.jobId : undefined
    if (typeof runJobId === 'string' && runJobId !== '' && runJobId !== jobId) {
      return false
    }
    // Keep provenance beside the accepted baseline, not beside the next queued job.
    if ((run === undefined || run === null) && part.planId) {
      baseline.artifactRun = { planId: part.planId, jobId }
    }
    // The part as it stands under the revision hold: its stock, and the fingerprint of this run.
    const current = await manager.findOneBy(Part, { id: part.id })
    if (!current) {
      return false
    }
    // The stock as it was sent: a fixed box turned into the frame Toolpath placed it in, or the
    // body of the file it was cut from.
    const sentStock = stockOf(current)
    if (sentStock) {
      if (!echoesStock(sentStock, baseline.stock)) {
        await movePipeline(manager, part.id, jobId, {
          pipeline: 'plan_failed',
          jobId: null,
          error:
            'Toolpath’s result does not match this part’s machining stock. Try again against an Engine supporting stock inputs.',
        })
        return false
      }
    }
    const draft = await readPlannedDraft(current, manager)
    const estimate =
      (await manager.findOneBy(PartEstimate, { partId: part.id })) ??
      manager.create(PartEstimate, { partId: part.id })
    const fingerprint = partFingerprint(current, draft)
    const landed = current.runFingerprint ?? fingerprint
    const replaced = baselineFacts(estimate.baseline ?? null)
    if (!(await movePipeline(manager, part.id, jobId, { pipeline: 'ready', jobId: null }))) {
      return false
    }
    if (landed !== fingerprint && replaced?.fingerprint === fingerprint) {
      // The part points back at the kept baseline's plan, so the page reads that plan — live, or
      // its stored copy — beside its times, not the stale run's. One priced without a plan has
      // no plan of these inputs: none is shown, and the settle re-check asks for one.
      const kept = replaced.withoutPlan ? null : baselineRun(estimate.baseline ?? null)
      await manager.update(
        Part,
        { id: part.id },
        { planId: kept?.planId ?? null, planJobId: kept?.jobId ?? null },
      )
      return 'stale'
    }
    baseline.artifactPartId = part.id
    // The plan and its times land together: the run's fingerprint is the plan's and the estimate's.
    baseline.fingerprint = landed
    // Grouped into the draft's holds only where the draft is what the run was asked for: one saved
    // since is of other inputs, and its setups would mis-group the run's setups until its own land.
    if (!estimate.baseline) {
      estimate.defaultLineItems = await partDefaultsFor(
        manager,
        workspaceId,
        current.revisionId,
        current.estimateProfileId,
      )
    }
    estimate.baseline = withHolds(
      withAdjustments(baseline, adjustments),
      fingerprint === landed ? draft.setups : null,
    )
    estimate.baselineFetchedAt = new Date()
    // A check that could not read the datasheets (refused, rate-limited, no answer) would store
    // fewer flags as current: a part already checked keeps its flags, marked as found before these
    // times so they read stale until it is checked again (D-31). Its times are still adjusted as a
    // check without them finds.
    estimate.dfm = checked?.unread && estimate.dfm ? { ...estimate.dfm, timesChanged: true } : dfm
    // One approval for the assembly: a new plan of changed inputs takes it back, the same inputs
    // recalculated keep it.
    // A part counted 0 is no part of what was approved: its times landing take nothing back.
    const approved = (await manager.findOneBy(Assembly, { id: current.assemblyId }))?.completedAt
    if (
      partMade(current) &&
      landingWithdrawsApproval({ approved: Boolean(approved), replaced, landed })
    ) {
      await withdrawApproval(manager, current.assemblyId)
      await unsendRevision(manager, part.revisionId)
    }
    await manager.save(estimate)
    // Checked against the part as first read: an Apply since may have chosen other rule sets, whose
    // own recheck this landing could have overwritten. The sets are no planning input, so nothing
    // else would check them again. A rule edit or other workspace defaults only say the flags are
    // stale; another material gets a run of its own.
    moved.rules = dfm !== null && !sameRuleSetIds(part.dfmRuleSetIds, current.dfmRuleSetIds)
    return 'landed'
  })
  if (landed !== 'landed') {
    return landed === 'stale'
  }
  if (moved.rules) {
    await recheckChangedRules(workspaceId, apiKey, part.id)
  }
  // A durable copy of the plan, which Toolpath drops after fifteen days: read from here once it has.
  // The plan read with the times, not read again.
  if (plan && plan.planId === part.planId) {
    void storePartArtifact(workspaceId, part.id, 'plan', jsonBytes(plan), 'application/json').catch(
      (err: unknown) =>
        log.error('Storing the plan artifact failed', { partId: part.id, ...failure(err) }),
    )
  }
  // A durable copy of the machining-time result, which Engine drops after fifteen days.
  void storePartArtifact(
    workspaceId,
    part.id,
    'machining-time',
    jsonBytes(baseline),
    'application/json',
  ).catch((err: unknown) =>
    log.error('Storing the machining-time artifact failed', { partId: part.id, ...failure(err) }),
  )
  return true
}

/** What Toolpath last said of a job the part waits on; null where it has said nothing yet. */
type JobAnswer = (jobId: string) => Promise<JobUpdate | null>

/**
 * Who a `reconcile` follows the part's jobs for: a quote's stream, under its own name, told of
 * their news through `onNews`, and no longer waiting for a job's first answer once `signal` aborts.
 * That stream lets go of them itself (`releaseJobs`).
 */
export interface JobWatcher {
  follower: string
  onNews: () => void
  signal?: AbortSignal
}

/** The jobs a part waits on at Toolpath, as its row stands: its pipeline's, and its directions'. */
export const jobsWaitedOn = (
  part: Pick<Part, 'pipeline' | 'pipelineJobId' | 'directionsJobId'>,
): Array<string> => [
  ...(part.pipelineJobId && toolpathHas(part.pipeline) && part.pipeline !== 'sending'
    ? [part.pipelineJobId]
    : []),
  ...(part.directionsJobId ? [part.directionsJobId] : []),
]

/**
 * Move a waiting part on to wherever its job has got to: read what Toolpath last said of the job it
 * waits on, from the job's event stream (`followJob`), and take the step that answer allows. A job
 * still running, or nothing heard of it, leaves it where it is for the next ask. Two steps at most:
 * an analysis that has finished, then the plan queued with it.
 *
 * The jobs are followed for `watcher`, which lets go of them itself; with none — a read — they are
 * followed for this pass alone, and let go once it is done.
 *
 * Nothing ends in a state with no way out. A job Toolpath no longer has is read past: its plan's
 * times are read if they exist, and otherwise the plan failed and can be tried again, keeping the
 * part's last times. A hold for a plan being sent that has outlived {@link SENDING_MS} lost its
 * request, and fails the same way — left for somebody to send again, since Toolpath may have taken
 * the job after all. A run that lands or fails settles (`settle`): the newest inputs get theirs.
 *
 * It never waits on a billed send: the first runs of a file's parts (`makeParts`) and the plan of
 * an analysis that landed without one (`planAnalyzed`) are sent behind it (`sendDetached`), each
 * part held for its send meanwhile.
 */
export const reconcile = async (
  workspaceId: string,
  partId: string,
  apiKey: string,
  watcher?: JobWatcher,
): Promise<void> => {
  const follower = watcher?.follower ?? `read:${randomUUID()}`
  const onNews = watcher?.onNews ?? (() => undefined)
  try {
    await moveOn(workspaceId, partId, apiKey, (jobId) =>
      followJob(follower, apiKey, jobId, onNews, watcher?.signal),
    )
  } finally {
    if (!watcher) {
      releaseJobs(follower)
    }
  }
}

/** `reconcile`'s steps, with what Toolpath last said of each job as their input. */
const moveOn = async (
  workspaceId: string,
  partId: string,
  apiKey: string,
  answer: JobAnswer,
): Promise<void> => {
  const db = await getDb()
  for (let step = 0; step < 2; step += 1) {
    let part = await findWorkspacePart(workspaceId, partId)
    // Settled, the part's report moved on: read it again, so times landing on this same ask are
    // checked against the features it has now rather than the copy kept before.
    if (step === 0 && part?.directionsJobId) {
      if (await settleDirections(workspaceId, part, part.directionsJobId, apiKey, answer)) {
        part = await findWorkspacePart(workspaceId, partId)
      }
    }
    const jobId = part?.pipelineJobId
    if (!part || !jobId || !toolpathHas(part.pipeline)) {
      return
    }
    const move = (to: Move) => movePipeline(db.manager, part.id, jobId, to)
    const job = part.pipeline === 'sending' ? null : await answer(jobId)
    const next = jobStep({
      pipeline: part.pipeline,
      heldMs: part.pipeline === 'sending' ? Date.now() - part.pipelineChangedAt.getTime() : 0,
      job,
      planJobId: part.planJobId,
      planId: part.planId,
      plannedJobId: part.plannedJobId,
      holding: holdingOf(part),
    })
    if (next.step === 'wait') {
      if (next.notePlanned && part.planId) {
        await notePlanned(part.id, part.planId, jobId, apiKey)
      }
      return
    }
    if (next.step === 'fail') {
      if (part.planId) {
        forgetPlan(part.planId)
      }
      // A lost send is failed only while it is still lost: a hold stamped since (`startFirstRun`)
      // is a send under way.
      const failed = await movePipeline(
        db.manager,
        part.id,
        jobId,
        // A part standing outside its stock body is said in words of its own (`STOCK_BODY_MISFIT`).
        {
          pipeline: next.pipeline,
          jobId: null,
          error: planFailureWords(next.error ?? null, stockBodyIndexOf(part.machiningStock)),
        },
        part.pipeline === 'sending' ? { changedBefore: new Date(Date.now() - SENDING_MS) } : {},
      )
      if (next.settle) {
        // Only by the look that failed it, and only for a plan not sent after such a read already.
        const stale =
          failed &&
          next.error?.startsWith('stale_regions:') === true &&
          !followsItsAnalysis(part, jobId)
        await settle(
          workspaceId,
          part.id,
          apiKey,
          stale ? (now) => readAgain(workspaceId, apiKey, now) : undefined,
        )
      }
      return
    }
    if (next.step === 'inspected') {
      await makeParts(workspaceId, apiKey, part, jobId)
      return
    }
    if (next.step === 'analyzed') {
      // Its mesh exists now (or its job is forgotten): measure it, and go on to its plan.
      await measureNow(part, apiKey).catch(() => undefined)
      if (next.planJobId) {
        await move({ pipeline: 'planning', jobId: next.planJobId })
        continue
      }
      await planAnalyzed(workspaceId, apiKey, part, jobId)
      return
    }
    // Finished, or forgotten: its plan's times, where Toolpath has them. Its setups are no longer
    // looked for.
    plannedReadAt.delete(next.planId)
    if (!planReadDue(next.planId)) {
      return
    }
    const status = job?.status ?? 'gone'
    const read = await readMachiningTime(workspaceId, apiKey, next.planId, status === 'gone')
    const times = timesStep(status, read)
    if (times.step === 'wait') {
      return
    }
    forgetPlan(next.planId)
    if (times.step === 'land' && read.state === 'ready') {
      await landTimes(workspaceId, apiKey, part, jobId, read.baseline, read.plan)
      await measureNow(part, apiKey).catch(() => undefined)
    } else if (times.step === 'fail') {
      await move({
        pipeline: 'plan_failed',
        jobId: null,
        error: planFailureWords(times.error, stockBodyIndexOf(part.machiningStock)),
      })
    }
    await settle(workspaceId, part.id, apiKey)
    return
  }
}

/** How often a plan being calculated is read to see whether its setups are planned yet. */
export const PLANNED_READ_EVERY_MS = 15_000

/** When each plan was last read for its setups (`notePlanned`), by plan. Pruned as it is read. */
const plannedReadAt = new Map<string, number>()

/** Forget every plan read's wait: for tests, each of which answers its own. */
export const forgetPlanReads = (): void => {
  plannedReadAt.clear()
  planReads.clear()
}

/** Forget a plan's reads once it has landed or failed: nothing reads it again. */
const forgetPlan = (planId: string): void => {
  plannedReadAt.delete(planId)
  planReads.delete(planId)
}

/**
 * Send the plan of a part whose analysis landed with none recorded beside it — Toolpath refused
 * the one sent with it, slowing the key down past one wait, say, or it went unanswered twice — from
 * its inputs as they stand, under the key the plan sent with the analysis had (`planKeyOf`): a
 * plan Toolpath took after all answers with its job, billed once, and one it never took is sent
 * now. Taken straight from the analysis's job to `sending` under a fresh hold, in one transaction
 * under the revision hold, its inputs read and fingerprinted there as `takeHold` reads them; then
 * sent behind the look (`sendDetached`), which a quote's read or stream must not wait on, and the
 * newest inputs asked for once it has gone (`settle`). A refusal is recorded with Toolpath's words.
 * Its crib's tool libraries are put at Toolpath in that send too, under its hold (`optionsOf`):
 * never in the look, which must not wait on a copy made. One that can't be sent is a failed run.
 *
 * Only for the inputs the analysis's run was asked for (its `runFingerprint`): inputs edited since
 * are sent under a key of their own instead (`editedPlanKeyOf`). Under the old key Toolpath would refuse them
 * `idempotency_key_reused`, leaving the part failed in words about keys until somebody pressed Try
 * again; and a plan of the old inputs it may have taken is stale anyway, rightly left unfollowed.
 * Inputs the fingerprint leaves out by design — the contents of the workspace's tool libraries,
 * machine or material — can change meanwhile too: Toolpath refusing the key
 * `idempotency_key_reused` sends the plan once more under that other key (`planSend`), the stale
 * plan it took billed and left unfollowed, as for edited inputs.
 *
 * Where nothing is to be sent, it fails its plan as it always has, and the newest inputs are asked
 * for: a part not made (counted 0, read only to measure it) as not made; a stock that could not be
 * sent saying why (`notQueued`); a plan of those inputs there already, or the revision closed, as
 * not queued (`PLAN_NOT_QUEUED`), which is also where a send not made after all puts it back.
 */
const planAnalyzed = async (
  workspaceId: string,
  apiKey: string,
  part: Part,
  analysisJobId: string,
): Promise<void> => {
  const db = await getDb()
  const hold = randomUUID()
  const enginePartId = part.enginePartId
  const held = await db.transaction(async (manager): Promise<Held | 'failed' | 'moved'> => {
    const open = (await holdRevision(manager, part.revisionId)) === 'open'
    const current = (await manager.findOneBy(Part, { id: part.id })) ?? part
    const draft = await readPlannedDraft(current, manager)
    const made = partMade(current)
    const stock = made ? stockSent(current, draft) : null
    const error = made ? notQueued(stock) : unmadeWords(current)
    const fingerprint = partFingerprint(current, draft)
    const estimate = await manager.findOneBy(PartEstimate, { partId: part.id })
    const baseline = baselineFacts(estimate?.baseline ?? null)
    const planned = baseline?.fingerprint === fingerprint && !baseline.withoutPlan
    const from = { pipeline: 'analyzing' } as const
    if (!open || !made || typeof stock === 'string' || !enginePartId || planned) {
      const failed = await movePipeline(
        manager,
        part.id,
        analysisJobId,
        { pipeline: 'plan_failed', jobId: null, error },
        from,
      )
      return failed ? 'failed' : 'moved'
    }
    const moved = await movePipeline(
      manager,
      part.id,
      analysisJobId,
      { pipeline: 'sending', jobId: hold, runFingerprint: fingerprint },
      from,
    )
    return moved
      ? {
          hold,
          request: { current, draft, fingerprint, measureOnly: false },
          back: {
            pipeline: 'plan_failed',
            pipelineError: error,
            runFingerprint: current.runFingerprint,
          },
        }
      : 'moved'
  })
  if (held === 'failed') {
    await settle(workspaceId, part.id, apiKey)
    return
  }
  if (held === 'moved' || !enginePartId) {
    return
  }
  sendDetached(
    async () => {
      await sendUnderHold(
        part,
        held,
        planSend(
          workspaceId,
          apiKey,
          part,
          enginePartId,
          // Its cribs' tool libraries resolved here, in the send behind the look and under its
          // hold (`optionsOf`), never in the look: making a copy can take a while.
          [],
          // Inputs edited since the analysis was sent: a new plan, under the other key alone.
          [
            ...(held.request.fingerprint === held.back.runFingerprint
              ? [planKeyOf(analysisJobId)]
              : []),
            editedPlanKeyOf(analysisJobId, held.request.fingerprint),
          ],
        ),
      )
      await settle(workspaceId, part.id, apiKey)
    },
    'A part’s plan could not be sent once its analysis landed',
    { partId: part.id },
  )
}

/**
 * Note that Toolpath has planned the part's setups under the job it waits on, their times still to
 * come — its plan reads `planned`, or `toolpathed` past it, from that job — so the Plan page can
 * show them. Read at most once every {@link PLANNED_READ_EVERY_MS} per plan, however many looks
 * and streams ask, and only while the key has requests to spare (`engineBudget.spare`): the page
 * waits a little longer, and the requests a person waits on are not held up. None once it is
 * noted; a plan Toolpath has not written yet (404, 409) is not there.
 */
const notePlanned = async (
  partId: string,
  planId: string,
  jobId: string,
  apiKey: string,
): Promise<void> => {
  const now = Date.now()
  for (const [id, at] of plannedReadAt) {
    if (now - at >= PLANNED_READ_EVERY_MS) {
      plannedReadAt.delete(id)
    }
  }
  if (plannedReadAt.has(planId) || !engineBudget.spare(apiKey)) {
    return
  }
  plannedReadAt.set(planId, now)
  const plan = await getEnginePlan(apiKey, planId).catch(() => null)
  if (plan?.jobId !== jobId || plan.level === null) {
    return
  }
  plannedReadAt.delete(planId)
  const db = await getDb()
  await db.manager.update(
    Part,
    { id: partId, pipelineJobId: jobId, plannedJobId: IsNull() },
    { plannedJobId: jobId },
  )
}

/**
 * Forget the part's directions analysis once Toolpath says it ended, however: its report then lists
 * what it added, and a direction it did not add is one the page offers to try again. Compared on the
 * job, so a newer request made meanwhile is left waiting. True once it is forgotten.
 *
 * The stored report is what a request is checked against (`requestDirections`), and every send is
 * metered: kept current here, as the report route keeps it, so a direction just added is not sent
 * again. Best effort — the version moves either way, and the page reads the report afresh. The
 * directions held as asked for this job go with it: the report now says which it added.
 */
const settleDirections = async (
  workspaceId: string,
  part: Pick<Part, 'id' | 'enginePartId'>,
  jobId: string,
  apiKey: string,
  answer: JobAnswer,
): Promise<boolean> => {
  const job = await answer(jobId)
  if (!job || job.status === 'queued' || job.status === 'running') {
    return false
  }
  if (part.enginePartId) {
    try {
      const report = await getPartReport(apiKey, part.enginePartId)
      if (report) {
        await storePartArtifact(
          workspaceId,
          part.id,
          'report',
          jsonBytes(report),
          'application/json',
        )
      }
    } catch (err) {
      log.error('Storing the report after a directions analysis failed', {
        partId: part.id,
        ...failure(err),
      })
    }
  }
  const db = await getDb()
  await db.manager.update(
    Part,
    { id: part.id, directionsJobId: jobId },
    {
      directionsJobId: null,
      directionsAsked: null,
      directionsVersion: () => '"directionsVersion" + 1',
    },
  )
  return true
}

/** A part's columns a draft's change is read from: its inputs, and the run on its way. */
export type ChangePart = Pick<Part, 'plannedJobId' | 'pipelineJobId' | 'runFingerprint'> &
  FingerprintPart

/**
 * Whether the part's inputs, with this draft, are not what its times were planned from. Times
 * priced without a plan (`withoutPlan`) were planned from nothing, whatever they are stamped with.
 */
export const timesChangedFrom = (
  part: ChangePart,
  draft: DraftRow | null,
  baseline: Record<string, unknown> | null | undefined,
): boolean => timesChangedFromRule(partFingerprint(part, draft), baselineFacts(baseline))

/**
 * Whether the plan the page shows is not of the part's inputs with this draft — the draft's
 * `changed`. Once the run on its way has planned its setups (`hasPlanned`) the page shows that
 * plan, which is of the inputs the run was asked for, whatever the times are of; until then it
 * shows the plan the times came from.
 */
export const changedFrom = (
  part: ChangePart,
  draft: DraftRow | null,
  baseline: Record<string, unknown> | null | undefined,
): boolean =>
  changedFromRule(
    partFingerprint(part, draft),
    { runFingerprint: part.runFingerprint, planned: hasPlanned(part) },
    baselineFacts(baseline),
  )

/**
 * A part's columns its standing is read from: its pipeline, its assembly (whose stage and approval
 * are the part's), its last run — and whether
 * that run has planned its setups (`hasPlanned`) — its inputs, and the body it is cut from.
 */
export type StatePart = Pick<
  Part,
  | 'id'
  | 'pipeline'
  | 'pipelineError'
  | 'assemblyId'
  | 'runFingerprint'
  | 'plannedJobId'
  | 'pipelineJobId'
  | 'engineFileId'
  | 'enginePartId'
  | 'analysisJobId'
  | 'machiningStock'
> &
  FingerprintPart &
  DraftPart
type StateParts = ReadonlyArray<StatePart>

/** What a part's estimate says of its standing: its baseline's stamp (null for none). */
export interface EstimateFacts {
  baseline: { fingerprint: string | null; withoutPlan: boolean } | null
}

/** Where a part stands: its stage, its state, and whether its plan and estimate are for its inputs. */
export interface PartStanding {
  stage: PartStage
  state: PartState
  plan: ArtifactState
  estimate: ArtifactState
}

/**
 * The token a page reads a part's calculated results again by: its run and the job it waits on,
 * the inputs that run was asked for, the plan Toolpath made and the job that made it, the part's
 * standing, and its stock's saves. Anything that moves what the plan, estimate, checks or folders
 * say moves one of these; a stream that reconnects past a run's pending phases still finds the plan
 * job moved. Opaque to the browser: what goes into it is the server's to decide.
 */
export const resultsVersionOf = (
  part: Pick<
    Part,
    'pipeline' | 'pipelineJobId' | 'runFingerprint' | 'planId' | 'planJobId' | 'stockVersion'
  >,
  standing: Pick<PartStanding, 'state' | 'plan' | 'estimate'>,
): string =>
  JSON.stringify([
    part.pipeline,
    part.pipelineJobId,
    part.runFingerprint,
    part.planId,
    part.planJobId,
    part.stockVersion,
    standing.state.kind,
    standing.plan,
    standing.estimate,
  ])

/**
 * Each part's standing, from its row, its estimate's facts, its draft as planned (`draftsFor`),
 * its assembly's stage and approval, by assembly id, and the parts a stock body's size is read off
 * (`stockBodyParts`). A part waiting for its stock body's size (`awaitsStockSize`) is not priced, so
 * its estimate reads as not approved: its assembly is not signed off until the size lands.
 */
export const standingsFrom = (
  parts: StateParts,
  estimates: ReadonlyMap<string, EstimateFacts>,
  drafts: ReadonlyMap<string, DraftRow>,
  assemblies: ReadonlyMap<string, AssemblyApproval>,
  shapes: ReadonlyArray<Shaped>,
): Map<string, PartStanding> =>
  new Map(
    parts.map((part) => {
      const baseline = estimates.get(part.id)?.baseline ?? null
      // One not given is planned as the part's own.
      const current = partFingerprint(part, drafts.get(part.id) ?? plannedDraft(null, part))
      const assembly = assemblies.get(part.assemblyId) ?? NO_ASSEMBLY
      return [
        part.id,
        {
          stage: assembly.stage,
          state: partStateOf({
            pipeline: part.pipeline,
            holding: holdingOf(part),
            pipelineError: part.pipelineError,
            timed: baseline !== null,
            edited: baseline !== null && baseline.fingerprint !== current,
            runCurrent: part.runFingerprint === current,
            stage: assembly.stage,
            estimateComplete: assembly.approved && !awaitsStockSize(part, shapes),
          }),
          ...partArtifactsOf({ current, run: runOf(part), baseline, planned: hasPlanned(part) }),
        },
      ]
    }),
  )

/** The parts' drafts as planned (`plannedDraftsFor`), by part id. */
export const draftsFor = async (
  parts: ReadonlyArray<DraftPart>,
  manager?: EntityManager,
): Promise<Map<string, PlannedDraft>> => plannedDraftsFor(parts, manager)

/** Each part's standing, read in two queries however many parts there are. */
export const partStandingsFor = async (
  parts: StateParts,
  manager?: EntityManager,
): Promise<Map<string, PartStanding>> => {
  const partIds = parts.map((part) => part.id)
  if (partIds.length === 0) {
    return new Map()
  }
  const query = manager
    ? manager.createQueryBuilder(PartEstimate, 'estimate')
    : PartEstimate.createQueryBuilder('estimate')
  const rows = await query
    .select('estimate."partId"', 'partId')
    .addSelect('estimate."baseline" IS NOT NULL', 'timed')
    .addSelect(`estimate."baseline"->>'fingerprint'`, 'fingerprint')
    // Compared as JSON, not cast: a value that is not a boolean is not `true`, rather than an error.
    .addSelect(`COALESCE(estimate."baseline"->'withoutPlan' = 'true'::jsonb, false)`, 'withoutPlan')
    .where('estimate.partId IN (:...partIds)', { partIds })
    .getRawMany<{
      partId: string
      timed: boolean
      fingerprint: string | null
      withoutPlan: boolean
    }>()
  return standingsFrom(
    parts,
    new Map(
      rows.map((row) => [
        row.partId,
        {
          baseline: row.timed
            ? { fingerprint: row.fingerprint, withoutPlan: row.withoutPlan }
            : null,
        },
      ]),
    ),
    await draftsFor(parts, manager),
    await assemblyApprovals(
      parts.map((part) => part.assemblyId),
      manager,
    ),
    await stockBodyParts(parts, manager),
  )
}

/** Each part's state, as `partStandingsFor` reads it. */
export const partStatesFor = async (
  parts: StateParts,
  manager?: EntityManager,
): Promise<Map<string, PartState>> =>
  new Map(
    [...(await partStandingsFor(parts, manager))].map(([id, standing]) => [id, standing.state]),
  )

/** One part's standing. */
export const partStandingFor = async (
  part: StatePart,
  manager?: EntityManager,
): Promise<PartStanding> =>
  (await partStandingsFor([part], manager)).get(part.id) ?? {
    stage: NO_ASSEMBLY.stage,
    state: { kind: 'gone' },
    plan: 'not-requested',
    estimate: 'not-requested',
  }

/** One part's state. */
export const partStateFor = async (part: StatePart, manager?: EntityManager): Promise<PartState> =>
  (await partStandingFor(part, manager)).state
