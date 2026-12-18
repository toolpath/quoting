import { describe, expect, it } from 'vitest'
import type { FeatureSheet } from '@toolpath/dfm/model'
import {
  bareLength,
  countedName,
  holeLength,
  holeName,
  holeShapeOf,
  threadLabel,
} from './hole-names'

const up = { x: 0, y: 0, z: 1 }
const m6 = { basicDiameter: 6, threadPitch: 1, leftHand: false }

describe('bareLength', () => {
  it('reads a length as holeLength does, without its unit', () => {
    expect(bareLength(5.02612, 'mm')).toBe('5.026')
    expect(bareLength(123.456, 'mm')).toBe('123.5')
    expect(bareLength(25.4, 'in')).toBe('1')
  })
})

describe('holeLength', () => {
  it('says millimetres to three places, one from 100 up', () => {
    expect(holeLength(5.02612, 'mm')).toBe('5.026 mm')
    expect(holeLength(5, 'mm')).toBe('5 mm')
    expect(holeLength(123.456, 'mm')).toBe('123.5 mm')
  })

  it('says inches to three places', () => {
    expect(holeLength(6.35, 'in')).toBe('0.25 in')
  })
})

describe('threadLabel', () => {
  it('names a catalog thread as the catalog does, left-hand marked', () => {
    expect(threadLabel(m6)).toBe('M6×1')
    expect(threadLabel({ ...m6, leftHand: true })).toBe('M6×1 LH')
    expect(threadLabel({ basicDiameter: 6.35, threadPitch: 1.27, leftHand: false })).toBe(
      '1/4-20 UNC',
    )
  })

  it('names a thread the catalog does not hold by size and pitch, never as metric', () => {
    expect(threadLabel({ basicDiameter: 6.2, threadPitch: 1, leftHand: false })).toBe('6.2×1 mm')
  })
})

describe('holeName', () => {
  it('names a plain hole by its kind, bore and depth', () => {
    expect(holeName({ kind: 'blind', diameter: 5, depth: 8, thread: null }, 'mm')).toBe(
      'Blind hole Ø5 mm ↧8 mm',
    )
    expect(holeName({ kind: 'through', diameter: 6.35, depth: 10, thread: null }, 'in')).toBe(
      'Through hole Ø0.25 in ↧0.394 in',
    )
  })

  it('names a threaded hole by its thread', () => {
    expect(holeName({ kind: 'blind', diameter: 5, depth: 12, thread: m6 }, 'mm')).toBe(
      'M6×1 tapped hole ↧12 mm',
    )
  })

  it('leaves out a depth not read', () => {
    expect(holeName({ kind: 'blind', diameter: 5, depth: null, thread: null }, 'mm')).toBe(
      'Blind hole Ø5 mm',
    )
    expect(holeName({ kind: 'blind', diameter: 5, depth: 0, thread: null }, 'mm')).toBe(
      'Blind hole Ø5 mm',
    )
  })
})

describe('countedName', () => {
  it('counts holes before the name, anything else after, and one not at all', () => {
    expect(countedName('Blind hole Ø5 mm', 4, true)).toBe('4× Blind hole Ø5 mm')
    expect(countedName('Wall', 4, false)).toBe('Wall × 4')
    expect(countedName('Blind hole Ø5 mm', 1, true)).toBe('Blind hole Ø5 mm')
  })
})

describe('holeShapeOf', () => {
  const sheet: FeatureSheet = { diameter: 5, zMin: 2, zMax: 14, tipAngle: 118 }

  it('reads a hole’s kind, bore, depth, bottom and direction from its sheet', () => {
    expect(holeShapeOf('blind_hole', sheet, up)).toEqual({
      kind: 'blind',
      diameter: 5,
      depth: 12,
      tipAngle: 118,
      thread: null,
      direction: up,
    })
  })

  it('reads the thread the model draws, but not a stud’s', () => {
    const tapped = { ...sheet, threading: { ...m6, leftHand: true } } as FeatureSheet
    expect(holeShapeOf('threaded_blind_hole', tapped, up)?.thread).toEqual({
      ...m6,
      leftHand: true,
    })
    const stud = { ...sheet, threading: { ...m6, external: true } } as FeatureSheet
    expect(holeShapeOf('threaded_blind_hole', stud, up)?.thread).toBeNull()
  })

  it('reads a depth of 0 where the sheet does not say it', () => {
    expect(holeShapeOf('through_hole', { diameter: 5 }, null)?.depth).toBe(0)
  })

  it('reads no shape for a feature that is no hole, or whose bore is not read', () => {
    expect(holeShapeOf('open_pocket', sheet, up)).toBeNull()
    expect(holeShapeOf('blind_hole', undefined, up)).toBeNull()
    const { diameter: _diameter, ...noBore } = sheet
    expect(holeShapeOf('blind_hole', noBore, up)).toBeNull()
    expect(holeShapeOf('blind_hole', { ...sheet, diameter: 0 }, up)).toBeNull()
    expect(holeShapeOf('blind_hole', { ...sheet, diameter: Number.NaN }, up)).toBeNull()
  })
})
