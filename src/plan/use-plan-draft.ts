import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { withUnsendRetry } from '../common/with-confirm-retry'
import type { PartStage } from '@toolpath/quoting'
import {
  ApiError,
  applyAssemblyPlans,
  type PartSummary,
  type ApplyBlocked,
  fetchPlanDraft,
  savePlanDraft,
} from '../api'
import {
  assignedSetupByTag,
  type DraftAction,
  type DraftFacts,
  type PlanRules,
  withFrames,
} from '@toolpath/plan'
import { NO_DEFAULTS } from './part-rules'
import { refusalText } from './plan-words'
import { readPartReport, reportKeyOf } from '../estimate/part-reports'
import { URGENT } from './read-queue'
import type { HoleSplit } from '../common/hole-splits'
import type { InputField, Intent, PartInputsHeld, PlanDraft } from './plan-draft'
import { stockBodyIndexOf } from '@toolpath/quoting/inputs'
import {
  type IntentEvent,
  intentOf,
  type IntentSession,
  quotingPlan,
  sameIntent,
} from './intent-session'
import {
  clearPlanEdits,
  hasPlanEdits,
  restorePlanEdits,
  writePlanEdits,
} from './plan-edits-storage'

/**
 * How an edit joins the history: edits made with the same `coalesce` key, one after another, are one
 * step — the stock editor's changes while it is open. Any other edit, undo or redo ends the run.
 */
export interface EditOptions {
  coalesce?: string
  /**
   * The edit brings back the plan just reviewed (Auto plan, as the page moves back from Review
   * Plan): a look (`Loaded.reviewed`), holding nothing up. Taken only with nothing held: edits held
   * stay as they are, and nothing comes.
   */
  reviewed?: boolean
  /**
   * The page makes the edit by itself, not the person (a pin on a feature whose geometry is invalid
   * taken out). Made to a look, it stays one, joined to the step that brought it.
   */
  automatic?: boolean
  /** The name of the machine a `setMachine` chooses: its refusal names it. */
  machine?: string
}

/** How long edits settle before they are kept for a reload: one write for a burst of them. */
const STORE_MS = 300

/** Said when the plan was applied elsewhere since these edits were made: they stay, to be looked at. */
export const CHANGED_ELSEWHERE = 'Changed elsewhere: check your kept edits and apply again.'

export type DraftState =
  | { state: 'loading' }
  | { state: 'error'; message: string }
  | {
      state: 'ready'
      /** The plan as edited here: the draft's setups and done faces, with the server's stamps. */
      draft: PlanDraft
      /** The plan as applied — on the server — which the edits are measured from and put back to. */
      saved: Intent
    }

/**
 * The plan as the server has it, with its stamps, and the page's edits to it (`IntentSession`): the
 * plan as edited here, and the steps Undo and Redo walk.
 */
interface Loaded {
  saved: PlanDraft
  session: IntentSession
  /**
   * The plan brought back from Review Plan (`EditOptions.reviewed`), as its step made it from the
   * plan as saved, nothing held; else null. While the draft is still it, it is a look, not an edit
   * (`toApply`). Undo, Redo, a reload and a change the page makes by itself keep it; Discard and an
   * input's change let it go as if it had never come (`withoutLook`); any other edit, and Apply,
   * make it the person's.
   */
  reviewed: Intent | null
}

/** No edits made yet: the same list each time. */
const NO_HISTORY: IntentSession['past'] = []

/** Said of an Apply asked for while the part it is edited on is still being read. */
export const STILL_READING = 'The part is still being read: apply again in a moment.'

/**
 * Why a part's held edits, or some of them, stay held through an Apply: its plan edits wait for a
 * model it has none of (`model`), or the part can't be changed now (`locked`).
 */
export type HeldBack = 'model' | 'locked'

/** What an Apply's result says of a part's edits held back (`HeldBack`), named `name`. */
export const heldBackWords = (name: string, why: HeldBack): string =>
  why === 'model'
    ? `${name}’s plan edits wait for its model.`
    : `${name} can’t be changed now: its changes wait.`

/** One Apply at a time among those sharing it: an assembly's parts. */
export interface ApplyLock {
  /** Take it for an Apply: false where another holds it. */
  claim: () => boolean
  release: () => void
}

/** A lock of one draft's own. */
const ownLock = (): ApplyLock => {
  let held = false
  return {
    claim: () => !held && (held = true),
    release: () => {
      held = false
    },
  }
}

/** The rest of what a part's draft goes by (`usePlanDraft`). */
export interface DraftOptions {
  /** The part's name, as an Apply's result says what it held back. Default: "This part". */
  name?: string
  /**
   * The part has no model, for good — its analysis failed, or Toolpath no longer has it — so its
   * rules never come: the plan as saved is taken and put back without them, and only its inputs
   * are applied, its plan edits held.
   */
  modelless?: boolean
  /** Shared by an assembly's parts: one Apply at a time among them. Default: the draft's own. */
  lock?: ApplyLock
  /** What its report is of (`reportKeyOf`), its kernel read off it. Default: a part analysed once. */
  reportKey?: string
}

/** No part read yet: no tag names any face, and no kernel is known. */
const NO_PART: PlanRules = { kernel: null, regionsOf: () => [], defaults: NO_DEFAULTS }

/** Whether the draft is the plan brought back from Review Plan, untouched (`reviewed`): a look. */
const looking = (at: Loaded): boolean =>
  at.reviewed !== null &&
  quotingPlan.hasEdits(at.session) &&
  (at.session.draft === at.reviewed || sameIntent(at.session.draft, at.reviewed))

/**
 * Whether there are edits held for an Apply: the draft differs from the plan as applied, and is not
 * a look (`looking`), which holds nothing up.
 */
const held = (at: Loaded): boolean => quotingPlan.hasEdits(at.session) && !looking(at)

