import { describe, expect, it } from 'vitest'
import { displayUnit } from './cell'
import {
  calculateTotals,
  checkboxStates,
  enabledToggleKeys,
  resolveEstimate,
  resolveLines,
  resolveSettings,
  subtreeKeys,
} from './domain'
import { EMPTY_ESTIMATE_STATE, type BaselineLine, type EstimateState } from './types'

const line = (
  overrides: Partial<BaselineLine> & Pick<BaselineLine, 'sourceKey'>,
): BaselineLine => ({
  type: 'action',
  enabled: true,
  name: overrides.sourceKey,
  durationSeconds: null,
  quantity: 1,
  ratePerHour: null,
  unitPrice: null,
  valueMode: 'duration',
  totalScope: 'perPart',
  sortOrder: 0,
  parentSourceKey: null,
  ...overrides,
})

/** A setup with two operations under it, at the default $150/hr. */
const BASELINE: Array<BaselineLine> = [
  line({ sourceKey: 'machining', type: 'group', name: 'Machining Time', sortOrder: 0 }),
  line({
    sourceKey: 'op1',
    name: 'Setup 1',
    durationSeconds: 144,
    parentSourceKey: 'machining',
    sortOrder: 1,
  }),
  line({
    sourceKey: 'op2',
    name: 'Setup 2',
    durationSeconds: 671,
    parentSourceKey: 'machining',
    sortOrder: 2,
  }),
]

const state = (overrides: Partial<EstimateState> = {}): EstimateState => ({
  ...EMPTY_ESTIMATE_STATE,
  ...overrides,
})

const find = (lines: ReturnType<typeof resolveLines>, sourceKey: string) => {
  const found = lines.find((candidate) => candidate.sourceKey === sourceKey)
  if (!found) {
    throw new Error(`No line ${sourceKey}`)
  }
  return found
}

describe('rolling children into their parent', () => {
  it('sums a group of durations and prices it at the shared rate', () => {
    const lines = resolveLines(BASELINE, state(), resolveSettings({}))

    // 144 + 671 = 815s at $150/hr.
    expect(find(lines, 'machining').durationSeconds).toBe(815)
    expect(find(lines, 'machining').ratePerHour).toBe(150)
    expect(find(lines, 'machining').total).toBeCloseTo(33.96, 2)
    expect(displayUnit(find(lines, 'machining'), 'rate', 'in')).toBe('/hr')
  })

  it('leaves a group at a mixed rate summing its children instead', () => {
    const mixed = BASELINE.map((candidate) =>
      candidate.sourceKey === 'op2' ? { ...candidate, ratePerHour: 90 } : candidate,
    )

    const group = find(resolveLines(mixed, state(), resolveSettings({})), 'machining')

    expect(group.ratePerHour).toBeNull()
    expect(group.metadata?.mixedRate).toBe(true)
    expect(displayUnit(group, 'rate', 'in')).toBeNull()
    // Each child is rounded to cents on its own and then summed: 144s at $150 is $6.00, and
    // 671s at $90 is $16.7749…, which rounds down to $16.77.
    expect(group.total).toBeCloseTo(6 + 16.77, 2)
  })

  it('stops summing once the parent itself is overridden', () => {
    const lines = resolveLines(
      BASELINE,
      state({ patches: { machining: { durationSeconds: 1800 } } }),
      resolveSettings({}),
    )

    expect(find(lines, 'machining').durationSeconds).toBe(1800)
    expect(find(lines, 'machining').total).toBeCloseTo(75, 2)
    // The children keep their own numbers; only the roll-up is displaced.
    expect(find(lines, 'op1').durationSeconds).toBe(144)
  })

  it('takes a patched duration of zero as an edit, not as an absent one', () => {
    const lines = resolveLines(
      BASELINE,
      state({ patches: { op1: { durationSeconds: 0 } } }),
      resolveSettings({}),
    )

    expect(find(lines, 'op1').total).toBe(0)
    expect(find(lines, 'machining').durationSeconds).toBe(671)
  })

  it('sums children rather than recomputing when a child total was overridden', () => {
    const lines = resolveLines(
      BASELINE,
      state({ patches: { op1: { total: 100 } } }),
      resolveSettings({}),
    )

    // Recomputing from 815s would discard the $100 the person typed.
    expect(find(lines, 'machining').total).toBeCloseTo(100 + 27.96, 2)
  })

  /**
   * The same rule, one level further down — which is where the API's own trees put an action.
   *
   * Only the edited line records an override, so a group two above it sees a child that looks
   * untouched. Reading "does this still follow from its time" off the figures is what carries the
   * edit all the way up; asking the immediate child alone let the grandparent recompute from
   * seconds and quietly drop it.
   */
  it('carries a hand-priced action up past the group holding it', () => {
    const NESTED: Array<BaselineLine> = [
      line({ sourceKey: 'machining', type: 'group', name: 'Machining Time', sortOrder: 0 }),
      line({ sourceKey: 'op1', type: 'group', name: 'Operation 1', parentSourceKey: 'machining' }),
      line({ sourceKey: 'a1', durationSeconds: 144, parentSourceKey: 'op1', sortOrder: 1 }),
      line({ sourceKey: 'a2', durationSeconds: 671, parentSourceKey: 'op1', sortOrder: 2 }),
    ]

    const untouched = resolveLines(NESTED, state(), resolveSettings({}))
    expect(find(untouched, 'machining').total).toBeCloseTo(33.96, 2)

    const lines = resolveLines(
      NESTED,
      state({ patches: { a1: { total: 100 } } }),
      resolveSettings({}),
    )

    expect(find(lines, 'op1').total).toBeCloseTo(100 + 27.96, 2)
    expect(find(lines, 'machining').total).toBeCloseTo(100 + 27.96, 2)
    // The time is untouched: pricing an action by hand says nothing about how long it takes.
    expect(find(lines, 'machining').durationSeconds).toBe(815)
  })
})

