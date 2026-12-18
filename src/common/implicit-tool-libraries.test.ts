import { describe, expect, it } from 'vitest'
import {
  defaultLibrarySettings,
  librarySystems,
  suggestLibraryName,
  withFamilyEnabled,
  withFamilySystems,
} from './implicit-tool-libraries'

describe('librarySystems', () => {
  it('reads one choice when every enabled family agrees', () => {
    expect(librarySystems(defaultLibrarySettings('in'))).toBe('inch')
    expect(librarySystems(defaultLibrarySettings('mm'))).toBe('metric')
    const settings = defaultLibrarySettings('in')
    expect(
      librarySystems(
        Object.fromEntries(
          Object.entries(settings).map(([family, config]) => [
            family,
            withFamilySystems(config, ['inch', 'metric']),
          ]),
        ),
      ),
    ).toBe('both')
  })

  it('reads mixed when enabled families differ, ignoring families that are off', () => {
    const settings = defaultLibrarySettings('in')
    expect(
      librarySystems({
        ...settings,
        chamfer: withFamilySystems(settings.chamfer!, ['inch', 'metric']),
      }),
    ).toBe('mixed')
    // Corner rounders are off, so their system does not count.
    expect(
      librarySystems({
        ...settings,
        cornerRounding: { enabled: false, metric: { enabled: true } },
      }),
    ).toBe('inch')
  })
})

describe('withFamilyEnabled', () => {
  it('starts a family with no system of its own in the library’s', () => {
    const settings = defaultLibrarySettings('mm')
    expect(withFamilyEnabled(settings, 'cornerRounding', true).cornerRounding).toEqual({
      enabled: true,
      metric: { enabled: true },
    })
  })

  it('leaves a family’s own systems alone', () => {
    const settings = defaultLibrarySettings('in')
    const off = withFamilyEnabled(settings, 'drill', false)
    expect(off.drill).toEqual({
      enabled: false,
      inch: { enabled: true },
      metric: { enabled: true },
    })
    expect(withFamilyEnabled(off, 'drill', true).drill).toEqual(settings.drill)
  })
})

describe('suggestLibraryName', () => {
  it('names the systems, then what it leaves out when that is shorter', () => {
    expect(suggestLibraryName(defaultLibrarySettings('in'))).toBe('Inch · all but corner rounders')
    expect(
      suggestLibraryName(withFamilyEnabled(defaultLibrarySettings('mm'), 'cornerRounding', true)),
    ).toBe('Metric · every tool')
  })

  it('lists a short library’s families', () => {
    expect(
      suggestLibraryName({
        flatEndmill: { enabled: true, inch: { enabled: true }, metric: { enabled: true } },
        drill: { enabled: true, inch: { enabled: true }, metric: { enabled: true } },
      }),
    ).toBe('Inch + metric · flat endmills, drills')
    expect(suggestLibraryName({})).toBe('Inch · no tools')
  })
})
