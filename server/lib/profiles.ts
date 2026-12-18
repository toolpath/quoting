import type { ProfileLineItem } from '../../src/estimate/profile-line-items'
import {
  defaultStock,
  effectiveStock,
  fillsDefaultFamilies,
  implicitLibraryIds,
  MAX_CRIB_LIBRARIES,
  type PlanStock,
  plansDefaultLast,
  type ToolCrib,
} from '@toolpath/quoting/inputs'
import { isUnits, type Units } from '@toolpath/quoting/units'
import type { InputField, StockProfileInput, StockProfileSummary } from '../../src/plan/plan-draft'
import {
  In,
  type BaseEntity,
  type DeepPartial,
  type EntityManager,
  type EntityTarget,
  type FindManyOptions,
  type ObjectLiteral,
} from 'typeorm'
import { MATERIAL_OPTIONS } from '../../src/common/materials'
import { DEFAULT_PROFILE_DELIVERIES, type ProfileDeliveries } from '../../src/quotes/offer'
import type { PartPricing } from '../../src/estimate/profile-settings'
import { getDb, insertUnlessAny } from '../data/db'
import { violatedConstraint } from '../data/pg-errors'
import { isObject } from '../../src/common/is-record'
import { DfmRuleSet } from '../data/entities/dfm-rule-set'
import { EstimateProfile } from '../data/entities/estimate-profile'
import { MachineProfile } from '../data/entities/machine-profile'
import { Material } from '../data/entities/material'
import { Workspace } from '../data/entities/workspace'
import { ImplicitToolLibrary } from '../data/entities/implicit-tool-library'
import {
  DEFAULT_OFF_FAMILIES,
  TOOL_FAMILIES,
  defaultLibrarySettings,
  enabledFamilies,
  engineSettings,
  familiesIn,
  settingsFor,
  unitsOf,
  type ImplicitToolLibrarySettings,
  type MaterialToolSettings,
} from '../../src/common/implicit-tool-libraries'
import { STANDARD_RULE_SET, type DfmRule } from '../../src/common/dfm-rule-sets'
import type { EngineToolLibrary, PlanOptions } from './engine'
import type { DraftSetup, MachineProcess } from '@toolpath/plan'
import type { PartEstimate } from '../data/entities/part-estimate'
import { holdMachineIds } from './baseline-holds'
import { UUID } from './uuid'
import { DEFAULT_WORKHOLDING } from '@toolpath/quoting/pipeline'
import { freeToolLibraryName, toolLibraryNameTaken } from './explicit-tool-libraries'
import { kernelMaterial } from './materials'
import { StockProfile } from '../data/entities/stock-profile'
import { Process } from '../data/entities/process'
import {
  clearProcessesUsing,
  processesUsing,
  type ProcessUse,
  type UsedByProcesses,
} from './process-usage'

/**
 * A workspace's profiles — how its parts are made and priced, what they are cut from, and the tools
 * they are cut with — and making sure it always has one of each.
 *
 * Numbers leave here as numbers. The columns are `numeric`, which the driver returns as strings, and
 * every caller left to parse them will eventually concatenate two rates instead of adding them.
 */

/** A machine a shop runs parts on: how fast its spindle turns, and how long it changes tools in. */
export interface MachineProfileSummary {
  id: string
  name: string
  /** The spindle's top speed, in revolutions per minute. */
  maxRpm: number
  /** How long the machine takes to change tools, added to each action that needs one. */
  toolChangeSeconds: number
  /** The processes it runs (`MACHINE_PROCESSES`), each once, at least one. */
  processes: Array<MachineProcess>
  /** How far it tilts for 3+2, degrees, above 0 and at most 180; null where it does not run 3+2. */
  maxTiltDeg: number | null
}

/**
 * A machine as its editor saves it: without `processes` and `maxTiltDeg`, a saved one keeps what it
 * runs and how far it tilts.
 */
export type MachineProfileInput = Omit<MachineProfileSummary, 'id' | 'processes' | 'maxTiltDeg'> &
  Partial<Pick<MachineProfileSummary, 'processes' | 'maxTiltDeg'>>

/** How a shop's tools are synthesized: which families, sized in which systems, within which bounds. */
export interface ImplicitToolLibrarySummary {
  id: string
  name: string
  settings: ImplicitToolLibrarySettings
  /**
   * The workspace's fallback library: planned last behind uploaded libraries, and what a crib
   * starts on where none is meant for the material. One per workspace; kept, not deletable.
   */
  isFallback: boolean
  /** The material families it is meant for — ISO 513 classes. Empty is every material. */
  materialFamilies: Array<string>
  /** Its own tool list per material family; a family with none uses `settings`. */
  materialSettings: MaterialToolSettings
}

export type ImplicitToolLibraryInput = Omit<ImplicitToolLibrarySummary, 'id' | 'isFallback'>

