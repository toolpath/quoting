import type { ReactNode } from 'react'
import type { Action } from '../common/actions-bar'
import { MODEL_FAILED, MODEL_UNREAD, type PartStateKind } from '@toolpath/quoting'
import { LOCKED } from './plan-tree'

/** What the Plan page's actions read, to say which apply and why the rest do not. */
export interface PlanStanding {
  /** The view up: Plan Part's constraints, or Review Plan's results. */
  view: 'constraints' | 'results'
  /** The revision is closed. */
  closed: boolean
  /** Why nothing can be edited now — closed, or Toolpath at work — or null while it can. */
  lockedTip: string | null
  /** The part's state, by kind: whether Toolpath has read the model. */
  state: PartStateKind
  /** Edits held, unapplied. */
  unsaved: boolean
  /** In a split assembly, its other parts hold edits: Apply sends them, though none are held here. */
  othersHeld?: boolean
  canUndo: boolean
  canRedo: boolean
  /** An Apply is out. */
  applying: boolean
  /**
   * All that is held is the plan brought back from Review Plan, untouched (its draft's `toApply`
   * false): the way on is Review, not Apply. Discard still takes it back.
   */
  reviewedPlanOnly?: boolean
  /**
   * Why Apply waits on the stock — the open editor makes none as typed ("Fix the stock first"), or
   * a fixed box held can't be sent as it stands (`fixedBoxCheck`) — or null.
   */
  stockProblem: string | null
  /**
   * Why Review Plan's results are not read yet for the calculation the part is at — an Apply or
   * ask on its way, or the plan, estimate and folders being read, or failing to be — so there is
   * nothing to approve yet; null when they are. Not said while Toolpath works: Approve Plan then
   * offers an estimate without times.
   */
  resultsUnread?: string | null
  /**
   * Why the assembly stays in Plan Part though its edits were applied — another part's state keeps
   * it there, said naming the part — while that is so; null otherwise. Review waits on it.
   */
  stayed?: string | null
}

export interface PlanActionHandlers {
  undo: () => void
  redo: () => void
  discard: () => void
  apply: () => void
  /** Move the part on to Review Plan. */
  review: () => void
  /** Move the part back to Plan Part. */
  editPlan: () => void
  /** Move the part on to Estimate, through the page's checklist. */
  approvePlan: () => void
}

/**
 * The Plan page's actions at the viewer's upper right, by the view. Plan Part — where the edits
 * are — offers Undo, Redo, Discard and the way on: Apply while edits are held, which sends them
 * and moves the part on; with nothing held, Review, the move alone, whatever the plan's state —
 * Review Plan says where it stands. Each is greyed with why where it does not apply. Review Plan
 * reads, so it offers the moves instead: Edit Plan, back to Plan Part, and
 * Approve Plan, on to Estimate — the moves the lanes make, with `moveFor`'s own reasons.
 */
export const planActions = (
  standing: PlanStanding,
  on: PlanActionHandlers,
  icons: { undo: ReactNode; redo: ReactNode },
): Array<Action> => {
  const { view, closed, lockedTip, state, unsaved, canUndo, canRedo, applying, stockProblem } =
    standing
  const toApply = (unsaved && !standing.reviewedPlanOnly) || (standing.othersHeld ?? false)
  // The model let go, no move is taken; closed, none either. A move is allowed while Toolpath
  // works on the part, so Edit Plan and Review stay offered then.
  const moves = closed ? LOCKED : state === 'gone' ? MODEL_FAILED : null
  if (view === 'results') {
    // Nothing to price until Toolpath has read the model; times still on their way are fine —
    // the move offers an estimate without them.
    const unread =
      state === 'analysis_failed' || state === 'inspection_failed'
        ? MODEL_FAILED
        : state === 'analyzing' || state === 'inspecting'
          ? MODEL_UNREAD
          : null
    return [
      { key: 'edit', label: 'Edit Plan', onClick: on.editPlan, disabled: moves },
      {
        key: 'approve',
        label: 'Approve Plan',
        primary: true,
        onClick: on.approvePlan,
        disabled: moves ?? unread ?? standing.resultsUnread ?? null,
      },
    ]
  }
  /** Why nothing held `here` can be applied or discarded now, or null. */
  const reasonFor = (here: boolean) =>
    applying ? 'Apply is already running' : (lockedTip ?? (here ? null : 'No changes to apply'))
  const applyReason = reasonFor(toApply)
  return [
    {
      key: 'undo',
      label: 'Undo',
      icon: icons.undo,
      onClick: on.undo,
      disabled: lockedTip ?? (canUndo ? null : 'Nothing to undo'),
    },
    {
      key: 'redo',
      label: 'Redo',
      icon: icons.redo,
      onClick: on.redo,
      disabled: lockedTip ?? (canRedo ? null : 'Nothing to redo'),
    },
    { key: 'discard', label: 'Discard', onClick: on.discard, disabled: reasonFor(unsaved) },
    toApply || applying
      ? {
          key: 'apply',
          tour: 'plan-apply',
          label: applying ? 'Applying…' : 'Apply',
          primary: true,
          pending: applying,
          onClick: on.apply,
          disabled: applyReason ?? stockProblem,
        }
      : {
          key: 'review',
          tour: 'plan-apply',
          label: 'Review',
          primary: true,
          onClick: on.review,
          disabled: moves ?? standing.stayed ?? null,
        },
  ]
}
