import { describe, expect, it } from 'vitest'
import { MODEL_FAILED, MODEL_UNREAD } from '@toolpath/quoting'
import { NO_FIRST_SETUP } from '@toolpath/quoting/inputs'
import { planActions, type PlanStanding } from './plan-actions'
import { LOCKED } from './plan-tree'

const noop = () => undefined
const on = {
  undo: noop,
  redo: noop,
  discard: noop,
  apply: noop,
  review: noop,
  editPlan: noop,
  approvePlan: noop,
}
const icons = { undo: null, redo: null }
const PLAN_PART: PlanStanding = {
  view: 'constraints',
  closed: false,
  lockedTip: null,
  state: 'priced',
  unsaved: false,
  canUndo: false,
  canRedo: false,
  applying: false,
  stockProblem: null,
}
const REVIEW: PlanStanding = { ...PLAN_PART, view: 'results' }
const reasons = (standing: PlanStanding) =>
  Object.fromEntries(
    planActions(standing, on, icons).map((action) => [action.key, action.disabled]),
  )

describe('the Plan page’s actions', () => {
  it('in Plan Part with edits held is Undo, Redo, Discard and Apply, Apply the one way on', () => {
    const actions = planActions({ ...PLAN_PART, unsaved: true, canUndo: true }, on, icons)
    expect(actions.map((action) => action.label)).toEqual(['Undo', 'Redo', 'Discard', 'Apply'])
    expect(actions.map((action) => action.primary ?? false)).toEqual([false, false, false, true])
    expect(reasons({ ...PLAN_PART, unsaved: true, canUndo: true })).toEqual({
      undo: null,
      redo: 'Nothing to redo',
      discard: null,
      apply: null,
    })
  })

  it('offers Apply in a split assembly whose other parts hold edits, with nothing here to discard', () => {
    const others = { ...PLAN_PART, othersHeld: true }
    expect(planActions(others, on, icons).map((action) => action.label)).toEqual([
      'Undo',
      'Redo',
      'Discard',
      'Apply',
    ])
    expect(reasons(others)).toMatchObject({ discard: 'No changes to apply', apply: null })
  })

  it('greys Apply with why the stock can’t be sent, Discard still offered', () => {
    const fix = { ...PLAN_PART, unsaved: true, stockProblem: 'Fix the stock first' }
    expect(reasons(fix)).toMatchObject({ discard: null, apply: 'Fix the stock first' })
    expect(reasons({ ...PLAN_PART, unsaved: true, stockProblem: NO_FIRST_SETUP }).apply).toBe(
      NO_FIRST_SETUP,
    )
    // An Apply out, or a locked page, says that first.
    expect(reasons({ ...fix, applying: true }).apply).toBe('Apply is already running')
  })

  it('with nothing held, Review stands in Apply’s place: the move to Review Plan, whatever the plan’s state', () => {
    const calls: Array<string> = []
    const actions = planActions(
      PLAN_PART,
      { ...on, apply: () => calls.push('apply'), review: () => calls.push('review') },
      icons,
    )
    expect(actions.map((action) => action.label)).toEqual(['Undo', 'Redo', 'Discard', 'Review'])
    expect(actions.map((action) => action.primary ?? false)).toEqual([false, false, false, true])
    actions[3]!.onClick()
    expect(calls).toEqual(['review'])
    expect(reasons(PLAN_PART)).toEqual({
      undo: 'Nothing to undo',
      redo: 'Nothing to redo',
      discard: 'No changes to apply',
      review: null,
    })
    // Offered while Toolpath works, or has refused, or was never asked: Review Plan says so.
    for (const state of ['planning', 'plan_failed', 'analyzing'] as const) {
      expect(reasons({ ...PLAN_PART, state, lockedTip: 'working' }).review).toBeNull()
    }
    // Greyed only where no move is taken: a closed revision, or the model gone.
    expect(reasons({ ...PLAN_PART, closed: true, lockedTip: LOCKED }).review).toBe(LOCKED)
    expect(reasons({ ...PLAN_PART, state: 'gone' }).review).toBe(MODEL_FAILED)
    // An Apply left the assembly in Plan Part: Review waits on what keeps it there, naming it.
    const stayed = 'bolt keeps the assembly in Plan Part'
    expect(reasons({ ...PLAN_PART, stayed }).review).toBe(stayed)
  })

  it('says what holds each of them: the lock, or an Apply already out', () => {
    expect(reasons({ ...PLAN_PART, unsaved: true, canUndo: true, lockedTip: LOCKED })).toEqual({
      undo: LOCKED,
      redo: LOCKED,
      discard: LOCKED,
      apply: LOCKED,
    })
    const applying = planActions({ ...PLAN_PART, unsaved: true, applying: true }, on, icons)
    expect(applying[3]).toMatchObject({
      label: 'Applying…',
      pending: true,
      disabled: 'Apply is already running',
    })
    expect(applying[2]?.disabled).toBe('Apply is already running')
    // The slot stays Applying… as the save lands, before the page moves on.
    expect(planActions({ ...PLAN_PART, applying: true }, on, icons)[3]?.label).toBe('Applying…')
  })

  it('in Review Plan is Edit Plan and Approve Plan, Approve the one way on', () => {
    const actions = planActions(REVIEW, on, icons)
    expect(actions.map((action) => action.label)).toEqual(['Edit Plan', 'Approve Plan'])
    expect(actions.map((action) => action.primary ?? false)).toEqual([false, true])
    expect(reasons(REVIEW)).toEqual({ edit: null, approve: null })
  })

  it('moves nothing on a closed revision, or once the model is gone', () => {
    expect(reasons({ ...REVIEW, closed: true, lockedTip: LOCKED })).toEqual({
      edit: LOCKED,
      approve: LOCKED,
    })
    expect(reasons({ ...REVIEW, state: 'gone' })).toEqual({
      edit: MODEL_FAILED,
      approve: MODEL_FAILED,
    })
  })

  it('approves nothing until Toolpath has read the model; Edit Plan goes back meanwhile', () => {
    expect(reasons({ ...REVIEW, state: 'analyzing', lockedTip: 'working' })).toEqual({
      edit: null,
      approve: MODEL_UNREAD,
    })
    expect(reasons({ ...REVIEW, state: 'analysis_failed' })).toEqual({
      edit: null,
      approve: MODEL_FAILED,
    })
    // Planning, its times on their way: the move offers an estimate without them.
    expect(reasons({ ...REVIEW, state: 'planning', lockedTip: 'working' })).toEqual({
      edit: null,
      approve: null,
    })
  })
})
