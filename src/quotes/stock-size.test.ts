import { describe, expect, it } from 'vitest'
import type { PartSummary } from '../api'
import { measureOffered, stockSizeSourceOf } from './stock-size'

const member = (
  id: string,
  {
    shapeCount = 1,
    stockBodiesTaken = 0,
    stockSizePending = false,
    stockShapePartId = null as string | null,
    state = { kind: 'plan_failed', error: 'Not made.' },
  } = {},
) =>
  ({
    id,
    name: id,
    assemblyId: 'frame',
    shapeCount,
    stockBodiesTaken,
    countOverride: null,
    count: Math.max(0, shapeCount - stockBodiesTaken),
    stockSizePending,
    stockShapePartId,
    state,
  }) as unknown as PartSummary

/*
  Two stock sources in one assembly: the bracket is cut from a body of the spacer's shape, the
  plate from one of the shim's; neither source is measured yet.
*/
const spacer = member('spacer', { stockBodiesTaken: 1 })
const shim = member('shim', { stockBodiesTaken: 1 })
const bracket = member('bracket', { stockSizePending: true, stockShapePartId: 'spacer' })
const plate = member('plate', { stockSizePending: true, stockShapePartId: 'shim' })
const PARTS = [bracket, plate, spacer, shim]

describe('the part a part’s material waits on', () => {
  it('is the part the summary names, of two stock sources in one assembly', () => {
    expect(stockSizeSourceOf(bracket, PARTS)).toBe(spacer)
    expect(stockSizeSourceOf(plate, PARTS)).toBe(shim)
  })

  it('is none for a part not waiting, or one priced from its policy', () => {
    expect(stockSizeSourceOf({ ...bracket, stockSizePending: false }, PARTS)).toBeNull()
    expect(stockSizeSourceOf(member('bolt'), PARTS)).toBeNull()
  })
})

describe('Try again offered to measure a part counted 0', () => {
  it('is offered on each source a part made waits on, and on no other', () => {
    expect(measureOffered(spacer, PARTS)).toBe(true)
    expect(measureOffered(shim, PARTS)).toBe(true)
    // Only the bracket waits: the shim, though a stock source with no size, is offered nothing.
    expect(measureOffered(shim, [bracket, spacer, shim])).toBe(false)
  })

  it('is not offered being read, made, or with the part cut from it not made or not waiting', () => {
    expect(measureOffered({ ...spacer, state: { kind: 'analyzing' } }, PARTS)).toBe(false)
    const made = member('spacer', { shapeCount: 2, stockBodiesTaken: 1 })
    expect(measureOffered(made, [bracket, made])).toBe(false)
    expect(measureOffered(spacer, [{ ...bracket, stockSizePending: false }, spacer])).toBe(false)
    const unmade = { ...bracket, countOverride: 0, count: 0 } as PartSummary
    expect(measureOffered(spacer, [unmade, spacer])).toBe(false)
  })
})
