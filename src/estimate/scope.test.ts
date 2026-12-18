import { describe, expect, it } from 'vitest'
import { costsOf, priceLine } from '../quotes/quote-lines'
import { pricePresentationLine, quoteCostTotals } from '../quotes/quote-presentation'
import { breakdownRows, DEFAULT_PRICING } from '../quotes/quote-pricing'
import {
  MATERIAL_STOCK_KEY,
  MATERIALS_KEY,
  OTHER_KEY,
  SETUP_CHARGES_KEY,
  toBaselineLines,
  type PartEstimateResponse,
} from './adapter'
import { billedLines, resolveEstimate } from './domain'
import { newUserLine } from './user-line'
import {
  DEFAULT_SETTINGS,
  EMPTY_ESTIMATE_STATE,
  type EstimateSettings,
  type EstimateState,
  type LinePatch,
} from './types'

const RESPONSE: PartEstimateResponse = {
  partId: 'p',
  planId: 'pl',
  setups: [
    {
      idx: 0,
      actions: [
        {
          actionId: 'a',
          idx: 0,
          planCase: 'WholePartRoughing',
          toolName: 'endmill',
          machiningTime: 3600,
        },
      ],
    },
  ],
}
const BLOCK = { length: 100, width: 100, height: 100 }

const price = (
  overrides: Partial<EstimateSettings>,
  quantity: number,
  state: Partial<EstimateState> = {},
) => {
  const settings = { ...DEFAULT_SETTINGS, ratePerHour: 25, setupChargePerSetup: 150, ...overrides }
  const lines = toBaselineLines(RESPONSE, settings, quantity, BLOCK)
  return resolveEstimate(lines, { ...EMPTY_ESTIMATE_STATE, ...state, quantity }, settings)
}
const userLine = (parent: string, patch: Partial<LinePatch> = {}, id = 'u') => {
  const line = newUserLine(id, parent, 0)
  Object.assign(line.patch, { unitPrice: 5 }, patch)
  return line
}
/** A hand-added line with lines under it and no price of its own, so it sums them. */
const userGroup = (parent: string, id: string) => {
  const line = newUserLine(id, parent, 0)
  delete line.patch.unitPrice
  return line
}
const STOCK = { materialPricePerKg: 10, materialDensity: 2.7 }