/**
 * `at`, a look (`looking`), let go as if it had never come: the draft back as saved, and the step
 * that brought it taken out of the history — the last of `past`, as any step made after it ends
 * the look — so no Undo or Redo reaches it again.
 */
const withoutLook = (at: Loaded): Loaded => ({
  ...at,
  session: {
    ...at.session,
    draft: at.session.saved,
    past: at.session.past.slice(0, -1),
    future: [],
    coalescing: null,
    refused: null,
    facts: null,
  },
  reviewed: null,
})

/**
 * What an event does to a look: `brings` it (`EditOptions.reviewed`), `keeps` it, joining the step
 * that brought it (`EditOptions.automatic`), or `drops` it first (an input's change); else, Undo
 * and Redo keep it, and any other change of the draft makes it the person's.
 */
type LookRule = 'brings' | 'keeps' | 'drops' | null

/** The plan's own constraints — its setups, ignored faces and hole splits — leaving the part's inputs out. */
const constraintsOf = ({ setups, mayAddSetups, done, doneKernel, threads, holeSplits }: Intent) =>
  JSON.stringify({
    setups: setups.map(withFrames),
    mayAddSetups,
    done,
    doneKernel,
    threads: threads ?? [],
    holeSplits,
  })

/** Whether `a` and `b` are the same plan, whatever inputs either holds: a step of inputs alone. */
const samePlan = (a: Intent, b: Intent): boolean => a === b || constraintsOf(a) === constraintsOf(b)

/** The plan as saved at `at`, with the inputs as edited: what a part with no model can send. */
const inputsOnly = (at: Loaded): Intent => ({
  ...intentOf(at.saved),
  inputs: at.session.draft.inputs,
})

/**
 * What a session is moved on by while the part is still being read, or has no model: only for
 * what reads nothing of it — inputs edited, a step of inputs undone or redone, an Apply taken up.
 * A plan action, the one event that reads the part, never goes by these.
 */
const READS_NOTHING: PlanRules = NO_PART

/**
 * What an action came to: why it was refused, in words, or the plan before and after it, and what
 * it did. Which folder to open after it is the page's to say: it chose the ids it sent.
 */
export type EditPlanResult =
  | { refused: string }
  | { before: Intent; after: Intent; facts: DraftFacts }

/** Facts of an action that said none: what a session holds only after a refusal. */
const NO_FACTS: DraftFacts = {
  replaced: [],
  unmarked: [],
  unassigned: [],
  added: false,
}

/** The input an Apply was refused for, where the server named one. */
const fieldOf = (err: unknown): InputField | null => {
  const field = err instanceof ApiError ? err.body?.field : null
  return field === 'material' ||
    field === 'machine' ||
    field === 'toolCrib' ||
    field === 'stock' ||
    field === 'dfmRules'
    ? field
    : null
}

/** A refusal because the plan was applied from elsewhere since: another tab, a reload. */
const isStale = (err: unknown): boolean =>
  err instanceof ApiError && err.status === 409 && err.body?.error === 'stale_plan'

const messageOf = (err: unknown, fallback: string): string =>
  err instanceof Error ? err.message : fallback

/**
 * How an Apply went: the plan applied — the part moved on to Review Plan with it; left as it was,
 * with nothing to say — said no to unsending, or nothing to send; or refused, with why.
 */
export type ApplyResult =
  | {
      kind: 'applied'
      /** The stage the part's assembly is in after: it stays where a part counted 0 applies. */
      stage: PartStage
      /** The part whose state kept the assembly in Plan Part, the edits applied all the same. */
      blocked?: ApplyBlocked
      /** What the Apply held back, part by part (`heldBackWords`), the rest applied. */
      notes?: ReadonlyArray<string>
    }
  | { kind: 'declined' }
  /** Refused, with why; in an assembly's Apply, the part it is about where the server named one. */
  | { kind: 'refused'; reason: string; partId?: string }

/** The server's `blocked`, where it sent one. */
const blockedOf = (from: { blocked?: ApplyBlocked }): { blocked?: ApplyBlocked } =>
  from.blocked ? { blocked: from.blocked } : {}

/** What the one save of an Apply came to, before whoever holds the edits takes it up. */
type Sent =
  | { kind: 'applied'; saved: PlanDraft & { stage: PartStage; blocked?: ApplyBlocked } }
  | { kind: 'declined' }
  /** The plan moved on under the edits: as it is now, for the edits to be made on. */
  | { kind: 'stale'; now: PlanDraft }
  | { kind: 'refused'; reason: string; field: InputField | null }

/**
 * The one save every Apply makes — the Plan page's button, or a part moved on to Review Plan with
 * edits held: `intent` as the plan, against `from`, the plan as saved it was edited on, naming the
 * kernel whose tags its pins are (`kernel`, asked only for pins made before any was recorded). A
 * sent quote is asked about first (`ask`, D32) unless `unsend` says yes already. Refused as stale,
 * the plan is read again, for the edits to be kept on it.
 */
const sendPlan = async (
  partId: string,
  from: PlanDraft,
  intent: Intent,
  {
    kernel,
    unsend,
    ask,
  }: {
    kernel: () => string | null | Promise<string | null>
    unsend: boolean
    ask: () => Promise<boolean>
  },
): Promise<Sent> => {
  try {
    const draft = {
      ...intent,
      version: from.version,
      kernelVersion:
        from.kernelVersion ?? (assignedSetupByTag(intent.setups).size > 0 ? await kernel() : null),
    }
    const saved = await withUnsendRetry(
      (asked) => savePlanDraft(partId, draft, { unsend: unsend || asked }),
      ask,
    )
    return saved ? { kind: 'applied', saved } : { kind: 'declined' }
  } catch (err) {
    if (!isStale(err)) {
      return {
        kind: 'refused',
        reason: messageOf(err, 'Could not apply the plan.'),
        field: fieldOf(err),
      }
    }
    // Where the plan as it is now can't be read, that is what is said instead.
    return fetchPlanDraft(partId).then(
      (now): Sent => ({ kind: 'stale', now }),
      (readErr: unknown): Sent => ({
        kind: 'refused',
        reason: messageOf(readErr, 'Could not read the plan.'),
        field: null,
      }),
    )
  }
}

