import {
  parseStock,
  startingLibrary,
  stockBodyIndexOf,
  type BodyStock,
  type StockOption,
  type ToolCrib,
} from '@toolpath/quoting/inputs'
import { sameJson } from '@toolpath/plan'
import type { PartInputsHeld } from '../../src/plan/plan-draft'
import { cribEntries, parseCrib } from '../lib/crib-input'
import { isRefusal, refuse, type Refusal } from '../lib/refusal'
import {
  dfmRuleSets,
  ensureFallbackImplicitToolLibrary,
  estimateProfiles,
  implicitToolLibraries,
  machineProfiles,
  materials,
  stockProfiles,
} from '../lib/profiles'
import { processes } from '../lib/processes'
import { isObject } from '../../src/common/is-record'
import { bodyId } from './http'

/**
 * The library an empty crib starts on for a part cut from `family`. The workspace's fallback
 * library is made first if it has none, so there is always one to start on.
 */
const startingLibraryId = async (workspaceId: string, family: string): Promise<string> => {
  const fallback = await ensureFallbackImplicitToolLibrary(workspaceId)
  return startingLibrary(await implicitToolLibraries.list(workspaceId), family)?.id ?? fallback
}

const MISSING_MATERIAL = refuse('missing_material', 'Choose the material.', 'material')
const MISSING_MACHINE = refuse('missing_machine', 'Choose the machine.', 'machine')
const UNKNOWN_STOCK = refuse(
  'unknown_stock',
  'Choose stock settings belonging to this shop.',
  'stock',
)

const UNKNOWN_PROCESS = refuse('unknown_process', 'That process no longer exists.')

const UNKNOWN_ESTIMATE_PROFILE = refuse(
  'unknown_estimate_profile',
  'That estimate profile no longer exists.',
)

const UNKNOWN_RULE_SET = refuse(
  'unknown_dfm_rule_set',
  'One of those rule sets no longer exists.',
  'dfmRules',
)
const INVALID_RULE_SETS = refuse(
  'invalid_dfm_rule_sets',
  'Choose rule sets from the list.',
  'dfmRules',
)
/**
 * More than any workspace has reason to check one part against: refused before anything is looked
 * up.
 */
const MAX_RULE_SETS = 100
const TOO_MANY_RULE_SETS = refuse(
  'too_many_dfm_rule_sets',
  `Choose at most ${MAX_RULE_SETS} rule sets.`,
  'dfmRules',
)

const FIXED_BOX_AT_UPLOAD = refuse(
  'fixed_box_at_upload',
  'Set a fixed box in Plan Part, once the part has a first folder.',
  'stock',
)

const record = (value: unknown): Record<string, unknown> =>
  isObject(value) && !Array.isArray(value) ? value : {}

/** The machine, where it is the workspace's own. */
const machineOf = async (workspaceId: string, value: unknown): Promise<string | null> => {
  const id = bodyId(value)
  return id && (await machineProfiles.find(workspaceId, id)) ? id : null
}

/**
 * The DFM rule sets a body names, each once and sorted, checked against the workspace: none is
 * every set. Where it sends none, the sets the part holds (`held`). A set the part holds stands
 * unchecked, as any unchanged input does, though it has since been deleted; any other must be one
 * of the workspace's.
 */
export const dfmRuleSetsOf = async (
  workspaceId: string,
  sent: unknown,
  held: ReadonlyArray<string>,
): Promise<Array<string> | Refusal> => {
  if (sent === undefined) {
    return [...held]
  }
  if (!Array.isArray(sent)) {
    return INVALID_RULE_SETS
  }
  if (sent.length > MAX_RULE_SETS) {
    return TOO_MANY_RULE_SETS
  }
  const ids = sent.flatMap((each) => bodyId(each)?.toLowerCase() ?? [])
  if (ids.length !== sent.length) {
    return INVALID_RULE_SETS
  }
  const unique = [...new Set(ids)].sort()
  const added = unique.filter((id) => !held.includes(id))
  return (await dfmRuleSets.findMany(workspaceId, added)).size === added.length
    ? unique
    : UNKNOWN_RULE_SET
}

/** What a part is quoted with, each checked against the workspace. */
export interface ValidInputs {
  materialId: string
  machineProfileId: string
  toolCrib: ToolCrib
  /** Sorted; none is every set. */
  dfmRuleSetIds: Array<string>
  stockProfileId?: string
  machiningStock?: StockOption
  /** What it is priced at in place of its quote's; absent follows the quote's. Not a planning input. */
  estimateProfileId?: string
  /**
   * The process its inputs were started from, the workspace's own: provenance only. Its values are
   * the request's, never read from the process.
   */
  processId?: string
}

