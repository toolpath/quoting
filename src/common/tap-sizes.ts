/**
 * The taps a shop can be assumed to buy, from the drill and tap chart product works from
 * (https://www.montana.edu/jdavis/met314/documents/Drill%20Chart.pdf): each nominal size, its major
 * diameter in millimetres, and the threads it comes in. Hard-coded until tool libraries of real
 * tools exist.
 *
 * The taps family's smallest and largest are picked from these lists — imperial for its inch block,
 * metric for its metric one — rather than typed, so a bound is always a tap that exists.
 */
export interface TapSize {
  /** The nominal size as a machinist says it: `#10`, `1/4`, `1/8 NPT`, `M6`. */
  size: string
  /** Major diameter, mm. */
  diameter: number
  /** The threads the size comes in: `24 UNC`, `32 UNF`, `27 NPT`, `1.0`. */
  threads: ReadonlyArray<string>
}

const inch = (size: string, diameterIn: number, threads: ReadonlyArray<string>): TapSize => ({
  size,
  diameter: Number((diameterIn * 25.4).toFixed(3)),
  threads,
})

/** Unified numbered and fractional sizes, then NPT pipe threads by outside diameter. */
export const IMPERIAL_TAPS: ReadonlyArray<TapSize> = [
  inch('#0', 0.06, ['80 UNF']),
  inch('#1', 0.073, ['64 UNC', '72 UNF']),
  inch('#2', 0.086, ['56 UNC', '64 UNF']),
  inch('#3', 0.099, ['48 UNC', '56 UNF']),
  inch('#4', 0.112, ['40 UNC', '48 UNF']),
  inch('#5', 0.125, ['40 UNC', '44 UNF']),
  inch('#6', 0.138, ['32 UNC', '40 UNF']),
  inch('#8', 0.164, ['32 UNC', '36 UNF']),
  inch('#10', 0.19, ['24 UNC', '32 UNF']),
  inch('#12', 0.216, ['24 UNC', '28 UNF']),
  inch('1/4', 0.25, ['20 UNC', '28 UNF']),
  inch('5/16', 0.3125, ['18 UNC', '24 UNF']),
  inch('3/8', 0.375, ['16 UNC', '24 UNF']),
  inch('7/16', 0.4375, ['14 UNC', '20 UNF']),
  inch('1/2', 0.5, ['13 UNC', '20 UNF']),
  inch('9/16', 0.5625, ['12 UNC', '18 UNF']),
  inch('5/8', 0.625, ['11 UNC', '18 UNF']),
  inch('3/4', 0.75, ['10 UNC', '16 UNF']),
  inch('7/8', 0.875, ['9 UNC', '14 UNF']),
  inch('1', 1, ['8 UNC', '12 UNF']),
  inch('1/16 NPT', 0.3125, ['27 NPT']),
  inch('1/8 NPT', 0.405, ['27 NPT']),
  inch('1/4 NPT', 0.54, ['18 NPT']),
  inch('3/8 NPT', 0.675, ['18 NPT']),
  inch('1/2 NPT', 0.84, ['14 NPT']),
  inch('3/4 NPT', 1.05, ['14 NPT']),
  inch('1 NPT', 1.315, ['11.5 NPT']),
]

/** ISO metric sizes, coarse pitch first, then fine. */
export const METRIC_TAPS: ReadonlyArray<TapSize> = [
  { size: 'M1.6', diameter: 1.6, threads: ['0.35'] },
  { size: 'M2', diameter: 2, threads: ['0.4'] },
  { size: 'M2.5', diameter: 2.5, threads: ['0.45'] },
  { size: 'M3', diameter: 3, threads: ['0.5'] },
  { size: 'M3.5', diameter: 3.5, threads: ['0.6'] },
  { size: 'M4', diameter: 4, threads: ['0.7'] },
  { size: 'M5', diameter: 5, threads: ['0.8'] },
  { size: 'M6', diameter: 6, threads: ['1.0'] },
  { size: 'M8', diameter: 8, threads: ['1.25', '1.0'] },
  { size: 'M10', diameter: 10, threads: ['1.5', '1.25'] },
  { size: 'M12', diameter: 12, threads: ['1.75', '1.5', '1.25'] },
  { size: 'M14', diameter: 14, threads: ['2.0', '1.5'] },
  { size: 'M16', diameter: 16, threads: ['2.0', '1.5'] },
  { size: 'M20', diameter: 20, threads: ['2.5', '1.5'] },
  { size: 'M24', diameter: 24, threads: ['3.0', '2.0'] },
]

/** The chart for each system's block: inch taps from the imperial list, metric from the metric. */
export const TAP_CHARTS = { inch: IMPERIAL_TAPS, metric: METRIC_TAPS } as const
