import { IsNull, type EntityManager } from 'typeorm'
import { isDirection, matchDirection, type PlanDirection, sameDirection } from '@toolpath/plan'
import { partMade } from '@toolpath/quoting'
import { machineTilt } from '@toolpath/quoting/inputs'
import {
  discoveredDirectionsIn,
  tiltCovers,
  type TiltAnswer,
} from '../../src/common/part-directions'
import { getDb } from '../data/db'
import { Part } from '../data/entities/part'
import { analyzeDirections, analyzeTilt, getPartReport } from './engine'
import { coalesce } from './in-flight'
import { readPartArtifact } from './part-artifacts'
import { findWorkspacePart } from './workspace-records'
import {
  hasPlanned,
  namedKey,
  toolpathHas,
  UNMADE,
  type AnalysisUnavailable,
} from './part-pipeline'
import { machineProfiles } from './profiles'
import { holdRevision } from './revision-holds'
import { isObject } from '../../src/common/is-record'
import { failure, log } from '../log'
import { UUID } from './uuid'

/** The report this app stored — as the page last read it, or as a directions analysis ended. */
const storedReport = async (partId: string): Promise<unknown> => {
  const artifact = await readPartArtifact(partId, 'report')
  if (!artifact) {
    return null
  }
  try {
    return JSON.parse(new TextDecoder().decode(artifact.body)) as unknown
  } catch (_error) {
    return null
  }
}

/** The directions a report says: those analyzed and every one detected, or null when it does not. */
const directionsOf = (
  report: unknown,
): { analyzed: Array<PlanDirection>; discovered: Array<PlanDirection> } | null => {
  const analyzed = isObject(report) ? report.candidateDirections : undefined
  const discovered = discoveredDirectionsIn(report)
  return Array.isArray(analyzed) && analyzed.every(isDirection) && discovered
    ? { analyzed, discovered }
    : null
}

/** Whether the direction is one of the list's, exactly as served. */
const has = (list: ReadonlyArray<PlanDirection>, direction: PlanDirection): boolean =>
  list.some((d) => sameDirection(d, direction))

/**
 * Whether a direction is one Toolpath keeps exactly as sent: `|v·v − 1| < 1e-12`, mirroring
 * `isUnitVector` in packages/contracts/src/engine/directions.ts. `updatePart` takes a length within
 * 1e-4 (`AddedDirectionSchema` in apps/engine-api/src/routes/parts/update-part.ts) but normalizes
 * any it does not keep, which would store a token other than the one held in `directionsAsked`.
 */
const isKeptUnit = ({ x, y, z }: PlanDirection): boolean =>
  Math.abs(x * x + y * y + z * z - 1) < 1e-12

/** Why a part counted 0 is sent no directions: the refusal Try again and Request plan answer. */
const unmade: AnalysisUnavailable = { error: 'analysis_unavailable', message: UNMADE, status: 409 }

/** Why an analysis of the part is not asked for, either kind (`readAsk`, `sendAnalysis`). */
type AskFailure = 'not_found' | 'locked' | 'busy' | 'not_in_plan' | 'not_analyzed'

export type DirectionsFailure = AskFailure | 'not_unit' | 'near_known'

/**
 * The part an analysis is asked of, and its report: the stored copy first — Toolpath's report is
 * a full read, and an ask is checked against the copy each analysis that ends keeps current
 * (`settleDirections`) — else Toolpath's. Refused as the plan's own edits are: not this
 * workspace's, not made (`UNMADE`: counted 0, it is sent nothing), while Toolpath has the part and
 * has not planned it yet (`busy`), outside Plan, and before it has a report.
 */
const readAsk = async (
  workspaceId: string,
  partId: string,
  apiKey: string,
): Promise<
  { part: Part; enginePartId: string; report: unknown } | AskFailure | AnalysisUnavailable
