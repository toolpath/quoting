import { expect, it } from 'vitest'
import { createStockByteCache } from './stock-byte-cache'

it('evicts least-recently-used meshes by byte budget, retaining the working set rather than every IPG', () => {
  const cache = createStockByteCache(10, 4)
  cache.put('a', new ArrayBuffer(4))
  cache.put('b', new ArrayBuffer(4))
  cache.get('a')
  cache.put('c', new ArrayBuffer(4))
  expect(cache.get('b')).toBeUndefined()
  expect(cache.get('a')).toBeDefined()
  expect(cache.size()).toBe(8)
  expect(cache.put('huge', new ArrayBuffer(11))).toBe(false)
  expect(cache.size()).toBe(8)
})

it('caps mesh count and correctly accounts for replacement and discarded corrupt meshes', () => {
  const cache = createStockByteCache(100, 2)
  cache.put('a', new ArrayBuffer(4))
  cache.put('a', new ArrayBuffer(8))
  cache.put('b', new ArrayBuffer(4))
  cache.put('c', new ArrayBuffer(4))
  expect(cache.get('a')).toBeUndefined()
  cache.delete('b')
  expect(cache.size()).toBe(4)
})
