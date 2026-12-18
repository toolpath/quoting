import type { FC } from 'react'
import {
  dfmRuleSetApi,
  estimateProfileApi,
  machineProfileApi,
  materialApi,
  implicitToolLibraryApi,
  processApi,
  setProcessDefault,
  type DfmRuleSetInput,
  type DfmRuleSetSummary,
  type EstimateProfileInput,
  type EstimateProfileSummary,
  type MachineProfileInput,
  type MachineProfileSummary,
  type MaterialInput,
  type MaterialSummary,
  type ProcessInput,
  type ProcessSummary,
  type ProfileApi,
  type ImplicitToolLibraryInput,
  type ImplicitToolLibrarySummary,
  stockProfileApi,
} from '../api'
import { money } from '../common/currencies'
import { DEFAULT_MATERIAL_CLASS, materialClassInfo } from '../common/materials'
import { defaultLibrarySettings, suggestLibraryName } from '../common/implicit-tool-libraries'
import { DEFAULT_TILT_DEG, defaultStock, STOCK_LABELS } from '@toolpath/quoting/inputs'
import { densityUnit, type Units } from '@toolpath/quoting/units'
import type { StockProfileInput, StockProfileSummary } from '../plan/plan-draft'
import { priceUnit, toInput } from '../common/units'
import { copyProfileDeliveries, DEFAULT_PROFILE_DELIVERIES } from '../quotes/offer'
import { DfmRuleSetFields } from './dfm-rule-set-fields'
import { EstimateProfileFields } from './estimate-profile-fields'
import { MachineProfileFields, MILLING, processesOrTiltRefusal } from './machine-profile-fields'
import { MaterialFields } from './material-fields'
import { ImplicitToolLibraryFields } from './implicit-tool-library-fields'
import { ProcessFields } from './process-fields'
import { describeDfmRuleSet, describeProcess, describeToolSettings } from './profile-descriptions'
import { StockFields } from './stock-fields'

/** What every profile has, whatever its kind: an id, and the name a person picks it by. */
interface Named {
  id: string
  name: string
}

/**
 * One kind of profile, described once so the page, the lists and the dialogs can serve every kind
 * without knowing which: how it is fetched and saved, what a new one starts as, how a row sums it up,
 * and the fields that edit it.
 */
export interface ProfileKind<Summary extends Named, Input extends { name: string }> {
  /** Singular, lower case — "estimate profile" — for the sentences the UI builds around it. */
  noun: string
  api: ProfileApi<Summary, Input>
  /** What a new profile starts as, in the reader's units where units matter. */
  blank: (units: Units) => Input
  toInput: (profile: Summary) => Input
  /**
   * What a save sends of the dialog's fields (`edited`), given what it opened with (`opened`):
   * omitted, all of them. A field left out is kept as saved by the server.
   */
  sent?: (edited: Input, opened: Input) => Input
  /** What a duplicate starts as, where a copy can't keep everything: ids of its own, say. */
  copy?: (input: Input) => Input
  /** The line under a profile's name in a list — what distinguishes it at a glance — with money in the account's currency. */
  describe: (profile: Summary, currency: string) => string
  /** How big its edit dialog is; omitted, a card. A kind with many fields opens full size. */
  dialogSize?: 'md' | 'lg' | 'xl' | 'full'
  /**
   * Whether a profile may be deleted, given every one listed with it; omitted, every one may (the
   * server has the last word).
   */
  canDelete?: (profile: Summary, profiles: ReadonlyArray<Summary>) => boolean
  deleteMessage?: string
  /** A word beside a profile's name in its row — "Default" — or null for none. */
  badge?: (profile: Summary) => string | null
  /** Actions of its own in a row's More menu, above Duplicate, each saved, then the list read again. */
  menuItems?: (profile: Summary) => Array<{ label: string; run: () => Promise<unknown> }>
  /** A line above the list, from every profile in it — what the list as a whole lacks — or null. */
  hint?: (profiles: ReadonlyArray<Summary>) => string | null
  /**
   * What of a refused save the fields say themselves, by where it belongs: its words, or null for
   * the dialog to say. Omitted, the dialog says every refusal.
   */
  fieldRefusal?: (err: unknown) => string | null
  Fields: FC<{
    value: Input
    disabled?: boolean
    onChange: (next: Input) => void
    /** A refusal the fields say (`fieldRefusal`), or null. */
    refused?: string | null
  }>
}

export const ESTIMATE_KIND: ProfileKind<EstimateProfileSummary, EstimateProfileInput> = {
  noun: 'estimate profile',
  api: estimateProfileApi,
  blank: () => ({
    name: '',
    machiningRatePerHour: 150,
    feedOverride: 1,
    nre: 0,
    setupCost: 150,
    templateId: null,
    deliveries: DEFAULT_PROFILE_DELIVERIES,
    defaultLineItems: [],
  }),
  toInput: ({ id: _id, ...input }) => input,
  sent: (edited, opened) => {
    const { defaultLineItems, ...fields } = edited
    return JSON.stringify(defaultLineItems) === JSON.stringify(opened.defaultLineItems)
      ? fields
      : edited
  },
  copy: (input) => ({
    ...input,
    deliveries: copyProfileDeliveries(input.deliveries, () => crypto.randomUUID()),
    ...(input.defaultLineItems === undefined
      ? {}
      : {
          defaultLineItems: input.defaultLineItems.map((item) => ({
            ...item,
            id: crypto.randomUUID(),
          })),
        }),
  }),
  describe: (profile, currency) =>
    `${money(profile.machiningRatePerHour, currency)}/hr, ${money(profile.setupCost, currency)}/setup`,
  Fields: EstimateProfileFields,
}

