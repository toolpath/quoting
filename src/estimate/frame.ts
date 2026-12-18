/**
 * Placing a point measured in a plan's frame onto the part.
 *
 * The Engine reports the stock block's corners in the first setup's frame rather than in part
 * coordinates: an origin and two axes, `axis` (the frame's z) and `refDirection` (its x). A renderer
 * wants part coordinates, so a point `(x, y, z)` in the frame maps to
 * `location + x·refDirection + y·(axis × refDirection) + z·axis`. This is that conversion, kept
 * apart from the viewer because it is arithmetic — testable as arithmetic, and free of three.js.
 *
 * Millimetres throughout, because that is what the Engine reports and what the part mesh is drawn in.
 */

/** A point or a direction in part coordinates, mm. */
export type Vec3 = readonly [x: number, y: number, z: number]

/** A frame as the Engine reports it: an origin and two of its axes. */
export interface Frame {
  location: { x: number; y: number; z: number }
  axis: { x: number; y: number; z: number }
  refDirection: { x: number; y: number; z: number }
}

const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
]

/**
 * The frame's axes in part coordinates: x is `refDirection`, z is `axis`, and y completes the
 * right-handed set as `axis × refDirection` — the order the kernel documents.
 */
export const frameBasis = (frame: Frame): { x: Vec3; y: Vec3; z: Vec3 } => {
  const x: Vec3 = [frame.refDirection.x, frame.refDirection.y, frame.refDirection.z]
  const z: Vec3 = [frame.axis.x, frame.axis.y, frame.axis.z]
  return { x, y: cross(z, x), z }
}

/** A point measured in `frame`, in part coordinates. */
export const placeInFrame = (frame: Frame, local: Vec3): Vec3 => {
  const { x, y, z } = frameBasis(frame)
  const { location } = frame
  return [
    location.x + local[0] * x[0] + local[1] * y[0] + local[2] * z[0],
    location.y + local[0] * x[1] + local[1] * y[1] + local[2] * z[1],
    location.z + local[0] * x[2] + local[1] * y[2] + local[2] * z[2],
  ]
}