/** A part as its report is read: its id, and what the report is of (`reportKeyOf`). */
export type ReportOf = Pick<PartSummary, 'id' | 'analysisJobId' | 'directionsVersion'>

/**
 * The kernel part `partId`'s report at `key` was read with — the one the Plan page's pins were
 * made on — or null where it can't be read. Read off the report as it comes, not through the
 * viewer's reading of it, which brings the 3D viewer with it: through the reads the page shares
 * (`readPartReport`), joining one already out, before the others waiting, as an Apply waits on it.
 */
const reportKernel = (partId: string, key: string): Promise<string | null> =>
  readPartReport(partId, key, { urgent: URGENT }).then(
    (report) => {
      const kernel =
        typeof report === 'object' && report !== null && 'kernelVersion' in report
          ? report.kernelVersion
          : undefined
      return typeof kernel === 'string' ? kernel : null
    },
    () => null,
  )

/**
 * Apply the edits kept in the browser for a part whose Plan page is not open — restored onto the
 * plan as saved just as the page restores them on opening (`restorePlanEdits`), and sent as its
 * Apply sends them. Null where none are held: none kept, kept on a plan applied since, or the plan
 * as saved again. Applied, they are let go; refused as stale, they are kept on the plan as it is
 * now, as the page keeps them, for the page to show.
 */
export const applyKeptEdits = async (
  part: ReportOf,
  /** Asked before applying unsends a sent quote — the Plan page's own question. */
  ask: () => Promise<boolean>,
): Promise<ApplyResult | null> => {
  const partId = part.id
  if (!hasPlanEdits(partId)) {
    return null
  }
  const saved = await fetchPlanDraft(partId)
  const session = quotingPlan.start(saved, restorePlanEdits(partId, saved))
  if (!quotingPlan.hasEdits(session)) {
    clearPlanEdits(partId)
    return null
  }
  const sent = await sendPlan(partId, saved, session.draft, {
    kernel: () => reportKernel(partId, reportKeyOf(part)),
    unsend: false,
    ask,
  })
  switch (sent.kind) {
    case 'applied':
      clearPlanEdits(partId)
      return { kind: 'applied', stage: sent.saved.stage, ...blockedOf(sent.saved) }
    case 'declined':
      return sent
    case 'stale':
      keepOn(partId, saved, session.draft, sent.now)
      return { kind: 'refused', reason: CHANGED_ELSEWHERE }
    case 'refused':
      return { kind: 'refused', reason: sent.reason }
  }
}

/** Keep a part's edits, made on `from`, on the plan as it is `now`: changed elsewhere since. */
const keepOn = (partId: string, from: PlanDraft, intent: Intent, now: PlanDraft) =>
  writePlanEdits(partId, {
    version: now.version,
    intent: quotingPlan.update(quotingPlan.start(from, intent), quotingPlan.reloaded(now), NO_PART)
      .draft,
  })

/**
 * One part's held edits as an assembly's Apply sends them: made on `from`, its plan as saved, and
 * how whoever holds them — the browser's store, or the part's live draft — takes up what came of it.
 */
export interface HeldPlan {
  partId: string
  from: PlanDraft
  intent: Intent
  /** The kernel its pins were made on: asked only for pins made before any was recorded. */
  kernel: () => string | null | Promise<string | null>
  /** Applied: the plan as saved now, where the server sent it back. */
  applied: (saved: PlanDraft | undefined) => void
  /** Refused as stale for this part: its edits kept on the plan as it is now. */
  stale: () => Promise<void> | void
  /** What of its edits this Apply holds back, in words (`heldBackWords`): said in its result. */
  note?: string
  /** Whether it has anything to send: false where all it holds is held back. Default: true. */
  sends?: boolean
}

/** Why what a part holds can't go in an Apply, naming the part: the refusal marks it. */
export class HeldRefusal extends Error {
  readonly partId: string

  constructor(message: string, partId: string, options?: ErrorOptions) {
    super(message, options)
    this.partId = partId
    this.name = 'HeldRefusal'
  }
}

/** An edit's `coalesce` run, as a session event carries it: left out where there is none. */
const coalesceOf = ({ coalesce }: EditOptions): { coalesce?: string } =>
  coalesce === undefined ? {} : { coalesce }

/** A refusal of gathering what parts hold: why, and the part it names where it names one. */
const gatherRefused = (err: unknown): ApplyResult => ({
  kind: 'refused',
  reason: messageOf(err, 'Could not read the plans.'),
  ...(err instanceof HeldRefusal ? { partId: err.partId } : {}),
})

/** The plans with something to send, and what the others hold back, in words. */
const sortHeld = (plans: ReadonlyArray<HeldPlan>) => ({
  sending: plans.filter((plan) => plan.sends !== false),
  notes: plans.flatMap((plan) => (plan.note ? [plan.note] : [])),
})

/**
 * `result` saying what was held back (`notes`): applied, with them; nothing sent at all, refused
 * with them as why. Anything else as it was.
 */
const withNotes = (
  result: ApplyResult | null,
  notes: ReadonlyArray<string>,
): ApplyResult | null => {
  if (notes.length === 0) {
    return result
  }
  if (result === null) {
    return { kind: 'refused', reason: notes.join(' ') }
  }
  return result.kind === 'applied' ? { ...result, notes } : result
}

/** A part whose Plan page is not open, as an assembly's Apply gathers what it holds. */
export type HeldPart = ReportOf

/**
 * What each of `parts` whose page is not open holds: the edits kept in the browser — a stock body
 * among them — restored onto its plan as saved as its page would restore them
 * (`restorePlanEdits`). A part holding none — no edits kept, kept on a plan applied since, or the
 * plan as saved again — is left out.
 */
