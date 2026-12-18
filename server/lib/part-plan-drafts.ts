import type { EntityManager } from 'typeorm'
import {
  type DraftInvalid,
  type DraftPlan,
  type DraftRef,
  type DraftSetup,
  MAX_FEATURES,
  newlyOutOfReach,
  parseDraftPlan,
  parseThreads,
} from '@toolpath/plan'
import {
  DIRECTION_TWICE,
  effectiveStock,
  firstSetupDirection,
  isPermanentPlanFailure,
  planFailureWords,
  sameStock,
  stockBodyIndexOf,
  tiltByProfile,
} from '@toolpath/quoting/inputs'
import { moveForAssembly, onPlanPage, partMade, type PartStage } from '@toolpath/quoting'
import { applyRefusal } from '@toolpath/quoting/pipeline'
import type { PartInputsHeld, PlanDraft } from '../../src/plan/plan-draft'
import type { EnginePlanWithLibraries } from '../../src/plan/plan-tool-library'
import { sameRuleSetIds } from '../../src/common/dfm-rule-sets'
import { parseHoleSplits } from '../../src/common/hole-splits'
import { getDb, refusingTransaction } from '../data/db'
import { Assembly } from '../data/entities/assembly'
import { Part } from '../data/entities/part'
import { PartEstimate } from '../data/entities/part-estimate'
import { PartPlanDraft } from '../data/entities/part-plan-draft'
import { getEnginePlan } from './engine'
import { planToolLibraries } from './engine-tool-libraries'
import { readPartArtifact } from './part-artifacts'
import { recheckChangedRules } from './part-dfm'
import { isClosed } from './part-estimates'
import { withHolds } from './baseline-holds'
import { findWorkspacePart } from './workspace-records'
import {
  changedFrom,
  requestRun,
  runForPart,
  timesChangedFrom,
  type AnalysisUnavailable,
  type ChangePart,
  type PipelineRefusal,
} from './part-pipeline'
import { machineProfiles, materials } from './profiles'
import {
  plannedDraft,
  readPlannedDraft,
  stampedPlan,
  upgradeTiltsFor,
  type DraftPart,
  type PlannedDraft,
} from './plan-hash'
import { UUID } from './uuid'
import { holdRevision, unsendForChange } from './revision-holds'
import { isRefusal, type Refusal } from './refusal'
import { isObject } from '../../src/common/is-record'
import { assemblyMembers } from './assemblies'
import { withdrawApproval } from './assembly-approvals'
import {
  measureStockBodies,
  resolveStockBody,
  stockBodyRecount,
  writeRecount,
  type StockBodyRefusal,
} from './stock-bodies'
import { parseHeldInputs } from '../routes/part-inputs'

/**
 * What a baseline's holds charge for — which of Toolpath's setups each groups, and the machine it
 * runs on, the part's (`partMachineId`) where it names none — without their names: a hold named afresh (a folder renamed, or a setup Toolpath added named as the page names
 * it) charges the same.
 */
const groupingOf = (holds: unknown, partMachineId: string | null): string =>
  JSON.stringify(
    Array.isArray(holds)
      ? holds.map((hold: unknown) => {
          const { key, setupIdxs, machineProfileId } = isObject(hold) ? hold : {}
          return { key, setupIdxs, machine: machineProfileId ?? partMachineId }
        })
      : null,
  )

/** A plan copy as this app stored it: a plan, its id stated. */
const isStoredPlan = (value: unknown): value is EnginePlanWithLibraries =>
  isObject(value) && typeof value.planId === 'string'

/** Region indices as sent back with a save: whole numbers from zero, once each, in order. */
const parseRegions = (value: unknown): Array<number> =>
  Array.isArray(value)
    ? [...new Set(value.filter((n): n is number => Number.isInteger(n) && n >= 0))].sort(
        (a, b) => a - b,
      )
    : []

/** A part's inputs as its row keeps them: what the draft carries beside the constraints. */
const inputsOf = (
  part: Pick<
    Part,
    | 'materialId'
    | 'machineProfileId'
    | 'toolCrib'
    | 'machiningStock'
    | 'stockProfileId'
    | 'dfmRuleSetIds'
    | 'processId'
  >,
): PartInputsHeld => ({
  materialId: part.materialId ?? null,
  machineProfileId: part.machineProfileId ?? null,
  toolCrib: part.toolCrib,
  stock: { policy: part.machiningStock ?? null, profileId: part.stockProfileId ?? null },
  dfmRuleSetIds: part.dfmRuleSetIds,
  processId: part.processId ?? null,
})

