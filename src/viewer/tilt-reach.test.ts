import { Box3, Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import {
  capAngle,
  capGeometry,
  capTurn,
  frameLine,
  markerAt,
  markerLook,
  reachMarkers,
  type ReachMarker,
  type TiltReach,
  reachSphere,
} from './tilt-reach'

/** The widest angle, degrees, any vertex of a cap sits from its pole (+Y). */
const widest = (maxTiltDeg: number): number => {
  const geometry = capGeometry(maxTiltDeg)!
  const at = geometry.getAttribute('position')
  let most = 0
  for (let i = 0; i < at.count; i++) {
    const point = new Vector3(at.getX(i), at.getY(i), at.getZ(i))
    most = Math.max(most, (point.angleTo(new Vector3(0, 1, 0)) * 180) / Math.PI)
  }
  geometry.dispose()
  return most
}

/** Whether every vertex of a cap is on the unit sphere (to its 32-bit floats): a surface, no cone. */
const onSphere = (maxTiltDeg: number): boolean => {
  const geometry = capGeometry(maxTiltDeg)!
  const at = geometry.getAttribute('position')
  const lengths = Array.from({ length: at.count }, (_, i) =>
    new Vector3(at.getX(i), at.getY(i), at.getZ(i)).length(),
  )
  geometry.dispose()
  return lengths.every((length) => Math.abs(length - 1) < 1e-6)
}

describe('the cap a 3+2 setup reaches', () => {
  it('is nothing for no tilt', () => {
    expect(capGeometry(0)).toBeNull()
    expect(capAngle(-5)).toBe(0)
  })

  it.each([45, 90, 120, 180])('reaches %i° from its pole and no further, on the sphere', (tilt) => {
    expect(widest(tilt)).toBeCloseTo(tilt, 4)
    expect(onSphere(tilt)).toBe(true)
  })

  it('is a hemisphere at 90°, past it at 120°, and the whole sphere at 180°', () => {
    expect(widest(90)).toBeCloseTo(90, 4)
    expect(widest(120)).toBeGreaterThan(90)
    expect(widest(180)).toBeCloseTo(180, 4)
  })

  it('holds the tilt to at most 180°', () => {
    expect(capAngle(270)).toBeCloseTo(Math.PI, 12)
  })

  it('turns its pole to −Y, the one way a shortest turn from +Y can’t name', () => {
    const pole = new Vector3(0, 1, 0).applyQuaternion(capTurn({ x: 0, y: -1, z: 0 }))
    expect(pole.x).toBeCloseTo(0, 12)
    expect(pole.y).toBeCloseTo(-1, 12)
    expect(pole.z).toBeCloseTo(0, 12)
  })

  it('turns its pole to the setup’s direction', () => {
    const pole = new Vector3(0, 1, 0).applyQuaternion(capTurn({ x: 1, y: 0, z: 0 }))
    expect(pole.x).toBeCloseTo(1, 12)
    expect(pole.y).toBeCloseTo(0, 12)
    expect(pole.z).toBeCloseTo(0, 12)
  })
})

describe('the frames’ markers', () => {
  const box = new Box3(new Vector3(-2, -1, 0), new Vector3(2, 1, 2))
  const sphere = reachSphere(box)

  it('stand on the sphere round the part’s centre', () => {
    expect(sphere.center.toArray()).toEqual([0, 0, 1])
    expect(sphere.radius).toBeCloseTo(Math.hypot(2, 1, 1) * 1.6, 12)
    const tilted = { x: 0, y: Math.SQRT1_2, z: Math.SQRT1_2 }
    const marker = markerAt(sphere, tilted)
    expect(marker.distanceTo(sphere.center)).toBeCloseTo(sphere.radius, 12)
    expect(marker.clone().sub(sphere.center).normalize().toArray()).toEqual(
      [0, Math.SQRT1_2, Math.SQRT1_2].map((each): unknown => expect.closeTo(each, 12)),
    )
  })

  it('are reached by a line from where the direction leaves the part', () => {
    const [from, to] = frameLine(box, sphere, { x: 0, y: 0, z: 2 })
    expect(from.toArray()).toEqual([0, 0, 2])
    expect(to.toArray().map((each) => Number(each.toFixed(9)))).toEqual([
      0,
      0,
      Number((1 + sphere.radius).toFixed(9)),
    ])
  })
})

describe('a frame’s marker', () => {
  it('stands out for the frame open, the others outlined', () => {
    expect(markerLook({ open: 1 }, 1)).toBe('open')
    expect(markerLook({ open: 1 }, 0)).toBe('outlined')
  })

  it('is filled for every frame with the setup open', () => {
    expect(markerLook({ open: null }, 0)).toBe('filled')
  })
})

describe('the lines on a reach', () => {
  const up = { x: 0, y: 0, z: 1 }
  const side = { x: 1, y: 0, z: 0 }
  const frame = (direction: { x: number; y: number; z: number }, label: string) => ({
    direction,
    label,
    color: 1,
  })
  const reach = (frames: TiltReach['frames'], open: number | null = null, alone = false) => ({
    direction: up,
    maxTiltDeg: 90,
    color: 9,
    frames,
    open,
    alone,
    picking: false,
  })
  const badges = (markers: ReadonlyArray<ReachMarker>) =>
    markers.map(({ label, z, look }) => ({ label, z, look }))

  it('are each frame’s, then machine Z’s own at the cap’s centre, in the setup’s colour, where no frame faces its way', () => {
    expect(reachMarkers(reach([frame(side, '1')]))).toEqual([
      { direction: side, label: '1', color: 1, z: false, look: 'filled' },
      { direction: up, label: null, color: 9, z: true, look: 'filled' },
    ])
    expect(badges(reachMarkers(reach([])))).toEqual([{ label: null, z: true, look: 'filled' }])
  })

  it('badge machine Z on the frame facing the way the setup is held, with no line of its own', () => {
    expect(badges(reachMarkers(reach([frame(side, '1'), frame(up, '2')])))).toEqual([
      { label: '1', z: false, look: 'filled' },
      { label: '2', z: true, look: 'filled' },
    ])
  })

  it('make the frame open stand out, the others and machine Z outlined', () => {
    expect(badges(reachMarkers(reach([frame(side, '1')], 0)))).toEqual([
      { label: '1', z: false, look: 'open' },
      { label: null, z: true, look: 'outlined' },
    ])
  })

  it('are the frame’s alone where it is drawn alone: no machine Z, even facing its way', () => {
    expect(badges(reachMarkers(reach([frame(side, '1')], 0, true)))).toEqual([
      { label: '1', z: false, look: 'open' },
    ])
    expect(badges(reachMarkers(reach([frame(up, '1')], 0, true)))).toEqual([
      { label: '1', z: false, look: 'open' },
    ])
  })
})
