import { MM_PER_INCH, type Units } from '@toolpath/quoting/units'

/**
 * The units this app adds to `@toolpath/plan`'s: prices and weights, as the estimate and the
 * material profiles show them. Everything stored is metric — price per kilogram, weight in
 * kilograms — and these convert *for the screen only*. `@toolpath/plan` has every other unit.
 */

/** 1 lb/in³ in kg/m³. */
const KG_M3_PER_LB_IN3 = 27679.9047
/** Pounds in a kilogram. */
const LB_PER_KG = 2.2046226

// --- The profiles' data inputs, which reunit but persist canonical (kg/m³, $/kg, mm).

/**
 * A quantity a profile stores canonical and a person types in either system. Ratios, angles and
 * counts have no unit to convert, but share the table so every field is shown and stored the same way.
 */
export type Quantity = 'price' | 'density' | 'length' | 'ratio' | 'angle' | 'count'

/**
 * Decimal places each quantity is shown, typed and stored at, per system.
 *
 * One table so the three can never disagree: a field's `step` is its places, the number shown is
 * rounded to them, and the value saved is rounded to the metric places — which is also what the
 * server stores. The imperial places are chosen so a figure typed in imperial, stored in metric and
 * shown again reads back exactly as typed: one step of the stored metric value is always less than
 * half a step of the imperial one.
 */
export const PRECISION: Record<Quantity, Record<Units, number>> = {
  // Cents either way; a kilogram costs more than a pound, so rounding it loses less.
  price: { mm: 2, in: 2 },
  // A tenth of a kg/m³ is under 0.000004 lb/in³, well inside the fourth place a datasheet prints.
  density: { mm: 1, in: 4 },
  // A thousandth of a millimetre is 0.00004", inside half a ten-thousandth of an inch.
  length: { mm: 3, in: 4 },
  // Unitless: the same in either system.
  ratio: { mm: 2, in: 2 },
  angle: { mm: 1, in: 1 },
  // Whole things — flutes — in either system.
  count: { mm: 0, in: 0 },
}

/** How many of each quantity's imperial unit are in one of its metric: $/lb per $/kg, and so on. */
const IMPERIAL_PER_METRIC: Record<Quantity, number> = {
  price: 1 / LB_PER_KG,
  density: 1 / KG_M3_PER_LB_IN3,
  length: 1 / MM_PER_INCH,
  ratio: 1,
  angle: 1,
  count: 1,
}

/** A number to exactly `places` decimals, as a number. */
export const roundTo = (value: number, places: number): number => Number(value.toFixed(places))

/** A canonical value at the precision it is stored at — what the server keeps. */
export const toStored = (quantity: Quantity, value: number): number =>
  roundTo(value, PRECISION[quantity].mm)

/** The stored canonical value as the number to show in the field for this system. */
export const toInput = (quantity: Quantity, canonical: number, units: Units): number =>
  roundTo(
    units === 'mm' ? canonical : canonical * IMPERIAL_PER_METRIC[quantity],
    PRECISION[quantity][units],
  )

/** A value typed in this system, back to canonical at the precision it is stored at. */
export const fromInput = (quantity: Quantity, shown: number, units: Units): number =>
  toStored(quantity, units === 'mm' ? shown : shown / IMPERIAL_PER_METRIC[quantity])

/** The field's `step`: one unit in its last shown place, so every value it shows is valid. */
export const stepFor = (quantity: Quantity, units: Units): string => {
  const places = PRECISION[quantity][units]
  return places === 0 ? '1' : `0.${'0'.repeat(places - 1)}1`
}

/** The stored $/kg price of an estimate line, in this system. Unrounded: the table formats it. */
export const toPriceInput = (perKg: number, units: Units): number =>
  units === 'mm' ? perKg : perKg / LB_PER_KG

/** An estimate line's price typed in this system, back to the canonical $/kg. */
export const fromPriceInput = (shown: number, units: Units): number =>
  units === 'mm' ? shown : shown * LB_PER_KG

export const priceUnit = (units: Units): string => (units === 'in' ? '/lb' : '/kg')

// --- Weight, as a number + label for the estimate table's material line (which prices per weight).

/** The stored kilograms as the number to show for this system. */
export const toWeight = (kg: number, units: Units): number => (units === 'mm' ? kg : kg * LB_PER_KG)

/** A weight typed in this system, back to the canonical kilograms. */
export const fromWeight = (shown: number, units: Units): number =>
  units === 'mm' ? shown : shown / LB_PER_KG

export const weightUnit = (units: Units): string => (units === 'in' ? 'lb' : 'kg')