/**
 * The draft as the page reads it: as the server plans it (`plannedDraft`) — its plan as saved, one
 * saved before it upgraded, or none where it can't be read, with whether it is `stated` and whether
 * the row was `unreadable` — and the row's own fields (none before the first save). `changed` is
 * whether the plan shown is not of these inputs.
 */
const toDraft = (
  row: PartPlanDraft | null,
  planned: PlannedDraft,
  changed: boolean,
  inputs: PartInputsHeld,
): PlanDraft => ({
  setups: planned.setups,
  mayAddSetups: planned.mayAddSetups,
  stated: planned.stated,
  unreadable: planned.unreadable,
  done: row?.doneRegions ?? [],
  doneKernel: row?.doneKernelVersion ?? null,
  threads: parseThreads(row?.threads ?? []),
  holeSplits: parseHoleSplits(row?.holeSplits ?? []),
  kernelVersion: row?.kernelVersion ?? null,
  editedAt: row?.editedAt.toISOString() ?? null,
  version: row?.version ?? 0,
  changed,
  inputs,
})

/**
 * Toolpath's plan for the part: read live, or — once Toolpath has dropped it, fifteen days on — the
 * copy kept when its times landed. While a fresh plan is on its way to Toolpath, waiting on a
 * requeued analysis or being planned — or failed before Toolpath planned it — `part.planId` names a
 * plan Toolpath has not written: the copy, the plan the part's times came from, is what the page
 * shows until it has (`plannedJobId`, a hint for the page, says when it has). Null when there is
 * neither. Its uploaded tool libraries are read back to the workspace's (`planToolLibraries`); the
 * copy says them as they were when it was kept, and one kept before it did says none. Throws the
 * {@link UploadError} of a read Toolpath refused for any other reason.
 */
export const readEnginePlan = async (
  workspaceId: string,
  part: Part,
  apiKey: string,
): Promise<EnginePlanWithLibraries | null> => {
  if (!part.planId) {
    return null
  }
  const live = await getEnginePlan(apiKey, part.planId)
  if (live) {
    return { ...live, toolLibraries: await planToolLibraries(workspaceId, live.toolLibraries) }
  }
  const stored = await readPartArtifact(part.id, 'plan')
  if (!stored) {
    return null
  }
  const kept: unknown = JSON.parse(new TextDecoder().decode(stored.body))
  if (!isStoredPlan(kept)) {
    return null
  }
  const unwritten =
    (part.pipeline === 'sending' ||
      part.pipeline === 'analyzing' ||
      part.pipeline === 'planning' ||
      part.pipeline === 'plan_failed') &&
    part.plannedJobId === null
  // A copy stored before the plan's job was read has none: it falls back to the plan id.
  return kept.planId === part.planId || unwritten
    ? {
        ...kept,
        jobId: kept.jobId ?? null,
        level: kept.level ?? null,
        toolLibraries: kept.toolLibraries ?? [],
      }
    : null
}

/**
 * The part's plan as the server plans it (`toDraft`): until somebody saves one, no setups and
 * nothing ignored, so Toolpath plans the part itself, with the part's own machine and crib. A draft saved before
 * `plan`, or last saved by a release before it (`currentPlan`), is upgraded (`upgradeDraft`, with the part's machine and crib, every setup in a vise) and
 * served so, nothing written: its next save writes `plan`. One that can't be read is served as no
 * setups, `unreadable`.
 */
export const readPlanDraft = async (
  workspaceId: string,
  partId: string,
): Promise<PlanDraft | 'not_found'> => {
  const part = await findWorkspacePart(workspaceId, partId)
  if (!part) {
    return 'not_found'
  }
  const stored = await PartPlanDraft.findOneBy({ partId })
  const estimate = await PartEstimate.findOne({ where: { partId }, select: { baseline: true } })
  const tilts = await upgradeTiltsFor([{ row: stored, part }])
  const planned = plannedDraft(stored, part, tilts.get(part.id))
  return toDraft(stored, planned, changedFrom(part, planned, estimate?.baseline), inputsOf(part))
}

