import { In, type EntityManager } from 'typeorm'
import type { UsingProcess } from '../../src/api'
import { Process } from '../data/entities/process'

/**
 * Which of a workspace's processes use a setting, and taking them away with it. A setting a process
 * uses is not deleted until the shop says to delete those processes too: deleting the setting alone
 * would leave a process naming nothing (or, for the three keys, be refused by `ON DELETE
 * RESTRICT`).
 *
 * The entity alone is imported, so the profile stores can ask this without a cycle.
 */

/**
 * The most processes a workspace may have: a new one past it is refused (`processes.create`). So
 * the processes using any one setting, all a delete asks the shop to confirm, are never more.
 */
export const MAX_PROCESSES = 100

/** A setting a process may use: by its id, or an uploaded library by its versions' ids. */
export type ProcessUse =
  | { kind: 'material' | 'machine' | 'stock' | 'dfmRuleSet' | 'implicitLibrary'; id: string }
  | { kind: 'explicitLibrary'; versionIds: ReadonlyArray<string> }

/** The condition on a process, and its parameter, for each kind of use. */
const conditionOf = (use: ProcessUse): [string, unknown] => {
  switch (use.kind) {
    case 'material':
      return [`"materialId" = $2`, use.id]
    case 'machine':
      return [`"machineProfileId" = $2`, use.id]
    case 'stock':
      return [`"stockProfileId" = $2`, use.id]
    case 'dfmRuleSet':
      return [`"dfmRuleSetIds" @> ARRAY[$2]::uuid[]`, use.id]
    case 'implicitLibrary':
      return [`"toolCrib" @> $2::jsonb`, JSON.stringify([{ kind: 'implicit', id: use.id }])]
    case 'explicitLibrary':
      // A crib names an uploaded library by one of its versions, whichever it was added at.
      return [
        `jsonb_typeof("toolCrib") = 'array' AND EXISTS (
          SELECT 1 FROM jsonb_array_elements("toolCrib") AS entry
          WHERE entry->>'kind' = 'explicit' AND entry->>'id' = ANY($2::text[]))`,
        use.versionIds,
      ]
  }
}

/** The workspace's processes that use a setting, by name: at most `MAX_PROCESSES` rows. */
export const processesUsing = async (
  manager: EntityManager,
  workspaceId: string,
  use: ProcessUse,
): Promise<Array<UsingProcess>> => {
  if (use.kind === 'explicitLibrary' && use.versionIds.length === 0) {
    return []
  }
  const [condition, parameter] = conditionOf(use)
  const rows = await manager.query<Array<UsingProcess>>(
    `SELECT "id", "name", "isDefault" FROM "processes"
     WHERE "workspaceId" = $1 AND ${condition} ORDER BY "name", "id"`,
    [workspaceId, parameter],
  )
  return rows.map(({ id, name, isDefault }) => ({ id, name, isDefault }))
}

/**
 * What deleting a setting a process uses answers: the processes, until the shop confirms deleting
 * them too.
 */
export interface UsedByProcesses {
  usedByProcesses: Array<UsingProcess>
}

/**
 * Before a setting is deleted, in its transaction (`manager`): the processes that use it now,
 * answered unless the shop confirmed every one of them (`confirmed`, the ids of the processes it
 * was shown), else deleted — a default among them too, which leaves the workspace with none. A
 * process that came to use it after the shop was asked is not among those confirmed, so it is asked
 * about again rather than deleted unseen. The ids confirmed only stand against the workspace's own
 * lookup; nothing is deleted by them. Null once there is nothing in the way.
 */
export const clearProcessesUsing = async (
  manager: EntityManager,
  workspaceId: string,
  use: ProcessUse,
  confirmed: ReadonlyArray<string>,
): Promise<UsedByProcesses | null> => {
  const using = await processesUsing(manager, workspaceId, use)
  if (using.some(({ id }) => !confirmed.includes(id))) {
    return { usedByProcesses: using }
  }
  if (using.length > 0) {
    await manager.delete(Process, { workspaceId, id: In(using.map(({ id }) => id)) })
  }
  return null
}