export interface EstimateProfileSummary {
  id: string
  name: string
  machiningRatePerHour: number
  feedOverride: number
  /** A part's one-time NRE, whatever the quantity. */
  nre: number
  setupCost: number
  /** The email template its quotes are sent with, or null for the workspace's default. */
  templateId: string | null
  /** Its delivery options: what new quotes start with, and what a quote's checklist offers. */
  deliveries: ProfileDeliveries
  defaultLineItems?: Array<ProfileLineItem>
}

/** A material a shop quotes in: the family it machines as, and what its stock costs and weighs. */
export interface MaterialSummary {
  id: string
  name: string
  /** The ISO 513 class it machines as, which names the kernel's feeds-and-speeds chart. */
  family: string
  /** Price per kilogram, in the workspace's currency. */
  pricePerKg: number
  /** Kilograms per cubic metre. */
  density: number
  /** The system its price and density are entered in; both stay canonical. */
  units: Units
}

export type MaterialInput = Omit<MaterialSummary, 'id'>

/**
 * A profile as its editor saves it. Without `deliveries` a new profile takes the defaults and a
 * saved one keeps what it has, so a client that only edits rates never wipes them.
 */
export type EstimateProfileInput = Omit<
  EstimateProfileSummary,
  'id' | 'deliveries' | 'feedOverride'
> & {
  feedOverride?: number
  deliveries?: ProfileDeliveries
}

/** A named set of DFM flag rules, each tagged with its materials. See `src/common/dfm-rules.ts`. */
export interface DfmRuleSetSummary {
  id: string
  name: string
  rules: Array<DfmRule>
}

/** A set as its editor saves it. */
export type DfmRuleSetInput = Omit<DfmRuleSetSummary, 'id'>

export const toDfmRuleSetSummary = (set: DfmRuleSet): DfmRuleSetSummary => ({
  id: set.id,
  name: set.name,
  rules: set.rules,
})

export const toMaterialSummary = (material: Material): MaterialSummary => ({
  id: material.id,
  name: material.name,
  family: material.family,
  pricePerKg: Number(material.pricePerKg),
  density: Number(material.density),
  units: isUnits(material.units) ? material.units : 'in',
})

export const toMachineProfileSummary = (profile: MachineProfile): MachineProfileSummary => ({
  id: profile.id,
  name: profile.name,
  maxRpm: profile.maxRpm,
  toolChangeSeconds: Number(profile.toolChangeSeconds),
  processes: profile.processes,
  maxTiltDeg: profile.maxTiltDeg,
})

export const toImplicitToolLibrarySummary = (
  profile: ImplicitToolLibrary,
): ImplicitToolLibrarySummary => ({
  id: profile.id,
  name: profile.name,
  settings: profile.settings,
  isFallback: profile.isFallback,
  materialFamilies: profile.materialFamilies,
  materialSettings: profile.materialSettings,
})

/** What an estimate profile's summary reads of its row. */
type EstimateProfileRow = Pick<
  EstimateProfile,
  | 'id'
  | 'name'
  | 'machiningRatePerHour'
  | 'feedOverride'
  | 'nre'
  | 'setupCost'
  | 'templateId'
  | 'deliveries'
  | 'defaultLineItems'
>

/** A row `RETURNING *` gave back, checked for what a summary reads of it. */
const isEstimateProfileRow = (value: unknown): value is EstimateProfileRow =>
  isObject(value) &&
  typeof value.id === 'string' &&
  typeof value.name === 'string' &&
  typeof value.machiningRatePerHour === 'string' &&
  typeof value.feedOverride === 'string' &&
  typeof value.nre === 'string' &&
  typeof value.setupCost === 'string' &&
  (typeof value.templateId === 'string' || value.templateId === null) &&
  isObject(value.deliveries) &&
  Array.isArray(value.defaultLineItems)

export const toEstimateProfileSummary = (profile: EstimateProfileRow): EstimateProfileSummary => ({
  id: profile.id,
  name: profile.name,
  machiningRatePerHour: Number(profile.machiningRatePerHour),
  feedOverride: Number(profile.feedOverride),
  nre: Number(profile.nre),
  setupCost: Number(profile.setupCost),
  templateId: profile.templateId,
  deliveries: profile.deliveries,
  defaultLineItems: profile.defaultLineItems,
})

/**
 * What a part is quoted with, resolved to the workspace's rows — any of them absent is the default.
 */
export interface QuotingInputs {
  material: Material | null
  machine: MachineProfile | null
  /** The implicit libraries of its tool crib, in the crib's order. */
  libraries: ReadonlyArray<ImplicitToolLibrary>
  /**
   * The workspace's fallback implicit library, read only to plan behind explicit libraries sent.
   */
  fallbackLibrary?: ImplicitToolLibrary | null
}

/** A part's plan options: its crib and how it is held always stated. */
export type PartPlanOptions = PlanOptions & Required<Pick<PlanOptions, 'toolCrib' | 'workholding'>>

