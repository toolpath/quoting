import type {
  DfmRuleSetSummary,
  ExplicitToolLibrarySummary,
  ExplicitToolLibraryVersionSummary,
  ImplicitToolLibrarySummary,
  MachineProfileSummary,
  MaterialSummary,
  PartInputs,
} from '../api'
import {
  DEFAULT_OFF_FAMILIES,
  TOOL_FAMILIES,
  enabledFamilies,
  unitsOf,
  type ToolFamily,
} from '../common/implicit-tool-libraries'
import { DEFAULT_MATERIAL_CLASS } from '../common/materials'
import {
  applyProcess,
  cribOf,
  cribUntouched,
  explicitLibraryIds,
  fillsDefaultFamilies,
  implicitLibraryIds,
  keptEntries,
  MAX_CRIB_LIBRARIES,
  normalizeCrib,
  offeredLibraries,
  parseStock,
  plansDefaultLast,
  startingLibrary,
  suitsMaterial,
  type ProcessSettings,
  type ToolCrib,
} from '@toolpath/quoting/inputs'
import type { Units } from '@toolpath/quoting/units'
import type { StockSelection } from './stock-input-fields'

/*
  The rules for what a part is quoted with, apart from the fields that ask for them. The single-part
  fields, the upload dialog's table and the Plan page's part details all follow them, so a choice
  behaves the same wherever it is made.
*/

/** Nothing chosen yet: the workspace's defaults fill it (`fillDefaults`). */
export const EMPTY_PART_INPUTS: PartInputs = {
  materialId: '',
  machineProfileId: '',
  toolCrib: [],
}

/**
 * Where a crib came from, which decides whether it follows a new material:
 *
 * - `start`: the dialog put it there — the library the material starts on — so it follows.
 * - `chosen`: somebody added, removed or reordered a library, so it stays, even when it is empty.
 * - `saved`: it came with a saved part, where nothing records who picked it. It follows only while
 *   it is still just the library its material starts on (`cribUntouched`).
 */
export type CribSource = 'start' | 'chosen' | 'saved'

/**
 * A part's inputs as a dialog holds them, with where its crib came from. Only the inputs are sent.
 * Every rule that returns a draft keeps what it does not change — `processChosen` included, so an
 * edit never lets the default process be put back over it.
 */
export interface PartDraft {
  inputs: PartInputs
  cribFrom: CribSource
  /**
   * Whether its process was decided — picked, "No process" picked, or the workspace's default put
   * there (`fillDefaults`) — so the dialog no longer starts it on the default. Absent: not yet.
   */
  processChosen?: boolean
}

/** The workspace's profiles the rules choose from. */
export interface PartProfiles {
  materials: ReadonlyArray<MaterialSummary>
  machines: ReadonlyArray<MachineProfileSummary>
  libraries: ReadonlyArray<ImplicitToolLibrarySummary>
  /** Its uploaded libraries and DFM rule sets, which a process's crib and sets are checked against. */
  explicitLibraries?: ReadonlyArray<ExplicitToolLibrarySummary>
  ruleSets?: ReadonlyArray<DfmRuleSetSummary>
}

/** A process as a part picks it: its settings, by its id. */
export type ProcessChoice = ProcessSettings & { id: string }

/** A new part's draft, from nothing or from another file's. */
export const newDraft = (inputs: PartInputs = EMPTY_PART_INPUTS): PartDraft => ({
  inputs,
  cribFrom: 'start',
})

/** A saved part's draft. */
export const savedDraft = (inputs: PartInputs): PartDraft => ({ inputs, cribFrom: 'saved' })

/**
 * The material a part starts on: aluminium, the kernel's own default, else the workspace's first.
 */
export const defaultMaterial = (
  materials: ReadonlyArray<MaterialSummary>,
): MaterialSummary | undefined =>
  materials.find((material) => material.family === DEFAULT_MATERIAL_CLASS) ?? materials[0]

const familyOf = (materials: ReadonlyArray<MaterialSummary>, materialId: string): string | null =>
  materials.find((material) => material.id === materialId)?.family ?? null

/**
 * The draft with `material` chosen. A crib the dialog started moves to the library the new material
 * starts on; one somebody chose stays as it is, empty or not.
 */
export const chooseMaterial = (
  draft: PartDraft,
  material: MaterialSummary,
  { materials, libraries }: Pick<PartProfiles, 'materials' | 'libraries'>,
): PartDraft => {
  const { toolCrib, materialId } = draft.inputs
  const follows =
    draft.cribFrom === 'start' ||
    (draft.cribFrom === 'saved' &&
      cribUntouched(toolCrib, libraries, familyOf(materials, materialId)))
  const next = startingLibrary(libraries, material.family)
  return follows && next
    ? {
        ...draft,
        inputs: { ...draft.inputs, materialId: material.id, toolCrib: cribOf(next) },
        cribFrom: 'start',
      }
    : { ...draft, inputs: { ...draft.inputs, materialId: material.id } }
}

