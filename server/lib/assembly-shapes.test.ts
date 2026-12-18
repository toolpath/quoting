import { describe, expect, it, vi } from 'vitest'
import type { BodyPlacement, StoredFileBody } from './engine'
import { defaultMarks, placedBox, twoBodyLayout } from './assembly-shapes'

/*
  Which of a file's shapes start marked parts as it is read: the pure rules. `makeParts` writing
  them is `part-pipeline-files.test.ts`'s, and on Postgres `assembly-shapes.integration.test.ts`'s.
*/

vi.mock('../data/db', () => ({ getDb: vi.fn() }))
vi.mock('../data/entities/assembly-shape', () => ({ AssemblyShape: class AssemblyShape {} }))

const IDENTITY: BodyPlacement = {
  location: { x: 0, y: 0, z: 0 },
  axis: { x: 0, y: 0, z: 1 },
  refDirection: { x: 1, y: 0, z: 0 },
}

type Corner = [number, number, number]

const box = ([lx, ly, lz]: Corner, [ux, uy, uz]: Corner) => ({
  lower: { x: lx, y: ly, z: lz },
  upper: { x: ux, y: uy, z: uz },
})

/** A body as its shape stores it: its box as loaded, its faces, placed once unless told. */
const stored = (
  index: number,
  faceCount: number | null,
  lower: Corner,
  upper: Corner,
  placements: Array<BodyPlacement> = [IDENTITY],
): StoredFileBody => ({
  index,
  name: null,
  faceCount,
  boundingBox: box(lower, upper),
  placements,
})

/** A shape of one body. */
const shape = (shapeIndex: number, ...bodies: Array<StoredFileBody>) => ({
  shapeIndex,
  bodies,
  count: bodies.reduce((sum, body) => sum + body.placements.length, 0),
})

const blank = (index: number, placements?: Array<BodyPlacement>) =>
  stored(index, 6, [0, 0, 0], [100, 50, 20], placements)
const machined = (index: number, placements?: Array<BodyPlacement>) =>
  stored(index, 40, [5, 5, 2], [95, 45, 18], placements)

describe('placedBox', () => {
  it('is the box as loaded at the identity', () => {
    expect(placedBox(box([0, 0, 0], [10, 20, 30]), IDENTITY)).toEqual(box([0, 0, 0], [10, 20, 30]))
  })

  it('moves the box by its placement’s location, and turns it by its axes', () => {
    expect(
      placedBox(box([0, 0, 0], [10, 20, 30]), { ...IDENTITY, location: { x: 100, y: 0, z: -5 } }),
    ).toEqual(box([100, 0, -5], [110, 20, 25]))
    // Turned a quarter about z: its x along the file's y, its y along the file's -x.
    const turned = placedBox(box([0, 0, 0], [10, 20, 30]), {
      ...IDENTITY,
      refDirection: { x: 0, y: 1, z: 0 },
    })
    expect(turned.lower.x).toBeCloseTo(-20)
    expect(turned.upper.x).toBeCloseTo(0)
    expect(turned.lower.y).toBeCloseTo(0)
    expect(turned.upper.y).toBeCloseTo(10)
    expect([turned.lower.z, turned.upper.z]).toEqual([0, 30])
  })

  it('squares a reference direction off its axis, as the viewer does', () => {
    const skewed = placedBox(box([0, 0, 0], [1, 1, 1]), {
      ...IDENTITY,
      refDirection: { x: 2, y: 0, z: 5 },
    })
    expect(skewed.lower.x).toBeCloseTo(0)
    expect(skewed.upper.x).toBeCloseTo(1)
  })
})