/** A part's plan as sent to be applied: its constraints and, where sent, its inputs. */
export interface PlanApplyInput {
  /**
   * The setups, each its features (`DraftSetup`), checked with `mayAddSetups` by `parseDraftPlan`,
   * and their reach on their machines (`machineRefusal`).
   */
  setups: unknown
  /** Whether Toolpath may add setups after the last. */
  mayAddSetups: unknown
  kernelVersion: unknown
  /** Faces marked done, as region indices. */
  done?: unknown
  /** The kernel version of the part report those faces were marked on. */
  doneKernel?: unknown
  /** Threads stated on holes (`HoleThread`); absent, as saved. */
  threads?: unknown
  /** Holes taken out of their group by hand (`HoleSplit`); absent, as saved. */
  holeSplits?: unknown
  /** The version the save edits: refused as `stale` when the plan has been saved since. */
  version?: unknown
  /** The part's inputs as held (`PartInputsHeld`); absent, the part's own stand. */
  inputs?: unknown
}

/** Why a part's plan was not applied. */
export type PlanApplyRefusal =
  | 'not_found'
  | 'locked'
  | 'not_in_plan'
  | 'stale'
  | 'would_unsend'
  | { invalid: string }
  | MachineRefusal
  | Refusal
  | AnalysisUnavailable
  | StockBodyRefusal

/**
 * Setups whose machine can't take them, as a save is refused (400): their machine is not the
 * workspace's (`unknown_machine`), can't run their process (`machine_lacks_process`), or doesn't
 * tilt to a direction they state a feature from (`beyond_tilt`, `outOfReach`).
 */
export interface MachineRefusal {
  error: 'unknown_machine' | 'machine_lacks_process' | 'beyond_tilt'
  message: string
  /** The setups refused. */
  setups: Array<DraftRef>
}

/**
 * Why a draft's setups can't run on their machines, or null: each setup naming a machine (empty is
 * none, as a part has none, which runs every process and tilts none) names one of the workspace's,
 * which runs its process, and states no feature from a direction it does not reach that the draft
 * as stored (`before`) did not state so (`newlyOutOfReach`, with each machine's tilt as it stands):
 * after a machine's tilt is lowered, edits elsewhere still save, and the send refuses what is out
 * of reach. Every setup refused for the first reason met is named.
 */
const machineRefusal = async (
  workspaceId: string,
  setups: ReadonlyArray<DraftSetup>,
  before: ReadonlyArray<DraftSetup>,
): Promise<MachineRefusal | null> => {
  const chosen = setups.filter((setup) => setup.machineProfileId)
  const ids = chosen.flatMap((setup) =>
    UUID.test(setup.machineProfileId) ? [setup.machineProfileId] : [],
  )
  const machines = await machineProfiles.findMany(workspaceId, [
    ...ids,
    ...new Set(
      before
        .map((setup) => setup.machineProfileId)
        .filter((id) => UUID.test(id) && !ids.includes(id)),
    ),
  ])
  const refused = (
    error: MachineRefusal['error'],
    refusing: ReadonlyArray<DraftSetup>,
    which: string,
    why: string,
  ): MachineRefusal => ({
    error,
    message: `${which} chosen for ${refusing.map((setup) => setup.name).join(', ')} ${why}`,
    setups: refusing.map(({ id, name }) => ({ id, name })),
  })
  const gone = chosen.filter((setup) => !machines.has(setup.machineProfileId))
  if (gone.length > 0) {
    return refused(
      'unknown_machine',
      gone,
      'A machine',
      'no longer exists. Choose another machine.',
    )
  }
  const lacking = chosen.filter((setup) => {
    const machine = machines.get(setup.machineProfileId)
    return machine !== undefined && !machine.processes.includes(setup.process)
  })
  if (lacking.length > 0) {
    return refused(
      'machine_lacks_process',
      lacking,
      'A machine',
      'can’t run that setup’s process type. Choose another machine or process type.',
    )
  }
  // Only what this save puts out of reach: a machine tilting less since leaves the rest to the send.
  const beyond = [
    ...new Set(
      newlyOutOfReach(before, setups, tiltByProfile(machines)).flatMap((each) =>
        setups.filter((setup) => setup.id === each.setup.id),
      ),
    ),
  ]
  return beyond.length > 0
    ? refused(
        'beyond_tilt',
        beyond,
        'The machine',
        'doesn’t tilt to every feature’s or frame’s direction. Move those features or frames, or choose another machine.',
      )
    : null
}