/**
 * What a part is planned for: its material, as the kernel names it; its tool crib, in order; and its
 * machine. Each library goes with only the fields the Engine takes.
 *
 * The crib is a priority list — each pass uses the first library with a tool for it — so a family
 * none of its libraries supplies is added to the first of them, at the kernel's defaults and sized
 * in the system they work in, as if the shop had described it there. Appended as a library of its
 * own it would come last, reached only for passes nothing earlier can do, and a crib without drills
 * would mill holes the shop would drill. A family off by default (corner rounders) is never filled
 * in. With no library at all it plans with the kernel's defaults: aluminium, every family, inch,
 * no machine.
 *
 * A crib sent with explicit libraries (`fusion`, the Engine's ids for their files, in the crib's
 * order) is planned with the shop's own tools first, then its implicit libraries as they are —
 * nothing filled into the first — and last the workspace's fallback implicit library, unless the
 * crib has it already, so a pass the shop's tools cannot do still gets a synthesized one. At most
 * {@link MAX_CRIB_LIBRARIES}: the fallback is left off a crib already that long.
 */
export const planOptions = (
  { material, machine, libraries, fallbackLibrary }: QuotingInputs,
  fusion: ReadonlyArray<string> = [],
): PartPlanOptions => {
  // Each library's tools for the part's material: that material's own list where it has one.
  const family = material?.family ?? null
  const lists = libraries.map((library) => ({
    name: library.name,
    settings: settingsFor(library, family),
  }))
  const covered = new Set(
    lists.flatMap((library) => enabledFamilies(library.settings)).map((f) => f.family),
  )
  const uncovered = TOOL_FAMILIES.filter(
    (family) => !covered.has(family) && !DEFAULT_OFF_FAMILIES.includes(family),
  )
  // In the system the crib's libraries work in, so a metric shop's forgotten family is metric too.
  const defaults = engineSettings(
    familiesIn(unitsOf(lists.map((list) => list.settings)), uncovered),
  )
  const implicit = (library: { name: string; settings: ImplicitToolLibrarySettings }) => ({
    kind: 'implicit' as const,
    name: library.name,
    ...engineSettings(library.settings),
  })
  // The crib as it is planned, for the crib rules (`@toolpath/quoting/inputs`): an explicit entry
  // by the Engine's id for its file, an implicit one by its library.
  const planned: ToolCrib = [
    ...fusion.map((id) => ({ kind: 'explicit' as const, id })),
    ...libraries.map(({ id }) => ({ kind: 'implicit' as const, id })),
  ]
  const fallback =
    fallbackLibrary && plansDefaultLast(planned, fallbackLibrary.id)
      ? [implicit({ name: fallbackLibrary.name, settings: settingsFor(fallbackLibrary, family) })]
      : []
  const [first, ...rest] = lists
  const toolCrib: Array<EngineToolLibrary> = !fillsDefaultFamilies(planned)
    ? [
        ...fusion.map((toolLibraryId) => ({ kind: 'fusion' as const, toolLibraryId })),
        ...lists.map(implicit),
        ...fallback,
      ].slice(0, MAX_CRIB_LIBRARIES)
    : first
      ? [{ ...implicit(first), ...defaults }, ...rest.map(implicit)]
      : [{ kind: 'implicit', name: 'Defaults', ...defaults }]
  return {
    material: kernelMaterial(material?.family ?? null),
    toolCrib,
    ...(machine
      ? {
          machine: {
            name: machine.name,
            maxRpm: machine.maxRpm,
            toolChangeSeconds: Number(machine.toolChangeSeconds),
          },
        }
      : {}),
    // A pass the crib can't play still gets a tool and a time, flagged: a quote short a deep hole's
    // time is a wrong quote, and the flag says which tool the shop's libraries don't allow.
    fallbackTools: true,
    // Planned in a vise, not thin air, where no setup says otherwise: a wall the jaws would cover is
    // profiled in the first setup, and a face no setup can reach past them is shown unmachined rather
    // than quoted as cut.
    workholding: DEFAULT_WORKHOLDING,
  }
}

/**
 * The materials a new workspace starts with: one per family the kernel models — steel, stainless
 * and aluminium — at the standard table's price and density, named plainly.
 */
const STANDARD_NAMES: Record<string, string> = {
  P: 'Steel',
  M: 'Stainless steel',
  N: 'Aluminium',
}

export const STANDARD_MATERIALS: ReadonlyArray<MaterialInput> = MATERIAL_OPTIONS.map(
  (material) => ({
    name: STANDARD_NAMES[material.code] ?? material.label,
    family: material.code,
    pricePerKg: material.price,
    density: material.density,
    units: 'in',
  }),
)

/** What a new workspace's machine starts as, until the shop names its own. */
export const DEFAULT_MACHINE_PROFILE: MachineProfileInput = {
  name: 'Default machine',
  maxRpm: 10000,
  toolChangeSeconds: 0,
  processes: ['3axis', '3+2'],
  maxTiltDeg: 90,
}

/**
 * What a new workspace's tooling starts as: every family inch-sized, drills in both systems (corner
 * rounders off), at the kernel's own settings.
 */