> => {
  const part = await findWorkspacePart(workspaceId, partId)
  if (!part) {
    return 'not_found'
  }
  if (!partMade(part)) {
    return unmade
  }
  if (toolpathHas(part.pipeline) && !hasPlanned(part)) {
    return 'busy'
  }
  if (part.assembly.stage !== 'setup') {
    return 'not_in_plan'
  }
  const report = part.enginePartId
    ? ((await storedReport(part.id)) ?? (await getPartReport(apiKey, part.enginePartId)))
    : null
  if (!part.enginePartId || !directionsOf(report)) {
    return 'not_analyzed'
  }
  return { part, enginePartId: part.enginePartId, report }
}

/** Each part's analysis asks being sent in this process, one after another (`serially`). */
const sending = new Map<string, Promise<unknown>>()

/** `work` once every ask of the part sent before it in this process is recorded. */
const serially = <T>(partId: string, work: () => Promise<T>): Promise<T> => {
  const run = (sending.get(partId) ?? Promise.resolve()).then(work, work)
  const done = run.then(
    () => undefined,
    () => undefined,
  )
  sending.set(partId, done)
  void done.then(() => {
    if (sending.get(partId) === done) {
      sending.delete(partId)
    }
  })
  return run
}

/** What an analysis sent answers: pending, and whether its job is the one the part waits on. */
interface Sent {
  directionsPending: boolean
  /** A job was sent and recorded as the one the part waits on (`directionsJobId`). */
  recorded: boolean
}

/**
 * Send an analysis of the part, either kind, and wait on its job: what to send is held under the
 * part's row lock (`hold`: null for nothing, given the job the part waits on), then sent, then
 * recorded as the job the part waits on in place of that one. Toolpath reads a part's directions
 * and tilt as they stand when an analysis is queued, so the later job's report has everything
 * asked before it: the job held against has been sent, so this one, sent after, has its asks too.
 *
 * Billed, so nothing is sent for a revision that can no longer change, nor a part not made. In
 * this process each part's asks are sent one after another (`serially`), hold to record, so a
 * tilt and a directions ask can't each hold against the same job and orphan one another. Asks
 * from two processes at once still can: the one whose record finds another job recorded meanwhile
 * leaves it (`recorded` false), and what it held is let go (`release`).
 */
const sendAnalysis = <Held>(
  part: Part,
  hold: (current: Part, manager: EntityManager) => Promise<Held | null>,
  send: (held: Held, jobId: string | null) => Promise<{ jobId: string } | Refused>,
  release: (held: Held) => Promise<void>,
): Promise<Sent | 'locked' | 'not_found' | AnalysisUnavailable> =>
  serially(part.id, async () => {
    const db = await getDb()
    const held = await db.transaction(async (manager) => {
      if ((await holdRevision(manager, part.revisionId)) !== 'open') {
        return 'locked' as const
      }
      const current = await manager.findOne(Part, {
        where: { id: part.id },
        lock: { mode: 'pessimistic_write' },
      })
      if (!current) {
        return 'not_found' as const
      }
      if (!partMade(current)) {
        return unmade
      }
      return { what: await hold(current, manager), jobId: current.directionsJobId }
    })
    if (typeof held === 'string' || 'error' in held) {
      return held
    }
    const { what } = held
    if (what === null) {
      return { directionsPending: held.jobId !== null, recorded: false }
    }
    // A hold never outlives its job: not sent, or sent for a revision closed meanwhile, it is let go.
    const letGo = () =>
      release(what).catch((err: unknown) =>
        log.error('Releasing an analysis held as asked failed', {
          partId: part.id,
          ...failure(err),
        }),
      )
    const queued = await send(what, held.jobId)
    if ('status' in queued) {
      await letGo()
      return { error: 'analysis_unavailable' as const, ...queued }
    }
    const recorded = await db.transaction(async (manager) => {
      if ((await holdRevision(manager, part.revisionId)) !== 'open') {
        return null
      }
      // Waited on in place of the job the part had when it was held — none, as a rule: a plain
      // null in the criteria is `= NULL`, which matches no row, so it is `IS NULL` here.
      const result = await manager.update(
        Part,
        { id: part.id, directionsJobId: held.jobId ?? IsNull() },
        { directionsJobId: queued.jobId },
      )
      return (result.affected ?? 0) > 0
    })
    if (recorded === null) {
      await letGo()
      return 'locked'
    }
    return { directionsPending: true, recorded }
  })