/** Why a draft sent to be saved can't be read (`parseDraftPlan`), in words: `invalid_plan`'s message. */
export const draftInvalidText = (why: DraftInvalid): string => {
  switch (why.kind) {
    case 'notAPlan':
      return 'The plan needs a list of setups and whether Toolpath may add setups.'
    case 'tooManyGroups':
      return `A plan can change machine, tool crib, workholding or process type between setups at most ${why.max - 1} times.`
    case 'tooManySetups':
      return `A plan can state at most ${why.max} setups.`
    case 'badId':
      return 'A setup needs an id of its own and a name.'
    case 'setupFields':
      return 'A setup needs a machine and a tool crib of at most sixteen libraries.'
    case 'setupDirection':
      return 'A setup needs a direction.'
    case 'setupProcess':
      return 'A setup is 3 axis or 3+2.'
    case 'setupWorkholding':
      return 'A setup is held in a way Toolpath names.'
    case 'tiltOnVacuumTable':
      return 'A setup on a vacuum table can’t be 3+2.'
    case 'setupViseGrip':
      return 'A vise grip is for a setup held in a vise, its min above 0 and at most its max.'
    case 'notFeatures':
      return `A setup’s features are feature tags or lists of the part’s regions, at most ${MAX_FEATURES}.`
    case 'notCustomFeatures':
      return 'A setup’s own features are lists of the part’s regions.'
    case 'featureDirection':
      return 'A feature’s direction is three numbers, and a 3 axis setup’s features are cut from its own.'
    case 'assignedTwice':
      return 'A feature can be pinned in one setup only.'
    case 'directionTwice':
      return DIRECTION_TWICE
    case 'setupFrames':
      return 'A 3+2 setup’s frames are directions, each once, one for each direction its features are cut from; a 3 axis setup has none.'
    case 'oldDraft':
      return 'This plan was saved in a form that can’t be read. Start it again.'
  }
}

/**
 * A part's plan applied: the draft as saved, the stage its assembly is in after, and the part that
 * kept it from moving on, if one did (`MoveBlocked`).
 */
export type PlanApplied = PlanDraft & { stage: PartStage; blocked?: MoveBlocked }

export const isPlanApplied = (value: PlanApplied | PlanApplyRefusal): value is PlanApplied =>
  typeof value === 'object' && 'stage' in value && 'setups' in value

/** A part's plan checked before the hold: what can be refused without it. */
interface PreparedApply {
  part: Part
  plan: DraftPlan
  inputs: PartInputsHeld | null
  input: PlanApplyInput
}

/** What applying one part did, under the hold: its draft, and what to ask once it commits. */
interface PartApplied {
  partId: string
  draft: PlanDraft
  /** Counted above 0 as read under the hold: only a part made moves its assembly. */
  made: boolean
  /** Another material or rule sets, written: checked against its DFM rules once committed. */
  rechecks: boolean
}

/** A refusal met under the hold, refused to roll back every part applied before it. */
interface ApplyRefused {
  refusal: PlanApplyRefusal
  partId: string
}

/**
 * The part's plan as sent, checked for what needs no hold: the part, its setups, its inputs — a
 * stock body other than the one saved checked against the part's file and given its shape
 * (`resolveStockBody`), which may read the file from Toolpath, so never under the hold.
 */
const prepareApply = async (
  workspaceId: string,
  apiKey: string,
  partId: string,
  input: PlanApplyInput,
): Promise<PreparedApply | PlanApplyRefusal> => {
  const part = await findWorkspacePart(workspaceId, partId)
  if (!part) {
    return 'not_found'
  }
  if (await isClosed(part)) {
    return 'locked'
  }
  const plan = parseDraftPlan({ setups: input.setups, mayAddSetups: input.mayAddSetups })
  if ('invalid' in plan) {
    return { invalid: draftInvalidText(plan.invalid) }
  }
  const refused = await machineRefusal(
    workspaceId,
    plan.setups,
    (await readPlannedDraft(part)).setups,
  )
  if (refused) {
    return refused
  }
  const inputs =
    input.inputs === undefined
      ? null
      : await parseHeldInputs(input.inputs, workspaceId, inputsOf(part))
  if (isRefusal(inputs)) {
    return inputs
  }
  const bodyIndex = stockBodyIndexOf(inputs?.stock.policy)
  if (inputs && bodyIndex !== null && bodyIndex !== stockBodyIndexOf(part.machiningStock)) {
    const body = await resolveStockBody(apiKey, part, bodyIndex)
    if ('error' in body) {
      return body
    }
    return { part, plan, inputs: { ...inputs, stock: { policy: body, profileId: null } }, input }
  }
  return { part, plan, inputs, input }
}

const isPrepared = (value: PreparedApply | PlanApplyRefusal): value is PreparedApply =>
  typeof value === 'object' && 'plan' in value && 'input' in value

