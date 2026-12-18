import { describe, expect, it } from 'vitest'
import {
  MACHINING_KEY,
  MATERIAL_STOCK_KEY,
  OTHER_KEY,
  SETUP_CHARGES_KEY,
  toBaselineLines,
  type PartEstimateResponse,
} from './adapter'
import { costsOf } from '../quotes/quote-lines'
import { billedLines, costCategoryIn, resolveEstimate } from './domain'
import {
  isConvertible,
  withAddedLine,
  withConvertedLine,
  withDuplicatedLine,
  withLinePatch,
  withMovedLine,
  withoutUserLine,
} from './line-patch'
import { newUserLine } from './user-line'
import { DEFAULT_SETTINGS, EMPTY_ESTIMATE_STATE, type EstimateState, type UserLine } from './types'

const state = (overrides: Partial<EstimateState> = {}): EstimateState => ({
  ...EMPTY_ESTIMATE_STATE,
  ...overrides,
})

describe('patching a line', () => {
  it('stores the override against the baseline line', () => {
    expect(withLinePatch(state(), 'setup:1', 'enabled', false).patches).toEqual({
      'setup:1': { enabled: false },
    })
  })

  it('drops the patch once its last field is cleared', () => {
    const disabled = withLinePatch(state(), 'setup:1', 'enabled', false)

    expect(withLinePatch(disabled, 'setup:1', 'enabled', undefined).patches).toEqual({})
  })

  it('writes onto a hand-added line rather than beside it', () => {
    const added = newUserLine('a1', 'setup:1', 0, { name: 'Inspection' })
    const next = withLinePatch(state({ userLines: [added] }), 'user:a1', 'enabled', false)

    expect(next.patches).toEqual({})
    expect(next.userLines[0]!.patch.enabled).toBe(false)
  })

  it('leaves the state it was given alone', () => {
    const before = state()
    withLinePatch(before, 'setup:1', 'enabled', false)

    expect(before.patches).toEqual({})
  })
})

/*
  Two setups at the default $150/hr: the first 144s ($6) and 600s ($25), the second 1200s ($50).
  Each is charged $150 once under Setup Charges, so one part is $81 of machining and $300 of setup.
*/
const action = (idx: number, machiningTime: number) => ({
  actionId: `a${idx}`,
  idx,
  planCase: 'WholePartRoughing',
  toolName: 'endmill',
  machiningTime,
})
const RESPONSE: PartEstimateResponse = {
  partId: 'p',
  planId: 'pl',
  setups: [
    { idx: 0, actions: [action(0, 144), action(1, 600)] },
    { idx: 1, actions: [action(0, 1200)] },
  ],
}
const BASELINE = toBaselineLines(RESPONSE, DEFAULT_SETTINGS)

const resolve = (current: EstimateState) => resolveEstimate(BASELINE, current)
const linesOf = (current: EstimateState) => resolve(current).lines
const lineOf = (current: EstimateState, sourceKey: string) => {
  const found = linesOf(current).find((line) => line.sourceKey === sourceKey)
  if (!found) {
    throw new Error(`No line ${sourceKey}`)
  }
  return found
}
const keysUnder = (current: EstimateState, parentSourceKey: string | null) =>
  linesOf(current)
    .filter((line) => line.parentSourceKey === parentSourceKey)
    .map((line) => line.sourceKey)
/** Ids `c1`, `c2`… in the order they are asked for. */
const ids = () => {
  let count = 0
  return () => `c${++count}`
}
const userLine = (id: string, sortOrder: number, patch: Partial<UserLine['patch']>): UserLine => ({
  id,
  sortOrder,
  patch: { name: id, quantity: 1, ...patch },
})

const move = (
  current: EstimateState,
  sourceKey: string,
  parentSourceKey: string | null,
  beforeSourceKey: string | null,
) => withMovedLine(current, linesOf(current), BASELINE, sourceKey, parentSourceKey, beforeSourceKey)

