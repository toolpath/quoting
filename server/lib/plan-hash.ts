import { createHash } from 'node:crypto'
import { isObject } from '../../src/common/is-record'
import {
  parseDraftPlan,
  parseThreads,
  upgradeDraft,
  type DraftInvalid,
  type DraftPlan,
  type HoleThread,
  type MaxTiltOf,
} from '@toolpath/plan'
import {
  type DraftRow,
  type FingerprintPart,
  fingerprintText,
  type PlanInputs,
  planInputsOf,
} from '@toolpath/quoting/pipeline'
import { In, type EntityManager } from 'typeorm'
import { getDb } from '../data/db'
import { log } from '../log'
import type { MachineProfile } from '../data/entities/machine-profile'
import { tiltByProfile } from '@toolpath/quoting/inputs'
import { UUID } from './uuid'
import type { Assembly } from '../data/entities/assembly'
import type { Part } from '../data/entities/part'
import { PartPlanDraft, type StoredDraftPlan } from '../data/entities/part-plan-draft'

export {
  baselineFingerprint,
  draftDone,
  draftStatement,
  planInputsOf,
  type DraftRow,
  type FingerprintPart,
  type PlanInputs,
} from '@toolpath/quoting/pipeline'

/** What a part is planned from, as one hash of its fingerprint text. */
export const fingerprintOf = (inputs: PlanInputs): string =>
  createHash('sha256').update(fingerprintText(inputs)).digest('hex')

/** Each stored list of threads as `parseThreads` reads it: one draft is fingerprinted many times. */
const parsedThreads = new WeakMap<object, Array<HoleThread>>()

/** A stored list of threads, read once (`parsedThreads`). */
const parsedOnce = (threads: object): Array<HoleThread> => {
  const known = parsedThreads.get(threads)
  if (known) {
    return known
  }
  const parsed = parseThreads(threads)
  parsedThreads.set(threads, parsed)
  return parsed
}

/**
 * A draft as Toolpath is sent it: its stated threads read as the Plan page reads them
 * (`parseThreads`), so what goes is what the page shows.
 */
export const sentDraft = <D extends DraftRow>(draft: D | null): D | null => {
  if (draft?.threads === undefined || draft.threads.length === 0) {
    return draft
  }
  return { ...draft, threads: parsedOnce(draft.threads) }
}

/** The fingerprint of a part's inputs as they stand. Computed on every read; never kept on a column. */
export const partFingerprint = (part: FingerprintPart, draft: DraftRow | null): string =>
  fingerprintOf(planInputsOf(part, sentDraft(draft)))

/* ---------- A draft as planned ---------- */

/** An assembly's defaults: what the setups made in its parts' plans start with. */
export type AssemblyDefaults = Pick<Assembly, 'machineProfileId' | 'toolCrib' | 'workholding'>

/**
 * A part's columns its draft is read with: its own machine and crib, which an old draft's setups
 * take and a draft of no setups is planned with.
 */
export type DraftPart = Pick<Part, 'id' | 'machineProfileId' | 'toolCrib'>

/** A stored draft's columns that say its plan. */
export type StoredPlan = Pick<PartPlanDraft, 'plan' | 'setups' | 'additionalDirections' | 'version'>

/** A plan as a save stores it: stamped with the row's `version` after the save (`currentPlan`). */
export const stampedPlan = (plan: DraftPlan, version: number): StoredDraftPlan => ({
  ...plan,
  version,
})

/**
 * A stored draft's `plan` where it is the row's latest save: its stamp (`stampedPlan`) is the row's
 * `version`. A save by a release from before `plan` moves `version` and leaves `plan` as it was, so
 * that plan is stale and the draft reads from the columns saved before it, as one with no `plan`.
 */
const currentPlan = (row: StoredPlan): StoredDraftPlan | null =>
  row.plan && row.plan.version === row.version ? row.plan : null

