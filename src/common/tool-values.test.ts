import { describe, expect, it } from 'vitest'
import { defaultLibrarySettings } from './implicit-tool-libraries'
import { setSharedValue, sharedField } from './tool-values'

const ENDMILLS = ['flatEndmill', 'bullNose', 'ballEndmill'] as const

describe('setSharedValue', () => {
  it('writes a value to every family given that has the field', () => {
    const next = setSharedValue(
      defaultLibrarySettings('in'),
      [...ENDMILLS, 'tap'],
      'inch',
      'maxLengthOverDiameter',
      6,
    )
    for (const family of ENDMILLS) {
      expect(next[family]?.inch?.maxLengthOverDiameter).toBe(6)
    }
    // Taps have no L/D.
    expect(next.tap).toEqual(defaultLibrarySettings('in').tap)
  })

  it('stores nothing for a family at its own default, and the value for one whose differs', () => {
    const families = ['flatEndmill', 'chamfer'] as const
    const set = setSharedValue(defaultLibrarySettings('in'), families, 'inch', 'maxDiameter', 25.4)
    const cleared = setSharedValue(set, families, 'inch', 'maxDiameter', undefined)
    // Back to the endmill's 1/2": nothing stored for it, the value kept for the chamfer tool.
    expect(cleared.flatEndmill?.inch).toEqual({ enabled: true })
    expect(cleared.chamfer?.inch).toEqual({ enabled: true, maxDiameter: 12.7 })
    expect(sharedField(cleared, families, 'inch', 'maxDiameter')).toMatchObject({
      value: undefined,
      fallback: 12.7,
    })
  })
})