describe('a rate typed on a parent', () => {
  /** A part over the machining group, over a setup with an action, beside a second action. */
  const TREE: Array<BaselineLine> = [
    line({ sourceKey: 'part', type: 'part', valueMode: 'price', sortOrder: 0 }),
    line({
      sourceKey: 'machining',
      type: 'group',
      parentSourceKey: 'part',
      sortOrder: 1,
    }),
    line({ sourceKey: 'setup', type: 'setup', parentSourceKey: 'machining', sortOrder: 2 }),
    line({ sourceKey: 'a1', durationSeconds: 3600, parentSourceKey: 'setup', sortOrder: 3 }),
    line({ sourceKey: 'a2', durationSeconds: 1800, parentSourceKey: 'machining', sortOrder: 4 }),
  ]

  it('reaches every line under it, and the totals move with it', () => {
    const lines = resolveLines(
      TREE,
      state({ patches: { machining: { ratePerHour: 200 } } }),
      resolveSettings({}),
    )

    for (const key of ['machining', 'setup', 'a1', 'a2']) {
      expect(find(lines, key).ratePerHour).toBe(200)
    }
    // An hour and a half at $200/hr, not at the $150 shop rate.
    expect(find(lines, 'a1').total).toBeCloseTo(200, 2)
    expect(find(lines, 'machining').total).toBeCloseTo(300, 2)
    expect(find(lines, 'part').total).toBeCloseTo(300, 2)
  })

  it('stops at a child with a rate of its own, which reaches the lines under it', () => {
    const lines = resolveLines(
      TREE,
      state({ patches: { machining: { ratePerHour: 200 }, setup: { ratePerHour: 90 } } }),
      resolveSettings({}),
    )

    expect(find(lines, 'setup').ratePerHour).toBe(90)
    expect(find(lines, 'a1').ratePerHour).toBe(90)
    expect(find(lines, 'a2').ratePerHour).toBe(200)
    // $90 for the setup's hour, $100 for the half hour at $200.
    expect(find(lines, 'part').total).toBeCloseTo(190, 2)
  })
})