/** Toolpath would not start an analysis: its status and its words. */
type Refused = { status: number; message: string }

/**
 * Ask Toolpath to analyze the part from directions it detected but did not analyze, so a folder
 * facing one can be planned: the features it reaches arrive with the part's report once the job
 * ends, and `reconcile` forgets the job then. Toolpath keeps the directions on the part, so a plan
 * sent meanwhile is made from them too.
 *
 * A stage beside the pricing pipeline, not in it: it adds what a plan can be stated with and
 * changes no times, so the part stays priced. Still a change to what the plan is made from, so
 * refused as the plan's own edits are (`readAsk`). Once the run on its way has planned its setups
 * (`hasPlanned`) the page edits while their times come, and asks here too: that plan is made, the
 * directions only add to what the next is stated from, and the two jobs write apart — the run its
 * pipeline columns and the estimate, the analysis its directions columns and the stored report
 * (`settleDirections`).
 *
 * A direction is usually one of the report's `discoveredDirections`, exactly as served, but may be
 * any unit vector — one read off a face Toolpath detected no direction for (spec D-49): Toolpath
 * keeps it on the part for good, and refuses one past the part's cap, which is passed on. Every
 * send is a metered analysis, even of a direction Toolpath already has, so one already analyzed is
 * not sent again, and a request with nothing left to send changes nothing.
 *
 * The report does not list a direction until its job adds it, so one asked for is held as asked
 * (`directionsAsked`) until the job settles, and is not sent again meanwhile — by one tab aiming a
 * second folder at it, or by two. Sent while another analysis is pending — of directions or a tilt
 * (`requestTilt`) — it takes its place as the job waited on (`sendAnalysis`).
 */
export const requestDirections = async (
  workspaceId: string,
  partId: string,
  apiKey: string,
  directions: ReadonlyArray<PlanDirection>,
): Promise<{ directionsPending: boolean } | DirectionsFailure | AnalysisUnavailable> => {
  const asked = await readAsk(workspaceId, partId, apiKey)
  if (typeof asked === 'string' || 'error' in asked) {
    return asked
  }
  const { part, enginePartId } = asked
  const report = directionsOf(asked.report)
  if (!report) {
    return 'not_analyzed'
  }
  // Any unit vector is taken (spec D-49), if Toolpath keeps it as sent (`isKeptUnit`). One within
  // 0.1° of a direction the part has, and not exactly one it has, is refused
  // (`matchDirection`, as the page snaps a pick): a near copy would take one of the part's few added
  // directions for nothing.
  if (!directions.every(isKeptUnit)) {
    return 'not_unit'
  }
  const known = [...report.analyzed, ...report.discovered]
  if (directions.some((d) => !has(known, d) && matchDirection(known, d).index >= 0)) {
    return 'near_known'
  }
  const sent = await sendAnalysis(
    part,
    async (current, manager) => {
      const held = current.directionsAsked ?? []
      const missing = directions.filter(
        (direction, index) =>
          !has(report.analyzed, direction) &&
          !has(held, direction) &&
          !has(directions.slice(0, index), direction),
      )
      if (missing.length === 0) {
        return null
      }
      await manager.update(Part, { id: part.id }, { directionsAsked: [...held, ...missing] })
      return missing
    },
    (missing) => analyzeDirections(apiKey, enginePartId, missing),
    (missing) => releaseDirections(part.id, missing),
  )
  // One another request recorded meanwhile is left as it is: the part is pending either way, and
  // these stay held as asked until it settles.
  return typeof sent === 'object' && 'recorded' in sent
    ? { directionsPending: sent.directionsPending }
    : sent
}

export type TiltFailure = AskFailure | 'no_tilt'

/** The namespace a tilt analysis's `Idempotency-Key` is made in (`namedKey`): never to change. */
const TILT_KEY_NAMESPACE = '0d6b4f1e-8c2a-4e57-b1f3-7a9e2d64c0b8'

