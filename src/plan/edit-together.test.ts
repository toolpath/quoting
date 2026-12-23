import { describe, expect, it } from 'vitest'
import { editTogether } from './edit-together'

describe('editTogether', () => {
  type Options = Parameters<typeof editTogether>[1]
  const rules = {} as Options['rules']
  const edits = () => {
    const made: Array<[string, { coalesce?: string } | undefined]> = []
    const editPlan: Options['editPlan'] = (action, options) => {
      made.push([action.kind, options])
      return null
    }
    return { made, editPlan }
  }

  it('makes the edits as one undo step where there is no draft to try them on', () => {
    const { made, editPlan } = edits()
    const steps = [
      { kind: 'setMayAddSetups' as const, mayAddSetups: true },
      { kind: 'setMayAddSetups' as const, mayAddSetups: false },
    ]
    expect(editTogether(steps, { draft: null, rules, editPlan, refuse: () => {} })).toEqual({
      done: null,
    })
    expect(made.map(([kind]) => kind)).toEqual(['setMayAddSetups', 'setMayAddSetups'])
    expect(made[0]![1]?.coalesce).toBeDefined()
    expect(made[1]![1]?.coalesce).toBe(made[0]![1]?.coalesce)
  })

  it('makes none where a step reads a draft there is none of, rather than some of them', () => {
    const { made, editPlan } = edits()
    const steps = [
      { kind: 'setMayAddSetups' as const, mayAddSetups: true },
      () => ({ kind: 'setMayAddSetups' as const, mayAddSetups: false }),
    ]
    expect(editTogether(steps, { draft: null, rules, editPlan, refuse: () => {} })).toBeNull()
    expect(made).toEqual([])
  })
})