/**
 * Apply one part's plan in the caller's transaction, under the revision hold it took (`open`): the
 * draft written, the inputs with it, and the approval taken back where a regroup reprices. Its
 * assembly is not moved: the caller moves it once (`moveApplied`). Refused as `applyRefusal` says,
 * or `would_unsend` on a sent quote this edit changes without `unsend`.
 */
const applyPart = async (
  manager: EntityManager,
  workspaceId: string,
  { part, plan, inputs, input }: PreparedApply,
  open: boolean,
  unsend: boolean,
): Promise<PartApplied | PlanApplyRefusal> => {
  const partId = part.id
  const text = (value: unknown) => (typeof value === 'string' && value ? value : null)
  const current = (await manager.findOneBy(Part, { id: partId })) ?? part
  const assembly = await manager.findOneByOrFail(Assembly, { id: current.assemblyId })
  const was = await manager.findOne(PartPlanDraft, {
    where: { partId },
    lock: { mode: 'pessimistic_write' },
  })
  // The part as it will stand: its inputs, as sent, are what the edit is measured by.
  const held = inputs ?? inputsOf(current)
  const refused = applyRefusal({
    open,
    stage: assembly.stage,
    savedVersion: was?.version ?? 0,
    version: input.version,
    stock: effectiveStock(held.stock.policy),
    first: firstSetupDirection(plan.setups),
  })
  if (refused !== null) {
    return refused
  }
  const nextPart: ChangePart & DraftPart = {
    id: current.id,
    plannedJobId: current.plannedJobId,
    pipelineJobId: current.pipelineJobId,
    runFingerprint: current.runFingerprint,
    materialId: held.materialId,
    machineProfileId: held.machineProfileId,
    toolCrib: held.toolCrib,
    machiningStock: held.stock.policy,
  }
  // The columns saved before `plan` are no longer edited: a new row holds none, and a saved one
  // keeps its own (an upsert's row must still state `setups`, which has no default).
  const version = (was?.version ?? 0) + 1
  const next = {
    partId,
    plan: stampedPlan(plan, version),
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the row's own setups, written back as read: TypeORM types a jsonb column's write as objects
    setups: (was?.setups ?? []) as Array<object>,
    kernelVersion: text(input.kernelVersion),
    doneRegions: parseRegions(input.done),
    doneKernelVersion: parseRegions(input.done).length > 0 ? text(input.doneKernel) : null,
    // Left out by a page from before them, they stay as saved.
    threads: input.threads === undefined ? (was?.threads ?? []) : parseThreads(input.threads),
    holeSplits:
      input.holeSplits === undefined ? (was?.holeSplits ?? []) : parseHoleSplits(input.holeSplits),
    version,
  }
  /*
    A draft that states what the part was planned from regroups its setups without a new plan: the
    estimate charges its holds again from the times it has. Holds are what setup charges are
    counted from, so a regroup that changes what they group changes the price, and an approved
    part must be approved again for it; one that only names them anew is written through.

    Either way the offer moves — a plan edited since it was priced reads New until it is updated,
    and a regroup reprices — so on a sent quote it unsends it, and asks first (D32): left sent, the
    quote would read Sent over parts nobody signed off, and its payment link would refuse.
  */
  const estimate = await manager.findOne(PartEstimate, { where: { partId } })
  const planned = plannedDraft({ ...next, setups: [], additionalDirections: null }, nextPart)
  // Against the times, not the plan shown: a regroup charges the baseline's own setups, and a
  // plan whose times are still to come has not moved the offer yet.
  const edits = timesChangedFrom(nextPart, planned, estimate?.baseline)
  const regrouped =
    estimate?.baseline && !edits ? withHolds(estimate.baseline, planned.setups) : null
  const reprices =
    regrouped !== null &&
    groupingOf(regrouped.holds, held.machineProfileId) !==
      groupingOf(estimate?.baseline?.holds, current.machineProfileId)
  if (
    (edits || reprices) &&
    (await unsendForChange(manager, part.revisionId, unsend)) === 'would_unsend'
  ) {
    return 'would_unsend'
  }
  await manager.upsert(PartPlanDraft, next, ['partId'])
  const row = await manager.findOneByOrFail(PartPlanDraft, { partId })
  if (estimate && regrouped) {
    estimate.baseline = regrouped
    await manager.save(estimate)
    if (reprices) {
      await withdrawApproval(manager, assembly.id)
    }
  }
  const rematerialed = held.materialId !== current.materialId
  const rechecks = rematerialed || !sameRuleSetIds(held.dfmRuleSetIds, current.dfmRuleSetIds)
  const restocked =
    !sameStock(held.stock.policy, current.machiningStock) ||
    held.stock.profileId !== current.stockProfileId
  // The part with its inputs as held — the material's name following its id, for the parts list.
  if (inputs) {
    await manager.update(
      Part,
      { id: partId },
      {
        materialId: held.materialId,
        machineProfileId: held.machineProfileId,
        toolCrib: held.toolCrib,
        machiningStock: held.stock.policy,
        stockProfileId: held.stock.profileId,
        dfmRuleSetIds: held.dfmRuleSetIds,
        // Provenance only: kept, never planned from (`nextPart` leaves it out).
        processId: held.processId,
        ...(rematerialed
          ? {
              material: held.materialId
                ? ((await materials.find(workspaceId, held.materialId))?.name ?? null)
                : null,
            }
          : {}),
        ...(restocked ? { stockVersion: current.stockVersion + 1 } : {}),
      },
    )
  }
  return {
    partId,
    draft: toDraft(row, planned, changedFrom(nextPart, planned, estimate?.baseline), held),
    made: partMade(current),
    rechecks,
  }
}