describe('moving a line', () => {
  it('reorders it among its siblings, writing only its own position', () => {
    const moved = move(state(), 'action:0:1', 'setup:0', 'action:0:0')

    expect(keysUnder(moved, 'setup:0')).toEqual(['action:0:1', 'action:0:0'])
    expect(moved.patches).toEqual({ 'action:0:1': { sortOrder: 10 } })
  })

  it('keeps an analysis line under the parent the analysis gave it', () => {
    const before = state()

    expect(move(before, 'action:0:1', 'setup:1', null)).toBe(before)
    expect(move(before, 'action:0:1', null, null)).toBe(before)
    expect(move(before, 'setup:0', OTHER_KEY, null)).toBe(before)
    expect(move(before, 'setup:0', 'action:0:0', null)).toBe(before)
  })

  it('never moves one of the four groups, not even among themselves', () => {
    const before = state()

    expect(move(before, OTHER_KEY, null, MACHINING_KEY)).toBe(before)
  })

  it('takes a hand-added line under another row, which it is then charged in', () => {
    const timed = state({
      userLines: [
        userLine('h', 9000, {
          valueMode: 'duration',
          durationSeconds: 600,
          parentSourceKey: OTHER_KEY,
        }),
      ],
    })
    const moved = move(timed, 'user:h', 'setup:1', null)

    expect(keysUnder(moved, 'setup:1')).toEqual(['action:1:0', 'user:h'])
    expect(moved.patches).toEqual({})
    expect(moved.userLines[0]).toMatchObject({
      sortOrder: 112,
      patch: { parentSourceKey: 'setup:1' },
    })
    expect(lineOf(moved, 'setup:1').total).toBe(75)
    expect(resolve(moved).totals.extended).toBe(resolve(timed).totals.extended)
  })

  it('never puts a hand-added line at the top level, under itself or under a line beneath it', () => {
    const grouped = state({
      userLines: [
        userLine('g', 9000, { unitPrice: 0, parentSourceKey: OTHER_KEY }),
        userLine('c', 9001, { unitPrice: 5, parentSourceKey: 'user:g' }),
      ],
    })

    expect(move(grouped, 'user:g', null, null)).toBe(grouped)
    expect(move(grouped, 'user:g', 'user:g', null)).toBe(grouped)
    expect(move(grouped, 'user:g', 'user:c', null)).toBe(grouped)
  })

  it('moves a hand-added line a re-plan left at the top level back under a row', () => {
    const orphaned = state({
      userLines: [userLine('o', 9000, { unitPrice: 5, parentSourceKey: 'setup:9' })],
    })
    expect(lineOf(orphaned, 'user:o').parentSourceKey).toBeNull()

    const moved = move(orphaned, 'user:o', OTHER_KEY, null)
    expect(keysUnder(moved, OTHER_KEY)).toEqual(['user:o'])
  })

  it('stores no position once a line is moved back to where the analysis puts it', () => {
    const down = move(state(), 'action:0:0', 'setup:0', null)
    expect(Object.keys(down.patches['action:0:0']!)).toEqual(['sortOrder'])

    const up = move(down, 'action:0:0', 'setup:0', 'action:0:1')
    expect(up.patches).toEqual({})
    expect(keysUnder(up, 'setup:0')).toEqual(['action:0:0', 'action:0:1'])
  })

  it('numbers the siblings again when there is no room between two of them', () => {
    // Hand-added lines numbered by their count share a place once one before them is removed.
    const tied = state({
      userLines: ['a', 'b', 'c'].map((id) => userLine(id, 9000, { parentSourceKey: OTHER_KEY })),
    })
    const moved = move(tied, 'user:c', OTHER_KEY, 'user:b')

    expect(keysUnder(moved, OTHER_KEY)).toEqual(['user:a', 'user:c', 'user:b'])
    expect(moved.userLines.map((line) => [line.id, line.sortOrder])).toEqual([
      ['a', 9000],
      ['b', 9002],
      ['c', 9001],
    ])
    // A hand-added line's place is its own sort order, never a second copy in its patch.
    expect(moved.userLines.every((line) => !('sortOrder' in line.patch))).toBe(true)
  })
})

