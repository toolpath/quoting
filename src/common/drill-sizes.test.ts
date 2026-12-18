import { describe, expect, it } from 'vitest'
import { INCH_DRILLS, METRIC_DRILLS } from './drill-sizes'

const find = (size: string) => INCH_DRILLS.find((drill) => drill.size === size)

describe('drill charts', () => {
  it('lists numbers, letters and fractions together, smallest first', () => {
    expect(INCH_DRILLS[0]).toEqual({ size: '#80', diameter: 0.343, decimal: '0.0135"' })
    expect(find('#1')?.diameter).toBe(5.791)
    expect(find('Z')?.diameter).toBe(10.49)
    expect(find('1/4')?.diameter).toBe(6.35)
    expect(find('1-1/2')?.diameter).toBe(38.1)
    expect(INCH_DRILLS.at(-1)?.size).toBe('2')
    const diameters = INCH_DRILLS.map((drill) => drill.diameter)
    expect(diameters).toEqual([...diameters].sort((a, b) => a - b))
  })

  it('holds the default smallest and largest drills, so they read as sizes', () => {
    // #80 and 2" are the drills' defaults in inch; 1 mm in metric.
    expect(find('#80')?.diameter).toBe(0.343)
    expect(find('2')?.diameter).toBe(50.8)
    expect(METRIC_DRILLS.find((drill) => drill.diameter === 1)?.size).toBe('1')
  })

  it('steps metric drills by tenths, then halves, then whole millimetres', () => {
    expect(METRIC_DRILLS.slice(0, 3).map((drill) => drill.size)).toEqual(['0.3', '0.4', '0.5'])
    expect(METRIC_DRILLS.map((drill) => drill.size)).toContain('12.9')
    expect(METRIC_DRILLS.map((drill) => drill.size)).toContain('13.5')
    expect(METRIC_DRILLS.at(-1)?.size).toBe('50')
  })
})
