import {
  MAX_PROFILE_LINE_ITEMS,
  parseProfileLineItems,
} from '../../src/estimate/profile-line-items'
import type { Context, Hono } from 'hono'
import { isKernelFamily, MATERIAL_CLASSES } from '../lib/materials'
import { isUnits } from '@toolpath/quoting/units'
import { DEFAULT_TILT_DEG, MAX_TILT_DEG, parseStock } from '@toolpath/quoting/inputs'
import { MACHINE_PROCESSES, type MachineProcess } from '@toolpath/plan'
import type { StockProfileInput } from '../../src/plan/plan-draft'
import { toStored } from '../../src/common/units'
import { parseDfmRules } from '../../src/common/dfm-rule-sets'
import { parseProfileDeliveries, PROFILE_LIMITS } from '../../src/quotes/offer'
import {
  dfmRuleSets,
  estimateProfiles,
  machineProfiles,
  materials,
  implicitToolLibraries,
  type DfmRuleSetInput,
  type EstimateProfileInput,
  type MachineProfileInput,
  type MaterialInput,
  type ProfileFailure,
  type ProfileKept,
  type ProfileRefused,
  type ImplicitToolLibraryInput,
  stockProfiles,
} from '../lib/profiles'
import { MAX_PROCESSES, type UsedByProcesses } from '../lib/process-usage'
import { findWorkspaceTemplate } from '../lib/templates'
import { parseImplicitToolLibrarySettings } from '../lib/implicit-tool-libraries'
import type { MaterialToolSettings } from '../../src/common/implicit-tool-libraries'
import { materialClassInfo } from '../../src/common/materials'
import { isObject } from '../../src/common/is-record'
import { body, bodyId, number, workspaceGuard, pathId, text } from './http'
import { FEED_OVERRIDE_MESSAGE, normalizeFeedOverride } from '../../src/estimate/feed-override'
import { isRefusal, refuse, type Refusal } from '../lib/refusal'

/**
 * A money field, floored at zero.
 *
 * Missing and unparseable both fall back to the default rather than to zero: a rate that arrives
 * as `"abc"` is a bug in the caller, and silently pricing an hour of machining at nothing is the
 * worst available way to report it.
 */
const money = (value: unknown, fallback: number): number => Math.max(0, number(value) ?? fallback)

/** A name left out, the profile called by its kind's `noun`. */
export const missingName = (noun = 'profile'): Refusal =>
  refuse('missing_name', `Give the ${noun} a name.`)

const MISSING_NAME = missingName()

const INVALID_DELIVERIES = refuse(
  'invalid_deliveries',
  `A profile has at most ${PROFILE_LIMITS.options} delivery options, ${PROFILE_LIMITS.onNewQuotes} of them on new quotes, each with its own name, 1 to 365 business days and a markup from −100% to 1000%.`,
)

const toEstimateInput = async (
  input: Record<string, unknown>,
  workspaceId: string,
): Promise<EstimateProfileInput | Refusal> => {
  const name = text(input.name)
  if (!name) {
    return MISSING_NAME
  }
  // One of the workspace's live templates, or none for its default.
  const templateId = bodyId(input.templateId)
  if (
    text(input.templateId) &&
    !(templateId && (await findWorkspaceTemplate(workspaceId, templateId)))
  ) {
    return refuse('unknown_template', 'That email template no longer exists.')
  }
  const feedOverride = normalizeFeedOverride(number(input.feedOverride))
  if (input.feedOverride !== undefined && feedOverride === null) {
    return refuse('invalid_feed_override', FEED_OVERRIDE_MESSAGE)
  }
  // Left out, a new profile takes the defaults and a saved one keeps its own.
  const deliveries =
    input.deliveries === undefined ? undefined : parseProfileDeliveries(input.deliveries)
  if (deliveries === null) {
    return INVALID_DELIVERIES
  }
  const defaultLineItems =
    input.defaultLineItems === undefined ? undefined : parseProfileLineItems(input.defaultLineItems)
  if (defaultLineItems === null) {
    return refuse(
      'invalid_default_line_items',
      `Enter a name, a valid amount and a scope for each default line item (up to ${MAX_PROFILE_LINE_ITEMS}).`,
    )
  }
  return {
    name,
    machiningRatePerHour: money(input.machiningRatePerHour, 150),
    ...(feedOverride === null ? {} : { feedOverride }),
    nre: money(input.nre, 0),
    setupCost: money(input.setupCost, 150),
    templateId,
    ...(deliveries ? { deliveries } : {}),
    ...(defaultLineItems ? { defaultLineItems } : {}),
  }
}