export const DEFAULT_IMPLICIT_TOOL_LIBRARY: ImplicitToolLibraryInput = {
  name: 'Default tools',
  settings: defaultLibrarySettings('in'),
  materialFamilies: [],
  materialSettings: {},
}

/** And the rates this app priced with before profiles existed. */
export const DEFAULT_ESTIMATE_PROFILE: EstimateProfileInput = {
  name: 'Default',
  machiningRatePerHour: 150,
  feedOverride: 1,
  nre: 0,
  setupCost: 150,
  templateId: null,
  deliveries: DEFAULT_PROFILE_DELIVERIES,
}

/**
 * Seed a workspace with one profile of each kind, if it has none of that kind.
 *
 * Called on workspace creation and on every sign-in, so it has to be cheap and safe to repeat: a
 * kind the workspace already has is left alone, so a default it deleted in favour of its own is not
 * re-created, and two concurrent first sign-ins do not both insert (see `insertUnlessAny`). In
 * `manager`'s transaction where one is given: a new workspace's, made and seeded as one.
 */
export const ensureDefaultProfiles = async (
  workspaceId: string,
  manager?: EntityManager,
): Promise<void> => {
  await ensureStockProfile(workspaceId, manager)
  await ensureFallbackImplicitToolLibrary(workspaceId, manager)
  // The standard materials, for a workspace with none of that family. Each on its own, so a clash
  // on one name cannot stop the others.
  for (const material of STANDARD_MATERIALS) {
    await insertUnlessAny(
      Material,
      { workspaceId, family: material.family },
      { workspaceId, ...materialColumns(material) },
      manager,
    )
  }
  await insertUnlessAny(
    MachineProfile,
    { workspaceId },
    { workspaceId, ...machineProfileColumns(DEFAULT_MACHINE_PROFILE) },
    manager,
  )
  await insertUnlessAny(
    EstimateProfile,
    { workspaceId },
    { workspaceId, ...estimateProfileColumns(DEFAULT_ESTIMATE_PROFILE) },
    manager,
  )
}

/**
 * `duplicate_name` rather than a constraint error, which is a fixable mistake and not a fault;
 * `default_changed` where another row was made the default at the same moment, to try again.
 */
export type ProfileFailure = 'not_found' | 'duplicate_name' | 'default_changed'

/**
 * A save refused as a parse would refuse its input: a setting it names was deleted between the
 * check and the write. Answered 400, as the parse's refusal is.
 */
export interface ProfileRefused {
  refused: string
  message: string
  field?: InputField
}

/**
 * A profile that cannot be deleted, and the sentence that says why — the workspace's default, say.
 */
export interface ProfileKept {
  kept: string
}

const isDuplicate = (error: unknown): boolean => violatedConstraint(error, '23505') !== null

/**
 * Find options over a profile store's rows, written against the columns every row has
 * (`WorkspaceRow`): TypeScript cannot check a literal against a generic entity's options.
 */
const rowOptions = <Row extends WorkspaceRow>(
  options: FindManyOptions<WorkspaceRow>,
): FindManyOptions<Row> => options

/** Anything a profile store keeps: a workspace's row, found by id and name. */
interface WorkspaceRow extends BaseEntity, ObjectLiteral {
  id: string
  workspaceId: string
  name: string
}

/**
 * One kind of profile's list, lookup and writes, scoped to a workspace.
 *
 * Every kind is the same shape of thing — a named row a workspace owns — so the scoping, ordering
 * and duplicate-name handling live here once. Each kind supplies only how its input becomes columns
 * and how a row becomes a summary.
 */