describe('totals', () => {
  const PRICED: Array<BaselineLine> = [
    ...BASELINE,
    line({
      sourceKey: 'materials',
      type: 'material',
      name: 'Materials',
      valueMode: 'price',
      unitPrice: 0.62,
      sortOrder: 3,
    }),
    line({
      sourceKey: 'setup-charge',
      type: 'setup',
      name: 'Setup Charges',
      valueMode: 'price',
      unitPrice: 150,
      quantity: 2,
      totalScope: 'quote',
      sortOrder: 4,
    }),
  ]

  it('separates per-part work from charges paid once', () => {
    const { totals } = resolveEstimate(PRICED, state({ quantity: 10 }))

    expect(totals.machining).toBeCloseTo(33.96, 2)
    expect(totals.material).toBeCloseTo(0.62, 2)
    expect(totals.setup).toBeCloseTo(300, 2)
    expect(totals.perPart).toBeCloseTo(34.58, 2)
    // Ten parts of work, but the setup is paid once.
    expect(totals.extended).toBeCloseTo(34.58 * 10 + 300, 2)
  })

  it('counts quote-scoped stock as material, not as other items', () => {
    const withStock: Array<BaselineLine> = [
      ...PRICED,
      line({
        sourceKey: 'material:stock',
        type: 'material',
        name: 'Aluminum 6061',
        valueMode: 'price',
        unitPrice: 4,
        // Stock for the whole run, the way the profiles build it.
        quantity: 10,
        totalScope: 'quote',
        sortOrder: 5,
      }),
    ]
    const { totals } = resolveEstimate(withStock, state({ quantity: 10 }))

    // $0.62 per part plus $40 of stock for the run.
    expect(totals.material).toBeCloseTo(40.62, 2)
    expect(totals.generic).toBeCloseTo(0, 2)
    // Counted once, at the run scope — not multiplied by the quantity a second time.
    expect(totals.extended).toBeCloseTo(34.58 * 10 + 300 + 40, 2)
  })

  it('bills a subtree at its root, so leaf rounding is not counted twice', () => {
    const { totals } = resolveEstimate(PRICED, state())

    // The group is $33.96; its two children are not added on top of it.
    expect(totals.perPart).toBeCloseTo(34.58, 2)
  })

  it('excludes a disabled line', () => {
    const { totals } = resolveEstimate(
      PRICED,
      state({ patches: { materials: { enabled: false } } }),
    )

    expect(totals.material).toBe(0)
    expect(totals.perPart).toBeCloseTo(33.96, 2)
  })

  it('excludes everything under a disabled parent, whatever the children say', () => {
    const { totals } = resolveEstimate(
      PRICED,
      // The children stay checked; the group is what was excluded.
      state({ patches: { machining: { enabled: false } } }),
    )

    expect(totals.machining).toBe(0)
    expect(totals.perPart).toBeCloseTo(0.62, 2)
  })

  it('treats a quantity below one as one', () => {
    expect(resolveEstimate(PRICED, state({ quantity: 0 })).totals.quantity).toBe(1)
  })
})

describe('lines added by hand', () => {
  it('prices at quantity times unit price and joins the totals', () => {
    const { totals, lines } = resolveEstimate(
      BASELINE,
      state({
        userLines: [
          { id: 'a1', sortOrder: 9, patch: { name: 'Inspection', quantity: 2, unitPrice: 25 } },
        ],
      }),
    )

    expect(find(lines, 'user:a1').total).toBe(50)
    expect(totals.perPart).toBeCloseTo(33.96 + 50, 2)
  })
})

describe('calculateTotals', () => {
  it('counts per-part lines once per part in each bucket of the run, which add up to extended', () => {
    const { totals } = resolveEstimate(
      [
        ...BASELINE,
        line({
          sourceKey: 'materials',
          type: 'material',
          name: 'Materials',
          valueMode: 'price',
          unitPrice: 20,
          totalScope: 'quote',
        }),
      ],
      state({
        quantity: 3,
        userLines: [
          { id: 'a1', sortOrder: 9, patch: { name: 'Inspection', quantity: 1, unitPrice: 25 } },
        ],
      }),
    )

    // Machining and the hand-added line are per part; the stock is bought once for the run.
    expect(totals.run.generic).toBe(75)
    expect(totals.run.material).toBe(20)
    expect(totals.run.machining).toBeCloseTo(totals.machining * 3, 2)
    const { machining, material, setup, generic } = totals.run
    expect(machining + material + setup + generic).toBeCloseTo(totals.extended, 2)
  })

  it('has nothing to total when there are no lines', () => {
    expect(calculateTotals([], 1)).toMatchObject({ perPart: 0, extended: 0, quantity: 1 })
  })
})