/** A figure that must be a finite number at least zero, at the precision it is stored at. */
const measure = (value: unknown, quantity: 'price' | 'density'): number | null => {
  const parsed = number(value)
  return parsed !== null && parsed >= 0 ? toStored(quantity, parsed) : null
}

const toMaterialInput = (input: Record<string, unknown>): MaterialInput | Refusal => {
  const name = text(input.name)
  if (!name) {
    return MISSING_NAME
  }
  // A family the kernel models, since the family is what names its feeds and speeds.
  const family = text(input.family)
  if (!isKernelFamily(family)) {
    return refuse('invalid_family', 'Choose the family this material machines as.')
  }
  const pricePerKg = measure(input.pricePerKg, 'price')
  const density = measure(input.density, 'density')
  if (pricePerKg === null || density === null) {
    return refuse('invalid_measure', 'Give the material a price and a density of zero or more.')
  }
  return {
    name,
    family,
    pricePerKg,
    density,
    // Inch unless mm is named, matching the column default.
    units: isUnits(input.units) ? input.units : 'in',
  }
}

/** What a new machine runs where it does not say: 3 axis and 3+2, as every machine did. */
const MILLING: ReadonlyArray<MachineProcess> = ['3axis', '3+2']

/**
 * The processes a machine runs, as sent: at least one of `MACHINE_PROCESSES`, each once, kept in
 * that order — or why not.
 */
const machineProcessesOf = (sent: unknown): Array<MachineProcess> | Refusal => {
  const listed: Array<unknown> = Array.isArray(sent) ? sent : []
  const known = MACHINE_PROCESSES.filter((process) => listed.includes(process))
  return known.length > 0 && known.length === listed.length
    ? known
    : refuse('invalid_processes', 'Choose at least one process the machine runs, each once.')
}

/**
 * A machine's processes and tilt, as sent, read together — or why not. Neither sent, a new machine
 * runs 3 axis and 3+2 tilting 90° and a saved one keeps its own (none). Else either left out is the
 * saved machine's, or a new one's default: with 3+2 among its processes it needs a tilt above 0 and
 * at most 180 (`invalid_tilt`), and without, its tilt is stored as none, whatever was sent.
 */
const machineSettingsOf = async (
  input: Record<string, unknown>,
  workspaceId: string,
  id: string | undefined,
): Promise<Pick<MachineProfileInput, 'processes' | 'maxTiltDeg'> | Refusal> => {
  if (input.processes === undefined && input.maxTiltDeg === undefined) {
    return id === undefined ? { processes: [...MILLING], maxTiltDeg: DEFAULT_TILT_DEG } : {}
  }
  const saved = id === undefined ? null : await machineProfiles.find(workspaceId, id)
  const processes =
    input.processes === undefined
      ? (saved?.processes ?? [...MILLING])
      : machineProcessesOf(input.processes)
  if (isRefusal(processes)) {
    return processes
  }
  if (!processes.includes('3+2')) {
    return { processes, maxTiltDeg: null }
  }
  const maxTiltDeg =
    input.maxTiltDeg === undefined
      ? saved
        ? saved.maxTiltDeg
        : input.processes === undefined
          ? DEFAULT_TILT_DEG
          : null
      : number(input.maxTiltDeg)
  return maxTiltDeg !== null && maxTiltDeg > 0 && maxTiltDeg <= MAX_TILT_DEG
    ? { processes, maxTiltDeg }
    : refuse(
        'invalid_tilt',
        `Give a machine that runs 3+2 how far it tilts: above 0° and at most ${MAX_TILT_DEG}°.`,
      )
}

const toMachineInput = async (
  input: Record<string, unknown>,
  workspaceId: string,
  id?: string,
): Promise<MachineProfileInput | Refusal> => {
  const name = text(input.name)
  if (!name) {
    return MISSING_NAME
  }
  const maxRpm = number(input.maxRpm)
  if (maxRpm === null || !Number.isInteger(maxRpm) || maxRpm <= 0) {
    return refuse('invalid_rpm', 'Give the machine a top spindle speed in whole RPM.')
  }
  const settings = await machineSettingsOf(input, workspaceId, id)
  if (isRefusal(settings)) {
    return settings
  }
  return {
    name,
    maxRpm,
    toolChangeSeconds: money(input.toolChangeSeconds, 0),
    ...settings,
  }
}