/** The draft with `machine` chosen. */
export const chooseMachine = (draft: PartDraft, machine: MachineProfileSummary): PartDraft => ({
  ...draft,
  inputs: { ...draft.inputs, machineProfileId: machine.id },
})

/** The draft checked against these DFM rule sets; none is every set. */
export const chooseDfmRuleSets = (draft: PartDraft, dfmRuleSetIds: Array<string>): PartDraft => ({
  ...draft,
  inputs: { ...draft.inputs, dfmRuleSetIds },
})

/**
 * The stock profile a part naming no stock of its own is saved with, as the server copies it
 * (`fallbackStock`): its process's stock profile where one applies, else the workspace's first
 * stock profile by name — the list's first, since the workspace's stock profiles are listed by
 * name. Every place that starts a stock, or shows the one a part will be saved with, reads it here,
 * so the dialogs show what the server saves.
 */
export const fallbackStockProfile = <Stock extends { id: string }>(
  stocks: ReadonlyArray<Stock>,
  process?: { stockProfileId: string | null } | null,
): Stock | undefined =>
  (process?.stockProfileId
    ? stocks.find((stock) => stock.id === process.stockProfileId)
    : undefined) ?? stocks[0]

/** The stock a draft holds, as the stock fields show it. */
export const stockSelection = ({ inputs }: PartDraft): StockSelection =>
  inputs.machiningStock ? { stock: inputs.machiningStock } : { profileId: inputs.stockProfileId }

/**
 * The draft with a stock chosen: a fixed blank, or an automatic profile whose settings the server
 * copies. One replaces the other, so the part never carries both.
 */
export const chooseStock = (draft: PartDraft, selection: StockSelection): PartDraft => {
  const { stockProfileId: _profile, machiningStock: _stock, ...rest } = draft.inputs
  return {
    ...draft,
    inputs: {
      ...rest,
      ...(selection.stock
        ? { machiningStock: selection.stock }
        : selection.profileId === undefined
          ? {}
          : { stockProfileId: selection.profileId }),
    },
  }
}

/**
 * The draft with a crib somebody chose, which stays through a change of material — kept as every
 * crib is (`normalizeCrib`): uploaded libraries first.
 */
export const chooseCrib = (draft: PartDraft, toolCrib: ToolCrib): PartDraft => ({
  ...draft,
  inputs: { ...draft.inputs, toolCrib: normalizeCrib(toolCrib) },
  cribFrom: 'chosen',
})

/**
 * A process's settings as a part takes them: only the crib entries and DFM rule sets the workspace
 * still has, among the lists loaded (`profiles`), so one deleted since the process was saved cannot
 * have the whole upload refused. A list not given has none.
 */
export const liveProcessSettings = (
  process: ProcessSettings,
  { libraries, explicitLibraries = [], ruleSets = [] }: PartProfiles,
): ProcessSettings => {
  const versions = new Set(
    explicitLibraries
      .filter((library) => !library.deleted)
      .flatMap((library) => library.versions.map((version) => version.id)),
  )
  const live = (id: string, kind: 'implicit' | 'explicit') =>
    kind === 'explicit' ? versions.has(id) : libraries.some((library) => library.id === id)
  return {
    materialId: process.materialId,
    machineProfileId: process.machineProfileId,
    toolCrib: process.toolCrib.filter(({ id, kind }) => live(id, kind)),
    stockProfileId: process.stockProfileId,
    dfmRuleSetIds: process.dfmRuleSetIds.filter((id) => ruleSets.some((set) => set.id === id)),
  }
}

/**
 * The draft started from `process` (`applyProcess`): the material, machine, crib, stock profile
 * and DFM rule sets it supplies, each kept where it sets none, and the process recorded. A process
 * with a crib of its own makes it one somebody chose, so a material picked afterwards leaves it
 * alone; one without moves a crib the dialog started along with its material, as picking that
 * material would. A stock profile it supplies replaces a fixed stock. `null` is "No process": the
 * values stay as they are, the process forgotten. Every value stays editable afterwards, and an
 * edit keeps the process recorded.
 */
export const chooseProcess = (
  draft: PartDraft,
  process: ProcessChoice | null,
  profiles: PartProfiles,
): PartDraft => {
  if (!process) {
    const { processId: _process, ...inputs } = draft.inputs
    return { ...draft, inputs, processChosen: true }
  }
  const settings = liveProcessSettings(process, profiles)
  const ownCrib = settings.toolCrib.length > 0
  const material = settings.materialId
    ? profiles.materials.find((each) => each.id === settings.materialId)
    : undefined
  const moved = material && !ownCrib ? chooseMaterial(draft, material, profiles) : draft
  const { machiningStock: _fixed, ...withoutFixed } = moved.inputs
  const inputs = applyProcess(settings.stockProfileId ? withoutFixed : moved.inputs, settings)
  return {
    ...moved,
    inputs: { ...inputs, processId: process.id },
    cribFrom: ownCrib ? 'chosen' : moved.cribFrom,
    processChosen: true,
  }
}