/** Tilt asks in flight in this process, by part and tilt (`coalesce`). */
const tiltsInFlight = new Map<string, Promise<TiltAnswer | TiltFailure | AnalysisUnavailable>>()

/**
 * Ask Toolpath to analyze the part for its 3+2 setups' machines, so their checklists offer the
 * features of the directions those machines tilt to (`tiltDirections`, Engine API 1.53): the
 * largest tilt of `machineProfileIds` (`machineTilt`), the machines of the page's 3+2 setups, saved
 * or not — the checklist is used before Apply. The answer names the tilt resolved, which the page
 * judges its report by: the page's own copy of the machines may be older. Toolpath keeps the tilt
 * on the part, so the next analysis of it reads it too; nothing ever asks for none (0), or for
 * less than the report was read for (`tiltCovers`).
 *
 * Refused as `requestDirections` is (`readAsk`), and sent as it is (`sendAnalysis`), but never
 * while another analysis is pending: it waits on that one, whose report may read the tilt already
 * (Toolpath keeps the part's last tilt), and answers not sent, so the page asks again once it lands
 * and the report still does not answer. The same where another process records an analysis
 * between its hold and its record. So a tilt job never takes the place of a directions job sent
 * before it, nor the other way round unless the directions job was sent after it.
 *
 * Billed, so sent once at a time in this process (`coalesce`), under a key made from the part, the
 * report, the analyses settled on it (`directionsVersion`) and the tilt: asked again before it
 * lands — another process — Toolpath answers with the job it queued, billing nothing more; asked
 * again once one settled without the tilt, it is a new key, so Try again sends anew.
 */
export const requestTilt = async (
  workspaceId: string,
  partId: string,
  apiKey: string,
  machineProfileIds: ReadonlyArray<string>,
): Promise<TiltAnswer | TiltFailure | AnalysisUnavailable> => {
  const asked = await readAsk(workspaceId, partId, apiKey)
  if (typeof asked === 'string' || 'error' in asked) {
    return asked
  }
  const { part, enginePartId, report } = asked
  const machines = await machineProfiles.findMany(
    workspaceId,
    machineProfileIds.filter((id) => UUID.test(id)),
  )
  const tilt = Math.max(0, ...[...machines.values()].map(machineTilt))
  if (tilt <= 0) {
    return 'no_tilt'
  }
  const answer = (sent: boolean, directionsPending: boolean): TiltAnswer => ({
    maxTiltDeg: tilt,
    covered: !sent && tiltCovers(report, tilt),
    sent,
    directionsPending,
  })
  if (tiltCovers(report, tilt)) {
    return answer(false, part.directionsJobId !== null)
  }
  return coalesce(tiltsInFlight, `${part.id}:${tilt}`, async () => {
    const reportId = isObject(report) ? report.reportId : undefined
    const key = namedKey(
      TILT_KEY_NAMESPACE,
      [enginePartId, String(reportId), part.directionsVersion, tilt].join('|'),
    )
    const sent = await sendAnalysis(
      part,
      // Another analysis pending: waited on, not replaced.
      (current) => Promise.resolve(current.directionsJobId === null ? tilt : null),
      () => analyzeTilt(apiKey, enginePartId, tilt, key),
      () => Promise.resolve(),
    )
    return typeof sent === 'object' && 'recorded' in sent
      ? answer(sent.recorded, sent.directionsPending)
      : sent
  })
}

/**
 * Let go of directions held as asked whose job is not waited on — not sent, or sent for a revision
 * closed meanwhile — so the next ask can send them.
 */
const releaseDirections = async (
  partId: string,
  directions: ReadonlyArray<PlanDirection>,
): Promise<void> => {
  const db = await getDb()
  await db.transaction(async (manager) => {
    const current = await manager.findOne(Part, {
      where: { id: partId },
      lock: { mode: 'pessimistic_write' },
    })
    if (current?.directionsAsked) {
      await manager.update(
        Part,
        { id: partId },
        { directionsAsked: current.directionsAsked.filter((d) => !has(directions, d)) },
      )
    }
  })
}