const profileStore = <Row extends WorkspaceRow, Input, Summary>(
  entity: EntityTarget<Row>,
  columns: (input: Input) => DeepPartial<Row>,
  toSummary: (row: Row) => Summary,
  {
    keep,
    use,
  }: {
    /**
     * Why this profile must be kept, if anything may keep it; deletion is refused while it says
     * so. Read in the delete's transaction (`manager`), before the processes using it are.
     */
    keep?: (workspaceId: string, row: Row, manager: EntityManager) => Promise<string | null>
    /** What a process using it names it as, for a kind processes use. */
    use?: Exclude<ProcessUse['kind'], 'explicitLibrary'>
  } = {},
) => {
  /** Its rows, through `manager` where given: a caller in a transaction reads on its connection. */
  const repository = async (manager?: EntityManager) =>
    manager ? manager.getRepository(entity) : (await getDb()).getRepository(entity)

  /**
   * One profile, or null when it is not this workspace's — an id alone says nothing about who owns
   * it.
   */
  const find = async (
    workspaceId: string,
    id: string,
    manager?: EntityManager,
  ): Promise<Row | null> =>
    (await repository(manager)).findOne(rowOptions<Row>({ where: { id, workspaceId } }))

  /** Whichever of these ids are this workspace's, by id — for resolving a list of parts at once. */
  const findMany = async (
    workspaceId: string,
    ids: ReadonlyArray<string>,
    manager?: EntityManager,
  ): Promise<Map<string, Row>> => {
    const unique = [...new Set(ids)]
    if (unique.length === 0) {
      return new Map()
    }
    const rows = await (
      await repository(manager)
    ).find(rowOptions<Row>({ where: { workspaceId, id: In(unique) } }))
    return new Map(rows.map((row) => [row.id, row]))
  }

  const list = async (workspaceId: string): Promise<Array<Summary>> =>
    (
      await (
        await repository()
      ).find(rowOptions<Row>({ where: { workspaceId }, order: { name: 'ASC' } }))
    ).map(toSummary)

  const save = async (row: Row): Promise<Summary | ProfileFailure> => {
    try {
      return toSummary(await (await repository()).save(row))
    } catch (error) {
      if (isDuplicate(error)) {
        return 'duplicate_name'
      }
      throw error
    }
  }

  const create = async (workspaceId: string, input: Input): Promise<Summary | ProfileFailure> => {
    const values: DeepPartial<Row> = { workspaceId, ...columns(input) }
    return save((await repository()).create(values))
  }

  const update = async (
    workspaceId: string,
    id: string,
    input: Input,
  ): Promise<Summary | ProfileFailure> => {
    const row = await find(workspaceId, id)
    if (!row) {
      return 'not_found'
    }
    Object.assign(row, columns(input))
    return save(row)
  }

  /**
   * Delete a profile. What pointed at it keeps its estimates and falls back to the defaults: a
   * foreign key clears a part's material or machine, or a quote's estimate profile, rather than
   * refusing, and a crib skips a library that is gone. One its kind must keep — the default tool
   * library — is refused instead, saying why. One processes use is deleted only with them, where
   * the shop confirmed every one of them (`deleteProcesses`, the ids it was shown); else they are
   * answered (`clearProcessesUsing`), as they are where a process made meanwhile names it (a
   * foreign key). Where the key was tripped by a process gone again by the time it is looked for,
   * the delete is tried once more.
   */
  const remove = async (
    workspaceId: string,
    id: string,
    deleteProcesses: ReadonlyArray<string> = [],
    retried = false,
  ): Promise<true | ProfileFailure | ProfileKept | UsedByProcesses> => {
    const db = await getDb()
    try {
      return await db.transaction(async (manager) => {
        const row = await find(workspaceId, id, manager)
        if (!row) {
          return 'not_found'
        }
        const kept = keep ? await keep(workspaceId, row, manager) : null
        if (kept) {
          return { kept }
        }
        const used = use
          ? await clearProcessesUsing(manager, workspaceId, { kind: use, id }, deleteProcesses)
          : null
        if (used) {
          return used
        }
        await manager.remove(row)
        return true
      })
    } catch (error) {
      if (use && violatedConstraint(error, '23503') !== null) {
        const usedByProcesses = await processesUsing(db.manager, workspaceId, { kind: use, id })
        if (usedByProcesses.length > 0) {
          return { usedByProcesses }
        }
        if (!retried) {
          return remove(workspaceId, id, deleteProcesses, true)
        }
      }
      throw error
    }
  }

  return { find, findMany, list, create, update, remove }
}

const implicitToolLibraryStore = profileStore(
  ImplicitToolLibrary,
  (input: ImplicitToolLibraryInput) => ({
    name: input.name,
    settings: input.settings,
    materialFamilies: input.materialFamilies,
    materialSettings: input.materialSettings,
  }),
  toImplicitToolLibrarySummary,
  {
    // The fallback is planned behind every crib of uploaded libraries, so it stays; edited, not
    // removed.
    keep: (_workspaceId, row) =>
      Promise.resolve(
        row.isFallback
          ? 'The fallback library is planned behind uploaded libraries and is what new cribs start on. Edit it instead.'
          : null,
      ),
    use: 'implicitLibrary',
  },
)

/**
 * The workspace's implicit tool libraries. A name is refused `duplicate_name` where another of the
 * workspace's libraries of either kind has it (`toolLibraryNameTaken`), so a library's name says
 * which one it is; renamed, a library keeps its own.
 */
export const implicitToolLibraries = {
  ...implicitToolLibraryStore,
  create: async (
    workspaceId: string,
    input: ImplicitToolLibraryInput,
  ): Promise<ImplicitToolLibrarySummary | ProfileFailure> =>
    (await toolLibraryNameTaken(workspaceId, input.name))
      ? 'duplicate_name'
      : implicitToolLibraryStore.create(workspaceId, input),
  update: async (
    workspaceId: string,
    id: string,
    input: ImplicitToolLibraryInput,
  ): Promise<ImplicitToolLibrarySummary | ProfileFailure> =>
    (await toolLibraryNameTaken(workspaceId, input.name, { kind: 'implicit', id }))
      ? 'duplicate_name'
      : implicitToolLibraryStore.update(workspaceId, id, input),
}