/** The part that kept its assembly in Plan Part though the apply went in, and why. */
export interface MoveBlocked {
  partId: string
  /** Why, naming the part. */
  message: string
}

/** Where the assembly is after an apply, and what kept it from moving on, if anything did. */
interface MovedTo {
  stage: PartStage
  blocked?: MoveBlocked
}

/**
 * Applied, the constraints are Toolpath's to plan: the assembly moves on to Review Plan once, as
 * `moveForAssembly` says, after every part applied — and only where a part applied is made, so a
 * part counted 0 applies its plan without moving the assembly. Where another part's state refuses
 * the move (a part Toolpath let go), the edits stand and the assembly stays where it is, the part
 * named (`blocked`): another part's state is no reason to drop this one's edits.
 */
const moveApplied = async (
  manager: EntityManager,
  assemblyId: string,
  applied: ReadonlyArray<PartApplied>,
): Promise<MovedTo> => {
  const assembly = await manager.findOneByOrFail(Assembly, { id: assemblyId })
  if (!applied.some((part) => part.made)) {
    return { stage: assembly.stage }
  }
  const move = moveForAssembly(assembly.stage, await assemblyMembers(manager, assemblyId), 'review')
  if (move?.kind === 'refused') {
    const partId = move.partId ?? applied[0]!.partId
    const blocking = await manager.findOneBy(Part, { id: partId })
    const message = blocking?.name ? `${blocking.name}: ${move.reason}` : move.reason
    return { stage: assembly.stage, blocked: { partId, message } }
  }
  if (move === null) {
    return { stage: assembly.stage }
  }
  await manager.update(Assembly, { id: assemblyId }, { stage: 'review' })
  return { stage: 'review' }
}

/**
 * The assembly's parts recounted once every part's stock stands as applied (`stockBodyRecount`,
 * against `before`, the parts as they stood under the hold): a stock body chosen or cleared moves
 * the counts of the parts of its shape. Written (`writeRecount`); a part counted again from 0 is a
 * part added, which takes the approval back. Answers the parts counted again and the parts that
 * chose a body, for after the commit — or the refusal, for the caller to roll the Apply back.
 */
const recountApplied = async (
  manager: EntityManager,
  assemblyId: string,
  before: ReadonlyArray<Part>,
): Promise<{ counted: Array<string>; cutters: Array<string> } | ApplyRefused> => {
  const after = await manager.find(Part, { where: { assemblyId } })
  const counts = stockBodyRecount(
    before,
    new Map(after.map((part) => [part.id, part.machiningStock])),
  )
  if (counts === null) {
    return { counted: [], cutters: [] }
  }
  if (!Array.isArray(counts)) {
    return { refusal: counts.refusal, partId: counts.partId }
  }
  const counted = await writeRecount(manager, counts)
  if (counted.length > 0) {
    await withdrawApproval(manager, assemblyId)
  }
  const cutters = after.filter((part) => {
    const index = stockBodyIndexOf(part.machiningStock)
    const was = before.find((each) => each.id === part.id)
    return index !== null && index !== stockBodyIndexOf(was?.machiningStock)
  })
  return { counted, cutters: cutters.map((part) => part.id) }
}