const duplicate = (current: EstimateState, sourceKey: string) =>
  withDuplicatedLine(current, linesOf(current), sourceKey, ids())

describe('duplicating a line', () => {
  it('adds a copy right after it that costs the same', () => {
    const copied = duplicate(state(), 'action:0:0')

    expect(keysUnder(copied, 'setup:0')).toEqual(['action:0:0', 'user:c1', 'action:0:1'])
    expect(lineOf(copied, 'user:c1')).toMatchObject({
      name: 'Whole part roughing Copy',
      durationSeconds: 144,
      total: 6,
    })
    expect(resolve(copied).totals.extended).toBe(resolve(state()).totals.extended + 6)
  })

  it('copies a setup with its actions under the copy, costing what the setup does', () => {
    const cases: Array<[string, Partial<EstimateState>]> = [
      ['untouched', {}],
      ['with a typed total', { patches: { 'setup:0': { total: 40 } } }],
      ['with a typed rate', { patches: { 'setup:0': { ratePerHour: 200 } } }],
      ['with an action off', { patches: { 'action:0:0': { enabled: false } } }],
      ['with an action priced by hand', { patches: { 'action:0:1': { total: 12 } } }],
      [
        'with a line added at a price',
        {
          userLines: [
            userLine('h', 9000, { quantity: 2, unitPrice: 7.5, parentSourceKey: 'setup:0' }),
          ],
        },
      ],
    ]
    for (const [name, edits] of cases) {
      const before = state(edits)
      const copied = duplicate(before, 'setup:0')
      const source = lineOf(before, 'setup:0')
      const copy = lineOf(copied, 'user:c1')

      expect(copy.total, name).toBe(source.total)
      expect(keysUnder(copied, 'group:machining'), name).toEqual(['setup:0', 'user:c1', 'setup:1'])
      expect(keysUnder(copied, 'user:c1'), name).toHaveLength(keysUnder(before, 'setup:0').length)
      expect(resolve(copied).totals.extended, name).toBeCloseTo(
        resolve(before).totals.extended + source.total,
        2,
      )
    }
  })
})

const add = (current: EstimateState, parentSourceKey: string, id = 'n') =>
  withAddedLine(current, linesOf(current), id, parentSourceKey, 150)

describe('adding a line under a row', () => {
  it('leaves an action costing what it did, then sums what is under it', () => {
    const added = add(state(), 'action:0:1')

    expect(lineOf(added, 'user:n')).toMatchObject({ valueMode: 'duration', durationSeconds: 600 })
    expect(lineOf(added, 'action:0:1').total).toBe(25)

    const edited = withLinePatch(added, 'user:n', 'durationSeconds', 900)
    expect(lineOf(edited, 'action:0:1').total).toBe(37.5)
  })

  it('takes a hand-added line’s price off it, so the lines under it are what it costs', () => {
    const priced = state({
      userLines: [userLine('g', 9000, { unitPrice: 40, parentSourceKey: OTHER_KEY })],
    })
    const added = add(priced, 'user:g')

    expect(lineOf(added, 'user:g').total).toBe(40)
    expect(added.userLines[0]!.patch).not.toHaveProperty('unitPrice')

    const edited = withLinePatch(add(added, 'user:g', 'm'), 'user:n', 'unitPrice', 10)
    expect(lineOf(edited, 'user:g').total).toBe(10)
  })

  it('charges a line under a quote-scoped row once for the quote', () => {
    const added = add(state(), 'setup-charge:0')

    expect(lineOf(added, 'user:n')).toMatchObject({ totalScope: 'quote', unitPrice: 150 })
    expect(resolve(added).totals.extended).toBe(resolve(state()).totals.extended)
  })

  it('starts a line under a group as that group’s lines do', () => {
    expect(add(state(), SETUP_CHARGES_KEY).userLines[0]!.patch).toEqual({
      name: 'Setup 3',
      quantity: 1,
      unitPrice: 150,
      totalScope: 'quote',
      parentSourceKey: SETUP_CHARGES_KEY,
    })
  })

  it('puts it last among the lines already there', () => {
    const later = state({
      userLines: [userLine('late', 9005, { unitPrice: 1, parentSourceKey: OTHER_KEY })],
    })

    expect(keysUnder(add(later, OTHER_KEY), OTHER_KEY)).toEqual(['user:late', 'user:n'])
  })
})

