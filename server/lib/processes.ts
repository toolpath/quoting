import { explicitLibraryIds, implicitLibraryIds } from '@toolpath/quoting/inputs'
import type { EntityManager } from 'typeorm'
import type { ProcessInput, ProcessSummary } from '../../src/api'
import { getDb, insertUnlessAny } from '../data/db'
import { violatedConstraint } from '../data/pg-errors'
import { ImplicitToolLibrary } from '../data/entities/implicit-tool-library'
import { MachineProfile } from '../data/entities/machine-profile'
import { Material } from '../data/entities/material'
import { Process } from '../data/entities/process'
import { StockProfile } from '../data/entities/stock-profile'
import { DEFAULT_MATERIAL_CLASS } from '../../src/common/materials'
import { cribVersions } from './explicit-tool-libraries'
import { MAX_PROCESSES } from './process-usage'
import {
  dfmRuleSets,
  implicitToolLibraries,
  machineProfiles,
  materials,
  stockProfiles,
  type ProfileFailure,
  type ProfileRefused,
} from './profiles'

/**
 * A workspace's processes: the settings a part starts with, under a name. At most one is the
 * default, what new uploads start with; a workspace may have none, and the default may be deleted
 * like any other.
 */

/** A process as it is saved: every setting given, `isDefault` included. */
export type ProcessValues = Required<ProcessInput>

const TOO_MANY_PROCESSES: ProfileRefused = {
  refused: 'too_many_processes',
  message: `An organization has at most ${MAX_PROCESSES} processes. Delete one before adding another.`,
}

/** The two unique indexes a write can trip, told apart by name. */
const NAME_INDEX = 'UQ_processes_workspace_name'
const DEFAULT_INDEX = 'UQ_processes_workspace_default'

/** A setting a process names by key, and what it is called in a refusal. */
const SETTING_NOUNS = { material: 'material', machine: 'machine', stock: 'stock setting' } as const
export type ProcessSetting = keyof typeof SETTING_NOUNS

/** The keys a write can trip, by the setting each names. */
const SETTING_KEYS: Record<string, ProcessSetting> = {
  FK_processes_material: 'material',
  FK_processes_machine_profile: 'machine',
  FK_processes_stock_profile: 'stock',
}

/** A setting a process names that is not the workspace's, or was deleted: the input refused. */
export const settingGone = (field: ProcessSetting): ProfileRefused => ({
  refused: `unknown_${field}`,
  message: `That ${SETTING_NOUNS[field]} no longer exists.`,
  field,
})

/**
 * The processes as summaries, their settings named: each kind of profile looked up once for them
 * all, so a list is six queries however long it is.
 */
const summariesOf = async (
  workspaceId: string,
  rows: ReadonlyArray<Process>,
): Promise<Array<ProcessSummary>> => {
  const idsOf = (pick: (row: Process) => ReadonlyArray<string | null>) =>
    rows.flatMap((row) => pick(row).flatMap((id) => id ?? []))
  const materialIds = idsOf((row) => [row.materialId])
  const machineIds = idsOf((row) => [row.machineProfileId])
  const stockIds = idsOf((row) => [row.stockProfileId])
  const libraryIds = idsOf((row) => implicitLibraryIds(row.toolCrib))
  const setIds = idsOf((row) => row.dfmRuleSetIds)
  const versionIds = idsOf((row) => explicitLibraryIds(row.toolCrib))
  const [materialRows, machineRows, stockRows, libraryRows, setRows, versions] = await Promise.all([
    materials.findMany(workspaceId, materialIds),
    machineProfiles.findMany(workspaceId, machineIds),
    stockProfiles.findMany(workspaceId, stockIds),
    implicitToolLibraries.findMany(workspaceId, libraryIds),
    dfmRuleSets.findMany(workspaceId, setIds),
    cribVersions(workspaceId, versionIds),
  ])
  const nameIn = (found: Map<string, { name: string }>, id: string | null) =>
    (id ? found.get(id)?.name : undefined) ?? null
  const namesIn = (found: Map<string, { name: string }>, list: ReadonlyArray<string>) =>
    list.flatMap((id) => nameIn(found, id) ?? [])
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    isDefault: row.isDefault,
    materialId: row.materialId,
    machineProfileId: row.machineProfileId,
    toolCrib: row.toolCrib,
    stockProfileId: row.stockProfileId,
    dfmRuleSetIds: row.dfmRuleSetIds,
    names: {
      material: nameIn(materialRows, row.materialId),
      machine: nameIn(machineRows, row.machineProfileId),
      implicitLibraries: namesIn(libraryRows, implicitLibraryIds(row.toolCrib)),
      // Those whose library is live, as the crib picker lists them.
      explicitLibraries: explicitLibraryIds(row.toolCrib).filter(
        (id) => versions.get(id)?.deleted === false,
      ).length,
      stock: nameIn(stockRows, row.stockProfileId),
      dfmRuleSets: namesIn(setRows, row.dfmRuleSetIds),
    },
  }))
}

const summaryOf = async (row: Process): Promise<ProcessSummary> =>
  (await summariesOf(row.workspaceId, [row]))[0]!

/** One of the workspace's processes, or null when it is not the workspace's. */
const find = async (workspaceId: string, id: string): Promise<Process | null> =>
  (await getDb()).manager.findOneBy(Process, { id, workspaceId })