/**
 * The three things a part is quoted with, from a body: a material, a machine and a tool crib. The
 * upload and the part-inputs routes both take them, so they are checked in one place.
 *
 * The material and machine are required and must be the workspace's own, as must the DFM rule sets
 * sent, none being every set, and the estimate profile sent, none following the quote's. The crib
 * is the workspace's own libraries of either kind, an explicit one by a version of it, each library
 * once (the first entry of it kept), at most `MAX_CRIB_LIBRARIES`, in the order given, explicit
 * ones first (`normalizeCrib`); an entry naming a library deleted or unknown is refused
 * (`parseCrib`). One sent empty is the library the material starts on (`startingLibrary`, the rule
 * the dialogs fill a crib by), so nobody has to describe their tooling before quoting. The process
 * it was started from, where it names one, must be the workspace's (`unknown_process`); it is kept
 * as provenance, and the inputs are the request's own.
 */
export const parsePartInputs = async (
  input: Record<string, unknown>,
  workspaceId: string,
): Promise<ValidInputs | Refusal> => {
  // Bounded before anything is looked up.
  const entries = cribEntries(input.toolCrib)
  if (isRefusal(entries)) {
    return entries
  }
  // What it is cut from: what the Engine plans for, what the stock costs, and what the crib starts on.
  const materialId = bodyId(input.materialId)
  const material = materialId ? await materials.find(workspaceId, materialId) : null
  if (!materialId || !material) {
    return MISSING_MATERIAL
  }
  // Nothing saved: every entry is new, so one naming a library deleted or unknown is refused. Each
  // library is kept at its first place, as an upload's crib always was.
  const chosen = await parseCrib(workspaceId, entries, {
    saved: [],
    unchanged: 'checked',
    repeats: 'first',
    empty: 'allow',
  })
  if (isRefusal(chosen)) {
    return chosen
  }
  const toolCrib: ToolCrib =
    chosen.length > 0
      ? chosen
      : [{ kind: 'implicit', id: await startingLibraryId(workspaceId, material.family) }]
  // And what it runs on.
  const machineProfileId = await machineOf(workspaceId, input.machineProfileId)
  if (!machineProfileId) {
    return MISSING_MACHINE
  }
  const stockProfileId = input.stockProfileId === undefined ? null : bodyId(input.stockProfileId)
  const fixed = input.stock === undefined ? null : parseStock(input.stock)
  // A fixed box is measured from the part's first folder, which an upload has none of yet.
  if (fixed !== null && typeof fixed !== 'string' && fixed.mode === 'fixedBox') {
    return FIXED_BOX_AT_UPLOAD
  }
  if (
    input.stock !== undefined &&
    (input.stockProfileId !== undefined ||
      typeof fixed === 'string' ||
      fixed?.mode !== 'fixedCylinder')
  ) {
    return refuse(
      'invalid_stock',
      typeof fixed === 'string'
        ? fixed
        : 'Choose either automatic stock settings or a fixed cylinder.',
      'stock',
    )
  }
  const stock = stockProfileId ? await stockProfiles.find(workspaceId, stockProfileId) : null
  if (input.stockProfileId !== undefined && !stock) {
    return UNKNOWN_STOCK
  }
  // None sent, as from a page from before the choice: every set.
  const dfmRuleSetIds = await dfmRuleSetsOf(workspaceId, input.dfmRuleSetIds, [])
  if (isRefusal(dfmRuleSetIds)) {
    return dfmRuleSetIds
  }
  const estimateProfileId = bodyId(input.estimateProfileId)
  if (
    input.estimateProfileId != null &&
    !(estimateProfileId && (await estimateProfiles.find(workspaceId, estimateProfileId)))
  ) {
    return UNKNOWN_ESTIMATE_PROFILE
  }
  const processId = bodyId(input.processId)
  if (input.processId != null && !(processId && (await processes.find(workspaceId, processId)))) {
    return UNKNOWN_PROCESS
  }
  return {
    materialId,
    machineProfileId,
    dfmRuleSetIds,
    toolCrib,
    ...(stock ? { stockProfileId: stock.id, machiningStock: stock.settings } : {}),
    ...(fixed !== null && typeof fixed !== 'string' ? { machiningStock: fixed } : {}),
    ...(estimateProfileId ? { estimateProfileId } : {}),
    ...(processId ? { processId } : {}),
  }
}

/**
 * A body of the part's file as its stock, as Apply sends it: `{ mode: 'body', bodyIndex }`, a body
 * index from 0, naming no profile; its shape is the server's to fill in (`resolveStockBody`), so one
 * sent is passed over. Its shape is null here until then.
 */
const parseBodyStock = (
  value: Record<string, unknown>,
  profileId: string | null,
): BodyStock | Refusal => {
  const { bodyIndex } = value
  return typeof bodyIndex === 'number' &&
    Number.isSafeInteger(bodyIndex) &&
    bodyIndex >= 0 &&
    profileId === null &&
    Object.keys(value).every((key) => ['mode', 'bodyIndex', 'shapeIndex'].includes(key))
    ? { mode: 'body', bodyIndex, shapeIndex: null }
    : refuse('invalid_stock_body', 'Say which body of the file the part is cut from.', 'stock')
}

