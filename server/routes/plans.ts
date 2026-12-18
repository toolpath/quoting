import type { Context, Hono } from 'hono'
import { isDirection } from '@toolpath/plan'
import {
  requestDirections,
  requestTilt,
  type DirectionsFailure,
  type TiltFailure,
} from '../lib/part-directions'
import type { TiltAnswer } from '../../src/common/part-directions'
import { findWorkspacePart } from '../lib/workspace-records'
import {
  applyAssembly,
  isPlanApplied,
  readEnginePlan,
  readPlanDraft,
  recalculatePlan,
  retryPart,
  savePlanDraft,
  type MachineRefusal,
  type PlanApplyRefusal,
} from '../lib/part-plan-drafts'
import type { AnalysisUnavailable } from '../lib/part-pipeline'
import type { StockBodyRefusal } from '../lib/stock-bodies'
import { isClientError } from '../lib/http-status'
import { body, workspaceGuard, pathId, STAGE_REFUSALS, stageRefusal, toolpathRefusal } from './http'

/**
 * A part's plan: how Toolpath holds it — the setups in order, the directions each is machined
 * from, and the features each takes. Routes of their own, beside the estimate's, since the Plan
 * page reads the plan itself rather than the times priced from it.
 */
export const registerPlans = (app: Hono): void => {
  /** Toolpath's plan for the part, as it stands: 404 `not_planned` until it has one. */
  app.get(
    '/api/parts/:id/engine-plan',
    workspaceGuard(async ({ workspace, apiKey }, c) => {
      const part = await findWorkspacePart(workspace.id, pathId(c))
      if (!part) {
        return c.json({ error: 'not_found', message: 'No such part.' }, 404)
      }
      const notPlanned = () =>
        c.json({ error: 'not_planned', message: 'Toolpath has not planned this part yet.' }, 404)
      try {
        const plan = await readEnginePlan(workspace.id, part, apiKey)
        return plan ? c.json(plan) : notPlanned()
      } catch (err) {
        return toolpathRefusal(c, err, {
          error: 'plan_unavailable',
          message: 'Could not read Toolpath’s plan.',
        })
      }
    }),
  )

  /**
   * The part's plan as edited here (`PlanDraft`: its `setups`, each its features with their
   * directions, and `mayAddSetups`), or no setups until somebody saves some. A draft saved before
   * `plan`, or with frames, is served upgraded, nothing written (`readPlanDraft`).
   */
  app.get(
    '/api/parts/:id/plan',
    workspaceGuard(async ({ workspace }, c) => {
      const draft = await readPlanDraft(workspace.id, pathId(c))
      if (draft === 'not_found') {
        return c.json({ error: 'not_found', message: 'No such part.' }, 404)
      }
      return c.json(draft)
    }),
  )

  /**
   * Save the plan as edited: `{ setups, mayAddSetups, kernelVersion, done, doneKernel, threads,
   * holeSplits, version, inputs }`. 400 `invalid_plan` for a plan `parseDraftPlan` refuses; 400
   * `unknown_machine` for setups naming a machine that is not the workspace's, and
   * `machine_lacks_process` for setups whose machine can't run their process, and `beyond_tilt` for
   * setups stating a feature from a direction their machine doesn't tilt to (`outOfReach`), each
   * with those `setups` (`{ id, name }`). The run
   * the saved inputs need is asked for as it is saved (`requestRun`); the quote's stream follows it.
   * Inputs the workspace refuses are 400 with the `field` they are about. A stock body
   * (`inputs.stock.policy` `{ mode: 'body', bodyIndex }`) is refused with `field` `stock` as
   * Toolpath refuses one (400 `stock_body_requires_file`, `unknown_body`, `own_body`,
   * `invalid_stock_body`); 409 `stock_body_own_shape` for a body of the part's own shape,
   * `stock_body_taken` for a body another part of the assembly is cut from,
   * `stock_leaves_none_made` for one leaving no part made; 502 `bodies_unavailable` where the
   * file's bodies could not be read.
   */
  app.put(
    '/api/parts/:id/plan',
    workspaceGuard(async ({ workspace, apiKey }, c) => {
      const input = await body(c)
      const saved = await savePlanDraft(workspace.id, apiKey, pathId(c), {
        setups: input.setups,
        mayAddSetups: input.mayAddSetups,
        kernelVersion: input.kernelVersion,
        done: input.done,
        doneKernel: input.doneKernel,
        threads: input.threads,
        holeSplits: input.holeSplits,
        version: input.version,
        unsend: input.unsend,
        inputs: input.inputs,
      })
      return isPlanApplied(saved) ? c.json(saved) : applyRefused(c, saved)
    }),
  )

  /**
   * Apply every part of the assembly with edits held, `{ parts: [{ partId, setups, mayAddSetups,
   * kernelVersion, done, doneKernel, threads, holeSplits, version, inputs }], unsend }`: all or nothing, the assembly moved on to Review
   * Plan once (`applyAssembly`). A refusal answers as the part's own Apply would, with the `partId`
   * it is about and its message naming the part. On a sent quote this needs `{ unsend: true }` (409
   * `would_unsend`), asked once for every part.
   */
  app.post(
    '/api/assemblies/:id/apply',
    workspaceGuard(async ({ workspace, apiKey }, c) => {
      const input = await body(c)
      const applied = await applyAssembly(workspace.id, apiKey, pathId(c), {
        parts: input.parts,
        unsend: input.unsend,
      })
      if ('refusal' in applied) {
        const name = applied.partId ? await partName(workspace.id, applied.partId) : null
        return applyRefused(c, applied.refusal, { partId: applied.partId, name })
      }
      return c.json(applied)
    }),
  )

  /**
   * Send a plan Toolpath refused or lost again (billed): 202 with the job the quote's stream
   * follows, or 204 when its times are of its inputs already and nothing was sent. 409
   * `failed_for_good` where it failed in a way no run of the same inputs gets past, in words that
   * say what to change (`isPermanentPlanFailure`): nothing is sent.
   */
  app.post(
    '/api/parts/:id/retry',
    workspaceGuard(async ({ workspace, apiKey }, c) => {
      const result = await retryPart(workspace.id, pathId(c), apiKey)
      // Its times are of its inputs as they stand: nothing to send.
      if (result === 'available') {
        return c.body(null, 204)
      }
      if (typeof result === 'object' && 'error' in result && result.error === 'failed_for_good') {
        return c.json(result, 409)
      }
      return planSent(c, result)
    }),
  )

  /**
   * Analyze the part from directions Toolpath detected but did not analyze, so a folder can face
   * one: `{ directions }`, each exactly as the report's `discoveredDirections` serves it, or any
   * unit vector read off the part (spec D-49). 202 while Toolpath analyzes them — the part's
   * `directionsPending` says when it is done — or 200 when there was nothing left to analyze.
   * Refused as a plan edit is: 409 while Toolpath has the part (`busy`), and outside Plan
   * (`not_in_plan`).
   */
  app.post(
    '/api/parts/:id/directions',
    workspaceGuard(async ({ workspace, apiKey }, c) => {
      const input = await body(c)
      const { directions } = input
      if (
        !Array.isArray(directions) ||
        directions.length === 0 ||
        directions.length > MAX_DIRECTIONS ||
        !directions.every(isDirection)
      ) {
        return c.json({ error: 'invalid_directions', message: 'Say which directions.' }, 400)
      }
      return analysisAnswer(c, await requestDirections(workspace.id, pathId(c), apiKey, directions))
    }),
  )

  /**
   * Analyze the part for its 3+2 setups' machines (`requestTilt`): `{ machineProfileIds }`, the
   * machines of the page's 3+2 setups, saved or not, read for the largest tilt among them
   * (`TiltAnswer`: the tilt, whether the report answers for it, whether an analysis was sent). 202
   * when one was sent — the part's `directionsPending` says when it is done — else 200: the report
   * answers for the tilt already, or another analysis is pending first. Refused as a directions
   * analysis is.
   */
  app.post(
    '/api/parts/:id/tilt',
    workspaceGuard(async ({ workspace, apiKey }, c) => {
      const { machineProfileIds } = await body(c)
      if (
        !Array.isArray(machineProfileIds) ||
        machineProfileIds.length === 0 ||
        machineProfileIds.length > MAX_TILT_MACHINES ||
        !machineProfileIds.every((id) => typeof id === 'string')
      ) {
        return c.json({ error: 'invalid_machines', message: 'Say which machines.' }, 400)
      }
      return analysisAnswer(
        c,
        await requestTilt(workspace.id, pathId(c), apiKey, machineProfileIds),
      )
    }),
  )

  /** Plan the part again as its inputs now stand, from the Plan page: the run they need, if any. */
  app.post(
    '/api/parts/:id/plan/recalculate',
    workspaceGuard(async ({ workspace, apiKey }, c) => {
      const result = await recalculatePlan(workspace.id, pathId(c), apiKey)
      if (result === 'not_in_plan') {
        return stageRefusal(c, result)
      }
      if (result === 'available') {
        return c.json(
          { error: 'unchanged', message: 'Toolpath has already planned these inputs.' },
          409,
        )
      }
      return planSent(c, result)
    }),
  )
}

