import { describe, expect, it } from 'vitest'
import { defaultLibrarySettings, type ImplicitToolLibrarySettings } from './implicit-tool-libraries'
import { SUMMARY_COLUMNS, columnSizes, type Bound } from './tool-library-summary'

const text = (bound?: Bound) => (bound ? `${bound.value}${bound.unit}` : undefined)
const sizesOf = (settings: ImplicitToolLibrarySettings, label: string) =>
  columnSizes(settings, SUMMARY_COLUMNS.find((column) => column.label === label)?.families ?? [])

describe('columnSizes', () => {
  it('reads a blank bound as its default, marked as one', () => {
    const [inch] = sizesOf(defaultLibrarySettings('in'), 'Endmills')
    expect(inch).toMatchObject({ system: 'inch' })
    expect(text(inch?.min)).toBe('0.0313"')
    expect(text(inch?.max)).toBe('0.5"')
    expect(inch?.min?.isDefault).toBe(true)
  })

  it('shows the shop’s own bound in full, in each system the type is on in', () => {
    const settings: ImplicitToolLibrarySettings = {
      drill: {
        enabled: true,
        inch: { enabled: true, maxDiameter: 6.528 },
        metric: { enabled: true },
      },
    }
    const [inch, metric] = sizesOf(settings, 'Drills')
    // Drills by their chart names: a #80 at the default, an F set by the shop.
    expect(text(inch?.min)).toBe('#80')
    expect(inch?.max).toEqual({ value: 'F', unit: '', isDefault: false })
    expect(text(metric?.min)).toBe('1 mm')
  })

  it('reads the endmill kinds as one column, their widest range', () => {
    const settings: ImplicitToolLibrarySettings = {
      flatEndmill: { enabled: true, inch: { enabled: true, maxDiameter: 9.525 } },
      ballEndmill: { enabled: true, inch: { enabled: true, maxDiameter: 19.05 } },
    }
    const [inch] = sizesOf(settings, 'Endmills')
    expect(text(inch?.max)).toBe('0.75"')
    expect(inch?.max?.isDefault).toBe(false)
  })

  it('gives taps the ends of their chart, and a face mill with no diameter none', () => {
    const settings = defaultLibrarySettings('in')
    const [inch, metric] = sizesOf(settings, 'Taps')
    expect(text(inch?.min)).toBe('#0')
    expect(text(metric?.max)).toBe('M24')
    const [faceMill] = sizesOf(settings, 'Face mill')
    expect(faceMill?.min).toBeUndefined()
  })

  it('has nothing for a type that is off', () => {
    expect(sizesOf(defaultLibrarySettings('in'), 'Corner rounders')).toEqual([])
  })
})
