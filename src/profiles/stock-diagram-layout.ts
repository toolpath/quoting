import type { AutomaticStock } from '@toolpath/quoting/inputs'

/**
 * The stock setting's 3D diagram, as arithmetic: a sample part, the stock its settings would put
 * around it, and where each setting's dimension line and input sit.
 *
 * A diagram rather than a preview. Settings have no part, and a real oversize — a few hundredths of
 * an inch on a part inches across — would be a gap nobody could see, let alone point an input at.
 * So the part is a fixed sample and each length is drawn through `shown`: bigger settings draw
 * bigger, zero draws nothing, and every non-zero setting stays visible without one large value
 * swallowing the picture. The inputs carry the real numbers.
 *
 * Millimetres, part coordinates, Z up; the viewer looks from the front (-Y), right (+X) and above,
 * so every dimension sits on a face or edge facing that way.
 */

export type Point = readonly [number, number, number]

export type FlatBarKey = Exclude<
  keyof Extract<AutomaticStock, { mode: 'automaticFlatBar' }>,
  'mode'
>
export type RoundStockKey = Exclude<
  keyof Extract<AutomaticStock, { mode: 'automaticRoundStock' }>,
  'mode' | 'verticalAxis'
>

export interface Dimension {
  key: FlatBarKey | RoundStockKey
  label: string
  /** The dimension line's ends. */
  from: Point
  to: Point
  /** Which way the end ticks point: across the line, in the plane it is read in. */
  tick: Point
  /** Oversize is the gap a setting adds; rounding is the whole size it rounds. */
  kind: 'oversize' | 'rounding'
}

export interface StockDiagram {
  part:
    | { shape: 'bracket'; size: Point }
    | { shape: 'shaft'; steps: ReadonlyArray<{ radius: number; from: number; to: number }> }
  /**
   * The part's bounding box, drawn dashed: what each oversize is measured from. Null for a turned
   * part, whose own outline is the round it is measured from.
   */
  bounds: { lower: Point; upper: Point } | null
  stock:
    | { shape: 'box'; lower: Point; upper: Point }
    | { shape: 'cylinder'; origin: Point; axis: Point; diameter: number; length: number }
  dimensions: ReadonlyArray<Dimension>
}

/** Sample bracket: a base plate with a raised end. */
const BRACKET: Point = [100, 60, 30]
/** Sample turned part: a shoulder and a smaller spigot. */
const SHAFT = [
  { radius: 25, from: 0, to: 22 },
  { radius: 17, from: 22, to: 45 },
] as const

/** How far a dimension line stands off the stock it measures. */
const STANDOFF = 14

/** A setting's drawn length: zero stays zero, and the rest eases from 4 mm towards 16 mm. */
export const shown = (mm: number | undefined): number =>
  mm !== undefined && Number.isFinite(mm) && mm > 0 ? 4 + 12 * (1 - Math.exp(-mm / 5)) : 0

const plus = (a: Point, b: Point): Point => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]

const flatBar = (settings: Extract<AutomaticStock, { mode: 'automaticFlatBar' }>): StockDiagram => {
  const [length, width, height] = BRACKET
  const x = shown(settings.oversizeX)
  const y = shown(settings.oversizeY)
  const top = shown(settings.oversizeZTop)
  const grip = shown(settings.oversizeZBottom)
  const lower: Point = [-length / 2 - x, -width / 2 - y, -grip]
  const upper: Point = [length / 2 + x, width / 2 + y, height + top]
  const [x0, y0, z0] = lower
  const [x1, y1, z1] = upper
  const dimensions: Array<Dimension> = [
    {
      key: 'oversizeX',
      label: 'Width oversize',
      from: [length / 2, y1, z1],
      to: [x1, y1, z1],
      tick: [0, 1, 0],
      kind: 'oversize',
    },
    {
      key: 'oversizeY',
      label: 'Depth oversize',
      from: [x0, y0, z1],
      to: [x0, -width / 2, z1],
      tick: [1, 0, 0],
      kind: 'oversize',
    },
    {
      key: 'oversizeZTop',
      label: 'Thickness oversize',
      from: [x1, y0, height],
      to: [x1, y0, z1],
      tick: [1, 0, 0],
      kind: 'oversize',
    },
    {
      key: 'oversizeZBottom',
      label: 'Grip',
      from: [x1, y0, z0],
      to: [x1, y0, 0],
      tick: [1, 0, 0],
      kind: 'oversize',
    },
    {
      key: 'snapX',
      label: 'Width rounding',
      from: [x0, y0 - STANDOFF, z0],
      to: [x1, y0 - STANDOFF, z0],
      tick: [0, 1, 0],
      kind: 'rounding',
    },
    {
      key: 'snapY',
      label: 'Depth rounding',
      from: [x1 + STANDOFF, y0, z0],
      to: [x1 + STANDOFF, y1, z0],
      tick: [1, 0, 0],
      kind: 'rounding',
    },
    {
      key: 'snapZ',
      label: 'Thickness rounding',
      from: [x0 - STANDOFF, y0, z0],
      to: [x0 - STANDOFF, y0, z1],
      tick: [1, 0, 0],
      kind: 'rounding',
    },
  ]
  return {
    part: { shape: 'bracket', size: BRACKET },
    bounds: { lower: [-length / 2, -width / 2, 0], upper: [length / 2, width / 2, height] },
    stock: { shape: 'box', lower, upper },
    dimensions,
  }
}

