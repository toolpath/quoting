import {
  estimateWithoutTimes,
  type EstimateStatePayload,
  fetchQuote,
  moveAssemblyStage,
  type ApplyBlocked,
  type PartSummary,
  type RevisionSummary,
  setAssemblyApproval,
  setQuoteStage,
  type QuoteStatus,
} from '../api'
import { withUnsendRetry } from '../common/with-confirm-retry'
import type { PaySelection } from '../pay/pay-order'
import { UNAPPLIED, type PlanPageHandle } from '../plan/plan-page-bridge'
import { hasPlanEdits } from '../plan/plan-edits-storage'
import {
  applyKeptAssembly,
  applyKeptEdits,
  type ApplyResult,
  type ReportOf,
} from '../plan/use-plan-draft'
import {
  isForward,
  moveFor,
  onPlanPage,
  PART_STAGE_LABELS,
  partMade,
  type PartStage,
} from '@toolpath/quoting'
import { assemblyMove, type AssemblyItem } from './assembly-rows'

export { PART_STAGE_LABELS }
export type { PartStage }

/**
 * What each status is called, everywhere a quote's status is shown.
 *
 * `estimated` is what a quote is once every part is signed off, and what that means to the person
 * looking is that it can go out, so that is what it says.
 */
export const QUOTE_STATUS_LABELS: Record<QuoteStatus, string> = {
  new: 'New',
  estimated: 'Ready to send',
  sent: 'Sent',
  won: 'Won',
  lost: 'Lost',
}

/** A part's stage: the one it was moved to. */
export const stageOf = (part: Pick<PartSummary, 'stage'>): PartStage => part.stage

/** What a stage move needs from where it is made. */
export interface StageOptions {
  /** The part's Plan page, when it is open: its held edits and its checklist. */
  planPage?: PlanPageHandle | null
  /** Asked before a move unsends a sent quote; false leaves the part as it was. */
  askUnsend?: () => Promise<boolean>
  /** Asked, as the Plan page's Apply asks, before applying edits kept in the browser unsends it. */
  askUnsendPlan?: () => Promise<boolean>
}

/**
 * A move on to Review Plan refused because the edits it applies were refused — an input, the
 * plan changed elsewhere — with why: the edits are kept, for the part's Plan page to put right.
 */
export class PlanNotApplied extends Error {}

/**
 * A move the open Plan page holds back, with why — edits held unapplied, or region work staged
 * (D-34): nothing was sent, and the page keeps what it holds.
 */
export class PlanPageHeld extends Error {}

/**
 * What an assembly's Apply says where it went in but another part's state kept the assembly in
 * Plan Part (`blocked`): that it did not move, and the part that kept it, with why. The edits
 * applied go unsaid: the Apply that went is no longer offered.
 */
export const blockedWords = (blocked: ApplyBlocked): string =>
  `The assembly stays in ${PART_STAGE_LABELS.setup}: ${blocked.message}`

/** The unsend question, as `withUnsendRetry` asks it: no question asked is no. */
const askOf = (options: StageOptions) => async () => (await options.askUnsend?.()) ?? false

/**
 * Plan Part to Review Plan with edits held is their Apply, which moves the part on with them: on
 * its open Plan page, the page's own; else those kept in the browser from a page since closed
 * (`applyKeptEdits`). Null where none are held — the move is the stage alone. A refusal is thrown,
 * with why (`PlanNotApplied`).
 */
const applyHeld = async (
  part: ReportOf,
  { planPage = null, askUnsendPlan }: StageOptions,
): Promise<ApplyResult | null> => {
  const result = planPage
    ? ((await planPage.apply?.()) ?? null)
    : await applyKeptEdits(part, async () => (await askUnsendPlan?.()) ?? false)
  if (result?.kind === 'refused') {
    throw new PlanNotApplied(result.reason)
  }
  return result
}