/** A send of the part's plan: the job, once sent, or why not. */
const planSent = (
  c: Context,
  result: { jobId: string } | 'not_found' | 'locked' | 'busy' | 'pending' | AnalysisUnavailable,
): Response => {
  // Sent to Toolpath: the part is updating.
  if (typeof result === 'object' && 'jobId' in result) {
    return c.json(result, 202)
  }
  switch (result) {
    case 'not_found':
      return c.json({ error: 'not_found', message: 'No such part.' }, 404)
    case 'locked':
      return c.json({ error: 'locked', message: 'This revision can no longer be changed.' }, 409)
    case 'busy':
    case 'pending':
      return c.json(BUSY, 409)
    default:
      break
  }
  return notStarted(c, result)
}

/** As many as Toolpath lets a part have added. */
const MAX_DIRECTIONS = 32
/** The most machines a tilt analysis is asked for: a part's 3+2 setups' are a few. */
const MAX_TILT_MACHINES = 64

/**
 * A directions or tilt analysis's answer: 202 while Toolpath analyzes the part, 200 where nothing
 * was left to send, else why not.
 */
const analysisAnswer = (
  c: Context,
  result:
    | { directionsPending: boolean }
    | TiltAnswer
    | DirectionsFailure
    | TiltFailure
    | AnalysisUnavailable,
): Response => {
  if (typeof result === 'object' && 'directionsPending' in result) {
    // A tilt ask is accepted where it sent an analysis; a directions ask, while one is pending.
    const accepted = 'sent' in result ? result.sent : result.directionsPending
    return c.json(result, accepted ? 202 : 200)
  }
  switch (result) {
    case 'not_found':
      return c.json({ error: 'not_found', message: 'No such part.' }, 404)
    case 'locked':
      return c.json({ error: 'locked', message: 'This revision can no longer be changed.' }, 409)
    case 'busy':
      return c.json(BUSY, 409)
    case 'not_in_plan':
      return stageRefusal(c, result)
    case 'not_analyzed':
      return c.json(
        { error: 'not_analyzed', message: 'Toolpath has not analyzed this part yet.' },
        409,
      )
    case 'not_unit':
      return c.json({ error: 'not_unit', message: 'A direction must be a unit vector.' }, 400)
    case 'near_known':
      return c.json(
        {
          error: 'near_known',
          message: 'Toolpath already has that direction: use its own, exactly as served.',
        },
        400,
      )
    case 'no_tilt':
      return c.json({ error: 'no_tilt', message: 'None of these machines runs 3+2.' }, 400)
    default:
      break
  }
  // Toolpath would not start it, in its own words: a 4xx is about this request, else it is down.
  return c.json(
    { error: result.error, message: result.message },
    isClientError(result.status) ? result.status : 502,
  )
}

