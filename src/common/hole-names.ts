import type { FeatureSheet } from '@toolpath/dfm/model'
import {
  catalogThreadOf,
  holeKindOf,
  type HoleShape,
  type HoleThreadSize,
  type PlanDirection,
} from '@toolpath/plan'
import { MM_PER_INCH, type Units } from '@toolpath/quoting/units'

/*
  How quoting names a hole, or a group of identical holes, wherever it names one: as the Kennametal
  Tool Finder words it, so the two apps say the same thing — "M6×1 tapped hole", "Blind hole Ø5 mm",
  "4× Through hole Ø6.35 mm" — with the depth after the depth mark, "↧12 mm".
*/

/** A number to at most `places` decimals, without trailing zeros. */
const trim = (value: number, places: number): string => String(Number(value.toFixed(places)))

/**
 * A length without its unit, for a table that says the unit once: three places, or one for
 * millimetres from 100 up; inches to three places.
 */
export const bareLength = (mm: number, units: Units): string =>
  units === 'mm' ? trim(mm, mm < 100 ? 3 : 1) : trim(mm / MM_PER_INCH, 3)

/** A length with its unit (`bareLength`). */
export const holeLength = (mm: number, units: Units): string =>
  `${bareLength(mm, units)} ${units === 'mm' ? 'mm' : 'in'}`

/**
 * A thread as a machinist calls it: the catalog's label ("M6×1", "1/4-20 UNC"); one the catalog
 * does not hold by its size and pitch in millimetres ("6.2×1 mm"), as it may be an inch thread.
 */
export const threadLabel = ({ basicDiameter, threadPitch, leftHand }: HoleThreadSize): string => {
  const label =
    catalogThreadOf(basicDiameter, threadPitch)?.label ??
    `${trim(basicDiameter, 3)}×${trim(threadPitch, 3)} mm`
  return leftHand ? `${label} LH` : label
}

/** A hole as `holeName` reads it: its depth null, or 0, where it is not read. */
export type NamedHole = Pick<HoleShape, 'kind' | 'diameter' | 'thread'> & { depth: number | null }

/**
 * A hole's name: "M6×1 tapped hole ↧12 mm" where it is threaded, else "Blind hole Ø5 mm ↧12 mm".
 * A depth not read is left out.
 */
export const holeName = (hole: NamedHole, units: Units): string => {
  const kind = hole.kind === 'through' ? 'Through hole' : 'Blind hole'
  const name = hole.thread
    ? `${threadLabel(hole.thread)} tapped hole`
    : `${kind} Ø${holeLength(hole.diameter, units)}`
  return hole.depth !== null && hole.depth !== 0
    ? `${name} ↧${holeLength(hole.depth, units)}`
    : name
}

/**
 * A line standing for `count` alike features: holes as a group is named, "4× M6×1 tapped hole";
 * anything else "Wall × 4". One is its name alone.
 */
export const countedName = (name: string, count: number, hole: boolean): string => {
  if (count < 2) {
    return name
  }
  return hole ? `${count}× ${name}` : `${name} × ${count}`
}

const isPositive = (value: number | undefined): value is number =>
  value !== undefined && Number.isFinite(value) && value > 0

/** A hole's depth along its axis, from its sheet; 0 where the sheet does not say it. */
const depthOf = ({ zMin, zMax }: FeatureSheet): number =>
  zMin !== undefined && zMax !== undefined && Number.isFinite(zMax - zMin)
    ? Math.abs(zMax - zMin)
    : 0

/** The thread a hole's model draws, from its sheet; null for none, or a stud's. */
const modeledThreadOf = ({ threading }: FeatureSheet): HoleThreadSize | null =>
  threading && !threading.external
    ? {
        basicDiameter: threading.basicDiameter,
        threadPitch: threading.threadPitch,
        leftHand: threading.leftHand === true,
      }
    : null

/**
 * A hole's shape as its datasheet reads it, with the thread its model draws; null for a feature
 * that is no hole, or whose bore is not read yet.
 */
export const holeShapeOf = (
  featureType: string,
  sheet: FeatureSheet | undefined,
  direction: PlanDirection | null,
): HoleShape | null => {
  const kind = holeKindOf(featureType)
  if (!kind || !sheet || !isPositive(sheet.diameter)) {
    return null
  }
  return {
    kind,
    diameter: sheet.diameter,
    depth: depthOf(sheet),
    ...(sheet.tipAngle === undefined ? {} : { tipAngle: sheet.tipAngle }),
    thread: modeledThreadOf(sheet),
    direction,
  }
}