const toToolInput = (input: Record<string, unknown>): ImplicitToolLibraryInput | Refusal => {
  const name = text(input.name)
  if (!name) {
    return MISSING_NAME
  }
  const settings = parseImplicitToolLibrarySettings(input.settings)
  if (typeof settings === 'string') {
    return refuse('invalid_settings', settings)
  }
  // The families a material can be, each once; anything else is dropped. None is every material.
  const given = Array.isArray(input.materialFamilies) ? input.materialFamilies : []
  const materialFamilies = MATERIAL_CLASSES.filter(
    (family) => isKernelFamily(family) && given.includes(family),
  )
  // Each material's own tool list, for families a material can be and the library is for; one that
  // does not parse is refused, naming its material. A list for a material taken off the library is
  // dropped — kept, it would go on planning that material's parts out of sight.
  const raw = isObject(input.materialSettings) ? input.materialSettings : {}
  const materialSettings: MaterialToolSettings = {}
  for (const family of MATERIAL_CLASSES) {
    if (
      raw[family] === undefined ||
      !isKernelFamily(family) ||
      (materialFamilies.length > 0 && !materialFamilies.includes(family))
    ) {
      continue
    }
    const parsed = parseImplicitToolLibrarySettings(raw[family])
    if (typeof parsed === 'string') {
      return refuse('invalid_settings', `${materialClassInfo(family)?.label ?? family}: ${parsed}`)
    }
    materialSettings[family] = parsed
  }
  return { name, settings, materialFamilies, materialSettings }
}

const toDfmRuleSetInput = async (
  input: Record<string, unknown>,
  workspaceId: string,
): Promise<DfmRuleSetInput | Refusal> => {
  const name = text(input.name)
  if (!name) {
    return MISSING_NAME
  }
  const rules = parseDfmRules(input.rules)
  if (typeof rules === 'string') {
    return refuse('invalid_rules', rules)
  }
  // Each rule's materials, kept to the workspace's own: an id that is not one of them is dropped
  // rather than left pointing at another workspace's row. One query for the whole set.
  const ids = rules.flatMap((rule) =>
    rule.materialIds.flatMap((id) => {
      const valid = bodyId(id)
      return valid ? [valid] : []
    }),
  )
  const found = await materials.findMany(workspaceId, ids)
  for (const [index, rule] of rules.entries()) {
    const given = rule.materialIds
    rule.materialIds = given.filter((id) => found.has(id))
    // Never widened: a rule left with none of its materials would read as every material.
    if (given.length > 0 && rule.materialIds.length === 0) {
      return refuse(
        'unknown_material',
        `Rule ${index + 1}’s materials have all been deleted: choose materials for it, or All materials.`,
      )
    }
  }
  return { name, rules }
}

/** What a store answers in place of the profile: a failure, a refusal, or why it stays. */
export type StoreFailure = ProfileFailure | ProfileKept | UsedByProcesses | ProfileRefused

export const isFailure = (result: unknown): result is StoreFailure =>
  typeof result === 'string' ||
  (typeof result === 'object' &&
    result !== null &&
    ('kept' in result || 'usedByProcesses' in result || 'refused' in result))

/**
 * The processes a delete's body confirms taking with it, `{ deleteProcesses: [ids] }`: the ids the
 * person was shown, compared with those using it at the delete. Anything but a list confirms none.
 * A list longer than `MAX_PROCESSES` is refused rather than read: no workspace has that many
 * processes, so none could have been shown, and confirming none would only ask again.
 */
export const confirmedProcesses = ({
  deleteProcesses,
}: Record<string, unknown>): Array<string> | Refusal => {
  if (!Array.isArray(deleteProcesses)) {
    return []
  }
  if (deleteProcesses.length > MAX_PROCESSES) {
    return refuse(
      'invalid_confirmation',
      `A delete confirms at most ${MAX_PROCESSES} processes, as many as an organization has.`,
    )
  }
  return deleteProcesses.filter((id): id is string => typeof id === 'string')
}

/** The processes a delete would take with it, for the person deleting to confirm. */
export const usedByProcesses = (c: Context, { usedByProcesses: processes }: UsedByProcesses) =>
  c.json(
    {
      error: 'used_by_processes',
      message: `${processes.length === 1 ? 'A process uses' : `${processes.length} processes use`} it. Delete ${processes.length === 1 ? 'that process' : 'them'} too, or keep it.`,
      processes,
    },
    409,
  )