const keptPlans = async (parts: ReadonlyArray<HeldPart>): Promise<Array<HeldPlan>> => {
  const plans = await Promise.all(
    parts
      .filter((part) => hasPlanEdits(part.id))
      .map(async (part): Promise<HeldPlan | null> => {
        const partId = part.id
        const from = await fetchPlanDraft(partId)
        const session = quotingPlan.start(from, restorePlanEdits(partId, from))
        const edited = quotingPlan.hasEdits(session)
        if (!edited) {
          clearPlanEdits(partId)
        }
        return edited
          ? {
              partId,
              from,
              intent: session.draft,
              kernel: () => reportKernel(partId, reportKeyOf(part)),
              applied: () => clearPlanEdits(partId),
              stale: () =>
                fetchPlanDraft(partId).then(
                  (now) => keepOn(partId, from, session.draft, now),
                  () => undefined,
                ),
            }
          : null
      }),
  )
  return plans.filter((plan) => plan !== null)
}

/** What an assembly's one Apply came to, before whoever holds the open part's edits takes it up. */
type AssemblySent =
  | {
      kind: 'applied'
      stage: PartStage
      /** Each part's plan as saved, by part id. */
      saved: ReadonlyMap<string, PlanDraft>
      blocked?: ApplyBlocked
    }
  | { kind: 'declined' }
  | {
      kind: 'refused'
      reason: string
      partId: string | null
      field: InputField | null
      stale: boolean
    }

/**
 * The one write of an assembly's Apply (`applyAssemblyPlans`): every part's held edits, all or
 * nothing, the unsend question asked once for them all. Applied, each part's holder takes up its
 * plan as saved (`applied`); refused as stale for a part, its holder keeps the edits on its plan as
 * it is now (`stale`).
 */
const sendAssembly = async (
  assemblyId: string,
  plans: ReadonlyArray<HeldPlan>,
  { unsend, ask }: { unsend: boolean; ask: () => Promise<boolean> },
): Promise<AssemblySent> => {
  try {
    const parts = await Promise.all(
      plans.map(async ({ partId, from, intent, kernel }) => ({
        partId,
        ...intent,
        version: from.version,
        kernelVersion:
          from.kernelVersion ??
          (assignedSetupByTag(intent.setups).size > 0 ? await kernel() : null),
      })),
    )
    const applied = await withUnsendRetry(
      (asked) => applyAssemblyPlans(assemblyId, parts, { unsend: unsend || asked }),
      ask,
    )
    if (!applied) {
      return { kind: 'declined' }
    }
    const saved = new Map(applied.parts.map(({ partId, ...plan }) => [partId, plan]))
    plans.forEach((plan) => plan.applied(saved.get(plan.partId)))
    return { kind: 'applied', stage: applied.stage, saved, ...blockedOf(applied) }
  } catch (err) {
    const named = err instanceof ApiError ? err.body?.partId : null
    const partId = typeof named === 'string' ? named : null
    const stale = isStale(err)
    const refusedFor = plans.find((plan) => plan.partId === partId)
    if (stale && refusedFor) {
      await refusedFor.stale()
    }
    return {
      kind: 'refused',
      reason: messageOf(err, 'Could not apply the plans.'),
      partId,
      field: fieldOf(err),
      stale,
    }
  }
}

/** What an assembly's Apply came to, as an Apply says it. */
const assemblyResult = (sent: AssemblySent): ApplyResult => {
  switch (sent.kind) {
    case 'applied':
      return { kind: 'applied', stage: sent.stage, ...blockedOf(sent) }
    case 'declined':
      return sent
    case 'refused':
      return {
        kind: 'refused',
        reason: sent.reason,
        ...(sent.partId ? { partId: sent.partId } : {}),
      }
  }
}

/**
 * Apply what an assembly's parts hold, none of whose Plan pages is open — the edits kept in the
 * browser, and stock bodies not yet applied (`keptPlans`) — in the assembly's one Apply
 * (`applyAssemblyPlans`): as each part's page would restore and send them, the unsend question
 * asked once. Null where no part holds any. Applied, they are let go; refused, they are kept, and
 * the refusal names its part (`partId`).
 */
export const applyKeptAssembly = async (
  assemblyId: string,
  parts: ReadonlyArray<HeldPart>,
  ask: () => Promise<boolean>,
): Promise<ApplyResult | null> => {
  let plans: Array<HeldPlan>
  try {
    plans = await keptPlans(parts)
  } catch (err) {
    return { kind: 'refused', reason: messageOf(err, 'Could not read the plans.') }
  }
  return applyHeldPlans(assemblyId, () => plans, ask)
}

/**
 * Apply what `held` gathers — each what a part's live draft holds (`heldPlan`) — in the assembly's
 * one Apply, the unsend question asked once: each draft takes up its plan as saved, or, changed
 * elsewhere, keeps its edits on the plan as it is now. Null where there are none. Where `held`
 * can't gather them — a part still being read — it is refused, with why.
 */
export const applyHeldPlans = async (
  assemblyId: string,
  held: () => ReadonlyArray<HeldPlan>,
  ask: () => Promise<boolean>,
): Promise<ApplyResult | null> => {
  let plans: ReadonlyArray<HeldPlan>
  try {
    plans = held()
  } catch (err) {
    return gatherRefused(err)
  }
  const { sending, notes } = sortHeld(plans)
  return withNotes(
    sending.length > 0
      ? assemblyResult(await sendAssembly(assemblyId, sending, { unsend: false, ask }))
      : null,
    notes,
  )
}

/** A split assembly, as one of its parts' Plan page applies it. */
export interface PlanAssembly {
  id: string
  /** Its other parts, whose edits kept in the browser, and stock bodies, go with this part's. */
  others: ReadonlyArray<HeldPart>
  /**
   * Its other parts' live drafts (`PlanShell`'s hosts), where they are open: what each holds is
   * taken from it rather than from the browser, and it takes up what the Apply came to.
   */
  live?: () => Array<HeldPlan>
}

