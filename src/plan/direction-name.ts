import type { PlanDirection } from '@toolpath/plan'

const AXES = ['X', 'Y', 'Z'] as const

/** An axis with its sign: `+X`, `−Z`. */
const signed = (axis: (typeof AXES)[number], value: number): string =>
  `${value > 0 ? '+' : '−'}${axis}`

/**
 * A direction as a person reads it. Along an axis it is `+Z`, as the viewer's `directionLabel`
 * says; any other way it is named from the axis it is nearest, tilted toward each of the others it
 * leans to, so no two directions read alike: `+X tilted 22° toward +Z`, or `+X tilted 18° toward +Y
 * and 18° toward −Z`, rather than the viewer's raw `0.927, 0, 0.374`. Within half a degree is none.
 */
export const directionName = (direction: PlanDirection): string => {
  const values = [direction.x, direction.y, direction.z]
  const ranked = AXES.map((axis, index) => ({ axis, value: values[index]! })).sort(
    (a, b) => Math.abs(b.value) - Math.abs(a.value),
  )
  const nearest = ranked[0]!
  const others = ranked.slice(1)
  const tilts = others
    .map((other) => ({
      other,
      degrees: Math.round(
        (Math.atan(Math.abs(other.value) / Math.abs(nearest.value)) * 180) / Math.PI,
      ),
    }))
    .filter(({ degrees }) => degrees > 0)
    .map(({ other, degrees }) => `${degrees}° toward ${signed(other.axis, other.value)}`)
  const axis = signed(nearest.axis, nearest.value)
  return tilts.length === 0 ? axis : `${axis} tilted ${tilts.join(' and ')}`
}

/**
 * A direction as a setup held along `from` reaches it: the setup's own by its name (`+Y`), any
 * other by how far it tilts from it and toward which axis — `30° toward +X`, as the person reads a
 * 3+2 setup's tilt.
 */
export const tiltName = (from: PlanDirection, direction: PlanDirection): string => {
  const length = (v: PlanDirection) => {
    const norm = Math.hypot(v.x, v.y, v.z)
    return norm === 0 ? 1 : norm
  }
  const a = { x: from.x / length(from), y: from.y / length(from), z: from.z / length(from) }
  const b = {
    x: direction.x / length(direction),
    y: direction.y / length(direction),
    z: direction.z / length(direction),
  }
  const cos = Math.max(-1, Math.min(1, a.x * b.x + a.y * b.y + a.z * b.z))
  const degrees = Math.round((Math.acos(cos) * 180) / Math.PI)
  if (degrees === 0) {
    return directionName(from)
  }
  // The way it leans off the setup's own: its part across that direction.
  const across = [b.x - cos * a.x, b.y - cos * a.y, b.z - cos * a.z]
  const at = across.reduce(
    (best, value, index) => (Math.abs(value) > Math.abs(across[best]!) ? index : best),
    0,
  )
  return `${degrees}° toward ${signed(AXES[at]!, across[at]!)}`
}
