/**
 * The drills a shop can be assumed to own, as the Starrett decimal-equivalent chart lists them: wire
 * gauge numbers #80 to #1, letters A to Z, and fractions to 2", in inch; and the metric series. The
 * drills family's smallest and largest are picked from these — inch for its inch block, metric for
 * its metric one — so a bound reads as a drill a machinist knows.
 */
export interface DrillSize {
  /** As a machinist says it: `#80`, `F`, `1/4`, `6.5`. */
  size: string
  /** Diameter, mm, at the precision lengths are stored at. */
  diameter: number
  /** What the size comes to, for the ones that do not say it themselves: `0.0135"`. */
  decimal?: string
}

const mm = (inches: number) => Number((inches * 25.4).toFixed(3))

const NUMBERS: ReadonlyArray<number> = [
  0.228, 0.221, 0.213, 0.209, 0.2055, 0.204, 0.201, 0.199, 0.196, 0.1935, 0.191, 0.189, 0.185,
  0.182, 0.18, 0.177, 0.173, 0.1695, 0.166, 0.161, 0.159, 0.157, 0.154, 0.152, 0.1495, 0.147, 0.144,
  0.1405, 0.136, 0.1285, 0.12, 0.116, 0.113, 0.111, 0.11, 0.1065, 0.104, 0.1015, 0.0995, 0.098,
  0.096, 0.0935, 0.089, 0.086, 0.082, 0.081, 0.0785, 0.076, 0.073, 0.07, 0.067, 0.0635, 0.0595,
  0.055, 0.052, 0.0465, 0.043, 0.042, 0.041, 0.04, 0.039, 0.038, 0.037, 0.036, 0.035, 0.033, 0.032,
  0.031, 0.0292, 0.028, 0.026, 0.025, 0.024, 0.0225, 0.021, 0.02, 0.018, 0.016, 0.0145, 0.0135,
]

const LETTERS: ReadonlyArray<number> = [
  0.234, 0.238, 0.242, 0.246, 0.25, 0.257, 0.261, 0.266, 0.272, 0.277, 0.281, 0.29, 0.295, 0.302,
  0.316, 0.323, 0.332, 0.339, 0.348, 0.358, 0.368, 0.377, 0.386, 0.397, 0.404, 0.413,
]

const decimal = (inches: number) => `${inches.toFixed(4)}"`

/** A fraction in lowest terms: `1/64`, `1-1/4`, `2`. */
const fraction = (numerator: number, denominator: number): string => {
  const whole = Math.floor(numerator / denominator)
  let top = numerator % denominator
  let bottom = denominator
  while (top > 0 && top % 2 === 0) {
    top /= 2
    bottom /= 2
  }
  return top === 0 ? `${whole}` : whole > 0 ? `${whole}-${top}/${bottom}` : `${top}/${bottom}`
}

/** Fractions by 64ths to 1", then 32nds to 1-1/2", then 16ths to 2". */
const FRACTIONS: ReadonlyArray<[number, number]> = [
  ...Array.from({ length: 64 }, (_, index): [number, number] => [index + 1, 64]),
  ...Array.from({ length: 16 }, (_, index): [number, number] => [33 + index, 32]),
  ...Array.from({ length: 8 }, (_, index): [number, number] => [25 + index, 16]),
]

/** Every inch drill, smallest first; a size two ways (E and 1/4) listed each way. */
export const INCH_DRILLS: ReadonlyArray<DrillSize> = [
  ...NUMBERS.map((inches, index) => ({
    size: `#${index + 1}`,
    diameter: mm(inches),
    decimal: decimal(inches),
  })),
  ...LETTERS.map((inches, index) => ({
    size: String.fromCharCode(65 + index),
    diameter: mm(inches),
    decimal: decimal(inches),
  })),
  ...FRACTIONS.map(([top, bottom]) => ({
    size: fraction(top, bottom),
    diameter: mm(top / bottom),
    decimal: decimal(top / bottom),
  })),
].sort((a, b) => a.diameter - b.diameter)

const steps = (from: number, to: number, step: number): Array<number> =>
  Array.from({ length: Math.round((to - from) / step) + 1 }, (_, index) =>
    Number((from + index * step).toFixed(1)),
  )

/** Metric drills: 0.3–13 mm by tenths, then by halves to 25 mm, then whole millimetres to 50. */
export const METRIC_DRILLS: ReadonlyArray<DrillSize> = [
  ...steps(0.3, 13, 0.1),
  ...steps(13.5, 25, 0.5),
  ...steps(26, 50, 1),
].map((diameter) => ({ size: String(diameter), diameter }))

export const DRILL_CHARTS = { inch: INCH_DRILLS, metric: METRIC_DRILLS } as const
