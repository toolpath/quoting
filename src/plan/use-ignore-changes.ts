import type { DraftAction, PlanRules } from '@toolpath/plan'
import { currentFor } from '@toolpath/plan/parts'
import type { PlanDraft } from './plan-draft'
import type { EditPlanResult } from './use-plan-draft'

/** Ignore's tray edits: a row's ✕ and Clear ignored faces. */
export const ignoreChanges = ({
  draft,
  editPlan,
  context,
}: {
  draft: PlanDraft | null
  /** Carry out a plan action on the draft as it is now, with the part's rules. */
  editPlan: (action: DraftAction) => EditPlanResult | null
  context: Pick<PlanRules, 'kernel'>
}) => {
  /** Stop ignoring regions: a tray row's ✕. */
  const unignore = (regions: ReadonlyArray<number>) => {
    editPlan({ kind: 'unmarkDone', regions })
  }
  /** Stop ignoring every region: the tray's Clear. */
  const clear = () => {
    if (draft) {
      unignore(currentFor(draft.done, draft.doneKernel, context.kernel))
    }
  }
  return { clear, unignore }
}
