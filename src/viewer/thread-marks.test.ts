import { featureSheet, type FeatureSheets } from '@toolpath/dfm/model'
import { catalogThread, type HoleThread, statedThreadOf } from '@toolpath/plan'
import type { PartModelFeature } from '@toolpath/viewer'
import { threadMark } from '@toolpath/viewer/engine'
import { describe, expect, it } from 'vitest'
import { type StatedThreads, statesAThread, threadMarks, withStatedThreads } from './thread-marks'

/** Datasheets as Toolpath sends them, by tag: each way a thread can come, and two without one. */
const DATASHEETS: Record<string, unknown> = {
  tapped: {
    facts: {
      kind: 'Hole',
      diameter: 6.8,
      fullConeDeg: 118,
      threading: {
        spec: { side: 'Internal', basicDiameter: 8, threadPitch: 1.25, handedness: 'Right' },
        process: 'CutTap',
      },
    },
  },
  tappedLeft: {
    facts: {
      kind: 'Hole',
      diameter: 12.5,
      fullConeDeg: 180,
      threading: {
        spec: { basicDiameter: 14, threadPitch: 1.5, handedness: 'Left' },
        process: 'ThreadMill',
      },
    },
  },
  stud: {
    facts: {
      kind: 'CircularWall',
      standsOnAFloor: true,
      threading: {
        spec: { side: 'External', basicDiameter: 10, threadPitch: 1.5 },
        process: 'ThreadMill',
      },
    },
  },
  studLeft: {
    facts: {
      kind: 'CircularWall',
      standsOnAFloor: false,
      threading: {
        spec: { side: 'External', basicDiameter: 12, threadPitch: 1.75, handedness: 'Left' },
        process: 'ThreadMill',
      },
    },
  },
  plainHole: { facts: { kind: 'Hole', diameter: 5, fullConeDeg: 118 } },
  pocket: { facts: { kind: 'Pocket' } },
}

/** The report's features, upper-cased tags among them, as a report may send them. */
const FEATURES: Array<PartModelFeature> = Object.keys(DATASHEETS).map((tag, index) => ({
  tag: index % 2 === 0 ? tag.toUpperCase() : tag,
  featureType: 'feature',
  machiningDirection: { x: 0, y: 0, z: 1 },
  axis: null,
  regionIdxs: [index * 2, index * 2 + 1],
}))

/** The sheets the server makes of those datasheets, by lower-cased tag. */
const SHEETS: FeatureSheets = Object.fromEntries(
  Object.entries(DATASHEETS).map(([tag, datasheet]) => [
    tag.toLowerCase(),
    featureSheet(datasheet),
  ]),
)

describe('threadMarks', () => {
  it('marks each feature as the viewer’s threadMark marks it from its datasheet', () => {
    const fromDatasheets = FEATURES.flatMap((feature) => {
      const tag = Object.keys(DATASHEETS).find(
        (each) => each.toLowerCase() === feature.tag.toLowerCase(),
      )!
      const mark = threadMark(feature, DATASHEETS[tag])
      return mark ? [mark] : []
    })
    expect(fromDatasheets).toHaveLength(4)
    expect(threadMarks(FEATURES, SHEETS)).toEqual(fromDatasheets)
  })

  it('marks a left-hand thread by a negative pitch, and the thread’s size as its major diameter', () => {
    expect(threadMarks(FEATURES, SHEETS)).toEqual([
      { regions: [0, 1], pitch: 1.25, majorDiameter: 8 },
      { regions: [2, 3], pitch: -1.5, majorDiameter: 14 },
      { regions: [4, 5], pitch: 1.5, majorDiameter: 10 },
      { regions: [6, 7], pitch: -1.75, majorDiameter: 12 },
    ])
  })

  it('marks nothing for a feature not drawn', () => {
    expect(threadMarks([], SHEETS)).toEqual([])
  })
})

/** The analysis the threads below were stated under. */
const PREPARATION = 'prep-1'

/** A thread stated over these regions, as Plan Part keeps it. */
const stated = (
  regions: Array<number>,
  name: string | null,
  options: { leftHand?: boolean; preparationId?: string } = {},
): HoleThread => ({
  regions,
  preparationId: options.preparationId ?? PREPARATION,
  threading: name
    ? { ...statedThreadOf(catalogThread(name)!), leftHand: options.leftHand ?? false }
    : null,
})

/** Threads as stated under the part's current analysis. */
const current = (threads: Array<HoleThread>): StatedThreads => ({
  threads,
  preparationId: PREPARATION,
})

describe('withStatedThreads', () => {
  const modeled = threadMarks(FEATURES, SHEETS)

  it('adds a thread stated on a plain hole', () => {
    const marks = withStatedThreads(modeled, current([stated([8, 9], 'ISO M6x1 6H Coarse')]))
    expect(marks).toEqual([...modeled, { regions: [8, 9], pitch: 1, majorDiameter: 6 }])
  })

  it('marks a stated left-hand thread by a negative pitch', () => {
    const marks = withStatedThreads(
      [],
      current([stated([8, 9], 'ISO M6x1 6H Coarse', { leftHand: true })]),
    )
    expect(marks).toEqual([{ regions: [8, 9], pitch: -1, majorDiameter: 6 }])
  })

  it('draws the stated thread in place of the modelled one on the same hole', () => {
    const marks = withStatedThreads(modeled, current([stated([0], 'ISO M6x1 6H Coarse')]))
    expect(marks).toEqual([...modeled.slice(1), { regions: [0], pitch: 1, majorDiameter: 6 }])
  })

  it('draws a hole stated plain without its modelled thread', () => {
    expect(withStatedThreads(modeled, current([stated([2, 3], null)]))).toEqual([
      modeled[0],
      ...modeled.slice(2),
    ])
  })

  it('leaves out threads stated under another analysis', () => {
    const marks = withStatedThreads(
      modeled,
      current([stated([0, 1], null, { preparationId: 'prep-0' })]),
    )
    expect(marks).toEqual(modeled)
  })

  it('leaves out every stated thread while the part has no analysis to number its regions', () => {
    expect(
      withStatedThreads(modeled, { threads: [stated([0, 1], null)], preparationId: null }),
    ).toEqual(modeled)
  })
})

describe('statesAThread', () => {
  it('is true for a thread stated under the part’s analysis', () => {
    expect(statesAThread(current([stated([8, 9], 'ISO M6x1 6H Coarse')]))).toBe(true)
  })

  it('is false where only plain holes, or only stale threads, are stated', () => {
    expect(statesAThread(current([stated([8, 9], null)]))).toBe(false)
    expect(
      statesAThread(current([stated([8, 9], 'ISO M6x1 6H Coarse', { preparationId: 'prep-0' })])),
    ).toBe(false)
  })
})