/**
 * Apply the plans of parts of one assembly in one transaction under the revision hold, then move
 * the assembly once (`moveApplied`): every part applied, or — the first refusal of a part applied,
 * named by its part — none. A sent quote is asked about once (`would_unsend`). The stock bodies
 * the parts are cut from are checked and the assembly recounted once every part stands as applied
 * (`recountApplied`), so two parts may trade bodies in one Apply. Committed, each part changing
 * material or rule sets is checked against them, each — and each part counted again from 0 — is
 * asked for the run its inputs need, and each body chosen is sized (`measureStockBodies`).
 */
const applyAll = async (
  workspaceId: string,
  apiKey: string,
  assemblyId: string,
  prepared: ReadonlyArray<PreparedApply>,
  unsend: boolean,
): Promise<(MovedTo & { parts: Array<PartApplied> }) | ApplyRefused> => {
  const done = await refusingTransaction<
    MovedTo & { parts: Array<PartApplied>; counted: Array<string>; cutters: Array<string> },
    ApplyRefused
  >(await getDb(), async (manager, refuse) => {
    const open = (await holdRevision(manager, prepared[0]!.part.revisionId)) === 'open'
    const before = await manager.find(Part, { where: { assemblyId } })
    const parts: Array<PartApplied> = []
    for (const each of prepared) {
      const applied = await applyPart(manager, workspaceId, each, open, unsend)
      if (!isApplied(applied)) {
        return refuse({ refusal: applied, partId: each.part.id })
      }
      parts.push(applied)
    }
    const recounted = await recountApplied(manager, assemblyId, before)
    if ('refusal' in recounted) {
      return refuse(recounted)
    }
    return { ...(await moveApplied(manager, assemblyId, parts)), parts, ...recounted }
  })
  if ('refusal' in done) {
    return done
  }
  for (const applied of done.parts) {
    if (applied.rechecks) {
      // The inputs are applied either way: a recheck that fails leaves the flags as they were.
      // Times landing meanwhile check themselves again against these rules (`landTimes`).
      await recheckChangedRules(workspaceId, apiKey, applied.partId)
    }
    const after = await findWorkspacePart(workspaceId, applied.partId)
    if (after) {
      await runForPart(workspaceId, apiKey, after)
    }
  }
  for (const id of done.counted.filter((id) => !done.parts.some((part) => part.partId === id))) {
    const after = await findWorkspacePart(workspaceId, id)
    if (after) {
      await runForPart(workspaceId, apiKey, after)
    }
  }
  await measureStockBodies(workspaceId, apiKey, done.cutters)
  return done
}

const isApplied = (value: PartApplied | PlanApplyRefusal): value is PartApplied =>
  typeof value === 'object' && 'draft' in value

/**
 * Save the part's plan as edited — its constraints and, where sent, its inputs (material, machine,
 * tool crib, stock), the one write of either after upload — moving the part's assembly on to Review
 * Plan with it, in the same write, as `moveForAssembly` says (never for a part counted 0), and ask
 * for the run it needs (`requestRun`): nothing when its times are of these inputs already or a run
 * is on its way, else a plan from them. Held against its revision, as every write beneath one is: a
 * closed revision — superseded, or paid for — is a record of what was quoted, and keeps its plan. A
 * save during a run is kept: the run that ends asks again for the newest inputs. Inputs the
 * workspace refuses are answered with the input they are about (`Refusal`), nothing written.
 * Another material is checked against its DFM rules once written, as are other DFM rule sets.
 */
export const savePlanDraft = async (
  workspaceId: string,
  apiKey: string,
  partId: string,
  input: PlanApplyInput & {
    /** Says yes to unsending a sent quote whose offer this edit changes. */
    unsend?: unknown
  },
): Promise<PlanApplied | PlanApplyRefusal> => {
  const prepared = await prepareApply(workspaceId, apiKey, partId, input)
  if (!isPrepared(prepared)) {
    return prepared
  }
  const done = await applyAll(
    workspaceId,
    apiKey,
    prepared.part.assemblyId,
    [prepared],
    input.unsend === true,
  )
  if ('refusal' in done) {
    return done.refusal
  }
  return {
    ...done.parts[0]!.draft,
    stage: done.stage,
    ...(done.blocked ? { blocked: done.blocked } : {}),
  }
}

/** One part's plan as an assembly's Apply sends it. */
export type AssemblyApplyPart = PlanApplyInput & { partId: string }

/**
 * Apply every part of an assembly with edits held (`docs/specs/assemblies.md`, Plan page): one
 * transaction under the revision hold, the assembly moved once, all or nothing, a sent quote asked
 * about once. Refused, the assembly stays in Plan Part and the refusal names its part. Applied but
 * kept from moving on by another part's state, it stays in Plan Part too, that part `blocked`. Each part
 * must be the assembly's, once.
 */