describe('switching a row between $/hr and $/qty', () => {
  const roundTrip = (before: EstimateState, sourceKey: string) => {
    const convert = (current: EstimateState) =>
      withConvertedLine(current, linesOf(current), BASELINE, sourceKey)
    const priced = convert(before)
    return { priced, timed: convert(priced) }
  }

  it('keeps an action’s cost both ways and leaves no patch once it is back', () => {
    const { priced, timed } = roundTrip(state(), 'action:0:0')

    expect(lineOf(priced, 'action:0:0')).toMatchObject({
      valueMode: 'price',
      quantity: 0.04,
      unitPrice: 150,
      total: 6,
    })
    expect(lineOf(timed, 'action:0:0')).toMatchObject({ valueMode: 'duration', total: 6 })
    expect(timed.patches).toEqual({})
  })

  it('keeps a hand-added line’s cost both ways, and the rate typed on it', () => {
    const timed = state({
      userLines: [
        userLine('t', 9000, {
          valueMode: 'duration',
          durationSeconds: 1210,
          ratePerHour: 90,
          parentSourceKey: OTHER_KEY,
        }),
      ],
    })
    const total = lineOf(timed, 'user:t').total
    const trip = roundTrip(timed, 'user:t')

    expect(lineOf(trip.priced, 'user:t')).toMatchObject({ valueMode: 'price', total })
    expect(lineOf(trip.timed, 'user:t')).toMatchObject({
      valueMode: 'duration',
      durationSeconds: 1210,
      ratePerHour: 90,
      total,
    })
  })

  it('gives a fractional analysis time back as it was, costing the same at every step', () => {
    // The adapter does not round the analysis's seconds; whole seconds would store 307 s.
    const baseline = toBaselineLines(
      { partId: 'p', planId: 'pl', setups: [{ idx: 0, actions: [action(0, 307.4)] }] },
      DEFAULT_SETTINGS,
    )
    const resolveIt = (current: EstimateState) => resolveEstimate(baseline, current)
    const convert = (current: EstimateState) =>
      withConvertedLine(current, resolveIt(current).lines, baseline, 'action:0:0')
    const priced = convert(state())
    const timed = convert(priced)
    const totalOf = (current: EstimateState) => resolveIt(current).totals.extended

    expect(totalOf(priced)).toBe(totalOf(state()))
    expect(totalOf(timed)).toBe(totalOf(state()))
    expect(timed.patches).toEqual({})
  })

  it('keeps a fractional time typed on a hand-added line both ways', () => {
    const timed = state({
      userLines: [
        userLine('t', 9000, {
          valueMode: 'duration',
          durationSeconds: 1210.5,
          ratePerHour: 90,
          parentSourceKey: OTHER_KEY,
        }),
      ],
    })
    const total = lineOf(timed, 'user:t').total
    const trip = roundTrip(timed, 'user:t')

    expect(lineOf(trip.priced, 'user:t').total).toBe(total)
    expect(lineOf(trip.timed, 'user:t')).toMatchObject({ durationSeconds: 1210.5, total })
  })

  it('is offered only on a row priced by time or quantity with nothing under it', () => {
    const settings = { ...DEFAULT_SETTINGS, materialPricePerKg: 10, materialDensity: 2700 }
    const block = { length: 100, width: 100, height: 100 }
    const { lines } = resolveEstimate(
      toBaselineLines(RESPONSE, settings, 1, block),
      state(),
      settings,
    )
    const lineOfKey = (key: string) => lines.find((line) => line.sourceKey === key)!
    const hasChildren = (key: string) => lines.some((line) => line.parentSourceKey === key)
    const offered = (key: string) => isConvertible(lineOfKey(key), hasChildren(key))

    expect(offered('action:0:0')).toBe(true)
    expect(offered('setup-charge:0')).toBe(true)
    expect(offered('setup:0')).toBe(false)
    expect(offered(MATERIAL_STOCK_KEY)).toBe(false)
  })
})

