import {
  holdingOf,
  type ArtifactState,
  type AssemblyApproval,
  partArtifactsOf,
  type PartPipeline,
  type PartStage,
  type PartState,
  partStateOf,
} from '@toolpath/quoting'
import type { Part } from '../data/entities/part'
import { PartEstimate } from '../data/entities/part-estimate'
import { PartPlanDraft } from '../data/entities/part-plan-draft'
import { baselineFacts, changedFrom, hasPlanned, runOf } from './part-pipeline'
import { partFingerprint, readPlannedDraft, type DraftRow } from './plan-hash'
import { assemblyApprovals, NO_ASSEMBLY } from './assembly-approvals'
import { awaitsStockSize, stockBodyParts } from './stock-body-size'

/** What the Plan page's debug panel reads of a part: where it stands, and the stamps that decide it. */
export interface PartDebug {
  stage: PartStage
  pipeline: PartPipeline
  pipelineError: string | null
  /** `partStateOf`, as the quote reads it. */
  state: PartState
  plan: ArtifactState
  estimate: ArtifactState
  /** The run on its way has planned its setups (`hasPlanned`). */
  planned: boolean
  fingerprints: {
    /** Of the inputs as they stand: `partFingerprint`, computed on read. */
    current: string
    /** The run's, `parts.runFingerprint`. */
    run: string | null
    /** The baseline's stamp, or null without one (or one from before stamps). */
    baseline: string | null
    withoutPlan: boolean | null
    planId: string | null
  }
  draft: { version: number; changed: boolean; kernelVersion: string | null } | null
  jobs: {
    plannedJobId: string | null
    pipelineJobId: string | null
    planJobId: string | null
    analysisJobId: string | null
    directionsJobId: string | null
  }
}

/**
 * The part's debug facts from its row, its draft, its estimate and its assembly's stage and
 * approval, as read. Pure.
 */
export const partDebugOf = (
  part: Part,
  /** Its draft as planned, and the version saved: null for none saved. */
  draft: DraftRow & { version: number | null },
  estimate: Pick<PartEstimate, 'baseline'> | null,
  assembly: AssemblyApproval,
): PartDebug => {
  const baseline = estimate?.baseline ?? null
  const facts = baselineFacts(baseline)
  const current = partFingerprint(part, draft)
  const run = runOf(part)
  const planned = hasPlanned(part)
  const edited = facts !== null && facts.fingerprint !== current
  return {
    stage: assembly.stage,
    pipeline: part.pipeline,
    pipelineError: part.pipelineError,
    state: partStateOf({
      pipeline: part.pipeline,
      holding: holdingOf(part),
      pipelineError: part.pipelineError,
      timed: facts !== null,
      edited,
      runCurrent: run.fingerprint === current,
      stage: assembly.stage,
      estimateComplete: assembly.approved,
    }),
    ...partArtifactsOf({ current, run, baseline: facts, planned }),
    planned,
    fingerprints: {
      current,
      run: run.fingerprint,
      baseline: facts?.fingerprint ?? null,
      withoutPlan: facts?.withoutPlan ?? null,
      planId: typeof baseline?.planId === 'string' ? baseline.planId : null,
    },
    // As the draft's payload reads it (`changedFrom`), so the panel and the page agree.
    draft:
      draft.version !== null
        ? {
            version: draft.version,
            changed: changedFrom(part, draft, baseline),
            kernelVersion: draft.kernelVersion,
          }
        : null,
    jobs: {
      plannedJobId: part.plannedJobId,
      pipelineJobId: part.pipelineJobId,
      planJobId: part.planJobId,
      analysisJobId: part.analysisJobId,
      directionsJobId: part.directionsJobId,
    },
  }
}

/** The part's debug facts, read fresh. */
export const partDebug = async (part: Part): Promise<PartDebug> => {
  const [row, draft, estimate] = await Promise.all([
    PartPlanDraft.findOne({ select: { partId: true, version: true }, where: { partId: part.id } }),
    readPlannedDraft(part),
    PartEstimate.findOne({
      where: { partId: part.id },
      select: { baseline: true },
    }),
  ])
  const assembly = (await assemblyApprovals([part.assemblyId])).get(part.assemblyId) ?? NO_ASSEMBLY
  // As `standingsFrom` reads it: a part waiting for its stock body's size is not approved.
  const pending = awaitsStockSize(part, await stockBodyParts([part]))
  return partDebugOf(part, { ...draft, version: row?.version ?? null }, estimate, {
    ...assembly,
    approved: assembly.approved && !pending,
  })
}