/** A stored draft's columns a plan reads besides its setups. */
type StoredFields = Pick<
  PartPlanDraft,
  'doneRegions' | 'doneKernelVersion' | 'kernelVersion' | 'threads'
>

/**
 * A stored draft's plan: its own where current (`currentPlan`), checked as a save checks it
 * (`parseDraftPlan`); or the draft as saved before `plan`, a tree of folders, read as one
 * (`upgradeDraft`) with the part's machine and crib and every setup in a vise, as it was planned
 * then — or why it can't be read. An indexed setup stored so is read with its machine's tilt (`maxTiltOf`, `upgradeTiltsFor`): each
 * orientation it does not tilt to is a 3 axis setup of its own, as it was sent, so the plan keeps
 * planning. Nothing is written: the next save writes the plan in the current shape.
 */
export const readStoredPlan = (
  row: StoredPlan,
  part: DraftPart,
  maxTiltOf?: MaxTiltOf,
): DraftPlan | { invalid: DraftInvalid } => {
  const plan = currentPlan(row)
  return plan
    ? parseDraftPlan(plan)
    : upgradeDraft(
        { setups: row.setups, additionalDirections: row.additionalDirections },
        { machineProfileId: part.machineProfileId, toolCrib: part.toolCrib },
        maxTiltOf,
      )
}

/** Whether a draft's setups as saved before `plan`, a tree of folders, hold an indexed one. */
const indexedStored = (value: unknown): boolean => {
  if (Array.isArray(value)) {
    return value.some(indexedStored)
  }
  if (!isObject(value)) {
    return false
  }
  const holds = ['groups', 'folders'].some((key) => Array.isArray(value[key]))
  return (
    ((value.process === '3+1' || value.process === '3+2') && holds) ||
    Object.values(value).some(indexedStored)
  )
}

/**
 * Each part's machine tilt its stored draft is upgraded with (`readStoredPlan`), by part id: for a
 * draft saved before `plan` holding an indexed setup, the tilt (`machineTilt`) of the part's own
 * machine, which every setup of it was planned on, where it belongs to the workspace of the part's
 * quote; none for any other draft, which reads alike without it. One query, and only where a draft needs it.
 */
export const upgradeTiltsFor = async (
  stored: ReadonlyArray<{ row: StoredPlan | null; part: DraftPart }>,
  manager?: EntityManager,
): Promise<Map<string, MaxTiltOf>> => {
  const needing = stored.flatMap(({ row, part }) =>
    row && indexedStored(row.setups) ? [{ part }] : [],
  )
  const ids = new Set(
    needing.flatMap(({ part: { machineProfileId } }) =>
      machineProfileId !== null && UUID.test(machineProfileId) ? [machineProfileId] : [],
    ),
  )
  const machines: Array<MachineTiltRow> =
    ids.size === 0
      ? []
      : await (manager ?? (await getDb()).manager).query(
          `SELECT p."id" AS "partId", m."id", m."processes", m."maxTiltDeg"
             FROM "parts" p
             JOIN "quote_revisions" r ON r."id" = p."revisionId"
             JOIN "quotes" q ON q."id" = r."quoteId"
             JOIN "machine_profiles" m ON m."workspaceId" = q."workspaceId"
            WHERE p."id" = ANY($1) AND m."id" = ANY($2)`,
          [needing.map(({ part }) => part.id), [...ids]],
        )
  return new Map(
    needing.map(({ part }) => [
      part.id,
      tiltByProfile(
        new Map(machines.filter((each) => each.partId === part.id).map((each) => [each.id, each])),
      ),
    ]),
  )
}

/** A machine of a part's workspace, as `upgradeTiltsFor` reads it. */
interface MachineTiltRow {
  partId: string
  id: string
  processes: MachineProfile['processes']
  maxTiltDeg: number | null
}