describe('twoBodyLayout', () => {
  it('reads the inner body, with more faces, as the part cut from the outer', () => {
    expect(twoBodyLayout([shape(0, blank(0)), shape(1, machined(1))])).toEqual({
      part: 1,
      stock: 0,
      stockBodyIndex: 0,
    })
    // Either way round.
    expect(twoBodyLayout([shape(0, machined(0)), shape(1, blank(1))])).toEqual({
      part: 0,
      stock: 1,
      stockBodyIndex: 1,
    })
  })

  it('reads a part touching its stock’s faces as inside it', () => {
    expect(
      twoBodyLayout([shape(0, blank(0)), shape(1, stored(1, 9, [0, 0, 0], [100, 50, 20]))]),
    ).toMatchObject({ part: 1 })
  })

  it('reads nothing where neither box holds the other', () => {
    expect(
      twoBodyLayout([shape(0, blank(0)), shape(1, stored(1, 40, [90, 5, 2], [120, 45, 18]))]),
    ).toBeNull()
  })

  it('reads nothing where the inner body has no more faces than the outer', () => {
    expect(
      twoBodyLayout([shape(0, blank(0)), shape(1, stored(1, 6, [5, 5, 2], [95, 45, 18]))]),
    ).toBeNull()
    // The same box, the same faces: neither is the other's stock.
    expect(twoBodyLayout([shape(0, blank(0)), shape(1, blank(1))])).toBeNull()
  })

  it('reads the boxes where their placements put them', () => {
    const away: BodyPlacement = { ...IDENTITY, location: { x: 500, y: 0, z: 0 } }
    // Inside as loaded, but placed elsewhere.
    expect(twoBodyLayout([shape(0, blank(0)), shape(1, machined(1, [away]))])).toBeNull()
    // Outside as loaded, but placed inside.
    const within = stored(1, 40, [-500, 5, 2], [-410, 45, 18], [away])
    expect(twoBodyLayout([shape(0, blank(0)), shape(1, within)])).toMatchObject({
      part: 1,
      stock: 0,
    })
  })

  it('reads nothing but a file of two bodies each placed once, with their boxes and faces', () => {
    expect(twoBodyLayout([shape(0, blank(0))])).toBeNull()
    expect(
      twoBodyLayout([shape(0, blank(0)), shape(1, machined(1)), shape(2, machined(2))]),
    ).toBeNull()
    // A shape placed twice, or of two bodies.
    expect(
      twoBodyLayout([shape(0, blank(0, [IDENTITY, IDENTITY])), shape(1, machined(1))]),
    ).toBeNull()
    expect(twoBodyLayout([shape(0, blank(0), blank(2)), shape(1, machined(1))])).toBeNull()
    // No faces, no box, or no bodies stored.
    expect(
      twoBodyLayout([shape(0, blank(0)), shape(1, { ...machined(1), faceCount: null })]),
    ).toBeNull()
    expect(
      twoBodyLayout([shape(0, blank(0)), shape(1, { ...machined(1), boundingBox: null })]),
    ).toBeNull()
    expect(twoBodyLayout([shape(0, blank(0)), { shapeIndex: 1, bodies: null }])).toBeNull()
  })
})

describe('defaultMarks', () => {
  const unmarked = (shapeIndex: number) => ({
    shapeIndex,
    marked: false,
    stockBody: null,
    stockBodiesTaken: 0,
  })

  it('marks a file’s one shape, however many copies', () => {
    expect(defaultMarks([shape(0, blank(0, [IDENTITY, IDENTITY]))])).toEqual([
      { ...unmarked(0), marked: true },
    ])
  })

  it('marks the two-body rule’s part, cut from the other, whose copy it takes', () => {
    expect(defaultMarks([shape(0, blank(0)), shape(1, machined(1))])).toEqual([
      { ...unmarked(0), stockBodiesTaken: 1 },
      {
        shapeIndex: 1,
        marked: true,
        stockBody: { mode: 'body', bodyIndex: 0, shapeIndex: 0 },
        stockBodiesTaken: 0,
      },
    ])
  })

  it('marks neither of two bodies the rule can’t read, and none of three or more', () => {
    expect(defaultMarks([shape(0, blank(0)), shape(1, blank(1))])).toEqual([
      unmarked(0),
      unmarked(1),
    ])
    expect(
      defaultMarks([shape(0, blank(0)), shape(1, machined(1)), shape(2, machined(2))]),
    ).toEqual([unmarked(0), unmarked(1), unmarked(2)])
  })
})