/**
 * The part's inputs as held on the Plan page and sent with Apply, checked against the workspace.
 * Each is checked only where it differs from the part's as saved (`saved`): what is unchanged is
 * already the part's, and stands — a stock snapshot whose profile has since been deleted, say. The
 * material and machine are the workspace's own; the crib is as `parseCrib` keeps it; the stock
 * passes `parseStock`, an automatic policy naming the workspace's profile it was copied from and a
 * fixed one naming none — or is a body of the part's file (`parseBodyStock`), the same body as
 * saved standing as saved, another checked against the file before the hold (`resolveStockBody`).
 * The snapshot is taken as sent: the profile is not copied again. The DFM rule sets are the
 * workspace's, none being every set; not sent, they stand as saved. The process the inputs were
 * started from is the workspace's or none, one deleted or unknown held as none; not sent, it stands
 * as saved. Provenance only: it changes no plan.
 */
export const parseHeldInputs = async (
  value: unknown,
  workspaceId: string,
  saved: PartInputsHeld,
): Promise<PartInputsHeld | Refusal> => {
  const input = record(value)
  // Bounded before anything is looked up.
  const entries = cribEntries(input.toolCrib)
  if (isRefusal(entries)) {
    return entries
  }
  const id = (given: unknown) => (given === null ? null : bodyId(given))
  const materialId = id(input.materialId)
  if (
    materialId !== saved.materialId &&
    (!materialId || !(await materials.find(workspaceId, materialId)))
  ) {
    return MISSING_MATERIAL
  }
  const machineProfileId = id(input.machineProfileId)
  if (
    machineProfileId !== saved.machineProfileId &&
    !(await machineOf(workspaceId, machineProfileId))
  ) {
    return MISSING_MACHINE
  }
  // Unchanged, the crib stands as saved, unchecked: one naming a deleted library, or saved longer
  // than a crib may be now, still applies edits that leave it alone. Changed, an entry naming a
  // library deleted or unknown is dropped where the crib as saved has it, and refused where it is
  // new; what is left is refused where it is empty (it has nothing to plan with: upload refuses
  // that too), names a library twice — two versions of one included — or is too long.
  const toolCrib = await parseCrib(workspaceId, entries, {
    saved: saved.toolCrib,
    unchanged: 'stands',
    repeats: 'refuse',
    empty: 'refuse',
  })
  if (isRefusal(toolCrib)) {
    return toolCrib
  }
  const dfmRuleSetIds = await dfmRuleSetsOf(workspaceId, input.dfmRuleSetIds, saved.dfmRuleSetIds)
  if (isRefusal(dfmRuleSetIds)) {
    return dfmRuleSetIds
  }
  // Not sent, as from a page or kept edits from before it, the process stands as saved. Changed,
  // one of the workspace's is taken, and one deleted or unknown is held as none rather than
  // refused: it is provenance only, the inputs started from it are sent as they are, and kept edits
  // begun from a process deleted since would otherwise never apply.
  const sentProcess = input.processId === undefined ? saved.processId : id(input.processId)
  const processId =
    sentProcess === saved.processId ||
    !sentProcess ||
    (await processes.find(workspaceId, sentProcess))
      ? sentProcess
      : null
  const sent = record(input.stock)
  const profileId = id(sent.profileId)
  const held = { materialId, machineProfileId, toolCrib, dfmRuleSetIds, processId }
  // Unchanged, the snapshot stands as it was taken — though its profile is gone, or a stricter
  // check than it was taken under would refuse it now.
  if (sameJson(sent.policy ?? null, saved.stock.policy) && profileId === saved.stock.profileId) {
    return { ...held, stock: saved.stock }
  }
  const body = record(sent.policy)
  if (body.mode === 'body') {
    const stock = parseBodyStock(body, profileId)
    if (isRefusal(stock)) {
      return stock
    }
    const same = stock.bodyIndex === stockBodyIndexOf(saved.stock.policy)
    return { ...held, stock: same ? saved.stock : { policy: stock, profileId: null } }
  }
  const policy = sent.policy === null ? null : parseStock(sent.policy)
  if (typeof policy === 'string') {
    return refuse('invalid_stock', policy, 'stock')
  }
  const automatic = policy?.mode === 'automaticFlatBar' || policy?.mode === 'automaticRoundStock'
  if (!policy || (automatic ? !profileId : profileId !== null)) {
    return refuse(
      'invalid_stock',
      'Choose either automatic stock settings or fixed stock.',
      'stock',
    )
  }
  if (profileId && !(await stockProfiles.find(workspaceId, profileId))) {
    return UNKNOWN_STOCK
  }
  return { ...held, stock: { policy, profileId } }
}