/**
 * The workspace's fallback implicit tool library, made if it has none: every family, inch-sized, at
 * the kernel's own settings. Planned last behind a crib of uploaded libraries, and what a crib
 * starts on where no library is meant for the material, so nobody has to describe their tooling
 * before quoting.
 *
 * An unmarked library already called "Default tools" is adopted rather than duplicated — the name
 * is unique per workspace — and a concurrent call that makes one first wins, through the partial
 * unique index that allows one fallback per workspace.
 */
export const ensureFallbackImplicitToolLibrary = async (
  workspaceId: string,
  given?: EntityManager,
): Promise<string> => {
  const manager = given ?? (await getDb()).manager
  const { name, settings } = DEFAULT_IMPLICIT_TOOL_LIBRARY
  const hasFallback = () => manager.existsBy(ImplicitToolLibrary, { workspaceId, isFallback: true })
  if (!(await hasFallback())) {
    await manager.update(ImplicitToolLibrary, { workspaceId, name }, { isFallback: true })
    if (!(await hasFallback())) {
      // Named apart from the workspace's explicit libraries too, as every implicit library is.
      await insertUnlessAny(
        ImplicitToolLibrary,
        { workspaceId, isFallback: true },
        {
          workspaceId,
          name: await freeToolLibraryName(workspaceId, name, manager),
          settings,
          isFallback: true,
        },
        manager,
      )
    }
  }
  const library = await manager.findOne(ImplicitToolLibrary, {
    select: { id: true },
    where: { workspaceId, isFallback: true },
  })
  if (!library) {
    throw new Error(
      `Workspace ${workspaceId} has no fallback implicit tool library after making one.`,
    )
  }
  return library.id
}

/**
 * A tool crib's implicit libraries, in its order — each the workspace's; an id that is not is
 * skipped rather than planning with another workspace's tools.
 */
export const cribLibraries = async (
  workspaceId: string,
  crib: ToolCrib,
): Promise<Array<ImplicitToolLibrary>> => {
  const ids = implicitLibraryIds(crib)
  const found = await implicitToolLibraries.findMany(workspaceId, ids)
  return ids.flatMap((id) => {
    const library = found.get(id)
    return library === undefined ? [] : [library]
  })
}

const estimateProfileColumns = (input: EstimateProfileInput) => ({
  name: input.name,
  machiningRatePerHour: input.machiningRatePerHour.toFixed(2),
  ...(input.feedOverride === undefined ? {} : { feedOverride: input.feedOverride.toFixed(3) }),
  nre: input.nre.toFixed(2),
  setupCost: input.setupCost.toFixed(2),
  templateId: input.templateId,
  ...(input.deliveries ? { deliveries: input.deliveries } : {}),
  ...(input.defaultLineItems ? { defaultLineItems: input.defaultLineItems } : {}),
})

const materialColumns = (input: MaterialInput) => ({
  name: input.name,
  family: input.family,
  // At the precision each is shown and typed at, which the columns match.
  pricePerKg: input.pricePerKg.toFixed(2),
  density: input.density.toFixed(1),
  units: input.units,
})

const machineProfileColumns = (input: MachineProfileInput) => ({
  name: input.name,
  maxRpm: input.maxRpm,
  toolChangeSeconds: input.toolChangeSeconds.toFixed(2),
  ...(input.processes ? { processes: input.processes } : {}),
  ...(input.maxTiltDeg === undefined ? {} : { maxTiltDeg: input.maxTiltDeg }),
})

const estimateProfileStore = profileStore<
  EstimateProfile,
  EstimateProfileInput,
  EstimateProfileSummary
>(EstimateProfile, estimateProfileColumns, toEstimateProfileSummary)

export const estimateProfiles = {
  ...estimateProfileStore,
  // Write only submitted columns. A rate edit and a default line item edit may arrive together.
  update: async (
    workspaceId: string,
    id: string,
    input: EstimateProfileInput,
  ): Promise<EstimateProfileSummary | ProfileFailure> => {
    const db = await getDb()
    try {
      const result = await db
        .createQueryBuilder()
        .update(EstimateProfile)
        .set(estimateProfileColumns(input))
        .where({ id, workspaceId })
        .returning('*')
        .execute()
      const rows: Array<unknown> = Array.isArray(result.raw) ? result.raw : []
      const [saved] = rows
      if (saved === undefined) {
        return 'not_found'
      }
      if (!isEstimateProfileRow(saved)) {
        throw new Error('Updating an estimate profile returned a row of another shape')
      }
      return toEstimateProfileSummary(saved)
    } catch (error) {
      if (isDuplicate(error)) {
        return 'duplicate_name'
      }
      throw error
    }
  },
}

export const materials = profileStore(Material, materialColumns, toMaterialSummary, {
  use: 'material',
})

export const toStockProfileSummary = (row: StockProfile): StockProfileSummary => ({
  id: row.id,
  name: row.name,
  units: row.units,
  settings: row.settings,
})

/** Why the workspace's last stock profile is kept. */
export const LAST_STOCK_PROFILE =
  'Keep at least one stock profile. Add another before deleting this one.'

