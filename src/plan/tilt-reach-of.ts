import { tiltOf, type DraftSetup, type MaxTiltOf, type PlanDirection } from '@toolpath/plan'
import type { TiltReach } from '../viewer/tilt-reach'

/** A frame as a tree lists it: its id, its name, "Frame N", and the direction it is cut from. */
export interface ReachFrame {
  id: string
  name: string
  direction: PlanDirection
}

/**
 * The frames a 3+2 setup shows with those not added yet among them (`added`) — a frame being picked,
 * or staged on Add frames' list — drawn as if added: one of the same id takes an existing frame's
 * place — a frame turned while its Z is picked — the others follow.
 */
export const withAdded = (
  frames: ReadonlyArray<ReachFrame>,
  added: ReadonlyArray<ReachFrame>,
): Array<ReachFrame> => {
  const replacing = new Map(added.map((frame) => [frame.id, frame]))
  const known = new Set(frames.map((frame) => frame.id))
  return [
    ...frames.map((frame) => replacing.get(frame.id) ?? frame),
    ...added.filter((frame) => !known.has(frame.id)),
  ]
}

/** A frame's marker label: the number it is named with, else its place. */
const labelOf = (name: string, at: number): string => /\d+$/.exec(name)?.[0] ?? String(at + 1)

/**
 * What a 3+2 setup shows round the part (`TiltReach`): a cap centred on its direction, as wide as
 * its machine tilts (`tiltOf`), in its direction's colour (`colorOf`), and a marker for each of
 * `frames`, numbered as the frame is named, in the frame's direction's colour, the frame of id
 * `open` standing out — or, `alone`, drawn by itself, with no cap and no machine Z; `picking`, a Z
 * axis picked on it. Null for a 3 axis setup, or none.
 */
export const tiltReachOf = (
  setup: Pick<DraftSetup, 'process' | 'direction' | 'machineProfileId'> | null | undefined,
  frames: ReadonlyArray<ReachFrame>,
  {
    maxTiltOf,
    colorOf,
    open = null,
    alone = false,
    picking = false,
  }: {
    maxTiltOf?: MaxTiltOf | undefined
    colorOf: (direction: PlanDirection) => number
    open?: string | null | undefined
    alone?: boolean | undefined
    picking?: boolean | undefined
  },
): TiltReach | null => {
  if (setup?.process !== '3+2') {
    return null
  }
  const at = frames.findIndex(({ id }) => id === open)
  const markers = frames.map(({ name, direction }, place) => ({
    direction,
    label: labelOf(name, place),
    color: colorOf(direction),
  }))
  const only = alone && at >= 0
  return {
    direction: setup.direction,
    maxTiltDeg: tiltOf(setup, maxTiltOf),
    color: colorOf(setup.direction),
    frames: only ? [markers[at]!] : markers,
    open: at < 0 ? null : only ? 0 : at,
    alone: only,
    picking,
  }
}
