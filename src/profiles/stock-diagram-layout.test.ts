import { describe, expect, it } from 'vitest'
import { defaultStock, FLAT_BAR_FIELDS, ROUND_STOCK_FIELDS } from '@toolpath/quoting/inputs'
import { shown, stackLabels, stockDiagram } from './stock-diagram-layout'

describe('stockDiagram', () => {
  it('draws a leader for every stock setting field', () => {
    const flat = stockDiagram(defaultStock('automaticFlatBar')).dimensions.map((d) => d.key)
    const round = stockDiagram(defaultStock('automaticRoundStock')).dimensions.map((d) => d.key)
    expect(flat.sort()).toEqual(FLAT_BAR_FIELDS.map(([key]) => key).sort())
    expect(round.sort()).toEqual(ROUND_STOCK_FIELDS.map(([key]) => key).sort())
  })

  it('grows the drawn stock with its oversize, and puts grip below the part', () => {
    const small = stockDiagram({ mode: 'automaticFlatBar', oversizeX: 1, oversizeZBottom: 2 })
    const large = stockDiagram({ mode: 'automaticFlatBar', oversizeX: 20, oversizeZBottom: 2 })
    if (small.stock.shape !== 'box' || large.stock.shape !== 'box') {
      throw new Error('expected box stock')
    }
    expect(large.stock.upper[0]).toBeGreaterThan(small.stock.upper[0])
    expect(small.stock.lower[2]).toBeLessThan(0)
  })

  it('draws round stock as a cylinder standing on its grip', () => {
    const diagram = stockDiagram({ mode: 'automaticRoundStock', gripStock: 6, axialOversize: 1 })
    expect(diagram.stock.shape).toBe('cylinder')
    expect(diagram.bounds).toBeNull()
  })
})

describe('shown', () => {
  it('keeps zero at zero and every other length visible but bounded', () => {
    expect(shown(0)).toBe(0)
    expect(shown(Number.NaN)).toBe(0)
    expect(shown(0.1)).toBeGreaterThanOrEqual(4)
    expect(shown(1000)).toBeLessThanOrEqual(16)
    expect(shown(10)).toBeGreaterThan(shown(1))
  })
})

describe('stackLabels', () => {
  const gaps = (centres: Array<number>, heights: Array<number>) =>
    centres.slice(1).map((c, i) => c - heights[i + 1]! / 2 - (centres[i]! + heights[i]! / 2))

  it('leaves labels with room where they want to be', () => {
    expect(stackLabels([50, 150, 250], [30, 30, 30], 400)).toEqual([50, 150, 250])
  })

  it('pushes crowded labels apart, in order, without overlap', () => {
    const centres = stackLabels([100, 102, 104], [30, 30, 30], 400)
    expect(gaps(centres, [30, 30, 30]).every((gap) => gap >= 6)).toBe(true)
    expect(centres).toEqual([...centres].sort((a, b) => a - b))
  })

  it('keeps a column inside the view, pushing up from the bottom', () => {
    const centres = stackLabels([390, 395], [30, 30], 400)
    expect(centres[1]! + 15).toBeLessThanOrEqual(394)
    expect(gaps(centres, [30, 30])[0]).toBeGreaterThanOrEqual(6)
  })
})
