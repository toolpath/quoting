import { describe, expect, it } from 'vitest'
import { DEFAULT_PROFILE_DELIVERIES } from './offer'
import type { EstimateStatePayload } from '../api'
import type { PartEstimateResponse } from '../estimate/adapter'
import { resolvePayload } from '../estimate/load-estimate'
import { formatCostTotal, partFigures, totalFigures } from './part-figures'

/** Two setups, a minute each. */
const RESPONSE: PartEstimateResponse = {
  partId: 'part',
  planId: 'plan',
  setups: [
    {
      idx: 0,
      direction: { x: 0, y: 0, z: 1 },
      actions: [
        { actionId: 'a', idx: 0, planCase: 'FinishFacing', toolName: 'A', machiningTime: 60 },
      ],
    },
    {
      idx: 1,
      direction: { x: 0, y: 0, z: -1 },
      actions: [{ actionId: 'b', idx: 0, planCase: 'Chamfer2d', toolName: 'B', machiningTime: 60 }],
    },
  ],
}

/**
 * A part priced at a dollar a second, with no tool change, base cost or material to muddy the sums:
 * each piece is its two minutes, and each setup a flat $50 for the run.
 */
const payload = (overrides: Partial<EstimateStatePayload> = {}): EstimateStatePayload => ({
  stock: { policy: null, profileId: null, version: 0 },
  state: { kind: 'priced', review: 'new', edited: false },
  dfm: null,
  assemblyQuantity: 3,
  count: 1,
  quantity: 3,
  feedOverride: null,
  patches: {},
  userLines: [],
  baseline: RESPONSE as unknown as Record<string, unknown>,
  baselineFetchedAt: null,
  completedAt: null,
  locked: false,
  sizeMm: null,
  estimateProfile: {
    id: 'rates',
    name: 'Rates',
    machiningRatePerHour: 3600,
    feedOverride: 1,
    nre: 0,
    setupCost: 50,
    templateId: null,
    deliveries: DEFAULT_PROFILE_DELIVERIES,
  },
  ownEstimateProfileId: null,
  material: null,
  machineProfile: {
    id: 'mill',
    name: 'Mill',
    maxRpm: 10000,
    toolChangeSeconds: 0,
    processes: ['3axis', '3+2'],
    maxTiltDeg: 90,
  },
  toolCrib: [],
  currency: 'USD',
  toolUnits: null,
  offer: null,
  deliveryMode: null,
  ...overrides,
})

describe('a part’s figures', () => {
  it('gives the time and cost both for a piece and for the run', () => {
    expect(partFigures(resolvePayload(payload()))).toMatchObject({
      priced: true,
      quantity: 3,
      secondsEach: 120,
      secondsTotal: 360,
      // The quote's price each is the per-part charges; the run's two setups are in the total.
      costEach: 120,
      costTotal: 120 * 3 + 50 * 2,
    })
  })

  it('says how many ways up the part is cut, and with how many tools', () => {
    const figures = partFigures(resolvePayload(payload()))
    expect(figures.directions).toEqual([
      { x: 0, y: 0, z: 1 },
      { x: 0, y: 0, z: -1 },
    ])
    expect(figures.tools).toBe(2)
  })

  it('counts a direction once and a tool once, and nothing switched off', () => {
    const action = (actionId: string, idx: number, toolName: string) => ({
      actionId,
      idx,
      planCase: 'FinishFacing',
      toolName,
      machiningTime: 60,
    })
    const baseline: PartEstimateResponse = {
      partId: 'part',
      planId: 'plan',
      setups: [
        // Two passes with one tool.
        {
          idx: 0,
          direction: { x: 0, y: 0, z: 1 },
          actions: [action('a', 0, 'A'), action('a2', 1, 'A')],
        },
        // Its second pass is switched off, so tool C is not counted.
        {
          idx: 1,
          direction: { x: 0, y: 0, z: -1 },
          actions: [action('b', 0, 'B'), action('c', 1, 'C')],
        },
        // The same way up as the first setup.
        { idx: 2, direction: { x: 0, y: 0, z: 1 }, actions: [action('d', 0, 'A')] },
        // Switched off, though its pass's own box is still on.
        { idx: 3, direction: { x: 1, y: 0, z: 0 }, actions: [action('e', 0, 'E')] },
        // On, but its only pass is off: it cuts nothing.
        { idx: 4, direction: { x: -1, y: 0, z: 0 }, actions: [action('f', 0, 'F')] },
      ],
    }
    const figures = partFigures(
      resolvePayload(
        payload({
          baseline: baseline as unknown as Record<string, unknown>,
          patches: {
            'action:1:1': { enabled: false },
            'setup:3': { enabled: false },
            'action:4:0': { enabled: false },
          },
        }),
      ),
    )
    expect(figures.directions).toEqual([
      { x: 0, y: 0, z: 1 },
      { x: 0, y: 0, z: -1 },
    ])
    expect(figures.tools).toBe(2)
  })

  it('leaves out what sits under a switched-off hold, as the price does', () => {
    const action = (actionId: string, toolName: string, toolKey?: string) => ({
      actionId,
      idx: 0,
      planCase: 'FinishFacing',
      toolName,
      ...(toolKey ? { toolKey } : {}),
      machiningTime: 60,
    })
    const baseline: PartEstimateResponse = {
      partId: 'part',
      planId: 'plan',
      setups: [
        // Two tools that share a name are two tools, as the Estimate tab numbers them.
        {
          idx: 0,
          direction: { x: 0, y: 0, z: 1 },
          actions: [action('a', 'A', 'a-short'), { ...action('a2', 'A', 'a-long'), idx: 1 }],
        },
        { idx: 1, direction: { x: 1, y: 0, z: 0 }, actions: [action('b', 'B')] },
        { idx: 2, direction: { x: 0, y: 1, z: 0 }, actions: [action('c', 'C')] },
      ],
      holds: [{ key: 'turned', name: 'Turned', setupIdxs: [1, 2] }],
    }
    const figures = partFigures(
      resolvePayload(
        payload({
          baseline: baseline as unknown as Record<string, unknown>,
          patches: { 'hold:1': { enabled: false } },
        }),
      ),
    )
    expect(figures.secondsEach).toBe(120)
    expect(figures.directions).toEqual([{ x: 0, y: 0, z: 1 }])
    expect(figures.tools).toBe(2)
  })

  it('is not priced before the machining times are in', () => {
    expect(partFigures(resolvePayload(payload({ baseline: null }))).priced).toBe(false)
  })
})

describe('a quote’s totals', () => {
  it('adds the runs up, keeping currencies apart', () => {
    const usd = partFigures(resolvePayload(payload()))
    const eur = { ...usd, currency: 'EUR' }
    const total = totalFigures([usd, usd, eur])
    expect(total.secondsTotal).toBe(360 * 3)
    expect(total.counted).toBe(3)
    expect(formatCostTotal(total.costTotal)).toBe('$920.00 + €460.00')
  })
})
