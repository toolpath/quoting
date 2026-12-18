import type { PartModelFeature } from '@toolpath/viewer'
import { describe, expect, it } from 'vitest'

import { customName, customNames, customRefs, customView, tiltTypesOf } from './region-view'
import { threeAxisSetup } from './draft-test-support'

/*
  Region plans: what a folder's own feature is called (spec D-25, D-83).
*/

const UP = { x: 0, y: 0, z: 1 }
const SIDE = { x: 1, y: 0, z: 0 }

const read = (
  tag: string,
  featureType: string,
  regionIdxs: Array<number>,
  machiningDirection = UP,
) =>
  ({
    tag,
    featureType,
    machiningDirection,
    axis: null,
    regionIdxs,
  }) as unknown as PartModelFeature

describe('customName', () => {
  it('names a custom feature for the reading from its direction holding most of its regions', () => {
    const features = [read('f1', 'pocket', [1, 2, 3]), read('f2', 'profile', [4])]
    expect(customName([2, 3, 4], UP, features)).toBe('Pocket (custom)')
  })

  it('reads only features from its own direction', () => {
    const features = [read('f1', 'pocket', [1, 2, 3], SIDE), read('f2', 'profile', [3])]
    expect(customName([1, 2, 3], UP, features)).toBe('Profile (custom)')
  })

  it('is a plain custom feature when no reading from its direction holds its regions', () => {
    const features = [read('f1', 'pocket', [1, 2], SIDE), read('f2', 'profile', [9])]
    expect(customName([1, 2], UP, features)).toBe('Custom feature')
  })

  it('never names one after another folder’s custom feature', () => {
    const features = [read('custom:top:0', 'custom', [1, 2]), read('f2', 'profile', [2])]
    expect(customName([1, 2], UP, features)).toBe('Profile (custom)')
  })
})

describe('customName, exactly one reading', () => {
  it('names a custom feature that is exactly one reading for it, over one holding as many', () => {
    const features = [read('profile', 'profile', [1, 2, 3]), read('wall', 'wall', [2, 3])]
    expect(customName([3, 2], UP, features)).toBe('Wall (custom)')
  })

  it('names one exactly a reading from another direction as before', () => {
    const features = [read('profile', 'profile', [1, 2, 3]), read('wall', 'wall', [2, 3], SIDE)]
    expect(customName([2, 3], UP, features)).toBe('Profile (custom)')
  })
})

describe('customNames', () => {
  const features = [
    read('profile', 'profile', [20, 21, 22, 23, 24]),
    read('wallC', 'wall', [23, 24]),
  ]
  const own = (tag: string, regionIdxs: Array<number>) => ({
    tag,
    regionIdxs,
    machiningDirection: UP,
  })

  it('adds their regions to the names two of a folder’s features would share', () => {
    const names = customNames(
      [own('custom:f1:0', [20]), own('custom:f1:1', [21, 22]), own('custom:f1:2', [23, 24])],
      features,
    )
    expect([...names]).toEqual([
      ['custom:f1:0', 'Profile (custom) · region 20'],
      ['custom:f1:1', 'Profile (custom) · regions 21–22'],
      ['custom:f1:2', 'Wall (custom)'],
    ])
  })

  it('keeps names apart by folder: the same name in two folders adds nothing', () => {
    const names = customNames([own('custom:f1:0', [20]), own('custom:F2:0', [21])], features)
    expect([...names]).toEqual([
      ['custom:f1:0', 'Profile (custom)'],
      ['custom:f2:0', 'Profile (custom)'],
    ])
  })

  it('names one picked from a tilt direction by the type it was picked as, as its row was', () => {
    const tilted = { x: 0.5, y: 0, z: Math.sqrt(3) / 2 }
    const setups = [
      {
        ...threeAxisSetup('f1', UP, []),
        process: '3+2' as const,
        features: [
          { tag: 'wallC' },
          {
            custom: { regions: [20], preparationId: 'p', featureType: 'blind_hole' },
            direction: tilted,
          },
          // One of its own from a direction it is held along keeps its own name.
          { custom: { regions: [21], preparationId: 'p', featureType: 'wall' }, direction: UP },
        ],
      },
    ]
    const tiltTypes = tiltTypesOf(setups, (direction) => direction.x !== 0)
    expect([...tiltTypes]).toEqual([['custom:f1:1', 'blind_hole']])
    const names = customNames(
      [{ ...own('custom:f1:1', [20]), machiningDirection: tilted }, own('custom:f1:2', [21])],
      features,
      tiltTypes,
    )
    expect([...names]).toEqual([
      ['custom:f1:1', 'Blind hole'],
      ['custom:f1:2', 'Profile (custom)'],
    ])
  })
})

describe('customView', () => {
  it('lists each setup’s own features by key in their places, each from its direction', () => {
    const setup = threeAxisSetup('s1', SIDE, ['pocket'])
    const draft = {
      setups: [
        {
          ...setup,
          features: [...setup.features, { custom: { regions: [4, 5], preparationId: 'p1' } }],
        },
      ],
    }
    const shown = customView(draft, [])
    expect(shown.draft?.setups[0]?.features).toEqual([{ tag: 'pocket' }, { tag: 'custom:s1:1' }])
    expect(shown.features).toEqual([
      {
        tag: 'custom:s1:1',
        featureType: 'custom',
        machiningDirection: SIDE,
        axis: null,
        regionIdxs: [4, 5],
      },
    ])
    // Read back by its place: the setup it is in.
    expect(customRefs(['pocket', 'custom:s1:1'])).toEqual([{ setupId: 's1', index: 1 }])
  })

  it('leaves a draft with no features of a frame’s own as it is', () => {
    const draft = { setups: [threeAxisSetup('s1', UP, ['pocket'])] }
    expect(customView(draft, []).draft).toBe(draft)
  })
})