describe('a charge is billed at its own scope', () => {
  it('charges NRE once, whatever the quantity', () => {
    expect(price({}, 10).totals.extended).toBe(400)
    expect(price({ nre: 25 }, 10).totals.extended).toBe(425)
    expect(price({ nre: 25 }, 100).totals.extended - price({}, 100).totals.extended).toBe(25)
  })

  it('charges a hand-added line under Other Items on every part', () => {
    const estimate = price({}, 10, { userLines: [userLine(OTHER_KEY)] })
    expect(estimate.totals.extended).toBe(450)
  })

  it('charges a per-part line under Materials on every part, beside the quote-scoped stock', () => {
    const without = price(STOCK, 10).totals.extended
    const estimate = price(STOCK, 10, { userLines: [userLine(MATERIALS_KEY)] })
    expect(estimate.totals.extended).toBeCloseTo(without + 50, 2)
  })

  it('counts a hand-added line under Materials as material, with the stock line on or off', () => {
    const settings = { ...DEFAULT_SETTINGS, ratePerHour: 25, setupChargePerSetup: 150, ...STOCK }
    const stock = price(STOCK, 10).totals.material
    expect(stock).toBeGreaterThan(0)
    const cases: Array<[EstimateState['patches'], number]> = [
      [{}, stock + 5],
      [{ [MATERIAL_STOCK_KEY]: { enabled: false } }, 5],
    ]
    for (const [patches, material] of cases) {
      const state = { ...EMPTY_ESTIMATE_STATE, patches, userLines: [userLine(MATERIALS_KEY)] }
      const estimate = price(STOCK, 10, state)
      expect(estimate.totals.material).toBeCloseTo(material, 2)
      expect(estimate.totals.generic).toBe(0)
      const line = pricePresentationLine(
        { id: 'p', name: 'P', material: null, size: null },
        { response: RESPONSE, settings, state, sizeMm: BLOCK },
        10,
      )
      expect(quoteCostTotals(line.details).other).toBe(0)
    }
  })

  it('charges a quantity typed on a mixed group to the lines billed under it', () => {
    const userLines = [userLine(MATERIALS_KEY)]
    const once = price(STOCK, 10, { userLines })
    const twice = price(STOCK, 10, { userLines, patches: { [MATERIALS_KEY]: { quantity: 2 } } })
    const materials = twice.lines.find((line) => line.sourceKey === MATERIALS_KEY)
    expect(twice.totals.material).toBeCloseTo(materials?.total ?? 0, 2)
    expect(twice.totals.extended - 400).toBeCloseTo(2 * (once.totals.extended - 400), 2)
  })

  it('charges NRE once beside a per-part line', () => {
    const estimate = price({ nre: 25 }, 10, { userLines: [userLine(OTHER_KEY)] })
    expect(estimate.totals.extended).toBe(400 + 25 + 50)
  })

  it('bills a hand-typed group price as typed, at the group scope', () => {
    const estimate = price({ nre: 25 }, 10, { patches: { [OTHER_KEY]: { total: 40 } } })
    expect(estimate.totals.extended).toBe(400 + 40)
  })

  it('bills a group of one scope as one line, so machining is not re-summed from its leaves', () => {
    const estimate = price({ nre: 25 }, 10)
    expect(billedLines(estimate.lines).map((line) => line.sourceKey)).toEqual([
      'group:machining',
      'group:materials',
      'group:setup-charges',
      'group:other',
    ])
  })

  it('bills the children of a mixed group, not the group', () => {
    const estimate = price({ nre: 25 }, 10, { userLines: [userLine(OTHER_KEY)] })
    const keys = billedLines(estimate.lines).map((line) => line.sourceKey)
    expect(keys).not.toContain('group:other')
    expect(keys).toContain('other:nre')
    expect(keys).toContain('user:u')
  })

  it('ignores disabled children', () => {
    const estimate = price({ nre: 25 }, 10, {
      userLines: [userLine(OTHER_KEY, { enabled: false })],
    })
    expect(estimate.totals.extended).toBe(425)
  })

  it('bills a group as one quote-scoped line when its only per-part child is disabled', () => {
    const estimate = price({ nre: 25 }, 10, {
      userLines: [userLine(OTHER_KEY, { enabled: false })],
    })
    expect(estimate.totals.extended).toBe(400 + 25)
    expect(billedLines(estimate.lines).map((line) => line.sourceKey)).toContain(OTHER_KEY)
  })

  it('bills each line at its own scope under a mixed group nested in another', () => {
    const estimate = price({}, 10, {
      userLines: [
        userGroup(OTHER_KEY, 'g'),
        userLine('user:g', { unitPrice: 5 }, 'a'),
        userLine('user:g', { unitPrice: 7, totalScope: 'quote' }, 'b'),
      ],
    })
    const keys = billedLines(estimate.lines).map((line) => line.sourceKey)
    expect(keys).not.toContain(OTHER_KEY)
    expect(keys).not.toContain('user:g')
    expect(keys).toEqual(expect.arrayContaining(['user:a', 'user:b']))
    expect(estimate.totals.extended).toBe(400 + 50 + 7)
  })

  it('bills a group of one scope inside a mixed group as one line', () => {
    const estimate = price({}, 10, {
      userLines: [
        userGroup(OTHER_KEY, 'g'),
        userLine('user:g', { unitPrice: 5 }, 'a'),
        userLine('user:g', { unitPrice: 3 }, 'b'),
        userLine(OTHER_KEY, { unitPrice: 7, totalScope: 'quote' }, 'q'),
      ],
    })
    const keys = billedLines(estimate.lines).map((line) => line.sourceKey)
    expect(keys).toEqual(expect.arrayContaining(['user:g', 'user:q']))
    expect(keys).not.toContain('user:a')
    expect(estimate.totals.extended).toBe(400 + 80 + 7)
  })

  it('counts a per-part line under Setup Charges as a setup charge, and charges it per part', () => {
    const estimate = price({}, 10, {
      userLines: [userLine(SETUP_CHARGES_KEY, { totalScope: 'perPart' })],
    })
    expect(estimate.totals.extended).toBe(450)
    expect(estimate.totals.setup).toBe(155)
    expect(estimate.totals.generic).toBe(0)
  })

  it('splits what is billed into buckets that add up to all of it', () => {
    for (const state of [
      {},
      { userLines: [userLine(OTHER_KEY)] },
      { userLines: [userLine(MATERIALS_KEY), userLine(OTHER_KEY, { totalScope: 'quote' }, 'v')] },
    ]) {
      const { totals } = price({ nre: 25, ...STOCK }, 10, state)
      const buckets = totals.machining + totals.material + totals.setup + totals.generic
      expect(buckets).toBeCloseTo(totals.perPart + (totals.extended - totals.perPart * 10), 1)
    }
  })

  it('spreads NRE over the run in a price break, like any charge made once', () => {
    const estimate = price({ nre: 25 }, 10)
    const costs = costsOf(estimate, 25)
    expect(costs.otherPerPart).toBe(0)
    expect(costs.perRun).toBe(150 + 25)
    const rows = breakdownRows(costs, {
      ...DEFAULT_PRICING,
      quantities: [10, 100],
      maxDiscountPercent: 0,
    })
    expect(rows[0]!.total).toBe(425)
    expect(rows[1]!.priceEach).toBeCloseTo(25 + (150 + 25) / 100, 2)
  })

  it('agrees with the price-break table at the quantity it was estimated for', () => {
    const estimate = price({ nre: 25, ...STOCK }, 10, { userLines: [userLine(MATERIALS_KEY)] })
    const rows = breakdownRows(costsOf(estimate, 25), {
      ...DEFAULT_PRICING,
      quantities: [10],
      maxDiscountPercent: 0,
    })
    expect(rows[0]!.total).toBeCloseTo(estimate.totals.extended, 1)
  })
})

describe('every surface prices a mixed estimate the same', () => {
  const settings = {
    ...DEFAULT_SETTINGS,
    ratePerHour: 25,
    setupChargePerSetup: 150,
    nre: 25,
    ...STOCK,
  }
  const state = {
    ...EMPTY_ESTIMATE_STATE,
    quantity: 10,
    userLines: [
      userLine(MATERIALS_KEY),
      userLine(OTHER_KEY, { unitPrice: 12, totalScope: 'quote' }, 'v'),
    ],
  }
  const source = { response: RESPONSE, settings, state, sizeMm: BLOCK }
  it('agrees on the total: estimate table, checkout and the quote document', () => {
    const estimate = resolveEstimate(
      toBaselineLines(RESPONSE, settings, 10, BLOCK),
      state,
      settings,
    )
    const line = pricePresentationLine(
      { id: 'p', name: 'P', material: null, size: null },
      source,
      10,
    )
    expect(priceLine('p', 'P', source, 10).total).toBe(estimate.totals.extended)
    expect(line.total).toBe(estimate.totals.extended)
    const details = Object.values(quoteCostTotals(line.details))
    expect(details.reduce((sum, amount) => sum + amount, 0)).toBeCloseTo(line.total, 2)
  })
})