/**
 * The draft with every blank the workspace can fill filled: first the workspace's default process
 * (`defaultProcess`) on a draft whose process is not yet decided, then the default material, the
 * first machine, and the library that material starts on. A crib somebody emptied stays empty.
 * What is already chosen stays, and a draft with nothing to fill comes back as it was, so it can be
 * worked out on each render rather than kept in step with the profiles as they load. Pass the
 * default process only once every list it is checked against has loaded.
 */
export const fillDefaults = (
  draft: PartDraft,
  profiles: PartProfiles,
  defaultProcess?: ProcessChoice | null,
): PartDraft => {
  let next =
    defaultProcess && !draft.processChosen ? chooseProcess(draft, defaultProcess, profiles) : draft
  const material = next.inputs.materialId ? undefined : defaultMaterial(profiles.materials)
  if (material) {
    next = chooseMaterial(next, material, profiles)
  }
  const machine = next.inputs.machineProfileId ? undefined : profiles.machines[0]
  if (machine) {
    next = chooseMachine(next, machine)
  }
  const start =
    next.inputs.toolCrib.length === 0 && next.cribFrom !== 'chosen'
      ? startingLibrary(profiles.libraries, familyOf(profiles.materials, next.inputs.materialId))
      : undefined
  if (start) {
    next = { ...next, inputs: { ...next.inputs, toolCrib: cribOf(start) }, cribFrom: 'start' }
  }
  return next
}

/** What a part can't be quoted without, each as whether it is missing and what to say. */
const REQUIRED: ReadonlyArray<readonly [(inputs: PartInputs) => boolean, string]> = [
  [(inputs) => !inputs.materialId, 'Choose the material.'],
  [(inputs) => !inputs.machineProfileId, 'Choose the machine.'],
  [(inputs) => inputs.toolCrib.length === 0, 'Choose at least one tool library.'],
]

/**
 * What a change to a saved part's inputs takes away that it had — a material or machine cleared,
 * the crib emptied — as a sentence, or null. What was missing before stays allowed, so a part saved
 * without a material and a machine can have each chosen in turn.
 */
export const lostPartInput = (was: PartInputs, next: PartInputs): string | null =>
  REQUIRED.find(([missing]) => missing(next) && !missing(was))?.[1] ?? null

/** What is still to choose before a part can be quoted, as a sentence, or null when nothing is. */
export const missingPartInput = (inputs: PartInputs): string | null => {
  const required = REQUIRED.find(([missing]) => missing(inputs))
  if (required) {
    return required[1]
  }
  if (inputs.machiningStock) {
    const stock = parseStock(inputs.machiningStock)
    if (typeof stock === 'string') {
      return stock
    }
  }
  return null
}

/**
 * Why the upload dialog cannot upload yet, or null when it can: no file, or a file with something
 * still to choose — named, when there are several, so the shop knows which row to fix.
 */
export const uploadProblem = (
  rows: ReadonlyArray<{ file: { name: string }; inputs: PartInputs }>,
): string | null => {
  if (rows.length === 0) {
    return 'Choose a CAD file to upload.'
  }
  for (const row of rows) {
    const missing = missingPartInput(row.inputs)
    if (missing) {
      return rows.length > 1 ? `${row.file.name}: ${missing}` : missing
    }
  }
  return null
}

/** A library as a crib shows it: whether it suits the part's material, or is meant for another. */
export interface CribChoice {
  library: ImplicitToolLibrarySummary
  suits: boolean
}

/** An uploaded library's entry in a crib: the library, and the version of it the entry names. */
export interface ExplicitCribEntry {
  library: ExplicitToolLibrarySummary
  version: ExplicitToolLibraryVersionSummary
}

