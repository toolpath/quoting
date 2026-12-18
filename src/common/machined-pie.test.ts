import { describe, expect, it } from 'vitest'
import { wedgePath } from './machined-pie'

describe('wedgePath', () => {
  it('is a whole disc only when every face is machined', () => {
    expect(wedgePath(1, 0)).toBe('full')
    expect(wedgePath(0, 4)).toBe('empty')
  })

  it('fills clockwise from twelve o’clock', () => {
    // Half: down to six o'clock, the short way round.
    expect(wedgePath(0.5, 1)).toBe('M 8 8 L 8 1.5 A 6.5 6.5 0 0 1 8 14.5 Z')
    // Three quarters: to nine o'clock, the long way round.
    expect(wedgePath(0.75, 1)).toBe('M 8 8 L 8 1.5 A 6.5 6.5 0 1 1 1.5 8 Z')
  })

  it('stays short of whole while any face is left, however small', () => {
    const sliver = wedgePath(0.9999, 1)
    expect(sliver).not.toBe('full')
    expect(sliver).toBe(wedgePath(0.97, 1))
  })
})