export const applyAssembly = async (
  workspaceId: string,
  apiKey: string,
  assemblyId: string,
  input: { parts: unknown; unsend?: unknown },
): Promise<
  | { stage: PartStage; parts: Array<PlanDraft & { partId: string }>; blocked?: MoveBlocked }
  | { refusal: PlanApplyRefusal; partId: string | null }
> => {
  const sent = parseApplyParts(input.parts)
  if (typeof sent === 'string') {
    return { refusal: { invalid: sent }, partId: null }
  }
  const prepared: Array<PreparedApply> = []
  for (const each of sent) {
    const ready = await prepareApply(workspaceId, apiKey, each.partId, each)
    if (!isPrepared(ready)) {
      return { refusal: ready, partId: each.partId }
    }
    if (ready.part.assemblyId !== assemblyId) {
      return { refusal: 'not_found', partId: each.partId }
    }
    prepared.push(ready)
  }
  const done = await applyAll(workspaceId, apiKey, assemblyId, prepared, input.unsend === true)
  return 'refusal' in done
    ? done
    : {
        stage: done.stage,
        parts: done.parts.map((applied) => ({ ...applied.draft, partId: applied.partId })),
        ...(done.blocked ? { blocked: done.blocked } : {}),
      }
}

/** The parts an assembly's Apply sends, or why not: at least one, each named once. */
const parseApplyParts = (value: unknown): Array<AssemblyApplyPart> | string => {
  if (!Array.isArray(value) || value.length === 0) {
    return 'Send the plan of at least one part to apply.'
  }
  const sent: Array<unknown> = value
  const parts = sent.filter(isApplyPart)
  if (parts.length !== sent.length) {
    return 'Name the part each plan is for.'
  }
  return new Set(parts.map((each) => each.partId)).size === parts.length
    ? parts
    : 'Send each part’s plan once.'
}

const isApplyPart = (value: unknown): value is AssemblyApplyPart =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as { partId?: unknown }).partId === 'string'

/** Try again refused: the part failed for good, said in its words (`planFailureWords`). */
export interface FailedForGood {
  error: 'failed_for_good'
  message: string
}

/**
 * Send the part's plan again after Toolpath refused or lost it (billed): the run its inputs need,
 * as a persist asks for it — nothing while one is on its way or its times are of them already.
 * From any stage: a part may sit in Estimate or Quote with its plan pending or failed. A failure
 * no run of the same inputs gets past (`isPermanentPlanFailure`) is refused in its words, which say
 * what to change: nothing is sent, so nothing is billed.
 */
export const retryPart = async (
  workspaceId: string,
  partId: string,
  apiKey: string,
): Promise<
  | { jobId: string }
  | 'available'
  | 'pending'
  | 'not_found'
  | 'locked'
  | FailedForGood
  | PipelineRefusal
  | AnalysisUnavailable
> => {
  const part = await findWorkspacePart(workspaceId, partId)
  if (!part) {
    return 'not_found'
  }
  if (await isClosed(part)) {
    return 'locked'
  }
  if (
    (part.pipeline === 'plan_failed' || part.pipeline === 'analysis_failed') &&
    isPermanentPlanFailure(part.pipelineError)
  ) {
    return {
      error: 'failed_for_good',
      message: planFailureWords(part.pipelineError, stockBodyIndexOf(part.machiningStock)) ?? '',
    }
  }
  return requestRun(workspaceId, apiKey, part)
}

/**
 * Have Toolpath plan the part as its inputs now stand, from the Plan page: the run they need, as a
 * persist asks for it — nothing while one is on its way or its times are of them already. Only
 * from Plan.
 */
export const recalculatePlan = async (
  workspaceId: string,
  partId: string,
  apiKey: string,
): Promise<
  | { jobId: string }
  | 'available'
  | 'pending'
  | 'not_found'
  | 'locked'
  | 'not_in_plan'
  | PipelineRefusal
  | AnalysisUnavailable
> => {
  const part = await findWorkspacePart(workspaceId, partId)
  if (!part) {
    return 'not_found'
  }
  if (await isClosed(part)) {
    return 'locked'
  }
  // Request plan is the Review Plan banner's ask, and Plan Part's too while the person is there.
  if (!onPlanPage(part.assembly.stage)) {
    return 'not_in_plan'
  }
  return requestRun(workspaceId, apiKey, part)
}
