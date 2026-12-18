import { describe, expect, it } from 'vitest'
import type { Units } from '@toolpath/quoting/units'
import {
  fromInput,
  fromPriceInput,
  fromWeight,
  PRECISION,
  type Quantity,
  roundTo,
  stepFor,
  toInput,
  toPriceInput,
  toStored,
  toWeight,
} from './units'

describe('profile inputs', () => {
  const QUANTITIES: Array<Quantity> = ['price', 'density', 'length', 'ratio', 'angle', 'count']
  const SYSTEMS: Array<Units> = ['mm', 'in']

  /** Every value at a field's shown precision, across a spread of magnitudes. */
  const typed = (places: number): Array<number> => {
    const step = 10 ** -places
    return Array.from({ length: 2000 }, (_, i) => roundTo((i + 1) * step * 37, places))
  }

  it('reads back exactly what was typed, in either system, after being stored canonical', () => {
    for (const quantity of QUANTITIES) {
      for (const units of SYSTEMS) {
        for (const value of typed(PRECISION[quantity][units])) {
          const stored = fromInput(quantity, value, units)
          expect(toInput(quantity, stored, units)).toBe(value)
        }
      }
    }
  })

  it('stores canonical values at the metric precision, which is what the server keeps', () => {
    expect(fromInput('price', 0.54, 'in')).toBe(1.19)
    expect(fromInput('density', 0.0975, 'in')).toBe(2698.8)
    expect(fromInput('length', 0.125, 'in')).toBe(3.175)
    expect(toStored('density', 2698.7909)).toBe(2698.8)
  })

  it('shows only values its step allows, so a switched field is never invalid', () => {
    for (const quantity of QUANTITIES) {
      for (const units of SYSTEMS) {
        const step = Number(stepFor(quantity, units))
        for (const canonical of [1.2, 7850, 3.175, 2698.8, 0.1, 30]) {
          const shown = toInput(quantity, canonical, units)
          const steps = shown / step
          expect(Math.abs(steps - Math.round(steps))).toBeLessThan(1e-6)
        }
      }
    }
  })

  it('leaves the canonical unchanged in millimetres', () => {
    expect(toInput('density', 2700, 'mm')).toBe(2700)
    expect(toInput('length', 6.35, 'mm')).toBe(6.35)
    expect(toInput('length', 3.175, 'in')).toBe(0.125)
  })
})

describe('estimate line inputs round-trip to canonical', () => {
  it('returns to the canonical from inches', () => {
    const perKg = 9.37
    expect(toPriceInput(perKg, 'mm')).toBe(perKg)
    expect(fromPriceInput(toPriceInput(perKg, 'in'), 'in')).toBeCloseTo(perKg, 6)

    const kg = 2.7
    expect(toWeight(kg, 'mm')).toBe(kg)
    expect(fromWeight(toWeight(kg, 'in'), 'in')).toBeCloseTo(kg, 6)
  })
})