const roundStock = (
  settings: Extract<AutomaticStock, { mode: 'automaticRoundStock' }>,
): StockDiagram => {
  const radius = Math.max(...SHAFT.map((step) => step.radius))
  const height = SHAFT[SHAFT.length - 1]!.to
  const outer = radius + shown(settings.radialOversize)
  const front = shown(settings.axialOversize)
  const grip = shown(settings.gripStock)
  const z0 = -grip
  const z1 = height + front
  const dimensions: Array<Dimension> = [
    {
      key: 'radialOversize',
      label: 'Radial oversize',
      from: [0, -radius, 0],
      to: [0, -outer, 0],
      tick: [1, 0, 0],
      kind: 'oversize',
    },
    {
      key: 'axialOversize',
      label: 'Front oversize',
      from: [0, 0, height],
      to: [0, 0, z1],
      tick: [1, 0, 0],
      kind: 'oversize',
    },
    {
      key: 'gripStock',
      label: 'Grip',
      from: [outer, 0, z0],
      to: [outer, 0, 0],
      tick: [1, 0, 0],
      kind: 'oversize',
    },
    {
      key: 'diaRoundToNearest',
      label: 'Diameter rounding',
      from: [-outer, -outer - STANDOFF, z0],
      to: [outer, -outer - STANDOFF, z0],
      tick: [0, 1, 0],
      kind: 'rounding',
    },
    {
      key: 'lengthRoundToNearest',
      label: 'Length rounding',
      from: [-outer - STANDOFF, 0, z0],
      to: [-outer - STANDOFF, 0, z1],
      tick: [1, 0, 0],
      kind: 'rounding',
    },
  ]
  return {
    part: { shape: 'shaft', steps: SHAFT },
    bounds: null,
    stock: {
      shape: 'cylinder',
      origin: [0, 0, z0],
      axis: [0, 0, 1],
      diameter: outer * 2,
      length: z1 - z0,
    },
    dimensions,
  }
}

export const stockDiagram = (settings: AutomaticStock): StockDiagram =>
  settings.mode === 'automaticFlatBar' ? flatBar(settings) : roundStock(settings)

/** The dimension line plus a tick at each end, as line-segment pairs. */
export const dimensionSegments = ({ from, to, tick }: Dimension): Array<Point> => {
  const half: Point = [tick[0] * 3, tick[1] * 3, tick[2] * 3]
  const back: Point = [-half[0], -half[1], -half[2]]
  return [from, to, plus(from, half), plus(from, back), plus(to, half), plus(to, back)]
}

/** Where a dimension's leader meets it: the middle of its line. */
export const leaderPoint = ({ from, to }: Dimension): Point => [
  (from[0] + to[0]) / 2,
  (from[1] + to[1]) / 2,
  (from[2] + to[2]) / 2,
]

/** Space kept between two labels in a column, and between a label and the column's ends. */
const LABEL_SPACING = 6

/**
 * Centres for a column of labels: each as near the height of what it names as the others allow.
 *
 * `wanted` is each label's preferred centre, in the order they stack — sorted by it, so leaders
 * from one column never cross. Labels are pushed down past the one above, then, if that ran off
 * the bottom, back up from it. A column with more labels than room keeps them in order from the top.
 */
export const stackLabels = (
  wanted: ReadonlyArray<number>,
  heights: ReadonlyArray<number>,
  height: number,
): Array<number> => {
  const centres = [...wanted]
  let floor = LABEL_SPACING
  centres.forEach((centre, i) => {
    centres[i] = Math.max(centre, floor + heights[i]! / 2)
    floor = centres[i] + heights[i]! / 2 + LABEL_SPACING
  })
  let ceiling = height - LABEL_SPACING
  for (let i = centres.length - 1; i >= 0; i--) {
    centres[i] = Math.min(centres[i]!, ceiling - heights[i]! / 2)
    ceiling = centres[i]! - heights[i]! / 2 - LABEL_SPACING
  }
  // Only short of room does the upward pass reach past the top; then order from the top wins.
  floor = LABEL_SPACING
  centres.forEach((centre, i) => {
    centres[i] = Math.max(centre, floor + heights[i]! / 2)
    floor = centres[i] + heights[i]! / 2 + LABEL_SPACING
  })
  return centres
}

/**
 * Everything a stock type's diagram can draw, at its largest: the points the view is framed on.
 *
 * Framed on the largest rather than the current settings, so the picture holds still while a value
 * is typed — every `shown` length is bounded, so this covers whatever is entered.
 */
export const framePoints = (mode: AutomaticStock['mode']): Array<Point> => {
  const largest = Object.fromEntries(
    (mode === 'automaticFlatBar'
      ? ['oversizeX', 'oversizeY', 'oversizeZTop', 'oversizeZBottom', 'snapX', 'snapY', 'snapZ']
      : [
          'radialOversize',
          'axialOversize',
          'gripStock',
          'diaRoundToNearest',
          'lengthRoundToNearest',
        ]
    ).map((key) => [key, 1000]),
  )
  const { stock, dimensions } = stockDiagram({ mode, ...largest })
  const [lower, upper]: [Point, Point] =
    stock.shape === 'box'
      ? [stock.lower, stock.upper]
      : [
          [-stock.diameter / 2, -stock.diameter / 2, stock.origin[2]],
          [stock.diameter / 2, stock.diameter / 2, stock.origin[2] + stock.length],
        ]
  const corners = [0, 1, 2, 3, 4, 5, 6, 7].map((i): Point => [
    (i & 1) !== 0 ? upper[0] : lower[0],
    (i & 2) !== 0 ? upper[1] : lower[1],
    (i & 4) !== 0 ? upper[2] : lower[2],
  ])
  return [...corners, ...dimensions.flatMap(dimensionSegments)]
}
