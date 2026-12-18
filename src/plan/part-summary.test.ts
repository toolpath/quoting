import { describe, expect, it } from 'vitest'
import type { EstimateStatePayload } from '../api'
import { materialFreeOf, stockInputOf, type PartSummaryState } from './part-summary'

describe('the stock as the part’s input', () => {
  it('names automatic stock by its profile, else its kind, with no blank of its own', () => {
    expect(stockInputOf({ mode: 'automaticFlatBar' }, 'Bar 6061')).toEqual({
      name: 'Bar 6061',
      mode: 'Flat Bar',
      blank: null,
    })
    expect(stockInputOf({ mode: 'automaticRoundStock' }, null)).toEqual({
      name: 'Round Stock',
      mode: 'Round Stock',
      blank: null,
    })
    expect(stockInputOf(null, null)).toEqual({ name: 'Automatic', mode: 'Automatic', blank: null })
  })

  it('names a stock body by the body it is cut from, with no blank of its own', () => {
    const body = { mode: 'body', bodyIndex: 1, shapeIndex: 0 } as const
    expect(stockInputOf(body, 'Casting')).toEqual({
      name: 'Cut from Casting',
      mode: 'Cut from Casting',
      blank: null,
    })
    expect(stockInputOf(body, null).name).toBe('Cut from a body')
  })

  it('gives a fixed blank its own dimensions, never a run’s resolved blank', () => {
    expect(
      stockInputOf(
        { mode: 'fixedBox', dimensions: { x: 30, y: 40, z: 50 }, position: 'modelCentered' },
        null,
      ).blank,
    ).toEqual({ shape: 'box', size: { length: 30, width: 40, height: 50 } })
    expect(
      stockInputOf(
        { mode: 'fixedCylinder', diameter: 60, length: 100, position: 'modelCentered' },
        'Ignored',
      ),
    ).toEqual({
      name: 'Fixed Cylinder',
      mode: 'Fixed Cylinder',
      blank: { shape: 'cylinder', size: { length: 60, width: 60, height: 100 } },
    })
  })
})

describe('the faces a stock body leaves at shape, as the Plan page reads them', () => {
  /** The part's estimate, its times from run `job-1` of a plan prepared as `prepared`. */
  const summary = (prepared?: string): PartSummaryState => ({
    state: 'ready',
    payload: {
      artifactRun: { planId: 'plan-1', jobId: 'job-1' },
      baseline: {
        stock: {
          input: { mode: 'body', bodyIndex: 1 },
          resolved: { shape: 'body', bodyIndex: 1, materialFreeRegions: [2, 5] },
        },
        ...(prepared ? { preparationId: prepared } : {}),
      },
    } as unknown as EstimateStatePayload,
  })
  const report = { partId: 'p1', preparationId: 'prep-1' }

  it('reads them where the plan was prepared as the report was', () => {
    expect(materialFreeOf(summary('prep-1'), 'job-1', report)).toEqual([2, 5])
  })

  it('reads none where it was prepared otherwise: its indices would name other faces', () => {
    expect(materialFreeOf(summary('prep-2'), 'job-1', report)).toEqual([])
    // A plan or a report from before Toolpath served the region space.
    expect(materialFreeOf(summary(), 'job-1', report)).toEqual([])
    expect(materialFreeOf(summary('prep-1'), 'job-1', { partId: 'p1' })).toEqual([])
    expect(materialFreeOf(summary('prep-1'), 'job-1', null)).toEqual([])
  })

  it('reads none while the plan shown is not the timed run', () => {
    expect(materialFreeOf(summary('prep-1'), 'job-2', report)).toEqual([])
    expect(materialFreeOf(summary('prep-1'), null, report)).toEqual([])
    expect(materialFreeOf({ state: 'loading' }, 'job-1', report)).toEqual([])
  })
})
