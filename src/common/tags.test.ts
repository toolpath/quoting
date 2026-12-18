import { describe, expect, it } from 'vitest'
import { nextTagColor, TAG_COLORS } from './tags'

describe('nextTagColor', () => {
  it('starts with the first colour, and takes the first no tag has', () => {
    expect(nextTagColor([])).toBe('default')
    expect(nextTagColor([{ color: 'default' }, { color: 'light-blue' }])).toBe('blue')
  })

  it('goes round by how many tags there are once every colour is taken', () => {
    const all = TAG_COLORS.map((color) => ({ color }))
    expect(nextTagColor(all)).toBe('default')
    expect(nextTagColor([...all, { color: 'red' as const }])).toBe('blue')
  })
})
