import { applyDraftAction, type DraftAction } from '@toolpath/plan'
import { refusalText } from './plan-words'
import type { EditPlanResult } from './use-plan-draft'

/*
  Several edits to the plan made as one: tried on the draft in turn first, so a refusal part way
  leaves nothing done, then made as one undo step.
*/

type Rules = Parameters<typeof applyDraftAction>[2]
type Draft = Parameters<typeof applyDraftAction>[0]

/**
 * An edit, or one made of the draft as the edits before it leave it: a setting held for a setup not
 * added yet, read off the setup as it will be then.
 */
export type DraftStep<D extends Draft = Draft> = DraftAction | ((draft: D) => DraftAction)

type Refused = Extract<ReturnType<typeof applyDraftAction>, { refused: unknown }>['refused']

/**
 * `steps` tried on `draft` in turn: the draft after and the edits made, or the first refusal and
 * the draft it was refused on.
 */
export const tryActions = <D extends Draft>(
  draft: D,
  steps: ReadonlyArray<DraftStep<D>>,
  rules: Rules,
): { draft: D; actions: Array<DraftAction> } | { refused: Refused; on: D } => {
  let tried = draft
  const actions: Array<DraftAction> = []
  for (const step of steps) {
    const action = typeof step === 'function' ? step(tried) : step
    const result = applyDraftAction(tried, action, rules)
    if ('refused' in result) {
      return { refused: result.refused, on: tried }
    }
    tried = result.draft
    actions.push(action)
  }
  return { draft: tried, actions }
}

/**
 * `steps` made as one undo step, all tried on `draft` first where there is one, so a refusal part
 * way leaves nothing done: null where one was refused, said by `refuse`, or where a step that reads
 * the draft has none to read; else the last edit's result (`done`), itself null where the plan could
 * not be changed.
 */
export const editTogether = <D extends Draft>(
  steps: ReadonlyArray<DraftStep<D>>,
  {
    draft,
    rules,
    editPlan,
    refuse,
  }: {
    draft: D | null
    rules: Rules
    editPlan: (action: DraftAction, options?: { coalesce?: string }) => EditPlanResult | null
    refuse: (text: string) => void
  },
): { done: EditPlanResult | null } | null => {
  if (!draft && steps.some((step) => typeof step === 'function')) {
    return null
  }
  let actions: ReadonlyArray<DraftAction> = steps.filter((step) => typeof step !== 'function')
  if (draft) {
    const tried = tryActions(draft, steps, rules)
    if ('refused' in tried) {
      refuse(refusalText(tried.refused, { setups: tried.on.setups, maxTiltOf: rules.maxTiltOf }))
      return null
    }
    actions = tried.actions
  }
  const coalesce = actions.length > 1 ? crypto.randomUUID() : undefined
  let done: EditPlanResult | null = null
  for (const action of actions) {
    done = coalesce ? editPlan(action, { coalesce }) : editPlan(action)
    if (done && 'refused' in done) {
      refuse(done.refused)
      return null
    }
  }
  return { done }
}