/** A store's failure as the response it is, the profile called by its kind's `noun`. */
export const failure = (c: Context, result: StoreFailure, noun = 'profile') => {
  if (typeof result === 'object') {
    return 'kept' in result
      ? c.json({ error: 'kept', message: result.kept }, 409)
      : 'usedByProcesses' in result
        ? usedByProcesses(c, result)
        : c.json({ error: result.refused, message: result.message }, 400)
  }
  switch (result) {
    case 'not_found':
      return c.json({ error: 'not_found', message: `No such ${noun}.` }, 404)
    case 'default_changed':
      return c.json(
        {
          error: 'default_changed',
          message: 'The default changed while this was saved. Try again.',
        },
        409,
      )
    case 'duplicate_name':
      return c.json(
        { error: 'duplicate_name', message: `A ${noun} with that name already exists.` },
        409,
      )
  }
}

/**
 * The four routes one kind of profile is edited through, every one scoped to the workspace that
 * asked — a profile id from another workspace finds nothing, the same as one that never existed. An
 * edit's input is read knowing the id it edits, for a kind that checks it against what the row
 * holds.
 */
export const registerProfileRoutes = <Input, Summary>(
  app: Hono,
  path: string,
  store: {
    list: (workspaceId: string) => Promise<Array<Summary>>
    create: (workspaceId: string, input: Input) => Promise<Summary | StoreFailure>
    update: (workspaceId: string, id: string, input: Input) => Promise<Summary | StoreFailure>
    remove: (
      workspaceId: string,
      id: string,
      deleteProcesses?: ReadonlyArray<string>,
    ) => Promise<true | StoreFailure>
  },
  toInput: (
    input: Record<string, unknown>,
    workspaceId: string,
    id?: string,
  ) => Input | Refusal | Promise<Input | Refusal>,
  /** What the kind is called in its failures. */
  noun = 'profile',
): void => {
  app.get(
    path,
    workspaceGuard(async ({ workspace }, c) =>
      c.json({ profiles: await store.list(workspace.id) }),
    ),
  )

  app.post(
    path,
    workspaceGuard(async ({ workspace }, c) => {
      const input = await toInput(await body(c), workspace.id)
      if (isRefusal(input)) {
        return c.json({ error: input.refused, message: input.message }, 400)
      }
      const result = await store.create(workspace.id, input)
      return isFailure(result) ? failure(c, result, noun) : c.json(result, 201)
    }),
  )

  app.patch(
    `${path}/:id`,
    workspaceGuard(async ({ workspace }, c) => {
      const id = pathId(c)
      const input = await toInput(await body(c), workspace.id, id)
      if (isRefusal(input)) {
        return c.json({ error: input.refused, message: input.message }, 400)
      }
      const result = await store.update(workspace.id, id, input)
      return isFailure(result) ? failure(c, result, noun) : c.json(result)
    }),
  )

  app.delete(
    `${path}/:id`,
    workspaceGuard(async ({ workspace }, c) => {
      const confirmed = confirmedProcesses(await body(c))
      if (isRefusal(confirmed)) {
        return c.json({ error: confirmed.refused, message: confirmed.message }, 400)
      }
      const result = await store.remove(workspace.id, pathId(c), confirmed)
      return result === true ? c.body(null, 204) : failure(c, result, noun)
    }),
  )
}

/**
 * A workspace's estimate and machine profiles, implicit tool libraries, materials, and DFM rule
 * sets.
 */
export const registerProfiles = (app: Hono): void => {
  registerProfileRoutes(app, '/api/estimate-profiles', estimateProfiles, toEstimateInput)
  // Named apart from the explicit libraries too (`implicitToolLibraries`).
  registerProfileRoutes(app, '/api/implicit-tool-libraries', implicitToolLibraries, toToolInput)
  registerProfileRoutes(app, '/api/materials', materials, toMaterialInput)
  registerProfileRoutes(app, '/api/machine-profiles', machineProfiles, toMachineInput)
  // A rule edit moves no price: a part is checked against the rules when it is next re-priced.
  registerProfileRoutes(app, '/api/dfm-rule-sets', dfmRuleSets, toDfmRuleSetInput)
  // A workspace never lacks stock to upload on: `fallbackStock` makes "Flat Bar" where it has none.
  registerProfileRoutes(
    app,
    '/api/stock-profiles',
    stockProfiles,
    (input): StockProfileInput | Refusal => {
      const name = text(input.name)
      if (!name) {
        return MISSING_NAME
      }
      const settings = parseStock(input.settings)
      if (typeof settings === 'string') {
        return refuse('invalid_stock', settings)
      }
      if (settings.mode !== 'automaticFlatBar' && settings.mode !== 'automaticRoundStock') {
        return refuse('invalid_stock', 'Stock settings size automatic Flat Bar or Round Stock.')
      }
      return { name, units: isUnits(input.units) ? input.units : 'in', settings }
    },
  )
}
