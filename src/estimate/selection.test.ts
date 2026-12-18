import { describe, expect, it } from 'vitest'
import { expandedTo, modelSelection, selectionCovers } from './selection'
import type { ResolvedLine } from './types'

const line = (sourceKey: string, overrides: Partial<ResolvedLine> = {}): ResolvedLine => ({
  sourceKey,
  type: 'setup',
  enabled: true,
  name: sourceKey,
  durationSeconds: null,
  quantity: 1,
  ratePerHour: null,
  unitPrice: null,
  valueMode: 'price',
  totalScope: 'perPart',
  sortOrder: 0,
  parentSourceKey: null,
  patch: {},
  overriddenFields: [],
  total: 0,
  isUserCreated: false,
  ...overrides,
})

/** A setup billed twice: the work under Machining Time, the fixturing under Setup Charges. */
const LINES = [
  line('setup:0', { metadata: { direction: { x: 0, y: 0, z: 1 } } }),
  line('setup:1'),
  line('setup-charge:0', { metadata: { standsFor: 'setup:0' } }),
  line('setup-charge:1', { metadata: { standsFor: 'setup:1' } }),
]

const keys = (selected: Array<string>): Array<string> =>
  [...modelSelection(LINES, new Set(selected))].sort()

describe('what the model is asked about', () => {
  it('is the row itself, for a row that describes the part', () => {
    expect(keys(['setup:0'])).toEqual(['setup:0'])
  })

  it('is the setup, for the charge billed against it', () => {
    // The point of the whole module: clicking `Setup 1` under Setup Charges lights the part up
    // the same way clicking `Setup 1` under Machining Time does.
    expect(keys(['setup-charge:0'])).toEqual(['setup:0'])
  })

  it('collapses a charge and its setup to one question', () => {
    // Not two: the model would be handed a row with a direction and a row without, and "these
    // disagree" reads as no direction at all.
    expect(keys(['setup:0', 'setup-charge:0'])).toEqual(['setup:0'])
  })

  it('keeps two different setups apart', () => {
    expect(keys(['setup-charge:0', 'setup-charge:1'])).toEqual(['setup:0', 'setup:1'])
  })

  it('leaves a row standing for something that is not there alone', () => {
    const orphan = [line('setup-charge:9', { metadata: { standsFor: 'setup:9' } })]
    expect([...modelSelection(orphan, new Set(['setup-charge:9']))]).toEqual(['setup-charge:9'])
  })

  it('does not hang on a pair standing for each other', () => {
    // A cycle names no subject, so the walk comes back to the row that was clicked. Which row it
    // settles on matters less than that it settles: a highlight is not worth hanging the page for.
    const loop = [
      line('a', { metadata: { standsFor: 'b' } }),
      line('b', { metadata: { standsFor: 'a' } }),
    ]
    expect([...modelSelection(loop, new Set(['a']))]).toEqual(['a'])
  })

  it('has nothing to ask about when nothing is picked', () => {
    expect(keys([])).toEqual([])
  })
})

describe('whether a selection reaches a row', () => {
  /** The Materials group and the stock line under it, as the adapter builds them. */
  const MATERIALS = [
    line('group:materials', { type: 'material' }),
    line('material:stock', { type: 'material', parentSourceKey: 'group:materials' }),
  ]
  const covers = (selected: Array<string>) =>
    selectionCovers(MATERIALS, new Set(selected), 'material:stock')

  it('reaches the row when the row is picked', () => {
    expect(covers(['material:stock'])).toBe(true)
  })

  it('reaches it through the group above it', () => {
    // A group is not a heading — it is what its children come to. Picking `Materials` is picking
    // the stock under it, so the block is drawn for either.
    expect(covers(['group:materials'])).toBe(true)
  })

  it('does not reach it from somewhere else in the table', () => {
    expect(covers(['setup:0'])).toBe(false)
    expect(covers([])).toBe(false)
  })

  it('does not hang on a row parented to itself', () => {
    const loop = [line('a', { parentSourceKey: 'a' })]
    expect(selectionCovers(loop, new Set(['b']), 'a')).toBe(false)
  })
})

describe('opening the groups a row is folded under', () => {
  /** The table's three levels: Machining Time, a setup in it, an action in that. */
  const TREE = [
    line('group:machining'),
    line('setup:0', { parentSourceKey: 'group:machining' }),
    line('action:0:0', { type: 'action', parentSourceKey: 'setup:0' }),
    line('group:materials', { type: 'material' }),
  ]

  it('opens every closed group on the way up, and nothing else', () => {
    const collapsed = new Set(['group:machining', 'setup:0', 'group:materials'])
    expect([...expandedTo(TREE, collapsed, 'action:0:0')]).toEqual(['group:materials'])
  })

  it('leaves the row’s own fold as it was, since the row shows either way', () => {
    const collapsed = new Set(['group:machining', 'setup:0'])
    expect([...expandedTo(TREE, collapsed, 'setup:0')]).toEqual(['setup:0'])
  })

  it('hands back the same set when nothing above the row is closed', () => {
    // So a row already on screen changes nothing, and the table does not render again for it.
    const collapsed = new Set(['group:materials'])
    expect(expandedTo(TREE, collapsed, 'action:0:0')).toBe(collapsed)
    expect(expandedTo(TREE, collapsed, 'not-a-row')).toBe(collapsed)
  })

  it('leaves the set it was given alone', () => {
    const collapsed = new Set(['setup:0'])
    expandedTo(TREE, collapsed, 'action:0:0')
    expect([...collapsed]).toEqual(['setup:0'])
  })

  it('does not hang on rows parented to each other', () => {
    const loop = [line('a', { parentSourceKey: 'b' }), line('b', { parentSourceKey: 'a' })]
    expect([...expandedTo(loop, new Set(['a', 'b']), 'a')]).toEqual(['a'])
  })
})
