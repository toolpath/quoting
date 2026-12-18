import { describe, expect, it } from 'vitest'
import { sameRegionSpace } from './use-program-reads'

const prepared = (preparationId: string) => ({ preparationId })

describe('whether the times are numbered by the report’s regions', () => {
  it('matches a baseline and a report of the same analysis', () => {
    expect(sameRegionSpace(prepared('a'), prepared('a'), null)).toBe(true)
    expect(sameRegionSpace(prepared('a'), prepared('b'), null)).toBe(false)
  })

  it('takes the plan’s word for a baseline cached without it', () => {
    expect(sameRegionSpace({}, prepared('a'), prepared('a'))).toBe(true)
    expect(sameRegionSpace({}, prepared('a'), prepared('b'))).toBe(false)
    expect(sameRegionSpace({}, prepared('a'), null)).toBe(false)
  })

  it('matches a part analyzed before region plans, which names none anywhere', () => {
    expect(sameRegionSpace({}, {}, {})).toBe(true)
    expect(sameRegionSpace({}, {}, null)).toBe(true)
    expect(sameRegionSpace({}, {}, prepared('a'))).toBe(false)
  })

  it('matches nothing until both are read', () => {
    expect(sameRegionSpace(null, {}, null)).toBe(false)
    expect(sameRegionSpace({}, null, null)).toBe(false)
  })
})
