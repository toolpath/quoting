import { describe, expect, it } from 'vitest'
import { MACHINING_KEY, OTHER_KEY, toBaselineLines, type PartEstimateResponse } from '../adapter'
import { toCsv } from '../csv'
import { resolveEstimate } from '../domain'
import { feedPercent, parseFeedOverride } from '../feed-override'
import { DEFAULT_SETTINGS, type EstimateState } from '../types'
import { optionCostsFor } from '../../quotes/quote-lines'
import { priceOption } from '../../quotes/offer'
import { focusOperations, parseToolPrice, programCatalog } from './catalog'
import {
  closeProgramOperation,
  emptyProgramSelection,
  pickProgramFocus,
  pickProgramOperation,
} from './selection'

const baseline: PartEstimateResponse = {
  partId: 'part',
  planId: 'plan',
  setups: [
    {
      idx: 4,
      actions: [
        {
          actionId: 'a',
          idx: 13,
          machiningTime: 100,
          toolName: 'a',
          toolKey: 'stable',
          featureTags: ['Custom'],
        },
      ],
    },
  ],
  dfmAdjustments: { a: { addSeconds: 20, factor: 1, rules: [] } },
}

const settings = {
  ...DEFAULT_SETTINGS,
  feedOverride: 0.5,
  toolChangeSeconds: 10,
  ratePerHour: 144,
  setupChargePerSetup: 30,
  nre: 0,
  materialPricePerKg: 0,
}

const state: EstimateState = {
  quantity: 6,
  patches: {},
  userLines: [
    {
      id: 'tool',
      fromTool: 'stable',
      sortOrder: 9000,
      patch: {
        name: 'Tool',
        parentSourceKey: OTHER_KEY,
        unitPrice: 12.5,
        quantity: 1,
        totalScope: 'quote',
      },
    },
  ],
}

const resolve = (edits: EstimateState = state) =>
  resolveEstimate(toBaselineLines(baseline, settings, edits.quantity), edits, settings)

describe('Feed override and tool charges', () => {
  it.each([
    ['10', 0.1],
    ['300%', 3],
    [' 80.25 % ', 0.803],
    ['92,5%', 0.925],
    ['0', null],
    ['9.999', null],
    ['300.1', null],
    ['80rpm', null],
    ['NaN', null],
  ])('parses %s', (value, expected) => expect(parseFeedOverride(value)).toBe(expected))
  it('prices the DFM adjustment before scaling and preserves the actual clock and one-time charges', () => {
    const priced = resolve()
    const program = programCatalog(baseline, priced.lines)
    expect(program.operations[0]).toMatchObject({ seconds: 250, total: 100, folder: 'setup:4' })
    expect(program.cycleSeconds * state.quantity).toBe(1500)
    expect(priced.totals.extended).toBe(102.5)
    expect(priced.totals.extended / state.quantity).toBeCloseTo(17.08333)
    expect(toCsv(priced, 'in')).toContain(`Machining Time (Feed override ${feedPercent(0.5)})`)
    for (const pieces of [1, 6, 10]) {
      const offerCosts = optionCostsFor(
        { response: baseline, settings, state, sizeMm: null, body: null },
        pieces,
      )
      expect(priceOption(offerCosts, pieces, 0, { markupPercent: 0 }).total).toBe(
        42.5 + 10 * pieces,
      )
      expect(resolve({ ...state, quantity: pieces }).totals.extended).toBe(42.5 + 10 * pieces)
    }
  })
  it('preserves a typed operation duration and keeps group overrides out of the program cycle', () => {
    const typed = resolve({ ...state, patches: { 'action:4:13': { durationSeconds: 80 } } })
    expect(programCatalog(baseline, typed.lines).operations[0]).toMatchObject({
      seconds: 80,
      total: 100,
    })
    expect(typed.totals.extended).toBe(61.7)
    const group = resolve({ ...state, patches: { [MACHINING_KEY]: { durationSeconds: 300 } } })
    expect(group.lines.find((line) => line.sourceKey === MACHINING_KEY)?.durationSeconds).toBe(300)
    expect(programCatalog(baseline, group.lines).cycleSeconds).toBe(250)
  })
  it.each([
    ['', null],
    ['0', 0],
    ['12.50', 12.5],
    ['-1', null],
    ['10one', null],
    ['Infinity', null],
  ])('validates a charge of %s', (value, expected) => expect(parseToolPrice(value)).toBe(expected))
})

describe('operation directions', () => {
  const tilt = { x: 0, y: 0.5, z: Math.sqrt(3) / 2 }
  const upright = { x: 0, y: 0, z: 1 }
  /** A 3+2 setup: the part held one way, one action cut from a tilt and one not. */
  const threePlusTwo: PartEstimateResponse = {
    ...baseline,
    setups: [
      {
        idx: 1,
        direction: upright,
        actions: [
          {
            actionId: 'tilted',
            idx: 0,
            machiningTime: 10,
            toolName: 't',
            toolKey: 'stable',
            direction: tilt,
          },
          { actionId: 'plain', idx: 1, machiningTime: 10, toolName: 't', toolKey: 'stable' },
        ],
      },
    ],
  }

  const operations = () => {
    const edits = { quantity: 1, patches: {}, userLines: [] }
    const { lines } = resolveEstimate(toBaselineLines(threePlusTwo, settings, 1), edits, settings)
    return programCatalog(threePlusTwo, lines).operations
  }

  it('points the tool along the action’s own direction, its setup’s where it has none', () => {
    const [tilted, plain] = operations()
    expect(tilted?.direction).toEqual(tilt)
    expect(plain?.direction).toEqual(upright)
  })

  it('holds the part by the setup’s direction whatever tilt the action is cut from', () => {
    expect(operations().map((operation) => operation.setupDirection)).toEqual([upright, upright])
  })
})

describe('program focus', () => {
  it.each([
    { kind: 'folder', key: 'setup:4' },
    { kind: 'tool', key: 'stable' },
    { kind: 'feature', key: 'custom' },
  ] as const)('keeps $kind identity when all memberships are the same', (focus) => {
    const catalog = programCatalog(baseline, resolve().lines)
    const selected = pickProgramFocus(catalog, emptyProgramSelection, focus, () => true)
    expect(selected.focus).toEqual(focus)
    expect(focusOperations(catalog, focus).map((op) => op.sourceKey)).toEqual(['action:4:13'])
    expect(selected.current).toBe(focus.kind === 'feature' ? 'action:4:13' : null)
    const current = pickProgramOperation(catalog, selected, 'action:4:13')
    expect(current.focus).toEqual(focus)
    expect(closeProgramOperation(catalog, current).focus).toEqual(
      focus.kind === 'feature' ? null : focus,
    )
  })
})