const BUSY = { error: 'busy', message: 'Toolpath is already planning this part.' }

/** Toolpath would not start a plan: why, as it said, where the status means something here. */
const notStarted = (c: Context, result: AnalysisUnavailable): Response => {
  // An Engine before API 1.19 refuses the stated plan as a field it does not take.
  if (result.status === 400) {
    return c.json(
      {
        error: 'plan_not_accepted',
        message: 'Toolpath doesn’t take edited plans yet. The part is unchanged.',
      },
      502,
    )
  }
  return c.json(
    { error: result.error, message: result.message },
    result.status === 402 || result.status === 429 || result.status === 409 ? result.status : 502,
  )
}

const isMachineRefusal = (refusal: object): refusal is MachineRefusal =>
  'error' in refusal &&
  (refusal.error === 'unknown_machine' ||
    refusal.error === 'machine_lacks_process' ||
    refusal.error === 'beyond_tilt')

const isAnalysisUnavailable = (
  refusal: AnalysisUnavailable | StockBodyRefusal,
): refusal is AnalysisUnavailable => refusal.error === 'analysis_unavailable'

/** A part's name, to say which part of an assembly a refusal is about. */
const partName = async (workspaceId: string, partId: string): Promise<string | null> =>
  (await findWorkspacePart(workspaceId, partId))?.name ?? null