export const stockProfiles = profileStore(
  StockProfile,
  (input: StockProfileInput) => ({
    name: input.name,
    units: input.units,
    settings: input.settings,
  }),
  toStockProfileSummary,
  {
    // The last one stays: a part's stock editor, and "remove as stock", start from one.
    keep: async (workspaceId, _row, manager) =>
      (await manager.count(StockProfile, { where: { workspaceId } })) <= 1
        ? LAST_STOCK_PROFILE
        : null,
    use: 'stock',
  },
)

/**
 * The workspace's first stock profile by name — what a part naming no stock and started from no
 * process (or one naming none) takes, as the upload dialog shows it (`fallbackStockProfile` on the
 * client). Where the workspace has none, "Flat Bar" is made first, so a part can always be
 * uploaded: safe to race, since the second insert trips the unique name and is ignored
 * (`insertUnlessAny`).
 */
export const ensureStockProfile = async (
  workspaceId: string,
  given?: EntityManager,
): Promise<string> => {
  const manager = given ?? (await getDb()).manager
  await insertUnlessAny(
    StockProfile,
    { workspaceId },
    { workspaceId, name: 'Flat Bar', units: 'in', settings: defaultStock() },
    manager,
  )
  const row = await manager.findOne(StockProfile, {
    select: { id: true },
    where: { workspaceId },
    order: { name: 'ASC', id: 'ASC' },
  })
  if (!row) {
    throw new Error('No stock settings after creating them.')
  }
  return row.id
}

/** A stock profile's settings as a part takes them: a copy, and the profile it was copied from. */
export interface ProfileStock {
  stockProfileId: string
  machiningStock: StockProfile['settings']
}

/**
 * The stock a part with none of its own starts with, copied from a profile: the stock profile of
 * the process it was started from (`processId`), else the workspace's first stock profile by name,
 * made where it has none (`ensureStockProfile`) — the profile the upload dialog's Stock cell shows
 * for a row naming none (`fallbackStockProfile`). A process naming no stock, or one of another
 * workspace's, is passed over. Null only where even that could not be read.
 */
export const fallbackStock = async (
  workspaceId: string,
  processId?: string | null,
): Promise<ProfileStock | null> => {
  const { manager } = await getDb()
  const started = processId
    ? await manager.findOneBy(Process, { id: processId, workspaceId })
    : null
  const id = started?.stockProfileId ?? (await ensureStockProfile(workspaceId))
  const profile = await stockProfiles.find(workspaceId, id)
  return profile ? { stockProfileId: profile.id, machiningStock: profile.settings } : null
}

export const machineProfiles = profileStore(
  MachineProfile,
  machineProfileColumns,
  toMachineProfileSummary,
  { use: 'machine' },
)

const dfmRuleSetColumns = (input: DfmRuleSetInput) => ({
  name: input.name,
  rules: input.rules,
})

export const dfmRuleSets = profileStore(DfmRuleSet, dfmRuleSetColumns, toDfmRuleSetSummary, {
  use: 'dfmRuleSet',
})

/**
 * A new workspace's DFM rules: "Standard checks", the rules every shop starts from. Called only
 * when the workspace is made (see `seedNewWorkspace`), not on every sign-in, so deleting every set
 * stays deleted.
 */
export const seedDfmRuleSets = async (
  workspaceId: string,
  manager?: EntityManager,
): Promise<void> => {
  await insertUnlessAny(
    DfmRuleSet,
    { workspaceId },
    { workspaceId, ...dfmRuleSetColumns(STANDARD_RULE_SET) },
    manager,
  )
}

/** The workspace's currency — the one every price it quotes is in. */
export const workspaceCurrency = async (
  workspaceId: string,
  manager?: EntityManager,
): Promise<string> => {
  const options = { where: { id: workspaceId }, select: { id: true, currency: true } }
  const workspace = manager
    ? await manager.findOne(Workspace, options)
    : await Workspace.findOne(options)
  return workspace?.currency ?? 'USD'
}

/**
 * What a part's estimate is resolved against, from its rows: its material, its machine, its
 * estimate profile, and the workspace's currency — the one shape the part page, the quote and
 * checkout all price from, so they cannot price the same part differently.
 */
export const partPricing = (
  material: Material | null | undefined,
  machine: MachineProfile | null | undefined,
  /** The machines its setups run on. */
  setupMachines: ReadonlyArray<MachineProfile>,
  estimate: EstimateProfile | null | undefined,
  currency: string,
): PartPricing => ({
  estimate: estimate ? toEstimateProfileSummary(estimate) : null,
  material: material ? toMaterialSummary(material) : null,
  machine: machine ? toMachineProfileSummary(machine) : null,
  toolChangeSecondsByMachine: Object.fromEntries(
    setupMachines.map(({ id, toolChangeSeconds }) => [id, Number(toolChangeSeconds)]),
  ),
  currency,
})

