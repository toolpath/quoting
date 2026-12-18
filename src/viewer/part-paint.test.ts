import { describe, expect, it } from 'vitest'
import { partPaint, shownArrows, shownReach } from './part-paint'

const WASH = [
  { region: 1, color: 0x111111 },
  { region: 2, color: 0x222222 },
]
const FOLDERS = [{ tag: 'pocket', color: 0x111111, weight: 0.85 }]
const IGNORED = [{ region: 2, color: 0x64748b, weight: 0.6 }]

describe('partPaint', () => {
  it('leaves the page’s paint alone while Directions is off', () => {
    const paint = partPaint({
      directions: false,
      wash: () => WASH,
      highlights: FOLDERS,
      regionHighlights: IGNORED,
    })
    expect(paint).toEqual({ highlights: FOLDERS, regionHighlights: IGNORED })
  })

  it('washes every face by direction in place of the feature paint, under the page’s face paint', () => {
    const paint = partPaint({
      directions: true,
      wash: () => WASH,
      highlights: FOLDERS,
      regionHighlights: IGNORED,
    })
    // The folders' paint, in the same colours, would make the wash look like nothing happened.
    expect(paint.highlights).toBeUndefined()
    // Painted in order, so an ignored face keeps its grey over the wash.
    expect(paint.regionHighlights).toEqual([...WASH, ...IGNORED])
  })
})

describe('shownArrows', () => {
  it('stands the wash’s arrows by the part on either page while Directions is on', () => {
    expect(shownArrows({ directions: true, planArrows: false, picking: false, arrows: true })).toBe(
      'wash',
    )
    expect(shownArrows({ directions: true, planArrows: true, picking: false, arrows: true })).toBe(
      'wash',
    )
  })

  it('keeps the plan page’s arrows while they pick a direction, and while Directions is off', () => {
    expect(shownArrows({ directions: true, planArrows: true, picking: true, arrows: true })).toBe(
      'plan',
    )
    expect(shownArrows({ directions: false, planArrows: true, picking: false, arrows: true })).toBe(
      'plan',
    )
    expect(
      shownArrows({ directions: false, planArrows: false, picking: false, arrows: true }),
    ).toBeNull()
  })

  it('hides the plan page’s arrows with Arrows off, but while they pick; never the wash’s', () => {
    expect(
      shownArrows({ directions: false, planArrows: true, picking: false, arrows: false }),
    ).toBeNull()
    expect(shownArrows({ directions: false, planArrows: true, picking: true, arrows: false })).toBe(
      'plan',
    )
    expect(shownArrows({ directions: true, planArrows: true, picking: false, arrows: false })).toBe(
      'wash',
    )
  })
})

describe('shownReach', () => {
  it('draws a 3+2 setup’s reach while Arrows is on, and with it off only while a Z axis is picked on it', () => {
    const shown = { picking: false }
    const picked = { picking: true }
    expect(shownReach({ reach: shown, arrows: true })).toBe(shown)
    expect(shownReach({ reach: picked, arrows: true })).toBe(picked)
    expect(shownReach({ reach: picked, arrows: false })).toBe(picked)
    expect(shownReach({ reach: shown, arrows: false })).toBeNull()
    expect(shownReach({ reach: null, arrows: true })).toBeNull()
  })
})
