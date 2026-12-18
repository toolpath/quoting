import { describe, expect, it } from 'vitest'
import { selectionColorsOf, selectionTheme, shownViewMode, viewModesOf } from './view-mode'

describe('the views offered', () => {
  it('are Selected and Directions in Plan Part; in Review Plan DFM and Not Machined too (D-66)', () => {
    expect(viewModesOf({ results: false })).toEqual(['selected', 'directions'])
    expect(viewModesOf({ results: true })).toEqual(['selected', 'directions', 'dfm', 'notMachined'])
  })
})

describe('the view shown', () => {
  const offered = viewModesOf({ results: true })

  it('is the one chosen, whatever is open or selected (D-77)', () => {
    expect(shownViewMode('dfm', offered)).toBe('dfm')
    expect(shownViewMode('notMachined', offered)).toBe('notMachined')
  })

  it('is Selected where the page does not offer the one chosen, and the chosen one back where it does', () => {
    const planPart = viewModesOf({ results: false })
    expect(shownViewMode('dfm', planPart)).toBe('selected')
    expect(shownViewMode('notMachined', planPart)).toBe('selected')
    expect(shownViewMode('directions', planPart)).toBe('directions')
    expect(shownViewMode('dfm', offered)).toBe('dfm')
  })
})

describe('the selection’s colours (D-78)', () => {
  it('are blue under DFM, and left to the viewer’s orange in every other view', () => {
    expect(selectionColorsOf('dfm')).toEqual({ picked: 0x2563eb, hover: 0x93c5fd })
    expect(selectionColorsOf('selected')).toBeUndefined()
    expect(selectionColorsOf('directions')).toBeUndefined()
    expect(selectionColorsOf('notMachined')).toBeUndefined()
  })

  it('theme the viewer’s picks, a feature selected and hover', () => {
    expect(selectionTheme({ picked: 1, hover: 2 })).toEqual({ picked: 1, highlight: 1, hover: 2 })
    expect(selectionTheme(undefined)).toBeUndefined()
  })
})