/**
 * A part's plan as edited here: read, changed, undone and redone, and applied when asked.
 *
 * Every edit is a plan action (`editPlan`) or new inputs (material, machine, tool crib, stock, DFM rule
 * sets), one step of the page's session (`IntentSession`) and held in the page — never saved as it is
 * made. `apply` sends the whole draft in one save, against the version of the plan
 * it was edited from, so a save from an older copy — another tab — is refused rather than written
 * over a newer plan; refused so, the plan is read again and the edits kept, to be applied again.
 * Refused for an input, the edits are kept too, and `refusedField` names the input.
 * `discard` puts the plan back as applied, one step undo takes back. Edits not yet applied are
 * kept in the browser (`plan-edits-storage.ts`) and restored on a reload, onto the version they
 * were made on. `reload` reads the plan again — after Toolpath has made a new one — keeping the
 * edits held here. Locked (`readOnly`), nothing is edited or applied; what is held stays held.
 * On a closed revision (`closed`) the kept edits are left where they are, neither restored nor
 * written: there is no Apply for them to wait for.
 */
export const usePlanDraft = (
  partId: string,
  readOnly: boolean,
  /** Asked before applying unsends a sent quote (D32); false leaves the edits held. */
  askUnsend?: () => Promise<boolean>,
  /**
   * What pins and ignored faces read of the part: each tag's faces, and the kernel Toolpath last
   * planned with — stamped on an apply that pins features before any kernel was recorded. Null
   * while the part is still being read: nothing is edited, undone or applied, and a plan read again
   * is taken once they are in (`STILL_READING`). Left out, a part with none read (`NO_PART`).
   */
  rules: PlanRules | null = NO_PART,
  /** Read-only for good — the revision is closed — rather than while Toolpath works on the part. */
  closed = false,
  /**
   * The part's assembly where it is split: Apply sends this part's edits and those kept for its
   * other parts in the assembly's one Apply (`applyAssemblyPlans`). Null for a part alone ×1, whose
   * Apply is its own.
   */
  assembly: PlanAssembly | null = null,
  {
    name = 'This part',
    modelless = false,
    lock,
    reportKey = reportKeyOf({ analysisJobId: null, directionsVersion: 0 }),
  }: DraftOptions = {},
) => {
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [applying, setApplying] = useState(false)
  /** An apply on its way, here or — where it is shared — in another part: none is sent meanwhile. */
  const [own] = useState(ownLock)
  const lockNow = useRef(lock ?? own)
  const [saveError, setSaveError] = useState<string | null>(null)
  /** The input the last refusal was about, for the page to open: null for none. */
  const [refusedField, setRefusedField] = useState<InputField | null>(null)
  /**
   * The plan as the last edit left it, before React has drawn it: an edit made after awaiting a
   * question, or two in a row, builds on the latest rather than on the render it started from.
   */
  const latest = useRef<Loaded | null>(null)
  const set = useCallback((next: Loaded | null) => {
    latest.current = next
    setLoaded(next)
  }, [])
  const ask = useRef(askUnsend)
  const partRules = useRef(rules)
  /** Whether the plan can be changed now — read by edits made after a question was answered. */
  const readOnlyNow = useRef(readOnly)
  /** Said yes to unsending: the quote is not sent any more, so nothing more is asked. */
  const unsend = useRef(false)
  const closedNow = useRef(closed)
  const assemblyNow = useRef(assembly)
  const modellessNow = useRef(modelless)
  const nameNow = useRef(name)
  const reportKeyNow = useRef(reportKey)
  // What the edits and reads made after this render read as now: kept once it is drawn.
  useLayoutEffect(() => {
    lockNow.current = lock ?? own
    ask.current = askUnsend
    partRules.current = rules
    readOnlyNow.current = readOnly
    closedNow.current = closed
    assemblyNow.current = assembly
    modellessNow.current = modelless
    nameNow.current = name
    reportKeyNow.current = reportKey
  })

  // Another part: what was read of the last one, and what went wrong with it, goes at once.
  const [readFor, setReadFor] = useState(partId)
  if (readFor !== partId) {
    setReadFor(partId)
    setLoaded(null)
    setLoadError(null)
    setSaveError(null)
    setRefusedField(null)
  }
  useEffect(() => {
    let cancelled = false
    latest.current = null
    fetchPlanDraft(partId)
      .then((saved) => {
        if (cancelled) {
          return
        }
        // Edits a reload interrupted, made on this very version: taken up again where they were.
        const kept = closedNow.current ? null : restorePlanEdits(partId, saved)
        set({ saved, session: quotingPlan.start(saved, kept), reviewed: null })
      })
      .catch((err: unknown) => {
        if (cancelled) {
          return
        }
        setLoadError(err instanceof Error ? err.message : 'Could not read the plan.')
      })
    return () => {
      cancelled = true
    }
  }, [partId, set])

  /** Whether the draft differs from the plan as applied: what Discard puts back. */
  const unsaved = loaded !== null && quotingPlan.hasEdits(loaded.session)
  /** Whether edits are held here for an Apply (`held`): the plan brought back untouched is none. */
  const toApply = loaded !== null && held(loaded)
  /** Whether the stock body held — or none — is not the one saved: a stock body edit held here. */
  const stockBodyHeld =
    loaded !== null &&
    stockBodyIndexOf(loaded.session.draft.inputs.stock.policy) !==
      stockBodyIndexOf(loaded.saved.inputs.stock.policy)

  // Nothing held — undone back to the plan as applied, or put back — there is nothing a refusal
  // was about, so none is shown.
  // Let go while rendering, as the edits stop being held.
  const [unsavedWas, setUnsavedWas] = useState(unsaved)
  if (unsavedWas !== unsaved) {
    setUnsavedWas(unsaved)
    if (!unsaved) {
      setSaveError(null)
      setRefusedField(null)
    }
  }

  /** The write of the edits held not made yet: made at once as the page goes away. */
  const pending = useRef<(() => void) | null>(null)

  // Edits not yet applied are kept for a reload, a moment after the last; applied or discarded,
  // nothing is kept, nor the plan brought back from Review Plan, untouched. A closed revision's are
  // left as they are.
  useEffect(() => {
    if (!loaded || closed) {
      return
    }
    if (!toApply) {
      pending.current = null
      clearPlanEdits(partId)
      return
    }
    const write = () => {
      pending.current = null
      writePlanEdits(partId, { version: loaded.saved.version, intent: loaded.session.draft })
    }
    pending.current = write
    // Made by whichever comes first, this or a flush (`heldPlan`): never twice, never after it.
    const timer = setTimeout(() => pending.current?.(), STORE_MS)
    return () => clearTimeout(timer)
  }, [partId, loaded, toApply, closed])

  // Written at once, not a moment later, as the page goes away — closed or left (`pagehide`), or
  // this part left for another.
  useEffect(() => {
    const flush = () => pending.current?.()
    window.addEventListener('pagehide', flush)
    return () => {
      window.removeEventListener('pagehide', flush)
      flush()
    }
  }, [partId])

  const state = useMemo(
    (): DraftState =>
      loaded
        ? {
            state: 'ready',
            draft: { ...loaded.saved, ...loaded.session.draft },
            saved: intentOf(loaded.saved),
          }
        : loadError !== null
          ? { state: 'error', message: loadError }
          : { state: 'loading' },
    [loaded, loadError],
  )

  /**
   * The session moved on by `event`, where the plan can be changed now; nothing otherwise. `look`
   * says what it does to a look (`LookRule`).
   */
  const send = useCallback(
    (event: IntentEvent, look: LookRule = null): Loaded | null => {
      const now = latest.current
      const rules = partRules.current
      // With no rules — the part still being read, or no model — the part's inputs are edited, and
      // a step of them undone or redone; nothing that changes the plan itself is taken.
      if (readOnlyNow.current || !now || (!rules && event.type === 'action')) {
        return null
      }
      // The plan just reviewed comes only onto the plan as saved: edits held stay as they are.
      if (look === 'brings' && quotingPlan.hasEdits(now.session)) {
        return null
      }
      const lookWas = looking(now)
      // A look an input's change lets go first, as if it had never come: the change is the step.
      const current = look === 'drops' && lookWas ? withoutLook(now) : now
      const session = quotingPlan.update(current.session, event, rules ?? READS_NOTHING)
      // Discard reads nothing of the part either: with no model to come, it puts the plan back.
      const putBack = event.type === 'discard' && modellessNow.current
      if (!rules && !putBack && !samePlan(session.draft, current.session.draft)) {
        return null
      }
      if (session.draft === current.session.draft) {
        return { ...current, session }
      }
      // A look the page changes by itself stays one, in the step that brought it.
      const joined = look === 'keeps' && lookWas
      const next = {
        ...current,
        session: joined ? { ...session, past: current.session.past } : session,
        reviewed:
          look === 'brings' || joined
            ? session.draft
            : event.type === 'undo' || event.type === 'redo'
              ? current.reviewed
              : null,
      }
      set(next)
      return next
    },
    [set],
  )

  /**
   * Carry out a plan action on the draft as it is now (`applyDraftAction`), with the part's rules:
   * one step undo takes back — or, in a run of edits with the same `coalesce` key, the run's one
   * step. `action` may be made from the draft as it is now. Answers why it was refused, or the plan
   * before and after it and what it did; null on a plan that can't be changed.
   */
  const editPlan = useCallback(
    (
      action: DraftAction | ((draft: PlanDraft) => DraftAction),
      options: EditOptions = {},
    ): EditPlanResult | null => {
      const current = latest.current
      if (!current) {
        return null
      }
      const before = current.session.draft
      const chosen = typeof action === 'function' ? action({ ...current.saved, ...before }) : action
      const next = send(
        { type: 'action', action: chosen, ...coalesceOf(options) },
        options.reviewed ? 'brings' : options.automatic ? 'keeps' : null,
      )
      if (!next) {
        return null
      }
      const { session } = next
      return session.refused !== null
        ? {
            refused: refusalText(session.refused, {
              machine: options.machine,
              setups: before.setups,
              maxTiltOf: partRules.current?.maxTiltOf,
            }),
          }
        : { before, after: session.draft, facts: session.facts ?? NO_FACTS }
    },
    [send],
  )

  /**
   * Hold the part's inputs as `inputs`: one step undo takes back, or part of a `coalesce` run.
   * Whether they could be: not on a plan that can't be changed now, or not read yet. A look goes
   * first (`withoutLook`): the inputs alone are held, and Toolpath plans again from them.
   */
  const editInputs = useCallback(
    (inputs: PartInputsHeld, options: EditOptions = {}): boolean =>
      send({ type: 'editFields', change: () => ({ inputs }), ...coalesceOf(options) }, 'drops') !==
      null,
    [send],
  )

  /**
   * Hold the holes taken out of their groups as `change` makes them of those held now: one step
   * undo takes back, or part of a `coalesce` run. Whether they could be.
   */
  const editHoleSplits = useCallback(
    (
      change: (splits: ReadonlyArray<HoleSplit>) => Array<HoleSplit>,
      options: EditOptions = {},
    ): boolean =>
      send({
        type: 'editFields',
        change: (draft) => ({ holeSplits: change(draft.holeSplits) }),
        ...coalesceOf(options),
      }) !== null,
    [send],
  )

  const undo = useCallback(() => send({ type: 'undo' }), [send])

  const redo = useCallback(() => send({ type: 'redo' }), [send])

  /**
   * Put the plan back as applied, dropping the edits held: one step, which undo takes back. A look
   * goes as if it had never come (`withoutLook`), whether or not the plan can be changed now: it was
   * never an edit.
   */
  const discard = useCallback(() => {
    const current = latest.current
    if (current && looking(current)) {
      const next = withoutLook(current)
      set(next)
      return next
    }
    return send({ type: 'discard' })
  }, [send, set])

  /**
   * Take the plan as the server has it now. The draft follows it where nothing is held here; held
   * edits stay as they are, only the version they are made to moving on — and the inputs not
   * edited here follow the plan's, so another tab's machine is not put back by these edits. An
   * older plan than the one here — a read answered after an apply moved on — is not taken.
   */
  /** A plan read again while the part was still being read: taken as soon as it has been. */
  const deferred = useRef<PlanDraft | null>(null)
  const take = useCallback(
    (saved: PlanDraft) => {
      const current = latest.current
      const rules = partRules.current
      if (current && saved.version < current.saved.version) {
        return
      }
      if (current && !rules && !modellessNow.current) {
        // The part still being read: taken once it is (`deferred`), the newest read kept.
        if (!deferred.current || deferred.current.version <= saved.version) {
          deferred.current = saved
        }
        return
      }
      // A part with no model takes it without rules: a reload reads nothing of the part, and its
      // plan edits, held, stay as they are.
      const session = current
        ? quotingPlan.update(current.session, quotingPlan.reloaded(saved), {
            ...(rules ?? READS_NOTHING),
            locked: readOnlyNow.current,
          })
        : quotingPlan.start(saved)
      // The plan brought back from Review Plan, untouched, stays a look as the draft follows the
      // plan read again.
      const look = current !== null && looking(current)
      set({ saved, session, reviewed: look ? session.draft : (current?.reviewed ?? null) })
    },
    [set],
  )
  const rulesIn = rules !== null
  useEffect(() => {
    const waiting = deferred.current
    if (rulesIn && waiting) {
      deferred.current = null
      take(waiting)
    }
  }, [rulesIn, take])

  /**
   * Read the plan again, after Toolpath has made a new one. Edits held here are kept. Whether the
   * read landed, for a page waiting on it.
   */
  const reload = useCallback((): Promise<boolean> => {
    return fetchPlanDraft(partId).then(
      (saved) => {
        take(saved)
        return true
      },
      () => false,
    )
  }, [partId, take])

  /** The unsend question (D32), asked once: said yes, the quote is not sent any more. */
  const askOnce = useCallback(async () => {
    const yes = (await ask.current?.()) ?? false
    unsend.current ||= yes
    return yes
  }, [])

  /**
   * Take up `sent` applied as `saved`: the stamps are the server's, the plan is what was sent — an
   * edit made while the save was on its way is held still. Applied, the stock editor's run of
   * edits is over: the next is a step of its own.
   */
  const takeApplied = useCallback(
    (sent: Intent, saved: PlanDraft) => {
      const now = latest.current
      // Taking up a save reads nothing of the part: with no rules — inputs applied alone — too.
      if (now) {
        set({
          saved: { ...saved, ...sent },
          session: quotingPlan.update(
            now.session,
            { type: 'saved', sent, version: saved.version },
            { ...(partRules.current ?? READS_NOTHING), locked: readOnlyNow.current },
          ),
          reviewed: null,
        })
      }
      clearPlanEdits(partId)
    },
    [partId, set],
  )

  /**
   * What `current` holds, as an assembly's Apply sends it, taken up here as it goes: applied, the
   * plan as saved — or, where the server sent none back, the kept edits let go — and changed
   * elsewhere, read again with the edits kept. `intent` is what is sent of it.
   */
  const heldAt = useCallback(
    (current: Loaded, intent: Intent, kernel: HeldPlan['kernel']): HeldPlan => ({
      partId,
      from: current.saved,
      intent,
      kernel,
      applied: (saved) => (saved ? takeApplied(intent, saved) : clearPlanEdits(partId)),
      stale: async () => {
        await reload()
      },
    }),
    [partId, takeApplied, reload],
  )

  /**
   * What `current` holds for an Apply (`HeldPlan`), or null for nothing. On a part that can't be
   * changed now, all of it is held back (`locked`); on a part with no model, its plan edits are,
   * its inputs sent on the plan as saved (`model`). Plan edits on a part still being read can't be
   * sent as they stand: it throws (`STILL_READING`).
   */
  const holding = useCallback(
    (current: Loaded): HeldPlan | null => {
      if (!held(current)) {
        return null
      }
      // The rules' kernel; without them — not read yet, or no model — the report's, where it has one.
      const kernel = () =>
        partRules.current ? partRules.current.kernel : reportKernel(partId, reportKeyNow.current)
      if (readOnlyNow.current) {
        return {
          ...heldAt(current, current.session.draft, kernel),
          note: heldBackWords(nameNow.current, 'locked'),
          sends: false,
        }
      }
      if (!partRules.current && !samePlan(current.session.draft, intentOf(current.saved))) {
        if (!modellessNow.current) {
          throw new Error(STILL_READING)
        }
        const intent = inputsOnly(current)
        return {
          ...heldAt(current, intent, kernel),
          note: heldBackWords(nameNow.current, 'model'),
          sends: !sameIntent(intent, intentOf(current.saved)),
        }
      }
      return heldAt(current, current.session.draft, kernel)
    },
    [partId, heldAt],
  )

  /** Send what `current` holds as the plan (`sendPlan`), and take up how it went. */
  const sendHeld = useCallback(
    async (current: Loaded): Promise<ApplyResult> => {
      const plan = holding(current)
      if (!plan) {
        return { kind: 'declined' }
      }
      if (plan.sends === false) {
        const reason = plan.note ?? STILL_READING
        setSaveError(reason)
        return { kind: 'refused', reason }
      }
      const sent = plan.intent
      const result = await sendPlan(partId, current.saved, sent, {
        kernel: plan.kernel,
        unsend: unsend.current,
        ask: askOnce,
      })
      switch (result.kind) {
        case 'applied':
          takeApplied(sent, result.saved)
          return {
            kind: 'applied',
            stage: result.saved.stage,
            ...blockedOf(result.saved),
            ...(plan.note ? { notes: [plan.note] } : {}),
          }
        case 'declined':
          return result
        case 'stale':
          // The plan moved on under these edits: taken where it is now, the edits kept to look at.
          take(result.now)
          setSaveError(CHANGED_ELSEWHERE)
          return { kind: 'refused', reason: CHANGED_ELSEWHERE }
        case 'refused':
          setSaveError(result.reason)
          setRefusedField(result.field)
          return { kind: 'refused', reason: result.reason }
      }
    },
    [partId, holding, take, takeApplied, askOnce],
  )

  /**
   * Send what `current` holds, if anything, with what the assembly's other parts hold, in the
   * assembly's one Apply (`sendAssembly`), and take up how it went. A refusal is said here
   * whichever part it names; one of this part's input opens it, and this part's plan changed
   * elsewhere is read again, the edits kept. What any part held back is said in the result.
   */
  const sendTogether = useCallback(
    async (current: Loaded, { id, others, live }: PlanAssembly): Promise<ApplyResult> => {
      let plans: Array<HeldPlan>
      try {
        const mine = holding(current)
        plans = [...(mine ? [mine] : []), ...(live ? live() : await keptPlans(others))]
      } catch (err) {
        const refused = gatherRefused(err)
        if (refused.kind === 'refused') {
          setSaveError(refused.reason)
        }
        return refused
      }
      const { sending, notes } = sortHeld(plans)
      if (sending.length === 0) {
        return withNotes(null, notes) ?? { kind: 'declined' }
      }
      const result = await sendAssembly(id, sending, { unsend: unsend.current, ask: askOnce })
      if (result.kind === 'refused') {
        const here = result.partId === partId
        setSaveError(here && result.stale ? CHANGED_ELSEWHERE : result.reason)
        setRefusedField(here || result.partId === null ? result.field : null)
      }
      return withNotes(assemblyResult(result), notes) ?? { kind: 'declined' }
    },
    [partId, holding, askOnce],
  )

  /**
   * What this draft holds, for an assembly's Apply made from another of its parts' pages or from
   * its panel (`applyHeldPlans`): null where nothing is held (`holding`). Its write for a reload is
   * made now, so none is made once the Apply has let the edits go. Its kernel is its rules'.
   */
  const heldPlan = useCallback((): HeldPlan | null => {
    const current = latest.current
    if (closedNow.current || !current) {
      return null
    }
    const plan = holding(current)
    if (plan) {
      pending.current?.()
    }
    return plan
  }, [holding])

  /**
   * Apply the edits held: one save of the whole draft, against the version it was edited from, and
   * naming the kernel whose tags its pins are — the page's, for pins made before any kernel was
   * recorded; once an apply has recorded one, later applies name it as recorded. Answers how it
   * went (`ApplyResult`). A sent quote is asked about first (D32); said no, the edits stay held.
   * One at a time — in an assembly, one among all its parts (`lock`): asked again while one is on
   * its way, nothing is sent. `before` is waited on first, once the apply is claimed — what the
   * page has out that the plan must not get ahead of — and the plan sent is the draft as it stands
   * after. In a split assembly every part's held edits go in its one Apply (`sendTogether`), sent
   * with none held here where its other parts hold some. A part with no model sends its inputs,
   * its plan edits held back.
   */
  const apply = useCallback(
    async (before?: () => Promise<unknown>): Promise<ApplyResult> => {
      const together = assemblyNow.current
      /**
       * The draft, where it can be sent now: edits held, on a plan that can be changed — or, in an
       * assembly, held or not, its other parts may hold some.
       */
      const sendable = () => {
        const current = latest.current
        return !readOnlyNow.current && current && (together || held(current)) ? current : null
      }
      const first = sendable()
      if (!first) {
        return { kind: 'declined' }
      }
      // Plan edits wait for the part's rules; its inputs, edited alone, are applied without.
      if (
        !partRules.current &&
        !modellessNow.current &&
        !samePlan(first.session.draft, intentOf(first.saved))
      ) {
        setSaveError(STILL_READING)
        return { kind: 'refused', reason: STILL_READING }
      }
      const claimed = lockNow.current
      if (!claimed.claim()) {
        return { kind: 'declined' }
      }
      setApplying(true)
      setSaveError(null)
      setRefusedField(null)
      try {
        await before?.()
        const current = sendable()
        if (!current) {
          return { kind: 'declined' }
        }
        return together ? await sendTogether(current, together) : await sendHeld(current)
      } finally {
        claimed.release()
        setApplying(false)
      }
    },
    [sendHeld, sendTogether],
  )

  return {
    state,
    editPlan,
    editInputs,
    editHoleSplits,
    undo,
    redo,
    /** The edits undo reaches back through, oldest first: what was done, in order. */
    history: loaded?.session.past ?? NO_HISTORY,
    canUndo: !readOnly && canStep(loaded, rules, (session) => session.past.at(-1)),
    canRedo: !readOnly && canStep(loaded, rules, (session) => session.future[0]),
    reload,
    saved: state.state === 'ready' ? state.saved : null,
    unsaved,
    /** Edits held for an Apply: not the plan brought back from Review Plan, untouched. */
    toApply,
    stockBodyHeld,
    apply,
    discard,
    applying,
    saveError,
    refusedField,
    heldPlan,
  }
}

/**
 * Whether there is a step to take (`toward`, back or forward): any, with the part's rules; without,
 * only a step of its inputs alone.
 */
const canStep = (
  loaded: Loaded | null,
  rules: PlanRules | null,
  toward: (session: IntentSession) => Intent | undefined,
): boolean => {
  if (!loaded) {
    return false
  }
  const step = toward(loaded.session)
  return step !== undefined && (rules !== null || samePlan(step, loaded.session.draft))
}

/** A part's plan draft as `usePlanDraft` gives it: its state, and what is done to it. */
export type PartDraft = ReturnType<typeof usePlanDraft>
