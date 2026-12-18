import { describe, expect, it } from 'vitest'
import { describeMaterialTags, materialTags } from './material-tags'

const MATERIALS = [
  { id: 'al', name: '6061' },
  { id: 'ss', name: '304' },
]

describe('materialTags', () => {
  it('reads no tags as every material', () => {
    expect(materialTags([], MATERIALS)).toEqual({ kind: 'all' })
    expect(materialTags([], null)).toEqual({ kind: 'all' })
  })

  it('never reads tags it cannot name as every material', () => {
    // The materials not loaded, or failed: kept, not dropped.
    expect(materialTags(['al'], null)).toEqual({ kind: 'unread', count: 1 })
    // Every tag a deleted material: matches nothing, said so.
    expect(materialTags(['gone'], MATERIALS)).toEqual({ kind: 'lost', count: 1 })
  })

  it('names what it can, and counts what was deleted', () => {
    expect(materialTags(['al', 'gone'], MATERIALS)).toEqual({
      kind: 'named',
      names: ['6061'],
      missing: 1,
    })
  })
})

describe('describeMaterialTags', () => {
  it('says each as the picker shows it', () => {
    expect(describeMaterialTags({ kind: 'all' })).toBe('All materials')
    expect(describeMaterialTags({ kind: 'unread', count: 2 })).toBe('2 materials')
    expect(describeMaterialTags({ kind: 'lost', count: 1 })).toBe('Deleted material')
    expect(describeMaterialTags({ kind: 'named', names: ['6061', '304'], missing: 0 })).toBe(
      '6061 +1',
    )
    expect(describeMaterialTags({ kind: 'named', names: ['6061'], missing: 1 })).toBe(
      '6061 · 1 deleted',
    )
  })
})
