import { type Constraints, parseDraftPlan, parseThreads } from '@toolpath/plan'
import { isToolLibraryKind, normalizeCrib } from '@toolpath/quoting/inputs'
import { parseHoleSplits } from '../common/hole-splits'
import type { Intent, PartInputsHeld, PlanDraft } from './plan-draft'
import { storageOf } from '../common/storage'
import { isObject } from '../common/is-record'

/**
 * A part's plan edits not yet applied, kept in the browser so a reload does not lose them: the
 * draft as edited, and the version of the plan on the server it was edited from. They are only
 * ever restored onto that version — the plan changed elsewhere since, they are let go.
 */
export interface StoredPlanEdits {
  version: number
  /** Without `inputs` where those kept could not be read: restored, the inputs as saved stand. */
  intent: Omit<Constraints, 'threads'> & {
    inputs?: PartInputsHeld
    holeSplits?: unknown
    threads?: unknown
  }
}

const keyOf = (partId: string) => `toolpath.planEdits.${partId}`

/**
 * The shape edits are kept in: setups, each with its features and the direction each is cut from,
 * and whether Toolpath may add setups. Edits kept in any older shape (an older `format`, or none)
 * are let go when read, and the plan as saved stands.
 */
const FORMAT = 4

/**
 * `localStorage`, when it can be reached: access throws in Safari's private mode and wherever
 * storage is blocked by policy, so every use goes through here and a blocked browser only loses
 * the edits with the page.
 */
const storage = (): Storage | null => {
  try {
    return storageOf() ?? null
  } catch (_error) {
    return null
  }
}

const idOrNull = (value: unknown): boolean => value === null || typeof value === 'string'

/** Inputs in the shape the draft carries them. */
const isInputs = (value: unknown): value is PartInputsHeld =>
  isObject(value) &&
  idOrNull(value.materialId) &&
  Array.isArray(value.dfmRuleSetIds) &&
  value.dfmRuleSetIds.every((id) => typeof id === 'string') &&
  idOrNull(value.machineProfileId) &&
  idOrNull(value.processId) &&
  Array.isArray(value.toolCrib) &&
  value.toolCrib.every(
    (entry) => isObject(entry) && isToolLibraryKind(entry.kind) && typeof entry.id === 'string',
  ) &&
  isObject(value.stock) &&
  (value.stock.policy === null || isObject(value.stock.policy)) &&
  idOrNull(value.stock.profileId)

const isStored = (value: unknown): value is StoredPlanEdits & { format: typeof FORMAT } =>
  isObject(value) &&
  value.format === FORMAT &&
  typeof value.version === 'number' &&
  isObject(value.intent) &&
  Array.isArray(value.intent.done)

/**
 * The edits kept for the part, or null: none, or none that can be read. Edits kept in an older
 * shape (`FORMAT`) are let go.
 */
export const readPlanEdits = (partId: string): StoredPlanEdits | null => {
  try {
    const raw = storage()?.getItem(keyOf(partId))
    if (!raw) {
      return null
    }
    const parsed: unknown = JSON.parse(raw)
    // The plan is read as the server reads a draft (`parseDraftPlan`): edits it would refuse are
    // let go.
    const plan = isStored(parsed) ? parseDraftPlan(parsed.intent) : null
    if (!isStored(parsed) || !plan || 'invalid' in plan) {
      clearPlanEdits(partId)
      return null
    }
    // Inputs that can't be read are none: restored, the constraints go back on the inputs as saved.
    // A crib is kept as every crib is (`normalizeCrib`), whatever order it was kept in.
    const { format: _format, ...edits } = parsed
    const { inputs, ...constraints } = edits.intent
    return {
      ...edits,
      intent: isInputs(inputs)
        ? {
            ...constraints,
            ...plan,
            inputs: { ...inputs, toolCrib: normalizeCrib(inputs.toolCrib) },
          }
        : { ...constraints, ...plan },
    }
  } catch (_error) {
    return null
  }
}

/** Whether edits are kept for the part: held somewhere for an Apply, with no page open to say so. */
export const hasPlanEdits = (partId: string): boolean => readPlanEdits(partId) !== null

/** Keep the part's edits for a reload, in this shape (`FORMAT`). A full or blocked storage keeps nothing, quietly. */
export const writePlanEdits = (partId: string, edits: StoredPlanEdits): void => {
  try {
    storage()?.setItem(keyOf(partId), JSON.stringify({ format: FORMAT, ...edits }))
  } catch (_error) {
    // Nothing kept: the edits live on in the page.
  }
}

export const clearPlanEdits = (partId: string): void => {
  try {
    storage()?.removeItem(keyOf(partId))
  } catch (_error) {
    // Nothing to clear where nothing could be kept.
  }
}

/**
 * The edits kept for the part, to go back on the plan as `saved`: made on its version, they are
 * restored — kept with inputs that can't be read, on the inputs as saved; made on another — the
 * plan has been applied or changed since — they are let go.
 */
export const restorePlanEdits = (
  partId: string,
  saved: Pick<PlanDraft, 'version' | 'inputs' | 'holeSplits' | 'threads'>,
): Intent | null => {
  const stored = readPlanEdits(partId)
  if (!stored) {
    return null
  }
  if (stored.version !== saved.version) {
    clearPlanEdits(partId)
    return null
  }
  const { inputs, holeSplits, threads } = stored.intent
  return {
    ...stored.intent,
    threads: threads === undefined ? (saved.threads ?? []) : parseThreads(threads),
    holeSplits: holeSplits === undefined ? saved.holeSplits : parseHoleSplits(holeSplits),
    inputs: inputs ?? saved.inputs,
  }
}
