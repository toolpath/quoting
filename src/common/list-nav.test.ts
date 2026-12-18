import { describe, expect, it } from 'vitest'
import { nextRowIndex } from './list-nav'

describe('nextRowIndex', () => {
  it('moves one row at a time', () => {
    expect(nextRowIndex(1, 4, 'ArrowDown')).toBe(2)
    expect(nextRowIndex(1, 4, 'ArrowUp')).toBe(0)
  })

  it('stops at either end rather than wrapping', () => {
    expect(nextRowIndex(3, 4, 'ArrowDown')).toBe(3)
    expect(nextRowIndex(0, 4, 'ArrowUp')).toBe(0)
  })

  it('goes to the first and last on Home and End', () => {
    expect(nextRowIndex(2, 4, 'Home')).toBe(0)
    expect(nextRowIndex(0, 4, 'End')).toBe(3)
  })

  it('has nowhere to go in an empty list', () => {
    expect(nextRowIndex(-1, 0, 'ArrowDown')).toBe(-1)
  })
})