/**
 * Why a plan was not applied, as a response: `partId` and a message naming the part where it is
 * one part of an assembly's Apply.
 */
const applyRefused = (
  c: Context,
  refusal: PlanApplyRefusal,
  about?: { partId: string | null; name: string | null },
): Response => {
  const named = (message: string) => (about?.name ? `${about.name}: ${message}` : message)
  const json = (
    error: string,
    message: string,
    status: 400 | 404 | 409,
    extra: Record<string, unknown> = {},
  ) =>
    c.json(
      { error, message: named(message), ...extra, ...(about ? { partId: about.partId } : {}) },
      status,
    )
  if (refusal === 'not_found') {
    return json('not_found', 'No such part.', 404)
  }
  if (refusal === 'locked') {
    return json('locked', 'This revision can no longer be changed.', 409)
  }
  if (refusal === 'stale') {
    return json(
      'stale_plan',
      'This plan was changed somewhere else. Reload it to see the latest.',
      409,
    )
  }
  if (refusal === 'would_unsend') {
    // About the quote, not one part: asked once for every part applied.
    return c.json(
      {
        error: 'would_unsend',
        message: 'This quote was sent. Changing the plan changes the offer, so it will be unsent.',
      },
      409,
    )
  }
  if (refusal === 'not_in_plan') {
    return json('not_in_plan', STAGE_REFUSALS.not_in_plan, 409)
  }
  if ('invalid' in refusal) {
    return json('invalid_plan', refusal.invalid, 400)
  }
  if (isMachineRefusal(refusal)) {
    return json(refusal.error, refusal.message, 400, { setups: refusal.setups })
  }
  if ('refused' in refusal) {
    return json(refusal.refused, refusal.message, 400, { field: refusal.field })
  }
  if (isAnalysisUnavailable(refusal)) {
    return json(refusal.error, refusal.message, 409)
  }
  // A stock body refused (`resolveStockBody`, `stockBodyRecount`), at its own status.
  return c.json(
    {
      error: refusal.error,
      message: named(refusal.message),
      field: 'stock',
      ...(about ? { partId: about.partId } : {}),
    },
    refusal.status,
  )
}