/**
 * Whether the part may move forward off the Plan page: no edits held unapplied (thrown, with
 * why) — on its open Plan page, or kept in the browser from a page since closed — and, from
 * Review Plan with the page open, its checklist accepted.
 */
const planPageReady = async (
  { id, stage }: Pick<PartSummary, 'id' | 'stage'>,
  { planPage = null }: StageOptions,
): Promise<boolean> => {
  if (!planPage) {
    if (hasPlanEdits(id)) {
      throw new Error(UNAPPLIED)
    }
    return true
  }
  if (planPage.held) {
    throw new PlanPageHeld(planPage.held)
  }
  return stage === 'review' ? planPage.beforeConfirm() : true
}

/**
 * Move a part to a stage, as `moveFor` says that move goes — nothing is sent to Toolpath by a move:
 *
 * - into Plan Part, Review Plan or Estimate, the stage is set and nothing else — out of Quote,
 *   with the approval taken back and a sent revision unsent, by the server;
 * - into Estimate, a part never timed and stuck on its plan is estimated without its times
 *   instead, blank;
 * - into Quote, its estimate is approved once it is available — else the part is moved and its
 *   approval waits, offered in place once the estimate lands.
 *
 * Plan Part to Review Plan with edits held — on the page or kept from one since closed — applies
 * them, as the page's Apply does, and the server moves the part on with them; refused, the part
 * stays, and why is thrown (`PlanNotApplied`); said no to unsending, nothing moves. Any other move
 * forward off the Plan page — out of Plan Part or Review Plan — edits held unapplied stop, with
 * why; from Review Plan with the page open, the move goes through its checklist — put away,
 * nothing moves (QF33, QF35). A refused move is thrown with its reason. Answers with the estimate when one was written, so a caller holding the
 * part's figures can re-price.
 */
export const movePart = async (
  part: ReportOf & Pick<PartSummary, 'assemblyId' | 'stage' | 'state' | 'estimate'>,
  to: PartStage,
  options: StageOptions = {},
): Promise<EstimateStatePayload | null> => {
  const move = moveFor(part, to)
  if (!move) {
    return null
  }
  if (move.kind === 'refused') {
    throw new Error(move.reason)
  }
  if (onPlanPage(part.stage) && isForward(part.stage, to)) {
    if (part.stage === 'setup' && to === 'review' && (await applyHeld(part, options))) {
      return null
    }
    if (!(await planPageReady(part, options))) {
      return null
    }
  }
  switch (move.kind) {
    case 'move':
      // Its assembly's stage: its parts move together.
      await moveAssemblyStage(part.assemblyId, to)
      return null
    case 'withoutTimes':
      // Never timed: there is no earlier estimate to start from. The Estimate page offers that.
      return withUnsendRetry(
        (unsend) => estimateWithoutTimes(part.id, 'blank', { unsend }),
        askOf(options),
      )
    case 'approve':
      // One write: the server moves the assembly to Quote as it approves its estimate.
      await setAssemblyApproval(part.assemblyId, true)
      return null
  }
}

/**
 * Move a split assembly to a stage, as `moveForAssembly` says; one read as its part moves as that
 * part does (`movePart`). The split one:
 *
 * - is moved, or approved, as one write on the assembly;
 * - into Estimate with a part never timed, has each such part estimated without its times, blank,
 *   and the server moves the assembly on as its parts allow — said no to unsending, it stops there;
 * - from Plan Part to Review Plan with edits held by any part, applies them all in the assembly's
 *   one Apply, which moves it on: through the open part's Plan page, whose Apply sends the edits
 *   kept for the rest with its own, else those kept in the browser (`applyKeptAssembly`). Refused,
 *   the assembly stays, and why is thrown (`PlanNotApplied`), naming the part; said no to
 *   unsending, nothing moves;
 * - moving forward off the Plan page otherwise, waits on every part made: edits held unapplied
 *   stop it, with why, and from Review Plan the open part's checklist is gone through.
 *
 * A refused move is thrown with its reason. Answers with the part that kept the assembly in Plan
 * Part where its Apply went in but another part's state refused the move (`blocked`): applied,
 * yet not moved. `options` are those of the part whose Plan page is open, if any is.
 */
