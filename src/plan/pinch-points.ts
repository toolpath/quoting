import { PINCH_TOOL_MM } from '@toolpath/dfm/model'
import type { EnginePlanSetup, PlanDirection, PlanPinchPoint } from '@toolpath/plan'
import { formatLength, type Units } from '@toolpath/quoting/units'
import type { ToolMark } from '@toolpath/viewer'

/*
  The pinch points of what a setup leaves unmachined (`EnginePlanSetup.pinchPoints`): drawn on the
  part in Review Plan while the setup is open, as the CAD viewer draws a feature's, and named in the
  Feature box. No three.js here: the page reads this before the viewer has loaded.
*/

type PinchSetup = Pick<EnginePlanSetup, 'unmachined' | 'pinchPoints'>

/** The pinch points drawn on the part, and the open setup's direction the tools stand up. */
export interface ShownPinches {
  points: ReadonlyArray<PlanPinchPoint>
  direction: PlanDirection | null
}

const same = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase()

/** `tag`'s pinch points in `setup`, where the setup leaves it unmachined. */
export const pinchPointsOf = (setup: PinchSetup, tag: string): Array<PlanPinchPoint> =>
  setup.unmachined.some((each) => same(each, tag))
    ? (setup.pinchPoints ?? []).filter((pinch) => same(pinch.featureTag, tag))
    : []

/**
 * The pinch points marked in the open setup: the selected feature's, where the setup leaves it
 * unmachined, and every unmachined feature's while the Not machined list is open.
 */
export const shownPinchPoints = (
  setup: PinchSetup,
  selected: string | null,
  listOpen: boolean,
): Array<PlanPinchPoint> =>
  listOpen
    ? [...new Set(setup.unmachined.map((tag) => tag.toLowerCase()))].flatMap((tag) =>
        pinchPointsOf(setup, tag),
      )
    : selected
      ? pinchPointsOf(setup, selected)
      : []

type Point = PlanPinchPoint['point']

/** The part's bounds, in part coordinates, mm. */
export interface PartBounds {
  min: Point
  max: Point
}

/**
 * How a pinch point is drawn: the widest tool that fits, standing in it, or where no cutter fits, a
 * label saying so. Keyed by its feature and place.
 */
export type PinchDrawing =
  | { key: string; kind: 'tool'; marks: readonly [ToolMark] }
  | { key: string; kind: 'none'; at: Point }

/** The label where no cutter fits. */
export const NO_ROOM = 'No room for a cutter'

/** The least height a tool is drawn at, mm: as `@toolpath/dfm`'s `placePinchTool` stands one. */
const MIN_TOOL_HEIGHT_MM = 0.05

const AXES = ['x', 'y', 'z'] as const

const dot = (a: Point, b: Point): number => a.x * b.x + a.y * b.y + a.z * b.z

/**
 * The pinch points as drawn: each the widest tool that fits, standing on the point (the tool's
 * base at the feature's bottom) up the setup's direction — from the part toward the tool, as the
 * part is turned so it faces up — to the top of the part there, labelled with its diameter in the
 * page's units. Narrower than `@toolpath/dfm`'s `PINCH_TOOL_MM`, or 0, a label at the point says
 * no cutter fits. A setup without a direction draws no tools.
 */
export const pinchDrawings = (
  pinches: ShownPinches,
  bounds: PartBounds,
  units: Units,
): Array<PinchDrawing> => {
  const { direction } = pinches
  const length = direction ? Math.hypot(direction.x, direction.y, direction.z) : 0
  const axis =
    direction && length > 0
      ? { x: direction.x / length, y: direction.y / length, z: direction.z / length }
      : null
  // The part's farthest corner up the axis.
  const top = axis
    ? AXES.reduce(
        (sum, key) => sum + Math.max(bounds.min[key] * axis[key], bounds.max[key] * axis[key]),
        0,
      )
    : 0
  return pinches.points.flatMap(({ featureTag, point, diameter }): Array<PinchDrawing> => {
    const key = `${featureTag.toLowerCase()}@${point.x},${point.y},${point.z}`
    if (!(diameter >= PINCH_TOOL_MM)) {
      return [{ key, kind: 'none', at: point }]
    }
    if (!axis) {
      return []
    }
    const tool: ToolMark = {
      base: point,
      axis,
      diameter,
      height: Math.max(top - dot(point, axis), MIN_TOOL_HEIGHT_MM),
      label: `⌀ ${formatLength(diameter, units)}`,
      note: 'widest tool',
    }
    return [{ key, kind: 'tool', marks: [tool] }]
  })
}
