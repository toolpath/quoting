import { describe, expect, it } from 'vitest'
import { IDENTITY_PLACEMENT } from './engine'
import { bodyShapes, isDefaultBodyName, shapeNameOf, shapesOf, uploadName } from './part-files'

/** A body as `fileBodiesOf` reads it: placed at least once. */
const PLACED = [IDENTITY_PLACEMENT]

describe('a file’s bodies by shape', () => {
  it('is one shape for a file of one body, or of copies of one', () => {
    expect(
      shapesOf([
        {
          index: 0,
          shape: 0,
          name: null,
          faceCount: null,
          boundingBox: null,
          shapeCount: null,
          placements: PLACED,
        },
      ]),
    ).toEqual([{ shapeIndex: 0, bodyIndex: 0, name: null }])
    expect(
      shapesOf([
        {
          index: 0,
          shape: 0,
          name: 'Pin',
          faceCount: null,
          boundingBox: null,
          shapeCount: null,
          placements: PLACED,
        },
        {
          index: 1,
          shape: 0,
          name: 'Pin (2)',
          faceCount: null,
          boundingBox: null,
          shapeCount: null,
          placements: PLACED,
        },
        {
          index: 2,
          shape: 0,
          name: null,
          faceCount: null,
          boundingBox: null,
          shapeCount: null,
          placements: PLACED,
        },
      ]),
    ).toEqual([{ shapeIndex: 0, bodyIndex: 0, name: 'Pin' }])
  })

  it('groups the copies of each shape under its lowest body, in the order of those bodies', () => {
    expect(
      shapesOf([
        {
          index: 3,
          shape: 1,
          name: 'Bolt',
          faceCount: null,
          boundingBox: null,
          shapeCount: null,
          placements: PLACED,
        },
        {
          index: 0,
          shape: 0,
          name: 'Plate',
          faceCount: null,
          boundingBox: null,
          shapeCount: null,
          placements: PLACED,
        },
        {
          index: 1,
          shape: 1,
          name: 'Bolt',
          faceCount: null,
          boundingBox: null,
          shapeCount: null,
          placements: PLACED,
        },
        {
          index: 2,
          shape: 2,
          name: null,
          faceCount: null,
          boundingBox: null,
          shapeCount: null,
          placements: PLACED,
        },
        {
          index: 4,
          shape: 1,
          name: 'Bolt',
          faceCount: null,
          boundingBox: null,
          shapeCount: null,
          placements: PLACED,
        },
      ]),
    ).toEqual([
      { shapeIndex: 0, bodyIndex: 0, name: 'Plate' },
      { shapeIndex: 1, bodyIndex: 1, name: 'Bolt' },
      { shapeIndex: 2, bodyIndex: 2, name: null },
    ])
  })

  it('makes a shape’s part of its lowest body even where Toolpath names another', () => {
    expect(
      shapesOf([
        {
          index: 2,
          shape: 5,
          name: 'b',
          faceCount: null,
          boundingBox: null,
          shapeCount: null,
          placements: PLACED,
        },
        {
          index: 5,
          shape: 5,
          name: 'a',
          faceCount: null,
          boundingBox: null,
          shapeCount: null,
          placements: PLACED,
        },
      ]),
    ).toEqual([{ shapeIndex: 0, bodyIndex: 2, name: 'b' }])
  })

  it('is none for a file with no bodies listed', () => {
    expect(shapesOf([])).toEqual([])
  })
})

describe('the shape of a body', () => {
  it('is its shape as the parts number them, by its lowest body; none for a body the file lacks', () => {
    const shapeOf = bodyShapes([
      {
        index: 3,
        shape: 1,
        name: 'Bolt',
        faceCount: null,
        boundingBox: null,
        shapeCount: null,
        placements: PLACED,
      },
      {
        index: 0,
        shape: 0,
        name: 'Plate',
        faceCount: null,
        boundingBox: null,
        shapeCount: null,
        placements: PLACED,
      },
      {
        index: 1,
        shape: 1,
        name: 'Bolt',
        faceCount: null,
        boundingBox: null,
        shapeCount: null,
        placements: PLACED,
      },
      {
        index: 2,
        shape: 2,
        name: null,
        faceCount: null,
        boundingBox: null,
        shapeCount: null,
        placements: PLACED,
      },
    ])
    expect([0, 1, 2, 3, 9].map(shapeOf)).toEqual([0, 1, 2, 1, null])
  })
})

describe('a shape’s name', () => {
  /** A file's shapes, named in order, and each one's name over them all. */
  const named = (names: Array<string | null>, upload = 'Blade') => {
    const shapes = names.map((name, shapeIndex) => ({ shapeIndex, name }))
    return shapes.map((shape) => shapeNameOf(shape, shapes, upload))
  }

  it('is the upload’s for a file of one shape, even where its body has a name', () => {
    expect(named(['Bracket'])).toEqual(['Blade'])
    expect(named([null])).toEqual(['Blade'])
    expect(named(['Body1'])).toEqual(['Blade'])
  })

  it('is each shape’s place in a file whose every body is a default (a Fusion export)', () => {
    expect(named(['Body1', 'Body1', 'Body1'])).toEqual(['Body 1', 'Body 2', 'Body 3'])
  })

  it('keeps a name of its own, and numbers the nameless and the defaults, never the upload’s', () => {
    expect(named([' Bracket ', null, 'Solid_3', '', 'Bolt'])).toEqual([
      'Bracket',
      'Body 2',
      'Body 3',
      'Body 4',
      'Bolt',
    ])
  })

  it('numbers a name shared by shapes, compared trimmed and in any case', () => {
    expect(named(['Bolt', 'Bracket', 'bolt '])).toEqual(['Body 1', 'Bracket', 'Body 3'])
  })

  it('numbers by the shape’s place in the file, whatever the order given', () => {
    const shapes = [
      { shapeIndex: 2, name: 'Body1' },
      { shapeIndex: 0, name: 'Bracket' },
      { shapeIndex: 1, name: null },
    ]
    expect(shapes.map((shape) => shapeNameOf(shape, shapes, 'Blade'))).toEqual([
      'Body 3',
      'Bracket',
      'Body 2',
    ])
  })
})

describe('a default body name', () => {
  it('is a CAD tool’s word, alone or numbered, trimmed and in any case', () => {
    for (const name of [
      'Body',
      'Body1',
      'Body 1',
      'body-12',
      ' SOLID_3 ',
      'Part:1',
      'Shape.4',
      'Component 2',
      'Körper2',
      'KÖRPER',
    ]) {
      expect(isDefaultBodyName(name), name).toBe(true)
    }
  })

  it('is no other name', () => {
    for (const name of ['Bracket', 'Body1a', 'Bodywork', 'Part A', 'Solid_', 'Bolt 2']) {
      expect(isDefaultBodyName(name), name).toBe(false)
    }
  })
})

describe('an upload’s name', () => {
  it('is its file’s, without the last extension', () => {
    expect(uploadName('Blade.step')).toBe('Blade')
    expect(uploadName('blade.v2.STEP')).toBe('blade.v2')
    expect(uploadName('Blade')).toBe('Blade')
  })
})