describe('a group mixing time and priced lines', () => {
  const convert = (current: EstimateState, sourceKey: string) =>
    withConvertedLine(current, linesOf(current), BASELINE, sourceKey)
  /** What each billed line is charged and counted as. */
  const billed = (current: EstimateState) => {
    const { lines } = resolve(current)
    const categoryOf = costCategoryIn(lines)
    return billedLines(lines).map((line) => [line.sourceKey, line.total, categoryOf(line)])
  }

  it('keeps a setup with one operation converted to $/qty a time, and Machining with it', () => {
    const priced = convert(state(), 'action:0:0')

    expect(resolve(priced).totals.extended).toBe(resolve(state()).totals.extended)
    // The converted line still carries its 144 s; only the times under each group count.
    expect(lineOf(priced, 'action:0:0')).toMatchObject({ valueMode: 'price', durationSeconds: 144 })
    expect(lineOf(priced, 'setup:0')).toMatchObject({
      valueMode: 'duration',
      durationSeconds: 600,
      ratePerHour: 150,
      total: 31,
    })
    expect(lineOf(priced, MACHINING_KEY)).toMatchObject({
      valueMode: 'duration',
      durationSeconds: 1800,
      ratePerHour: 150,
      total: 81,
    })
  })

  it('bills the converted operation on its own, as other, and the rest as machining', () => {
    const priced = convert(state(), 'action:0:0')

    expect(billed(priced)).toEqual([
      ['action:0:0', 6, 'other'],
      ['action:0:1', 25, 'machining'],
      ['setup:1', 50, 'machining'],
      ['group:materials', 0, 'material'],
      ['group:setup-charges', 300, 'setup'],
      ['group:other', 0, 'other'],
    ])
    expect(resolve(priced).totals).toMatchObject({ machining: 75, generic: 6, setup: 300 })
    expect(costsOf(resolve(priced), 150)).toMatchObject({
      machining: 75,
      machiningSeconds: 1800,
      otherPerPart: 6,
      perRun: 300,
    })
  })

  it('bills a total typed on the setup as typed', () => {
    const typed = withLinePatch(convert(state(), 'action:0:0'), 'setup:0', 'total', 40)

    expect(lineOf(typed, 'setup:0')).toMatchObject({ valueMode: 'duration', total: 40 })
    expect(billed(typed).slice(0, 1)).toEqual([[MACHINING_KEY, 90, 'machining']])
    expect(resolve(typed).totals).toMatchObject({ machining: 90, generic: 0 })
  })

  it('treats a priced line added by hand and moved under a setup as a converted one', () => {
    const added = state({
      userLines: [userLine('p', 9000, { unitPrice: 6, parentSourceKey: OTHER_KEY })],
    })
    const moved = move(added, 'user:p', 'setup:0', null)

    expect(lineOf(moved, 'setup:0')).toMatchObject({
      valueMode: 'duration',
      durationSeconds: 744,
      total: 37,
    })
    expect(billed(moved).slice(0, 4)).toEqual([
      ['action:0:0', 6, 'machining'],
      ['action:0:1', 25, 'machining'],
      ['user:p', 6, 'other'],
      ['setup:1', 50, 'machining'],
    ])
    expect(resolve(moved).totals).toEqual(resolve(added).totals)
  })
})

describe('removing a hand-added line', () => {
  it('removes the lines added under it, and leaves the rest', () => {
    const grouped = state({
      userLines: [
        userLine('g', 9000, { unitPrice: 0, parentSourceKey: OTHER_KEY }),
        userLine('c', 9001, { unitPrice: 5, parentSourceKey: 'user:g' }),
        userLine('k', 9002, { unitPrice: 5, parentSourceKey: OTHER_KEY }),
      ],
    })
    const removed = withoutUserLine(grouped, linesOf(grouped), 'g')

    expect(removed.userLines.map((line) => line.id)).toEqual(['k'])
  })
})
