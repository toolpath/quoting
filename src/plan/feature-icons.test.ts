import type { KnownFeatureType } from '@toolpath/viewer'
import { describe, expect, it } from 'vitest'
import { FEATURE_ICONS } from './feature-icons'

/*
  Every type the viewer knows the kernel emits, as a record so the type-checker refuses one left
  out: a type added there fails this file until it is listed, and then until it is drawn.
*/
const KNOWN: Record<KnownFeatureType, true> = {
  blind_hole: true,
  boss: true,
  chamfer: true,
  circular_wall: true,
  contour_surface: true,
  face: true,
  filleted_blind_hole: true,
  filleted_boss: true,
  filleted_open_pocket: true,
  filleted_pocket: true,
  inner_fillet: true,
  open_pocket: true,
  outer_fillet: true,
  pocket: true,
  profile: true,
  sink: true,
  slanted_face: true,
  through_hole: true,
  through_pocket: true,
  undercut_dovetail: true,
  undercut_filleted_tslot: true,
  undercut_tslot: true,
  wall: true,
}

describe('feature icons', () => {
  it('draws every feature type the kernel emits', () => {
    expect(Object.keys(KNOWN).filter((type) => !FEATURE_ICONS[type])).toEqual([])
  })
})