describe('a setup and everything under it', () => {
  it('lists the setup first, then its actions, then theirs', () => {
    const lines = resolveLines(
      [
        ...BASELINE,
        line({ sourceKey: 'op1:a', parentSourceKey: 'op1', durationSeconds: 60, sortOrder: 3 }),
        line({ sourceKey: 'op1:b', parentSourceKey: 'op1', durationSeconds: 60, sortOrder: 4 }),
        line({ sourceKey: 'op1:a:i', parentSourceKey: 'op1:a', durationSeconds: 60, sortOrder: 5 }),
      ],
      EMPTY_ESTIMATE_STATE,
      resolveSettings({}),
    )

    expect(subtreeKeys(lines, 'op1')).toEqual(['op1', 'op1:a', 'op1:a:i', 'op1:b'])
  })

  it('is just the line when nothing is under it', () => {
    const lines = resolveLines(BASELINE, EMPTY_ESTIMATE_STATE, resolveSettings({}))

    expect(subtreeKeys(lines, 'op2')).toEqual(['op2'])
  })
})

describe('what a checkbox reaches', () => {
  const nested = [
    ...BASELINE,
    line({ sourceKey: 'op1:a', parentSourceKey: 'op1', durationSeconds: 60, sortOrder: 3 }),
    line({ sourceKey: 'op1:a:i', parentSourceKey: 'op1:a', durationSeconds: 60, sortOrder: 4 }),
  ]

  it('clears a setup and everything under it', () => {
    const lines = resolveLines(nested, EMPTY_ESTIMATE_STATE, resolveSettings({}))

    expect(enabledToggleKeys(lines, 'op1', false)).toEqual(['op1', 'op1:a', 'op1:a:i'])
  })

  it('ticks a cleared setup back on when an action under it is ticked', () => {
    const lines = resolveLines(
      nested,
      {
        ...EMPTY_ESTIMATE_STATE,
        patches: {
          op1: { enabled: false },
          'op1:a': { enabled: false },
          machining: { enabled: false },
        },
      },
      resolveSettings({}),
    )

    expect(enabledToggleKeys(lines, 'op1:a:i', true)).toEqual([
      'op1:a:i',
      'op1:a',
      'op1',
      'machining',
    ])
  })

  it('leaves a setup that is already on alone', () => {
    const lines = resolveLines(nested, EMPTY_ESTIMATE_STATE, resolveSettings({}))

    expect(enabledToggleKeys(lines, 'op1:a', true)).toEqual(['op1:a', 'op1:a:i'])
  })

  it('does not clear a setup when one action under it is cleared', () => {
    const lines = resolveLines(nested, EMPTY_ESTIMATE_STATE, resolveSettings({}))

    expect(enabledToggleKeys(lines, 'op1:a:i', false)).toEqual(['op1:a:i'])
  })
})