export const IMPLICIT_TOOL_LIBRARY_KIND: ProfileKind<
  ImplicitToolLibrarySummary,
  ImplicitToolLibraryInput
> = {
  noun: 'implicit tool library',
  api: implicitToolLibraryApi,
  // Every family (corner rounders aside), sized in the reader's units: a working library to narrow
  // from, not a blank one that would plan nothing.
  // Named for what it holds until someone names it themselves.
  blank: (units) => {
    const settings = defaultLibrarySettings(units)
    return {
      name: suggestLibraryName(settings),
      settings,
      materialFamilies: [],
      materialSettings: {},
    }
  },
  toInput: ({ id: _id, isFallback: _fallback, ...input }) => input,
  describe: (library) =>
    [
      library.isFallback ? 'Fallback' : null,
      library.materialFamilies.length > 0
        ? library.materialFamilies
            .map((family) => materialClassInfo(family)?.label ?? family)
            .join(', ')
        : null,
      describeToolSettings(library.settings),
    ]
      .filter(Boolean)
      .join(' · '),
  // The fallback is planned behind every crib of uploaded libraries: edited, never removed.
  canDelete: (library) => !library.isFallback,
  // Nine family rows, each opening onto its sizes: more than a card holds.
  dialogSize: 'full',
  Fields: ImplicitToolLibraryFields,
}

export const MATERIAL_KIND: ProfileKind<MaterialSummary, MaterialInput> = {
  noun: 'material',
  api: materialApi,
  // Aluminium at its standard figures, entered in the reader's units — the commonest starting point.
  blank: (units) => {
    const family = materialClassInfo(DEFAULT_MATERIAL_CLASS)
    return {
      name: '',
      family: DEFAULT_MATERIAL_CLASS,
      pricePerKg: family?.price ?? 0,
      density: family?.density ?? 0,
      units,
    }
  },
  toInput: ({ id: _id, ...input }) => input,
  describe: (material, currency) =>
    `${materialClassInfo(material.family)?.label ?? material.family} — ${money(
      toInput('price', material.pricePerKg, material.units),
      currency,
    )}${priceUnit(material.units)}, ${toInput('density', material.density, material.units)} ${densityUnit(material.units)}`,
  Fields: MaterialFields,
}

export const MACHINE_KIND: ProfileKind<MachineProfileSummary, MachineProfileInput> = {
  noun: 'machine profile',
  api: machineProfileApi,
  blank: () => ({
    name: '',
    maxRpm: 10000,
    toolChangeSeconds: 0,
    processes: [...MILLING],
    maxTiltDeg: DEFAULT_TILT_DEG,
  }),
  toInput: ({ id: _id, ...input }) => input,
  describe: (machine) =>
    `${machine.maxRpm.toLocaleString()} RPM, ${machine.toolChangeSeconds} sec tool change`,
  fieldRefusal: processesOrTiltRefusal,
  Fields: MachineProfileFields,
}

export const DFM_RULE_SET_KIND: ProfileKind<DfmRuleSetSummary, DfmRuleSetInput> = {
  noun: 'rule set',
  api: dfmRuleSetApi,
  blank: () => ({ name: '', rules: [] }),
  toInput: ({ id: _id, ...input }) => input,
  describe: describeDfmRuleSet,
  // A line per rule, each several controls wide.
  dialogSize: 'full',
  Fields: DfmRuleSetFields,
}

export const STOCK_KIND: ProfileKind<StockProfileSummary, StockProfileInput> = {
  noun: 'stock setting',
  api: stockProfileApi,
  blank: (units) => ({ name: '', units, settings: defaultStock('automaticFlatBar', units) }),
  toInput: ({ id: _id, ...input }) => input,
  describe: (profile) => `${STOCK_LABELS[profile.settings.mode]} · ${profile.units}`,
  // The last one stays, as the server keeps it: a part's stock starts from one.
  canDelete: (_profile, profiles) => profiles.length > 1,
  deleteMessage:
    'Parts keep their saved machining stock and estimates. These settings cannot be selected for new parts. This cannot be undone.',
  Fields: StockFields,
  dialogSize: 'xl',
}

export const PROCESS_KIND: ProfileKind<ProcessSummary, ProcessInput> = {
  noun: 'process',
  api: processApi,
  blank: () => ({
    name: '',
    isDefault: false,
    materialId: null,
    machineProfileId: null,
    toolCrib: [],
    stockProfileId: null,
    dfmRuleSetIds: [],
  }),
  toInput: ({ id: _id, names: _names, ...input }) => input,
  // A copy is never the default as well: there is one at most.
  copy: (input) => ({ ...input, isDefault: false }),
  // Whether it is the default only where the box was changed: a dialog opened before another
  // process was made the default must not take it back, nor unmark this one.
  sent: ({ isDefault, ...edited }, opened) =>
    isDefault === opened.isDefault || isDefault === undefined ? edited : { ...edited, isDefault },
  describe: describeProcess,
  badge: (process) => (process.isDefault ? 'Default' : null),
  menuItems: (process) =>
    process.isDefault
      ? []
      : [{ label: 'Set as default', run: () => setProcessDefault(process.id, true) }],
  hint: (processes) =>
    processes.some((process) => process.isDefault)
      ? null
      : 'No default process: new uploads start with no process.',
  deleteMessage: 'Parts started with this process keep their settings. This cannot be undone.',
  // Holds a tool crib, which lists each library on a line of its own.
  dialogSize: 'lg',
  Fields: ProcessFields,
}
