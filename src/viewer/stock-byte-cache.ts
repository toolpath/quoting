/** Retain a small working set of raw GLBs. Decoded GPU geometry is owned/disposed by Stock. */
export const createStockByteCache = (maxBytes = 64 * 1024 * 1024, maxEntries = 4) => {
  const held = new Map<string, ArrayBuffer>()
  let size = 0
  return {
    get(key: string) {
      const bytes = held.get(key)
      if (bytes) {
        held.delete(key)
        held.set(key, bytes)
      }
      return bytes
    },
    delete(key: string) {
      const bytes = held.get(key)
      if (bytes) {
        size -= bytes.byteLength
        held.delete(key)
      }
    },
    put(key: string, bytes: ArrayBuffer) {
      if (bytes.byteLength > maxBytes) {
        return false
      }
      const previous = held.get(key)
      size -= previous?.byteLength ?? 0
      held.delete(key)
      held.set(key, bytes)
      size += bytes.byteLength
      // Oldest first, as the map keeps them in the order they were put.
      for (const [oldest, oldBytes] of held) {
        if (size <= maxBytes && held.size <= maxEntries) {
          break
        }
        size -= oldBytes.byteLength
        held.delete(oldest)
      }
      return true
    },
    size: () => size,
  }
}