export const moveAssembly = async (
  { lead, parts }: Pick<AssemblyItem, 'lead'> & { parts: ReadonlyArray<PartSummary> },
  to: PartStage,
  options: StageOptions = {},
): Promise<ApplyBlocked | null> => {
  const move = assemblyMove(parts, to)
  if (!move) {
    return null
  }
  if (move.kind === 'refused') {
    throw new Error(move.reason)
  }
  const made = parts.filter(partMade)
  if (onPlanPage(lead.stage) && isForward(lead.stage, to)) {
    if (lead.stage === 'setup' && to === 'review') {
      const planPage = parts.some((part) => part.id === options.planPage?.partId)
        ? (options.planPage ?? null)
        : null
      const result = planPage?.apply
        ? await planPage.apply()
        : await applyKeptAssembly(
            lead.assemblyId,
            parts,
            async () => (await options.askUnsendPlan?.()) ?? false,
          )
      if (result?.kind === 'refused') {
        throw new PlanNotApplied(result.reason)
      }
      if (result) {
        return result.kind === 'applied' ? (result.blocked ?? null) : null
      }
    }
    for (const part of made) {
      const planPage = options.planPage?.partId === part.id ? options.planPage : null
      if (!(await planPageReady(part, { planPage }))) {
        return null
      }
    }
  }
  switch (move.kind) {
    case 'move':
      await moveAssemblyStage(lead.assemblyId, to)
      return null
    case 'withoutTimes':
      for (const part of made.filter((each) => moveFor(each, to)?.kind === 'withoutTimes')) {
        const priced = await withUnsendRetry(
          (unsend) => estimateWithoutTimes(part.id, 'blank', { unsend }),
          askOf(options),
        )
        if (!priced) {
          return null
        }
      }
      return null
    case 'approve':
      await setAssemblyApproval(lead.assemblyId, true)
      return null
  }
}

/**
 * The revision a status change is for: the one the page is showing. Null from a list that shows
 * only the open revision — the dashboard — which changes whichever revision is open.
 */
export type ShownRevision = Pick<RevisionSummary, 'id' | 'number'>

/**
 * Move a quote to a status picked from its dropdown.
 *
 * Every status past `new` is one where every part is signed off, so moving there signs off what
 * is not, by the server as part of the stage. Moving back to `new` takes every approval back — each
 * part returns to Estimate, its plan kept — which is the only way a quote with all its parts in Quote
 * can be new again. A failure is thrown, for the caller to show.
 *
 * Taking sign-offs back reads the parts fresh rather than from the page, which may be showing a
 * search: a status is the whole quote's, and un-signing only the parts on screen would leave it
 * where it was.
 */
export const changeQuoteStatus = async (
  quoteId: string,
  to: QuoteStatus,
  shown: ShownRevision | null,
  /** With Won: the option the customer chose of every part, where the shop had to name it. */
  selection?: PaySelection,
): Promise<void> => {
  if (to === 'new') {
    const { parts } = await fetchQuote(quoteId, shown?.number ?? null)
    // Clears sent and answered first, so a failure part-way leaves a quote that is not sent.
    await setQuoteStage(quoteId, 'open', shown?.id ?? null)
    // Every approval, so each assembly is back in Estimate (QF57): one write for each.
    const approved = new Set(
      parts.filter((part) => stageOf(part) === 'quote').map((part) => part.assemblyId),
    )
    await Promise.all([...approved].map((assemblyId) => setAssemblyApproval(assemblyId, false)))
    return
  }
  // One write: `estimated` takes back a sent or answered mark as it signs the parts off, so a
  // refusal leaves the quote as it was rather than half moved.
  await setQuoteStage(quoteId, to, shown?.id ?? null, selection)
}
