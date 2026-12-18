import { describe, expect, it } from 'vitest'
import {
  FAMILY_FIELDS,
  TOOL_FAMILIES,
  defaultLibrarySettings,
  engineSettings,
  unitsOf,
} from '../../src/common/implicit-tool-libraries'
import { IMPERIAL_TAPS, METRIC_TAPS } from '../../src/common/tap-sizes'
import { parseImplicitToolLibrarySettings } from './implicit-tool-libraries'

const refused = (settings: unknown) =>
  typeof parseImplicitToolLibrarySettings(settings) === 'string'

describe('parseImplicitToolLibrarySettings', () => {
  it('keeps a family’s own settings per system, rounded to their stored precision', () => {
    expect(
      parseImplicitToolLibrarySettings({
        flatEndmill: {
          enabled: true,
          inch: { enabled: true, minDiameter: 3.17500001, diameterIncrement: 1.5 },
        },
        chamfer: { enabled: true, metric: { enabled: true, tipAngles: [90, 60] } },
      }),
    ).toEqual({
      flatEndmill: {
        enabled: true,
        inch: { enabled: true, minDiameter: 3.175, diameterIncrement: 1.5 },
      },
      chamfer: { enabled: true, metric: { enabled: true, tipAngles: [60, 90] } },
    })
  })

  it('refuses what a family does not hold, or a value that does not fit', () => {
    // A chamfer tool's angle on an endmill.
    expect(
      refused({ flatEndmill: { enabled: true, inch: { enabled: true, tipAngles: [60] } } }),
    ).toBe(true)
    // The smallest, largest and step angle the form first kept, before the list replaced them.
    expect(
      refused({
        chamfer: { enabled: true, inch: { enabled: true, minAngle: 60, angleIncrement: 1e-6 } },
      }),
    ).toBe(true)
    expect(
      refused({
        flatEndmill: { enabled: true, inch: { enabled: true, minDiameter: 12, maxDiameter: 6 } },
      }),
    ).toBe(true)
    expect(
      refused({
        keyseat: { enabled: true, inch: { enabled: true, minThickness: 4, maxThickness: 2 } },
      }),
    ).toBe(true)
    expect(
      refused({ chamfer: { enabled: true, inch: { enabled: true, tipAngles: [90, 180] } } }),
    ).toBe(true)
    expect(refused({ chamfer: { enabled: true, inch: { enabled: true, tipAngles: [] } } })).toBe(
      true,
    )
    expect(refused({ endmill: { enabled: true } })).toBe(true)
  })

  it('takes whole flute counts on every family, smallest no larger than largest', () => {
    expect(
      refused({
        drill: { enabled: true, inch: { enabled: true, minFluteCount: 2, maxFluteCount: 3 } },
      }),
    ).toBe(false)
    expect(
      refused({
        tap: { enabled: true, metric: { enabled: true, minFluteCount: 3, maxFluteCount: 4 } },
      }),
    ).toBe(false)
    expect(
      refused({ flatEndmill: { enabled: true, inch: { enabled: true, minFluteCount: 2.5 } } }),
    ).toBe(true)
    expect(
      refused({ flatEndmill: { enabled: true, inch: { enabled: true, minFluteCount: 0 } } }),
    ).toBe(true)
    expect(
      refused({
        flatEndmill: { enabled: true, inch: { enabled: true, minFluteCount: 4, maxFluteCount: 2 } },
      }),
    ).toBe(true)
  })

  it('takes tap bounds only from the chart for their block’s system', () => {
    const quarter = IMPERIAL_TAPS.find((tap) => tap.size === '1/4')!.diameter
    const m6 = METRIC_TAPS.find((tap) => tap.size === 'M6')!.diameter
    expect(
      refused({
        tap: {
          enabled: true,
          inch: { enabled: true, minDiameter: quarter },
          metric: { enabled: true, maxDiameter: m6 },
        },
      }),
    ).toBe(false)
    // Off the chart, or on the other system's.
    expect(refused({ tap: { enabled: true, inch: { enabled: true, minDiameter: 6.4 } } })).toBe(
      true,
    )
    expect(refused({ tap: { enabled: true, inch: { enabled: true, minDiameter: m6 } } })).toBe(true)
  })

  it('refuses a library that supplies nothing, or a family with no system on', () => {
    expect(typeof parseImplicitToolLibrarySettings({})).toBe('string')
    expect(refused({ drill: { enabled: true, inch: { enabled: false } } })).toBe(true)
  })
})

describe('defaultLibrarySettings', () => {
  it('turns on every family in the given system, drills and taps in both, corner rounders off', () => {
    const settings = defaultLibrarySettings('in')
    expect(settings.flatEndmill).toEqual({ enabled: true, inch: { enabled: true } })
    // A hole is drilled only at a stocked size of an enabled system, and a part's holes come in its
    // designer's units, not the shop's.
    expect(settings.drill).toEqual({
      enabled: true,
      inch: { enabled: true },
      metric: { enabled: true },
    })
    expect(settings.tap).toEqual({
      enabled: true,
      inch: { enabled: true },
      metric: { enabled: true },
    })
    expect(settings.cornerRounding).toEqual({ enabled: false })
    expect(typeof parseImplicitToolLibrarySettings(settings)).toBe('object')
  })
})

