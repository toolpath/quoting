import { describe, expect, it } from 'vitest'
import {
  MATERIALS_KEY,
  NRE_KEY,
  OTHER_KEY,
  toBaselineLines,
  type PartEstimateResponse,
} from '../../estimate/adapter'
import { resolveEstimate } from '../../estimate/domain'
import {
  DEFAULT_SETTINGS,
  EMPTY_ESTIMATE_STATE,
  type EstimateSettings,
  type EstimateState,
} from '../../estimate/types'
import { newUserLine } from '../../estimate/user-line'
import { optionCostsOf, priceOption, totalFromPriceEach, type OptionCosts } from './pricing'

/** One setup with an hour of machining, in a 100 mm cube of stock. */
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
const ESTIMATED_PIECES = 10

/** $60/hr machining, a $150 setup, 2.7 kg of stock at $10/kg for the job, and a $25 NRE. */
const SETTINGS: EstimateSettings = {
  ...DEFAULT_SETTINGS,
  ratePerHour: 60,
  setupChargePerSetup: 150,
  materialPricePerKg: 10,
  materialDensity: 2700,
  nre: 25,
}

const estimate = (state: Partial<EstimateState> = {}, settings = SETTINGS) =>
  resolveEstimate(
    toBaselineLines(RESPONSE, settings, ESTIMATED_PIECES, BLOCK),
    { ...EMPTY_ESTIMATE_STATE, ...state, quantity: ESTIMATED_PIECES },
    settings,
  )

const COSTS = optionCostsOf(estimate())
const PLAIN = { markupPercent: 0 }

const perRunLine = (parent: string, unitPrice: number) => {
  const line = newUserLine('u', parent, 0)
  Object.assign(line.patch, { unitPrice, totalScope: 'quote' })
  return line
}

describe('optionCostsOf', () => {
  it('adds up to the estimate at the pieces it was estimated for', () => {
    const { total } = priceOption(COSTS, ESTIMATED_PIECES, 0, PLAIN)

    expect(total).toBe(estimate().totals.extended)
  })

  it('makes material a cost per piece, a stock line for the whole job included', () => {
    const stockForTheJob = estimate().totals.run.material

    expect(COSTS.material).toEqual({ each: stockForTheJob / ESTIMATED_PIECES, run: 0 })
  })

  it('keeps NRE out of the other bucket, as the other:nre line charged once', () => {
    const line = estimate().lines.find((candidate) => candidate.sourceKey === NRE_KEY)

    expect(line).toMatchObject({ name: 'NRE', totalScope: 'quote', total: 25 })
    expect(COSTS.nre).toBe(25)
    expect(COSTS.other).toEqual({ each: 0, run: 0 })
  })

  it('reads no NRE once its line is switched off', () => {
    const costs = optionCostsOf(estimate({ patches: { [NRE_KEY]: { enabled: false } } }))

    expect(costs.nre).toBe(0)
  })

  it('counts a hand-added per-run line under Other beside the NRE', () => {
    const costs = optionCostsOf(estimate({ userLines: [perRunLine(OTHER_KEY, 40)] }))

    expect(costs.nre).toBe(25)
    expect(costs.other).toEqual({ each: 0, run: 40 })
  })

  it('counts a hand-added line under Materials as material per piece', () => {
    const costs = optionCostsOf(estimate({ userLines: [perRunLine(MATERIALS_KEY, 30)] }))

    expect(costs.material.each).toBeCloseTo(COSTS.material.each + 30 / ESTIMATED_PIECES)
  })
})

describe('priceOption', () => {
  const at = (
    pieces: number,
    discountPercent = 0,
    option: Parameters<typeof priceOption>[3] = PLAIN,
  ) => priceOption(COSTS, pieces, discountPercent, option)

  it('scales material with quantity', () => {
    expect(at(20).material).toBe(at(10).material * 2)
  })

  it('charges setup and NRE once whatever the quantity', () => {
    expect(at(1).setup).toBe(150)
    expect(at(500).setup).toBe(150)
    expect(at(500).nre).toBe(25)
  })

  it('applies the discount to per-piece machining only', () => {
    const plain = at(10)
    const discounted = at(10, 20)

    expect(discounted.machining).toBe(plain.machining * 0.8)
    expect(discounted.discount).toBe(plain.machining * 0.2)
    expect(discounted.material).toBe(plain.material)
    expect(discounted.setup).toBe(plain.setup)
  })

  it('does not discount machining charged per run', () => {
    const costs: OptionCosts = { ...COSTS, machining: { each: 0, run: 100 } }

    expect(priceOption(costs, 10, 50, PLAIN).machining).toBe(100)
  })

  it('marks up material, machining, setup and other, never NRE', () => {
    const costs: OptionCosts = { ...COSTS, other: { each: 1, run: 10 } }
    const plain = priceOption(costs, 10, 0, PLAIN)
    const rushed = priceOption(costs, 10, 0, { markupPercent: 25 })

    expect(rushed.material).toBe(plain.material * 1.25)
    expect(rushed.machining).toBe(plain.machining * 1.25)
    expect(rushed.setup).toBe(plain.setup * 1.25)
    expect(rushed.other).toBe(plain.other * 1.25)
    expect(rushed.nre).toBe(plain.nre)
  })

  it('charges the option NRE over the part NRE, once', () => {
    expect(at(10, 0, { markupPercent: 50, nre: 90 }).nre).toBe(90)
  })

  it('takes a typed cost line over the estimate, and keeps the estimate to go back to', () => {
    const plain = at(10)
    const typed = at(10, 0, { markupPercent: 50, material: 5, setup: 0 })

    expect(typed).toMatchObject({ material: 5, setup: 0 })
    expect(typed.estimated.material).toBe(plain.material * 1.5)
    expect(typed.calculated).toBe(5 + typed.machining + typed.other + typed.nre)
  })

  it('rounds every bucket and the total to the cent', () => {
    const costs: OptionCosts = {
      material: { each: 1 / 3, run: 0 },
      machining: { each: 1 / 3, run: 0 },
      setup: { each: 0, run: 1 / 3 },
      other: { each: 0, run: 0 },
      nre: 0,
      machiningSecondsEach: 0,
    }

    expect(priceOption(costs, 1, 0, PLAIN)).toMatchObject({
      material: 0.33,
      machining: 0.33,
      setup: 0.33,
      calculated: 0.99,
      total: 0.99,
    })
  })

  it('lets a typed total win over the calculation, and prices each from it', () => {
    const typed = priceOption(COSTS, 3, 0, { markupPercent: 0, total: 100, totalBasis: 100 })

    expect(typed.total).toBe(100)
    expect(typed.priceEach).toBe(33.33)
    expect(typed.calculated).toBe(at(3).calculated)
  })

  it('stores a typed price each as round(price each × quantity)', () => {
    expect(totalFromPriceEach(3.333, 3)).toBe(10)
  })

  it('flags a typed total once its calculation moves by a cent, and not before', () => {
    const { calculated } = at(10)
    const typedAt = (totalBasis: number) =>
      priceOption(COSTS, 10, 0, { markupPercent: 0, total: 999, totalBasis })

    expect(typedAt(calculated).stale).toBe(false)
    expect(typedAt(calculated + 0.004).stale).toBe(false)
    expect(typedAt(calculated - 0.01).stale).toBe(true)
    expect(at(10).stale).toBe(false)
  })

  it('gives machining hours for the run', () => {
    expect(at(10).machiningHours).toBe(10)
  })
})