/** The workspace's processes: the default first, then by name. */
const list = async (workspaceId: string): Promise<Array<ProcessSummary>> => {
  const rows = await (
    await getDb()
  ).manager.find(Process, { where: { workspaceId }, order: { isDefault: 'DESC', name: 'ASC' } })
  return summariesOf(workspaceId, rows)
}

/**
 * Save a process, made the default or not. Made the default, it unmarks the workspace's other
 * default first, in one transaction, so the workspace never holds two. A new process past
 * `MAX_PROCESSES` is refused, counted under the workspace's row lock so two made at once cannot
 * both pass. A name another of the workspace's processes has is `duplicate_name`; another default
 * made at the same moment is `default_changed`, to try again; a setting deleted since it was
 * checked is refused as the check would have (`settingGone`).
 */
const save = async (
  row: Process,
  makeDefault: boolean,
): Promise<ProcessSummary | ProfileFailure | ProfileRefused> => {
  const db = await getDb()
  try {
    const saved = await db.transaction(async (manager): Promise<Process | ProfileRefused> => {
      if (!row.id) {
        await manager.query(`SELECT 1 FROM "workspaces" WHERE "id" = $1 FOR NO KEY UPDATE`, [
          row.workspaceId,
        ])
        if ((await manager.countBy(Process, { workspaceId: row.workspaceId })) >= MAX_PROCESSES) {
          return TOO_MANY_PROCESSES
        }
      }
      if (makeDefault) {
        await manager.update(
          Process,
          { workspaceId: row.workspaceId, isDefault: true },
          { isDefault: false },
        )
      }
      row.isDefault = makeDefault
      return manager.save(row)
    })
    return saved instanceof Process ? await summaryOf(saved) : saved
  } catch (error) {
    const index = violatedConstraint(error, '23505')
    if (index === NAME_INDEX) {
      return 'duplicate_name'
    }
    if (index === DEFAULT_INDEX) {
      return 'default_changed'
    }
    const key = SETTING_KEYS[violatedConstraint(error, '23503') ?? '']
    if (key) {
      return settingGone(key)
    }
    throw error
  }
}

const columns = ({ isDefault: _isDefault, ...input }: ProcessValues) => input

const create = async (
  workspaceId: string,
  input: ProcessValues,
): Promise<ProcessSummary | ProfileFailure | ProfileRefused> =>
  save(Object.assign(new Process(), { workspaceId, ...columns(input) }), input.isDefault)

const update = async (
  workspaceId: string,
  id: string,
  input: ProcessValues,
): Promise<ProcessSummary | ProfileFailure | ProfileRefused> => {
  const row = await find(workspaceId, id)
  if (!row) {
    return 'not_found'
  }
  Object.assign(row, columns(input))
  return save(row, input.isDefault)
}

/**
 * Delete a process, the default too, leaving the workspace with none. Parts started with it keep
 * their settings; their `processId` is cleared.
 */
const remove = async (workspaceId: string, id: string): Promise<true | ProfileFailure> => {
  const { affected } = await (await getDb()).manager.delete(Process, { id, workspaceId })
  return affected !== undefined && affected !== null && affected !== 0 ? true : 'not_found'
}

export const processes = { find, list, create, update, remove }

/** Make one of the workspace's processes its default, unmarking the one before; or unmark it. */
export const setProcessDefault = async (
  workspaceId: string,
  id: string,
  isDefault: boolean,
): Promise<ProcessSummary | ProfileFailure | ProfileRefused> => {
  const row = await find(workspaceId, id)
  return row ? save(row, isDefault) : 'not_found'
}

/** The workspace's default process, or null where it has none. */
export const defaultProcess = async (workspaceId: string): Promise<Process | null> =>
  (await getDb()).manager.findOneBy(Process, { workspaceId, isDefault: true })

/**
 * A new workspace's process, "Default", made of what its new parts start with: its first aluminium
 * material by name (else its first), its first machine by name, its first stock profile by name,
 * its fallback implicit tool library as the crib, and no DFM rule sets — every set. What it has
 * none of is left unset. Called once, when the workspace is made (`seedNewWorkspace`), after its
 * profiles are seeded: an workspace that deleted its processes did not want one back.
 */
export const seedDefaultProcess = async (
  workspaceId: string,
  given?: EntityManager,
): Promise<void> => {
  const manager = given ?? (await getDb()).manager
  const byName = { order: { name: 'ASC', id: 'ASC' } } as const
  const [aluminium, material, machine, stock, library] = await Promise.all([
    manager.findOne(Material, {
      where: { workspaceId, family: DEFAULT_MATERIAL_CLASS },
      ...byName,
    }),
    manager.findOne(Material, { where: { workspaceId }, ...byName }),
    manager.findOne(MachineProfile, { where: { workspaceId }, ...byName }),
    manager.findOne(StockProfile, { where: { workspaceId }, ...byName }),
    manager.findOneBy(ImplicitToolLibrary, { workspaceId, isFallback: true }),
  ])
  await insertUnlessAny(
    Process,
    { workspaceId },
    {
      workspaceId,
      name: 'Default',
      isDefault: true,
      materialId: (aluminium ?? material)?.id ?? null,
      machineProfileId: machine?.id ?? null,
      stockProfileId: stock?.id ?? null,
      toolCrib: library ? [{ kind: 'implicit', id: library.id }] : [],
      dfmRuleSetIds: [],
    },
    given,
  )
}
