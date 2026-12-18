import {
  hasEdits,
  nextSession,
  type PlanRules,
  type PlanSession,
  sameJson,
  type SessionEvent,
  type SessionRules,
  startSession,
  withFrames,
} from '@toolpath/plan'
import { sameStock } from '@toolpath/quoting/inputs'

import { sameRuleSetIds } from '../common/dfm-rule-sets'
import type { Intent, PartInputsHeld, PlanDraft } from './plan-draft'

/*
  The Plan page holds an `Intent` in its `PlanSession`: the constraints and the part's inputs, with
  no save stamps. These are the rules that session needs beyond plan mode's own, and the session
  with them in place (`quotingPlan`), so no caller has rules of its own to forget.
*/

/** The setups, done faces and inputs alone: a draft's save stamps are left out of the session. */
export const intentOf = (draft: Intent): Intent => ({
  setups: draft.setups,
  mayAddSetups: draft.mayAddSetups,
  done: draft.done,
  doneKernel: draft.doneKernel,
  threads: draft.threads ?? [],
  inputs: draft.inputs,
  holeSplits: draft.holeSplits,
})

/**
 * Whether two sets of inputs are the same: the stock compared as a policy, whatever its key order,
 * the rule sets whatever their order, and the process they were started from.
 */
const sameInputs = (a: PartInputsHeld, b: PartInputsHeld): boolean =>
  a === b ||
  (a.materialId === b.materialId &&
    a.machineProfileId === b.machineProfileId &&
    sameRuleSetIds(a.dfmRuleSetIds, b.dfmRuleSetIds) &&
    a.stock.profileId === b.stock.profileId &&
    sameStock(a.stock.policy, b.stock.policy) &&
    sameJson(a.toolCrib, b.toolCrib) &&
    a.processId === b.processId)

/**
 * Whether two intents are the same plan: compared as written, but with each object's keys in order,
 * so a setup or frame rebuilt with its fields in another order is still the same one.
 */
export const sameIntent = (a: Intent, b: Intent): boolean =>
  a.doneKernel === b.doneKernel &&
  a.mayAddSetups === b.mayAddSetups &&
  // A 3+2 setup stored before frames were reads as its frames read from its features (`withFrames`).
  (a.setups === b.setups || sameJson(a.setups.map(withFrames), b.setups.map(withFrames))) &&
  (a.done === b.done || sameJson(a.done, b.done)) &&
  sameJson(a.threads ?? [], b.threads ?? []) &&
  sameJson(a.holeSplits, b.holeSplits) &&
  sameInputs(a.inputs, b.inputs)

/**
 * The intent edited, onto a plan saved since (`now`): the constraints stay as edited, and each input
 * edited here — not as `was`, the plan it was edited from, had it — stays edited; each other input
 * follows `now`, so another tab's machine is not put back by these edits.
 */
export const rebaseIntent = (edited: Intent, was: Intent, now: Intent): Intent => {
  const keep = <K extends keyof PartInputsHeld>(key: K): PartInputsHeld[K] =>
    sameJson(edited.inputs[key], was.inputs[key]) ? now.inputs[key] : edited.inputs[key]
  return {
    ...edited,
    inputs: {
      materialId: keep('materialId'),
      machineProfileId: keep('machineProfileId'),
      toolCrib: keep('toolCrib'),
      stock: keep('stock'),
      dfmRuleSetIds: keep('dfmRuleSetIds'),
      processId: keep('processId'),
    },
  }
}

/** What an `IntentSession` reads of the part, and whether the plan can be changed now. */
export interface IntentRules extends PlanRules {
  locked?: boolean
}

/** The session rules of the Plan page, for the part `rules` reads. */
export const intentSessionRules = (rules: IntentRules): SessionRules<Intent> => ({
  ...rules,
  isSame: sameIntent,
  rebase: rebaseIntent,
})

/** The Plan page's session: its edits to a part's constraints and inputs. */
export type IntentSession = PlanSession<Intent>

/** Everything an `IntentSession` can be told. */
export type IntentEvent = SessionEvent<Intent>

/**
 * The Plan page's session, with its rules (`sameIntent`, `rebaseIntent`) in place: the caller gives
 * only what it reads of the part, and whether the plan is locked.
 */
export const quotingPlan = {
  /** A session on the plan as saved, at its save version, with `draft` — edits kept from before a reload — if any. */
  start: (saved: PlanDraft, draft?: Intent | null): IntentSession =>
    startSession(intentOf(saved), {
      ...(draft === null || draft === undefined ? {} : { draft }),
      version: saved.version,
    }),

  /** The session after `event` (`nextSession`, with the app's rules). */
  update: (session: IntentSession, event: IntentEvent, rules: IntentRules): IntentSession =>
    nextSession(session, event, intentSessionRules(rules)),

  /** Whether the page has edits not saved yet, compared by `sameIntent`. */
  hasEdits: (session: IntentSession): boolean => hasEdits(session, { isSame: sameIntent }),

  /** The plan as saved, read again, as an event: its save stamps left out, its version kept. */
  reloaded: (saved: PlanDraft): IntentEvent => ({
    type: 'reloaded',
    saved: intentOf(saved),
    version: saved.version,
  }),
}