/** What a crib control shows, whichever layout draws it. */
export interface CribView {
  /**
   * The uploaded libraries in the crib, in priority order: ahead of every implicit one. A deleted
   * library's entry is among them (`library.deleted`): planned with until the crib is next changed,
   * so the notes count it, but not listed in the picker.
   */
  explicitAttached: Array<ExplicitCribEntry>
  /**
   * The crib as an edit sends it: only the entries of libraries the workspace has and has not
   * deleted — but every entry of a kind whose list did not load, which could not be looked up.
   * Every picker edit starts from it, since the server drops the rest from a crib changed anyway.
   */
  sent: ToolCrib
  /** Every uploaded library not deleted and in it at no version; none once `sent` is full. */
  explicitOffered: Array<ExplicitToolLibrarySummary>
  /** The implicit libraries in the crib, in priority order. */
  attached: Array<CribChoice>
  /**
   * Every implicit library not in it, those that suit the material first; none once `sent` is
   * full. One meant for another material is still offered — material is a guide, not a filter, and
   * a shop may know better.
   */
  offered: Array<CribChoice>
  /**
   * The families no library in the crib supplies, which the Engine still makes as part of the first
   * library at its own settings — as `planOptions` fills them in, a family off by default left off.
   * None in a crib with uploaded libraries, which falls back on the fallback library instead.
   */
  uncovered: Array<ToolFamily>
  /**
   * The workspace's fallback library, planned last behind a crib with uploaded libraries — for what
   * their tools cannot do — where the libraries it resolves leave room and it does not have it
   * already (`planOptions`, which sends a deleted library's version too); else null.
   */
  fallback: ImplicitToolLibrarySummary | null
  /** The system those are made in. */
  units: Units
}

/**
 * The names of a crib's libraries as its view shows them, in priority order: uploaded ones first, a
 * deleted one said so.
 */
export const cribNames = ({
  explicitAttached,
  attached,
}: Pick<CribView, 'explicitAttached' | 'attached'>): Array<string> => [
  ...explicitAttached.map(({ library }) =>
    library.deleted ? `${library.name} (deleted)` : library.name,
  ),
  ...attached.map(({ library }) => library.name),
]

/** The crib with the entry naming version `from` naming `to` instead, in its place. */
export const updateVersion = (crib: ToolCrib, from: string, to: string): ToolCrib =>
  crib.map((entry) =>
    entry.kind === 'explicit' && entry.id === from ? { ...entry, id: to } : entry,
  )

export const cribView = (
  libraries: ReadonlyArray<ImplicitToolLibrarySummary>,
  crib: ToolCrib,
  family: string | null,
  explicitLibraries: ReadonlyArray<ExplicitToolLibrarySummary>,
  /**
   * Whether each kind's list loaded: an entry of a kind whose list is loading or failed could not be
   * looked up, so it is never left out of `sent`.
   */
  loaded: { implicit: boolean; explicit: boolean } = { implicit: true, explicit: true },
): CribView => {
  const ids = implicitLibraryIds(crib)
  // An entry names a version: each read through the library it is of.
  const byVersion = new Map(
    explicitLibraries.flatMap((library) =>
      library.versions.map((version) => [version.id, { library, version }] as const),
    ),
  )
  const explicitAttached = explicitLibraryIds(crib).flatMap((id) => byVersion.get(id) ?? [])
  const byId = new Map(libraries.map((library) => [library.id, library]))
  // As the server keeps a changed crib (`keptEntries`), every entry taken as saved: one of a kind
  // whose list did not load is live, since it could not be looked up.
  const { kept: sent } = keptEntries(
    crib,
    (entry) =>
      entry.kind === 'implicit'
        ? !loaded.implicit || byId.has(entry.id)
        : !loaded.explicit || byVersion.get(entry.id)?.library.deleted === false,
    crib,
  )
  const full = sent.length >= MAX_CRIB_LIBRARIES
  const choice = (library: ImplicitToolLibrarySummary): CribChoice => ({
    library,
    suits: suitsMaterial(library.materialFamilies, family),
  })
  const attached = ids.flatMap((id) => {
    const library = byId.get(id)
    return library ? [choice(library)] : []
  })
  const covered = new Set(
    attached.flatMap(({ library }) => enabledFamilies(library.settings).map((f) => f.family)),
  )
  // The crib as `planOptions` plans it: the entries whose libraries resolve, a deleted one's too.
  const planned: ToolCrib = [
    ...explicitAttached.map(({ version }) => ({ kind: 'explicit' as const, id: version.id })),
    ...attached.map(({ library }) => ({ kind: 'implicit' as const, id: library.id })),
  ]
  const fallbackLibrary = libraries.find((library) => library.isFallback)
  return {
    explicitAttached,
    sent,
    explicitOffered: full
      ? []
      : explicitLibraries.filter(
          (library) =>
            !library.deleted && !explicitAttached.some((entry) => entry.library.id === library.id),
        ),
    attached,
    offered: full ? [] : offeredLibraries(libraries, ids, family).map(choice),
    uncovered: fillsDefaultFamilies(planned)
      ? TOOL_FAMILIES.filter((each) => !covered.has(each) && !DEFAULT_OFF_FAMILIES.includes(each))
      : [],
    fallback:
      fallbackLibrary && plansDefaultLast(planned, fallbackLibrary.id) ? fallbackLibrary : null,
    units: unitsOf(attached.map(({ library }) => library.settings)),
  }
}
