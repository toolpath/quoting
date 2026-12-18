import { Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import { fixtureRotation } from './fixture-rotation'

/** The machine's tool axis: where a setup's cutting direction ends up pointing. */
const UP = new Vector3(0, 0, 1)

const turned = (direction: { x: number; y: number; z: number }) =>
  new Vector3(direction.x, direction.y, direction.z)
    .normalize()
    .applyQuaternion(fixtureRotation(direction))

describe('fixtureRotation', () => {
  it.each([
    ['top', { x: 0, y: 0, z: 1 }],
    ['bottom', { x: 0, y: 0, z: -1 }],
    ['front', { x: 0, y: -1, z: 0 }],
    ['back', { x: 0, y: 1, z: 0 }],
    ['right', { x: 1, y: 0, z: 0 }],
    ['an off-axis direction', { x: 0.5, y: -0.5, z: 0.7071 }],
  ])('turns a %s setup so its tool direction points up', (_label, direction) => {
    // Which is what fixturing a part means: however it is held, the tool comes down from above.
    expect(turned(direction).angleTo(UP)).toBeCloseTo(0, 5)
  })

  it('accepts a direction that is not a unit vector', () => {
    expect(turned({ x: 0, y: 0, z: 4 }).angleTo(UP)).toBeCloseTo(0, 5)
  })

  it('leaves the part as authored when nothing is selected', () => {
    expect(fixtureRotation(null).equals(fixtureRotation(null))).toBe(true)
    const point = new Vector3(1, 2, 3).applyQuaternion(fixtureRotation(null))
    expect(point.equals(new Vector3(1, 2, 3))).toBe(true)
  })

  it('ignores a zero direction rather than producing a NaN rotation', () => {
    const point = new Vector3(1, 2, 3).applyQuaternion(fixtureRotation({ x: 0, y: 0, z: 0 }))
    expect(point.equals(new Vector3(1, 2, 3))).toBe(true)
  })
})
