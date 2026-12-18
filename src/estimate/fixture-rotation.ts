import { Quaternion, Vector3, type Box3 } from 'three'
import type { Direction } from './setup-direction'

/**
 * Turning the part to face a setup's tool direction.
 *
 * Its own module because it is the one piece of viewer maths that runs on three.js objects. Left
 * beside the canvas component it was imported statically, which pulled all of three into the main
 * bundle and quietly undid the code splitting that keeps it out of the dashboard's download. The
 * canvas reaches this through the same dynamic import it uses for the viewer itself.
 */

/** The machine's tool axis. A setup holds the part so its cutting direction points along this. */
const TOOL_AXIS = new Vector3(0, 0, 1)

const UNROTATED = new Quaternion()

/**
 * How to turn the part so a setup's direction faces up.
 *
 * This is the difference between showing a setup and looking at one from a new angle: a machinist
 * fixtures the part so the tool comes down its axis, and this reproduces that. Nothing selected
 * leaves the part in the orientation the model was authored in.
 */
export const fixtureRotation = (direction: Direction | null): Quaternion => {
  if (!direction) {
    return UNROTATED
  }
  const from = new Vector3(direction.x, direction.y, direction.z)
  if (from.lengthSq() === 0) {
    return UNROTATED
  }
  return new Quaternion().setFromUnitVectors(from.normalize(), TOOL_AXIS)
}

/**
 * The middle of what the viewer is showing, which is what the part turns about.
 *
 * Here rather than in the component for the same reason as {@link fixtureRotation}: it builds
 * three.js objects, and every static reference to those is a megabyte on the dashboard's
 * critical path. An empty box gives the origin, which is where an empty scene is anyway.
 */
export const contentCentre = (box: Box3): Vector3 =>
  box.isEmpty() ? new Vector3() : box.getCenter(new Vector3())