/** A part's draft as it is planned (`plannedDraft`). */
export interface PlannedDraft extends DraftRow {
  setups: DraftPlan['setups']
  /**
   * Whether a person saved a plan of at least one setup — each naming its machine and crib on
   * purpose — rather than its setups read from the part (an old draft upgraded), none, or one
   * unreadable.
   */
  stated: boolean
  /** Whether its stored plan could not be read: it is read as stating nothing, and not sent. */
  unreadable: boolean
}

/** Each part and why its stored plan could not be read, once logged (`plannedDraft`). */
const loggedUnreadable = new Set<string>()

/**
 * A part's draft as it is planned and fingerprinted (`DraftRow`): its stored plan (`readStoredPlan`)
 * and its faces done and threads. A part with no draft states nothing, its setups added from it
 * starting with Toolpath adding none (`mayAddSetups` false): with no setups it is planned with the
 * part's own machine and crib, and Toolpath adds any whatever the switch says, so its fingerprint
 * and its request are as before. A draft that can't be read is read as stating nothing too, marked
 * `unreadable`, so no page fails over it; the send refuses it.
 * It is logged once a process for each part and reason (`loggedUnreadable`), not on every read.
 * Assembly defaults are never read here: they are only what new setups start with.
 */
export const plannedDraft = (
  row: (StoredPlan & StoredFields) | null,
  part: DraftPart,
  maxTiltOf?: MaxTiltOf,
): PlannedDraft => {
  const read = row ? readStoredPlan(row, part, maxTiltOf) : null
  const invalid = read !== null && 'invalid' in read ? read.invalid.kind : null
  const unreadable = invalid !== null
  if (unreadable && !loggedUnreadable.has(`${part.id}\n${invalid}`)) {
    loggedUnreadable.add(`${part.id}\n${invalid}`)
    log.warn('A stored plan draft could not be read', { partId: part.id, invalid })
  }
  const plan = read === null || 'invalid' in read ? { mayAddSetups: false, setups: [] } : read
  return {
    stated: Boolean(row && currentPlan(row)) && plan.setups.length > 0,
    unreadable,
    setups: plan.setups,
    mayAddSetups: plan.mayAddSetups,
    doneRegions: row?.doneRegions ?? [],
    doneKernelVersion: row?.doneKernelVersion ?? null,
    kernelVersion: row?.kernelVersion ?? null,
    threads: row?.threads ?? [],
  }
}

/** The parts' drafts as planned (`plannedDraft`), by part id, in one query. Through `manager` where given. */
export const plannedDraftsFor = async (
  parts: ReadonlyArray<DraftPart>,
  manager?: EntityManager,
): Promise<Map<string, PlannedDraft>> => {
  if (parts.length === 0) {
    return new Map()
  }
  const options = {
    select: {
      partId: true,
      plan: true,
      setups: true,
      additionalDirections: true,
      version: true,
      doneRegions: true,
      doneKernelVersion: true,
      threads: true,
      kernelVersion: true,
    },
    where: { partId: In(parts.map((part) => part.id)) },
  }
  const rows = await (manager ? manager.find(PartPlanDraft, options) : PartPlanDraft.find(options))
  const byPart = new Map(rows.map((row) => [row.partId, row]))
  const tilts = await upgradeTiltsFor(
    parts.map((part) => ({ row: byPart.get(part.id) ?? null, part })),
    manager,
  )
  return new Map(
    parts.map((part) => [
      part.id,
      plannedDraft(byPart.get(part.id) ?? null, part, tilts.get(part.id)),
    ]),
  )
}

/** One part's draft as planned (`plannedDraft`), its row read by id. */
export const readPlannedDraft = async (
  part: DraftPart,
  manager?: EntityManager,
): Promise<PlannedDraft> => {
  const byId = { partId: part.id }
  const row = await (manager
    ? manager.findOneBy(PartPlanDraft, byId)
    : PartPlanDraft.findOneBy(byId))
  const tilts = await upgradeTiltsFor([{ row, part }], manager)
  return plannedDraft(row, part, tilts.get(part.id))
}