describe('unitsOf', () => {
  it('reads metric when every tool on in one system alone is metric', () => {
    expect(unitsOf([defaultLibrarySettings('mm')])).toBe('mm')
    expect(unitsOf([defaultLibrarySettings('in')])).toBe('in')
  })

  it('reads inch when any tool is inch alone, or nothing says', () => {
    expect(
      unitsOf([defaultLibrarySettings('mm'), { tap: { enabled: true, inch: { enabled: true } } }]),
    ).toBe('in')
    expect(
      unitsOf([{ drill: { enabled: true, inch: { enabled: true }, metric: { enabled: true } } }]),
    ).toBe('in')
    expect(unitsOf([])).toBe('in')
  })
})

describe('chamfer tip angles', () => {
  it('keeps a list of angles, once each and in order', () => {
    expect(
      parseImplicitToolLibrarySettings({
        chamfer: { enabled: true, inch: { enabled: true, tipAngles: [90, 60, 90, 120] } },
      }),
    ).toEqual({ chamfer: { enabled: true, inch: { enabled: true, tipAngles: [60, 90, 120] } } })
  })
})

describe('bull nose corner radii', () => {
  it('keeps a list of radii per system', () => {
    expect(
      parseImplicitToolLibrarySettings({
        bullNose: { enabled: true, inch: { enabled: true, cornerRadii: [1.588, 0.794] } },
      }),
    ).toEqual({ bullNose: { enabled: true, inch: { enabled: true, cornerRadii: [0.794, 1.588] } } })
  })
})

describe('engineSettings', () => {
  it('sends only the fields the Engine takes', () => {
    expect(
      engineSettings({
        bullNose: {
          enabled: true,
          inch: {
            enabled: true,
            maxDiameter: 12.7,
            cornerRadii: [1.5],
            minFluteCount: 2,
            maxFluteCount: 4,
          },
        },
      }),
    ).toEqual({
      bullNose: { enabled: true, inch: { enabled: true, minDiameter: 0.794, maxDiameter: 12.7 } },
    })
  })

  it('sends this app’s sizes for a blank bound: 1/32" to 1/2" endmills, a #80 drill, 1 mm metric', () => {
    expect(
      engineSettings({
        flatEndmill: { enabled: true, inch: { enabled: true }, metric: { enabled: true } },
        drill: { enabled: true, inch: { enabled: true }, metric: { enabled: true } },
        tap: { enabled: true, inch: { enabled: true } },
      }),
    ).toEqual({
      flatEndmill: {
        enabled: true,
        inch: { enabled: true, minDiameter: 0.794, maxDiameter: 12.7 },
        metric: { enabled: true, minDiameter: 1, maxDiameter: 12 },
      },
      drill: {
        enabled: true,
        inch: { enabled: true, minDiameter: 0.343 },
        metric: { enabled: true, minDiameter: 1 },
      },
      // Taps are bounded by the chart, not a default.
      tap: { enabled: true, inch: { enabled: true } },
    })
  })

  it('keeps a shop’s own minimum, and leaves the kernel one a default would put past their max', () => {
    expect(
      engineSettings({
        flatEndmill: { enabled: true, inch: { enabled: true, minDiameter: 3.175 } },
        ballEndmill: { enabled: true, metric: { enabled: true, maxDiameter: 0.5 } },
      }),
    ).toEqual({
      flatEndmill: {
        enabled: true,
        inch: { enabled: true, minDiameter: 3.175, maxDiameter: 12.7 },
      },
      ballEndmill: { enabled: true, metric: { enabled: true, maxDiameter: 0.5 } },
    })
  })
})

describe('the implicit tool library shape matches the Engine contract', () => {
  // `ImplicitToolLibrarySchema` in the Engine's contracts (engine/tool-library). The Engine refuses a
  // family or field it does not know, so a change on either side must change both. Fields the
  // Engine does not take yet are kept here and never sent.
  it('has the Engine’s families and fields', () => {
    expect(TOOL_FAMILIES).toEqual([
      'faceMill',
      'flatEndmill',
      'bullNose',
      'ballEndmill',
      'drill',
      'chamfer',
      'keyseat',
      'tap',
      'cornerRounding',
    ])
    const bounds = ['minDiameter', 'maxDiameter']
    const withLd = [...bounds, 'maxLengthOverDiameter']
    expect(
      Object.fromEntries(
        TOOL_FAMILIES.map((family) => [
          family,
          FAMILY_FIELDS[family].filter((field) => field.engine).map((field) => field.key),
        ]),
      ),
    ).toEqual({
      faceMill: ['diameter'],
      flatEndmill: withLd,
      bullNose: withLd,
      ballEndmill: withLd,
      drill: withLd,
      chamfer: withLd,
      keyseat: withLd,
      tap: bounds,
      cornerRounding: bounds,
    })
  })
})