describe('what a checkbox shows', () => {
  const nested = [
    ...BASELINE,
    line({ sourceKey: 'op1:a', parentSourceKey: 'op1', durationSeconds: 60, sortOrder: 3 }),
    line({ sourceKey: 'op1:b', parentSourceKey: 'op1', durationSeconds: 60, sortOrder: 4 }),
  ]
  const states = (state: Partial<EstimateState>) =>
    checkboxStates(resolveLines(nested, { ...EMPTY_ESTIMATE_STATE, ...state }, resolveSettings({})))

  it('ticks everything when everything is on', () => {
    expect([...states({}).values()]).toEqual([
      'checked',
      'checked',
      'checked',
      'checked',
      'checked',
    ])
  })

  it('dashes a setup with an action off, and the group above it', () => {
    const shown = states({ patches: { 'op1:a': { enabled: false } } })

    expect(shown.get('op1:a')).toBe('unchecked')
    expect(shown.get('op1:b')).toBe('checked')
    expect(shown.get('op1')).toBe('indeterminate')
    expect(shown.get('machining')).toBe('indeterminate')
    expect(shown.get('op2')).toBe('checked')
  })

  it('dashes a setup that is on with every action off', () => {
    const shown = states({ patches: { 'op1:a': { enabled: false }, 'op1:b': { enabled: false } } })

    expect(shown.get('op1')).toBe('indeterminate')
  })

  it('clears a setup that is off whatever its actions say', () => {
    const shown = states({ patches: { op1: { enabled: false } } })

    expect(shown.get('op1')).toBe('unchecked')
    expect(shown.get('op1:a')).toBe('checked')
    expect(shown.get('machining')).toBe('indeterminate')
  })
})

describe('the order lines come back in', () => {
  const OTHER = line({ sourceKey: 'other', type: 'generic', valueMode: 'price', sortOrder: 3 })
  const ADDED = {
    id: 'u',
    sortOrder: 9000,
    patch: {
      name: 'Deburr',
      quantity: 1,
      valueMode: 'duration' as const,
      durationSeconds: 60,
      parentSourceKey: 'machining',
    },
  }

  it('is the tree: each line followed by the lines under it, each level in sort order', () => {
    const lines = resolveLines(
      [...BASELINE, OTHER],
      state({ patches: { op2: { sortOrder: 0.5 } }, userLines: [ADDED] }),
      resolveSettings({}),
    )

    expect(lines.map((each) => each.sourceKey)).toEqual([
      'machining',
      'op2',
      'op1',
      'user:u',
      'other',
    ])
  })

  it('keeps moved lines in place among the ones a re-plan leaves, and loses no line', () => {
    const edits = state({
      patches: { op2: { sortOrder: 0.5 } },
      userLines: [{ ...ADDED, patch: { ...ADDED.patch, parentSourceKey: 'op3' } }],
    })
    // The re-plan changes a time, drops op3, which a line was added under, and adds op4.
    const replanned = [
      BASELINE[0]!,
      { ...BASELINE[1]!, durationSeconds: 200 },
      BASELINE[2]!,
      line({ sourceKey: 'op4', durationSeconds: 30, parentSourceKey: 'machining', sortOrder: 4 }),
    ]

    const { lines, totals } = resolveEstimate(replanned, edits)

    expect(lines.map((each) => each.sourceKey)).toEqual([
      'machining',
      'op2',
      'op1',
      'op4',
      'user:u',
    ])
    expect(find(lines, 'user:u').parentSourceKey).toBeNull()
    // 901s of machining at $150/hr, and the minute added by hand: nothing left out of the price.
    expect(totals.extended).toBeCloseTo(37.54 + 2.5, 2)
  })

  it('keeps an analysis line where the analysis puts it, whatever its patch says', () => {
    const { lines } = resolveEstimate(
      BASELINE,
      state({
        patches: { op1: { parentSourceKey: 'op2' } },
        userLines: [{ ...ADDED, patch: { ...ADDED.patch, parentSourceKey: 'op2' } }],
      }),
    )

    expect(find(lines, 'op1').parentSourceKey).toBe('machining')
    expect(find(lines, 'user:u').parentSourceKey).toBe('op2')
  })

  it('ignores a hand-added line stored under itself, rather than walking it forever', () => {
    // Pricing walks up from every line to see whether it is live, so a loop would never return.
    const looped = (id: string, parentSourceKey: string) => ({
      ...ADDED,
      id,
      patch: { ...ADDED.patch, parentSourceKey },
    })
    const { lines } = resolveEstimate(
      BASELINE,
      state({ userLines: [looped('a', 'user:b'), looped('b', 'user:a')] }),
    )

    expect(lines.map((each) => [each.sourceKey, each.parentSourceKey])).toEqual([
      ['machining', null],
      ['op1', 'machining'],
      ['op2', 'machining'],
      ['user:b', null],
      ['user:a', 'user:b'],
    ])
  })
})
