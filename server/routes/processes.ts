import type { Hono } from 'hono'
import type { ToolCrib } from '@toolpath/quoting/inputs'
import { cribEntries, parseCrib } from '../lib/crib-input'
import {
  processes,
  setProcessDefault,
  settingGone,
  type ProcessSetting,
  type ProcessValues,
} from '../lib/processes'
import { machineProfiles, materials, stockProfiles } from '../lib/profiles'
import { isRefusal, type Refusal } from '../lib/refusal'
import { body, bodyId, workspaceGuard, pathId, text } from './http'
import { dfmRuleSetsOf } from './part-inputs'
import { failure, isFailure, missingName, registerProfileRoutes } from './profiles'

const NOUN = 'process'

/** The workspace's row an id names, by the setting's lookup. */
const FINDS: Record<ProcessSetting, (workspaceId: string, id: string) => Promise<object | null>> = {
  material: materials.find,
  machine: machineProfiles.find,
  stock: stockProfiles.find,
}

/**
 * A profile id a process names: as saved (`saved`) where the body leaves it out, unset where it
 * sends null, else one of the workspace's rows. A refusal where it is none of those: another
 * workspace's id reads as one never made.
 */
const settingId = async (
  workspaceId: string,
  value: unknown,
  saved: string | null,
  field: ProcessSetting,
): Promise<string | null | Refusal> => {
  if (value === undefined) {
    return saved
  }
  if (value === null) {
    return null
  }
  const id = bodyId(value)
  return id && (await FINDS[field](workspaceId, id)) ? id : settingGone(field)
}

/**
 * The crib a body sends, as kept: the workspace's libraries, each once, at most
 * `MAX_CRIB_LIBRARIES`, explicit ones first; empty where it sets none. Left out, the crib as saved
 * (`saved`). An entry naming a library since deleted that the crib as saved holds is let go, as a
 * part's would be.
 */
const processCrib = async (
  workspaceId: string,
  value: unknown,
  saved: ToolCrib,
): Promise<ToolCrib | Refusal> => {
  if (value === undefined) {
    return saved
  }
  // Bounded before anything is looked up.
  const entries = cribEntries(value)
  if (isRefusal(entries)) {
    return entries
  }
  // A library named twice is kept at its first place, as an upload's crib is, where Apply refuses
  // it; and a process may leave the crib to the part.
  return parseCrib(workspaceId, entries, {
    saved,
    unchanged: 'checked',
    repeats: 'first',
    empty: 'allow',
  })
}

/** What a new process starts as, for each setting its body leaves out. */
const UNSET: Omit<ProcessValues, 'name'> = {
  isDefault: false,
  materialId: null,
  machineProfileId: null,
  stockProfileId: null,
  toolCrib: [],
  dfmRuleSetIds: [],
}

/**
 * A process from a body, each setting checked against the workspace: the material, machine and
 * stock profile the workspace's own or unset (null); the crib as `processCrib` keeps it; the DFM
 * rule sets the workspace's, sorted. An edit (`id`) keeps whatever the body leaves out as saved —
 * `isDefault` too, so a dialog opened before another process was made the default does not take it
 * back — and checks only what differs. A new process leaves out what it does not set.
 */
const toProcessInput = async (
  input: Record<string, unknown>,
  workspaceId: string,
  id?: string,
): Promise<ProcessValues | Refusal> => {
  const found = id ? await processes.find(workspaceId, id) : null
  // Left out of an edit, the name as saved; sent empty, refused.
  const name = input.name === undefined && found ? found.name : text(input.name)
  if (!name) {
    return missingName(NOUN)
  }
  const saved = found ?? UNSET
  const toolCrib = await processCrib(workspaceId, input.toolCrib, saved.toolCrib)
  if (isRefusal(toolCrib)) {
    return toolCrib
  }
  const materialId = await settingId(workspaceId, input.materialId, saved.materialId, 'material')
  if (isRefusal(materialId)) {
    return materialId
  }
  const machineProfileId = await settingId(
    workspaceId,
    input.machineProfileId,
    saved.machineProfileId,
    'machine',
  )
  if (isRefusal(machineProfileId)) {
    return machineProfileId
  }
  const stockProfileId = await settingId(
    workspaceId,
    input.stockProfileId,
    saved.stockProfileId,
    'stock',
  )
  if (isRefusal(stockProfileId)) {
    return stockProfileId
  }
  const dfmRuleSetIds = await dfmRuleSetsOf(workspaceId, input.dfmRuleSetIds, saved.dfmRuleSetIds)
  if (isRefusal(dfmRuleSetIds)) {
    return dfmRuleSetIds
  }
  return {
    name,
    isDefault: typeof input.isDefault === 'boolean' ? input.isDefault : saved.isDefault,
    materialId,
    machineProfileId,
    toolCrib,
    stockProfileId,
    dfmRuleSetIds,
  }
}

/**
 * A workspace's processes: listed default first, made, edited, deleted, and one made the default.
 */
export const registerProcesses = (app: Hono): void => {
  app.put(
    '/api/processes/:id/default',
    workspaceGuard(async ({ workspace }, c) => {
      const { isDefault } = await body(c)
      if (typeof isDefault !== 'boolean') {
        return c.json({ error: 'invalid_default', message: 'Say whether it is the default.' }, 400)
      }
      const result = await setProcessDefault(workspace.id, pathId(c), isDefault)
      return isFailure(result) ? failure(c, result, NOUN) : c.json(result)
    }),
  )
  registerProfileRoutes(app, '/api/processes', processes, toProcessInput, NOUN)
}