/**
 * Each of these parts' pricing, by part id: each at its own estimate profile, or where it has none
 * its revision's (`revisionProfileId`) — the one rule every price, on the page, the documents and
 * checkout, reads — and each of its setups at its own machine's tool-change time, from the machines
 * its times name (`estimates`, by part id). An id that is not the workspace's resolves to none, the built-in rates. Each
 * kind of row is loaded once for the lot, so a quote of forty parts is three queries, not a
 * hundred. Through `manager` where given: a caller in a transaction reads on its connection.
 */
export const partsPricing = async (
  workspaceId: string,
  parts: ReadonlyArray<
    { id: string; estimateProfileId: string | null } & Pick<
      PartInputs,
      'materialId' | 'machineProfileId'
    >
  >,
  estimates: ReadonlyMap<string, Pick<PartEstimate, 'baseline'>>,
  revisionProfileId: string | null,
  currency: string,
  manager?: EntityManager,
): Promise<Map<string, PartPricing>> => {
  const estimateId = (part: (typeof parts)[number]) => part.estimateProfileId ?? revisionProfileId
  const setupMachineIds = new Map(
    parts.map((part) => [part.id, holdMachineIds(estimates.get(part.id)?.baseline)]),
  )
  const present = (ids: Array<string | null>) => ids.flatMap((id) => id ?? [])
  const [materialRows, machineRows, estimateRows] = await Promise.all([
    materials.findMany(workspaceId, present(parts.map((part) => part.materialId)), manager),
    machineProfiles.findMany(
      workspaceId,
      [
        ...present(parts.map((part) => part.machineProfileId)),
        ...[...setupMachineIds.values()].flat(),
      ],
      manager,
    ),
    estimateProfiles.findMany(workspaceId, present(parts.map(estimateId)), manager),
  ])
  const get = <Row>(rows: Map<string, Row>, id: string | null) => (id ? rows.get(id) : undefined)
  return new Map(
    parts.map((part) => [
      part.id,
      partPricing(
        get(materialRows, part.materialId),
        get(machineRows, part.machineProfileId),
        (setupMachineIds.get(part.id) ?? []).flatMap((id) => machineRows.get(id) ?? []),
        get(estimateRows, estimateId(part)),
        currency,
      ),
    ]),
  )
}

/** The ids a part is quoted with. */
export interface PartInputs {
  materialId: string | null
  machineProfileId: string | null
  toolCrib: ToolCrib
  machiningStock?: PlanStock | null
  stockProfileId?: string | null
}

/**
 * What a setup's machine and crib name that is not the workspace's —
 * the machine (empty is none), or an implicit library of the crib, deleted, another workspace's, or
 * no id at all — or null where each is. A setup a person stated names them on purpose, so one that
 * names nothing is refused rather than planned without it (`resolveInputs` reads it as none). An
 * explicit library is the workspace's where its crib's Fusion libraries resolve (`cribFusion`); its
 * id must be one, so no lookup is asked with another.
 */
export const missingSetupProfile = async (
  workspaceId: string,
  { machineProfileId, toolCrib }: Pick<DraftSetup, 'machineProfileId' | 'toolCrib'>,
): Promise<'machine' | 'library' | null> => {
  if (
    machineProfileId &&
    !(UUID.test(machineProfileId) && (await machineProfiles.find(workspaceId, machineProfileId)))
  ) {
    return 'machine'
  }
  if (!toolCrib.every(({ id }) => UUID.test(id))) {
    return 'library'
  }
  const ids = implicitLibraryIds(toolCrib)
  const found = await implicitToolLibraries.findMany(workspaceId, ids)
  return ids.every((id) => found.has(id)) ? null : 'library'
}

/**
 * A part's inputs resolved against the workspace: an id that is not the workspace's resolves to
 * none.
 */
export const resolveInputs = async (
  workspaceId: string,
  inputs: PartInputs,
): Promise<QuotingInputs> => ({
  material: inputs.materialId ? await materials.find(workspaceId, inputs.materialId) : null,
  machine: inputs.machineProfileId
    ? await machineProfiles.find(workspaceId, inputs.machineProfileId)
    : null,
  libraries: await cribLibraries(workspaceId, inputs.toolCrib),
})

/**
 * The plan options for a part's inputs, its crib's explicit libraries sent as `fusion`: Toolpath's
 * ids for their versions' copies, in the crib's order (`cribFusion`). The workspace's fallback
 * implicit library is read only where it is planned last, behind explicit libraries sent.
 */
export const planOptionsFor = async (
  workspaceId: string,
  inputs: PartInputs,
  fusion: ReadonlyArray<string> = [],
): Promise<PartPlanOptions> => {
  const resolved = await resolveInputs(workspaceId, inputs)
  const fallbackLibrary =
    fusion.length > 0
      ? await ImplicitToolLibrary.findOneBy({ workspaceId, isFallback: true })
      : null
  const stock = effectiveStock(inputs.machiningStock ?? null)
  return {
    ...planOptions({ ...resolved, fallbackLibrary }, fusion),
    ...(stock === null ? {} : { stock }),
  }
}
