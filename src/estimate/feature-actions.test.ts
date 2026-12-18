import { describe, expect, it } from 'vitest'
import { clickedFeature, featureActions, nextAction, type FeatureAction } from './feature-actions'

const line = (sourceKey: string, name: string, tags: Array<string> | null, parent?: string) => ({
  type: tags ? ('action' as const) : ('setup' as const),
  sourceKey,
  name,
  parentSourceKey: parent ?? null,
  metadata: tags ? { featureTags: tags } : {},
})

const LINES = [
  line('setup:1', 'Setup 1', null),
  line('setup:2', 'Setup 2', null),
  // The table lists Setup 2's action first; the plan cuts Setup 1 first.
  line('a:2:1', 'Finish', ['Pocket1'], 'setup:2'),
  line('a:1:1', 'Rough', ['Pocket1', 'Hole1'], 'setup:1'),
  line('a:1:2', 'Drill', ['Hole1'], 'setup:1'),
  line('a:1:3', 'Chamfer', ['pocket1'], 'setup:1'),
]
const ORDER = [
  { sourceKey: 'a:1:1' },
  { sourceKey: 'a:1:2' },
  { sourceKey: 'a:1:3' },
  { sourceKey: 'a:2:1' },
]

describe('featureActions', () => {
  it('lists the rows that cut each feature, in plan order, named under their setup', () => {
    const actions = featureActions(LINES, ORDER)
    expect(actions.get('pocket1')).toEqual([
      { sourceKey: 'a:1:1', name: 'Setup 1 · Rough' },
      { sourceKey: 'a:1:3', name: 'Setup 1 · Chamfer' },
      { sourceKey: 'a:2:1', name: 'Setup 2 · Finish' },
    ])
    expect(actions.get('hole1')?.map((each) => each.sourceKey)).toEqual(['a:1:1', 'a:1:2'])
  })

  it('keeps a row the plan’s order does not reach, after the rest', () => {
    const actions = featureActions(LINES, ORDER.slice(1))
    expect(actions.get('pocket1')?.map((each) => each.sourceKey)).toEqual([
      'a:1:3',
      'a:2:1',
      'a:1:1',
    ])
  })
})

describe('nextAction', () => {
  const three: Array<FeatureAction> = [
    { sourceKey: 'one', name: '1' },
    { sourceKey: 'two', name: '2' },
    { sourceKey: 'three', name: '3' },
  ]

  it('shows the one action every time where only one cuts the feature', () => {
    const one = three.slice(0, 1)
    const first = nextAction(one, 'P', null)
    expect(first).toEqual({ tag: 'P', sourceKey: 'one' })
    expect(nextAction(one, 'P', first)).toEqual({ tag: 'P', sourceKey: 'one' })
  })

  it('moves to the next of three on each click of the same feature, round to the first', () => {
    let click = nextAction(three, 'P', null)
    const seen = [click?.sourceKey]
    for (let index = 0; index < 3; index += 1) {
      click = nextAction(three, 'p', click)
      seen.push(click?.sourceKey)
    }
    expect(seen).toEqual(['one', 'two', 'three', 'one'])
  })

  it('starts another feature at its first action', () => {
    expect(nextAction(three, 'Q', { tag: 'P', sourceKey: 'two' })).toEqual({
      tag: 'Q',
      sourceKey: 'one',
    })
  })

  it('shows nothing where no action cuts the feature', () => {
    expect(nextAction([], 'P', { tag: 'P', sourceKey: 'one' })).toBeNull()
  })
})

describe('clickedFeature', () => {
  it('reads the most likely feature under the click that an action cuts', () => {
    const actions = featureActions(LINES, ORDER)
    expect(clickedFeature(['Face9', 'Hole1', 'Pocket1'], actions)).toBe('Hole1')
    expect(clickedFeature(['Face9'], actions)).toBeNull()
  })
})
