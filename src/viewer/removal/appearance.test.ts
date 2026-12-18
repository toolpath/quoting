import { describe, expect, it } from 'vitest'
import { removalCuttingSurfaceStyle, REMOVAL_SURFACE_STYLE, showFinishedCad } from './appearance'

const highlightColor = 0xffa31a

describe('solid removal stock appearance', () => {
  it('highlights only active removable solid stock with the existing feature palette', () => {
    const style = removalCuttingSurfaceStyle(highlightColor)
    expect(style).toEqual({
      ...REMOVAL_SURFACE_STYLE,
      color: highlightColor,
      emissive: highlightColor,
      emissiveIntensity: 0.4,
    })
    expect(REMOVAL_SURFACE_STYLE.color).toBe(0x999999)
    expect(style.transparent).toBe(false)
    expect(style.depthWrite).toBe(true)
  })
  it('uses one opaque depth-writing solid surface, not inflated or always-on-top stock', () => {
    expect(REMOVAL_SURFACE_STYLE).toMatchObject({
      opacity: 1,
      transparent: false,
      depthWrite: true,
    })
    expect(REMOVAL_SURFACE_STYLE.color).toBe(0x999999)
    expect(REMOVAL_SURFACE_STYLE.emissive).toBe(0x181818)
  })
  it('makes solid stock primary only after the removal renderer has stock to show', () => {
    expect(showFinishedCad(true, true, true)).toBe(false)
    expect(showFinishedCad(true, false, true)).toBe(true)
  })
  it('restores CAD for disabled removal and hidden stock', () => {
    expect(showFinishedCad(false, true, true)).toBe(true)
    expect(showFinishedCad(true, true, false)).toBe(true)
  })
})
