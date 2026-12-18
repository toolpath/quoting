import { describe, expect, it } from 'vitest'
import { classifyFaces } from '@toolpath/plan/parts'
import { kindOf, reportEntryOf, whereIs, type Weighed } from './feature-kind'

describe('kindOf', () => {
  const pocket = { tag: 'P1', featureType: 'pocket', regionIdxs: [1, 2] }
  const none = { assigned: new Set<string>() }

  it('weighs a feature as classifyFaces weighs a face only it includes', () => {
    for (const sets of [{ assigned: new Set(['p1']) }, { ...none, done: [1, 2] }, none]) {
      const { faces } = classifyFaces({
        regions: [
          { idx: 1, area: 1 },
          { idx: 2, area: 1 },
        ],
        features: [pocket],
        ...sets,
      })
      const faceKind = Object.entries(faces).find(([, list]) => list.length === 2)?.[0]
      expect(kindOf(pocket, sets)).toBe(faceKind)
    }
  })

  it('is ignored only once every face of it is, else open', () => {
    expect(kindOf(pocket, { ...none, done: [1] })).toBe('open')
    // A feature with no faces is never ignored.
    expect(kindOf({ tag: 'X', featureType: 'hole' }, { ...none, done: [1] })).toBe('open')
  })

  it('reads a pin before ignored faces', () => {
    expect(kindOf(pocket, { assigned: new Set(['p1']), done: [1, 2] })).toBe('assigned')
  })

  it('in the results view, reads machined before ignored, else ignored, else not machined', () => {
    expect(kindOf(pocket, { machined: new Set(['p1']), done: [1, 2] })).toBe('machined')
    expect(kindOf(pocket, { machined: new Set(), done: [1, 2] })).toBe('done')
    expect(kindOf(pocket, { machined: new Set(), done: [1] })).toBe('notMachined')
    // As classifyFaces weighs a face only it includes.
    for (const machined of [new Set(['p1']), new Set<string>()]) {
      const { faces } = classifyFaces({
        regions: [{ idx: 1, area: 1 }],
        features: [{ ...pocket, regionIdxs: [1] }],
        machined,
      })
      const faceKind = Object.entries(faces).find(([, list]) => list.length === 1)?.[0]
      expect(kindOf(pocket, { machined })).toBe(faceKind)
    }
  })
})

describe('kindOf, with a stock body', () => {
  const pocket = { tag: 'P1', featureType: 'pocket', regionIdxs: [1, 2] }

  it('reads a feature at shape in stock once every face of it is, before machined or done', () => {
    for (const machined of [new Set(['p1']), new Set<string>()]) {
      expect(kindOf(pocket, { machined, done: [1, 2], materialFree: [1, 2] })).toBe('atShape')
    }
    // Some of it still to cut: as it was weighed without the stock body.
    expect(kindOf(pocket, { machined: new Set(), materialFree: [1] })).toBe('notMachined')
    expect(kindOf(pocket, { machined: new Set(['p1']), materialFree: [1] })).toBe('machined')
    // A feature with no faces is never at shape.
    expect(
      kindOf({ tag: 'X', featureType: 'hole' }, { machined: new Set(), materialFree: [1] }),
    ).toBe('notMachined')
  })

  it('weighs it as classifyFaces weighs a face only it includes', () => {
    const weighed = { machined: new Set<string>(), materialFree: [1, 2] }
    const { faces } = classifyFaces({
      regions: [
        { idx: 1, area: 1 },
        { idx: 2, area: 1 },
      ],
      features: [pocket],
      ...weighed,
    })
    const faceKind = Object.entries(faces).find(([, list]) => list.length === 2)?.[0]
    expect(kindOf(pocket, weighed)).toBe(faceKind)
  })

  it('names no folder or setup for it', () => {
    expect(
      whereIs(pocket, {
        weighed: { machined: new Set(['p1']), materialFree: [1, 2] },
        homeOf: () => ({ id: 's1', name: 'Setup 1', tag: 'P1' }),
      }),
    ).toEqual({ kind: 'atShape', home: null })
  })
})

describe('whereIs', () => {
  const up = { id: 'f1', name: 'Folder 1' }
  const side = { id: 'f2', name: 'Folder 2' }
  // A wall and a pocket sharing face 2; a fillet on 2 alone.
  const wall = { tag: 'WALL', featureType: 'wall', regionIdxs: [1, 2] }
  const pocket = { tag: 'POCKET', featureType: 'closed_pocket', regionIdxs: [2, 3] }
  const fillet = { tag: 'FILLET', featureType: 'fillet', regionIdxs: [2] }
  const where = (feature: typeof wall, weighed: Weighed) =>
    whereIs(feature, {
      weighed,
      homeOf: (tag) => {
        const at = tag === 'WALL' ? up : tag === 'POCKET' ? side : null
        return at && { ...at, tag }
      },
    })

  it('says where a feature is', () => {
    const weighed = { assigned: new Set(['wall']), done: [2] }
    expect(where(wall, weighed)).toEqual({
      kind: 'assigned',
      home: { ...up, tag: 'WALL' },
    })
    expect(where(pocket, weighed)).toEqual({
      kind: 'open',
      home: null,
    })
    // Every face of it ignored: nowhere to say.
    expect(where(fillet, weighed)).toEqual({
      kind: 'done',
      home: null,
    })
  })

  it('in the results view, names the setup a machined feature is in', () => {
    const weighed = { machined: new Set(['wall']), done: [] }
    expect(where(wall, weighed)).toMatchObject({ kind: 'machined', home: { ...up, tag: 'WALL' } })
    expect(where(pocket, weighed)).toMatchObject({ kind: 'notMachined', home: null })
  })
})

describe('reportEntryOf', () => {
  it('finds a feature’s report entry by tag, in any case, whole', () => {
    const entry = { featureTag: 'P1', featureId: 'id', axis: { x: 0 } }
    expect(reportEntryOf({ features: [{ featureTag: 'X' }, entry] }, 'p1')).toBe(entry)
    expect(reportEntryOf({ features: [entry] }, 'nope')).toBeNull()
    expect(reportEntryOf(null, 'p1')).toBeNull()
  })
})
