import { type Box3, Quaternion, SphereGeometry, Vector3 } from 'three'
import { sameDirection } from '@toolpath/plan'
import type { Vec3 } from '@toolpath/viewer'

/*
  A 3+2 setup's reach as the viewer draws it: the section of a sphere round the part its tool
  reaches — a cap centred on the setup's direction, as wide each way as its machine tilts — a
  numbered marker on it for each of its frames, and machine Z's marker at the cap's centre. Pure
  geometry, drawn by `TiltReachView`.
*/

/** What a selected 3+2 setup shows round the part. */
export interface TiltReach {
  /** The direction the setup is held in: the cap's centre. */
  direction: Vec3
  /** How far its machine tilts, degrees: the cap's half-angle, 0 to 180. */
  maxTiltDeg: number
  /** The cap's colour: the setup's. */
  color: number
  /** Each frame's direction, its marker's label — the frame's number — and its colour. */
  frames: ReadonlyArray<{ direction: Vec3; label: string; color: number }>
  /**
   * The place in `frames` of the frame open, shown from its setup's card, or whose row is pointed
   * at: its marker stands out, the others outlined. By place, not label: a frame listed to add can
   * share a number with one the setup has. Null for none.
   */
  open: number | null
  /**
   * The open frame drawn alone, its marker the one in `frames`: no cap and no machine Z. Else
   * machine Z, the way the setup is held, is a marker too, badged "Z" (`reachMarkers`).
   */
  alone: boolean
  /**
   * A Z axis being picked on it (Add frame, a frame's Pick on part): drawn whatever the toolbar's
   * Arrows says, as the page's arrows are while they pick (`shownReach`).
   */
  picking: boolean
}

/**
 * How a frame's marker is drawn: `open`, the open frame's, filled and larger on a thicker line;
 * `outlined`, another frame's while one is open; `filled`, every one with the setup open.
 */
export type MarkerLook = 'open' | 'outlined' | 'filled'

/**
 * The look of the marker of the frame at `at` in `frames` (`MarkerLook`); null for machine Z's own,
 * which is never the open frame's: filled, but outlined while a frame's stands out.
 */
export const markerLook = (reach: Pick<TiltReach, 'open'>, at: number | null): MarkerLook =>
  reach.open === null ? 'filled' : reach.open === at ? 'open' : 'outlined'

/** The place in `frames` of the frame facing the way the setup is held; null where none does. */
const zSharedWith = (reach: Pick<TiltReach, 'direction' | 'frames'>): number | null => {
  const at = reach.frames.findIndex(({ direction }) => sameDirection(direction, reach.direction))
  return at < 0 ? null : at
}

/** A line from the part and the badge at its end: a frame's (`label`), machine Z's (`z`), or both. */
export interface ReachMarker {
  direction: Vec3
  label: string | null
  color: number
  z: boolean
  look: MarkerLook
}

/**
 * The lines drawn on a reach, in order: one for each of its frames, the open frame's standing out
 * (`markerLook`), and machine Z's, badged "1 · Z" on the frame facing the way the setup is held,
 * else its own at the cap's centre, in the setup's colour. A frame drawn alone is its line only.
 */
export const reachMarkers = (reach: TiltReach): Array<ReachMarker> => {
  const zShared = reach.alone ? null : zSharedWith(reach)
  const frames = reach.frames.map(({ direction, label, color }, at): ReachMarker => ({
    direction,
    label,
    color,
    z: zShared === at,
    look: markerLook(reach, at),
  }))
  return reach.alone || zShared !== null
    ? frames
    : [
        ...frames,
        {
          direction: reach.direction,
          label: null,
          color: reach.color,
          z: true,
          look: markerLook(reach, null),
        },
      ]
}

/** The sphere's radius over the part's half-diagonal: clear of the part, inside the arrows' reach. */
const SPHERE_SCALE = 1.6
/** Segments round the cap's axis. */
const AROUND = 48
/** Segments from its centre to a full sphere's far pole; a narrower cap takes its share. */
const DOWN = 32

/** The cap's half-angle, radians: the tilt held to 0 to 180 degrees. */
export const capAngle = (maxTiltDeg: number): number =>
  (Math.min(180, Math.max(0, Number.isFinite(maxTiltDeg) ? maxTiltDeg : 0)) * Math.PI) / 180

/**
 * The cap's surface on the unit sphere round +Y, its pole: every point within the tilt of it, the
 * cap alone — no cone back to the centre. Past 90° it reaches beyond the hemisphere; 180° is the
 * whole sphere. Null for no tilt, which reaches no other direction.
 */
export const capGeometry = (maxTiltDeg: number): SphereGeometry | null => {
  const angle = capAngle(maxTiltDeg)
  return angle > 0
    ? new SphereGeometry(
        1,
        AROUND,
        Math.max(2, Math.ceil((DOWN * angle) / Math.PI)),
        0,
        2 * Math.PI,
        0,
        angle,
      )
    : null
}

/** A direction made unit length; +Z for none. */
const unit = ({ x, y, z }: Vec3): Vector3 => {
  const axis = new Vector3(x, y, z)
  return axis.lengthSq() === 0 ? new Vector3(0, 0, 1) : axis.normalize()
}

/** The turn taking the cap's pole, +Y, to `direction`. */
export const capTurn = (direction: Vec3): Quaternion =>
  new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), unit(direction))

/** The sphere round the part: at its centre, clear of it. */
export const reachSphere = (box: Box3): { center: Vector3; radius: number } => {
  const center = box.getCenter(new Vector3())
  const length = box.getSize(new Vector3()).multiplyScalar(0.5).length()
  const half = length > 0 ? length : 1
  return { center, radius: half * SPHERE_SCALE }
}

/** Where a frame's marker sits: on the sphere, along its direction from the part's centre. */
export const markerAt = (sphere: { center: Vector3; radius: number }, direction: Vec3): Vector3 =>
  sphere.center.clone().addScaledVector(unit(direction), sphere.radius)

/**
 * A frame's line, from the part — where its direction leaves the part's box — to its marker on the
 * sphere.
 */
export const frameLine = (
  box: Box3,
  sphere: { center: Vector3; radius: number },
  direction: Vec3,
): [Vector3, Vector3] => {
  const axis = unit(direction)
  const half = box.getSize(new Vector3()).multiplyScalar(0.5)
  const exit = Math.min(
    ...(
      [
        [axis.x, half.x],
        [axis.y, half.y],
        [axis.z, half.z],
      ] as const
    ).flatMap(([component, extent]) =>
      Math.abs(component) > 1e-6 ? [extent / Math.abs(component)] : [],
    ),
  )
  return [sphere.center.clone().addScaledVector(axis, exit), markerAt(sphere, direction)]
}
