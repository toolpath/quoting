import { BufferAttribute, BufferGeometry, DynamicDrawUsage } from 'three'
import type { TileSurface } from './anchored'
import { REMOVAL_LIMITS } from './limits'

interface Slot {
  start: number
  count: number
  indexStart: number
}
/** One draw call, stable buffers, dirty GPU ranges. No duplicate retained tile mesh arrays. */
export class TiledSurfaceGeometry {
  readonly geometry = new BufferGeometry()
  private readonly positions: BufferAttribute
  private readonly normals: BufferAttribute
  private readonly normalWords: Uint32Array
  private readonly indices: BufferAttribute
  private readonly slots = new Map<string, Slot>()
  private free: Array<Slot>
  private high = 0
  private quads = 0
  readonly capacity: number
  constructor(capacity: number) {
    this.capacity = capacity
    if (!Number.isInteger(capacity) || capacity < 1 || capacity > REMOVAL_LIMITS.quads) {
      throw new Error('Invalid removal geometry capacity.')
    }
    this.positions = new BufferAttribute(new Float32Array(capacity * 12), 3).setUsage(
      DynamicDrawUsage,
    )
    this.normals = new BufferAttribute(new Float32Array(capacity * 12), 3).setUsage(
      DynamicDrawUsage,
    )
    this.normalWords = new Uint32Array(this.normals.array.buffer)
    this.indices = new BufferAttribute(new Uint32Array(capacity * 6), 1).setUsage(DynamicDrawUsage)
    for (const attribute of [this.positions, this.normals, this.indices]) {
      attribute.onUpload(() => attribute.clearUpdateRanges())
    }
    this.geometry.setAttribute('position', this.positions)
    this.geometry.setAttribute('normal', this.normals)
    this.geometry.setIndex(this.indices)
    this.geometry.setDrawRange(0, 0)
    this.free = [{ start: 0, count: capacity, indexStart: -1 }]
  }
  private range(attribute: BufferAttribute, start: number, count: number) {
    if (count !== 0) {
      // Merge overlapping/adjacent edits before capping metadata. If hidden stock accumulates
      // many disjoint ranges, bridge only the smallest gap, not the whole allocated buffer.
      const ranges = attribute.updateRanges
      let end = start + count,
        at = 0
      while (at < ranges.length && ranges[at]!.start + ranges[at]!.count < start) {
        at++
      }
      while (at < ranges.length && ranges[at]!.start <= end) {
        start = Math.min(start, ranges[at]!.start)
        end = Math.max(end, ranges[at]!.start + ranges[at]!.count)
        ranges.splice(at, 1)
      }
      ranges.splice(at, 0, { start, count: end - start })
      if (ranges.length > 64) {
        let closest = 0,
          gap = Infinity
        for (let i = 0; i < ranges.length - 1; i++) {
          const distance = ranges[i + 1]!.start - ranges[i]!.start - ranges[i]!.count
          if (distance < gap) {
            gap = distance
            closest = i
          }
        }
        ranges[closest]!.count =
          ranges[closest + 1]!.start + ranges[closest + 1]!.count - ranges[closest]!.start
        ranges.splice(closest + 1, 1)
      }
      attribute.needsUpdate = true
    }
  }
  private release(slot: Slot) {
    this.free.push({ ...slot })
  }
  private updateNormals(values: Float32Array, start: number) {
    // Most cutter frames move faces without changing their normals. Compare exact float bits
    // (including signed zero), retaining the same CPU/GPU buffer and skipping identical uploads.
    const words = new Uint32Array(values.buffer, values.byteOffset, values.length)
    let first = 0,
      last = words.length - 1
    while (first <= last && this.normalWords[start + first] === words[first]) {
      first++
    }
    if (first > last) {
      return
    }
    while (last > first && this.normalWords[start + last] === words[last]) {
      last--
    }
    this.normalWords.set(words.subarray(first, last + 1), start + first)
    this.range(this.normals, start + first, last - first + 1)
  }
  /** Leftward copy in source-offset order is overlap-safe and needs no second geometry buffer. */
  private compact() {
    let cursor = 0
    for (const slot of Array.from(this.slots.values()).sort((a, b) => a.start - b.start)) {
      if (slot.start !== cursor) {
        this.positions.array.copyWithin(
          cursor * 12,
          slot.start * 12,
          (slot.start + slot.count) * 12,
        )
        this.normals.array.copyWithin(cursor * 12, slot.start * 12, (slot.start + slot.count) * 12)
        const offset = (cursor - slot.start) * 4
        if (slot.indexStart >= 0) {
          for (let i = slot.indexStart * 6; i < (slot.indexStart + slot.count) * 6; i++) {
            this.indices.array[i]! += offset
          }
          this.range(this.indices, slot.indexStart * 6, slot.count * 6)
        }
        this.range(this.positions, cursor * 12, slot.count * 12)
        this.range(this.normals, cursor * 12, slot.count * 12)
      }
      slot.start = cursor
      cursor += slot.count
    }
    this.high = cursor
    this.free = [{ start: cursor, count: this.capacity - cursor, indexStart: -1 }]
  }
  update(tiles: Array<TileSurface>, reset: boolean) {
    // Release every changed slot first: growing tiles must not temporarily consume room reserved
    // for tiles that shrink later in the SAME atomic worker reply.
    const ids = new Set<string>()
    let next = reset ? 0 : this.quads
    for (const { id, mesh } of tiles) {
      if (
        ids.has(id) ||
        mesh.positions.length % 12 !== 0 ||
        mesh.normals.length !== mesh.positions.length ||
        mesh.indices.length !== mesh.positions.length / 2
      ) {
        throw new Error('Invalid removal tile geometry.')
      }
      ids.add(id)
      next += mesh.indices.length / 6 - (reset ? 0 : (this.slots.get(id)?.count ?? 0))
    }
    if (next > this.capacity) {
      throw new Error('Removal tile geometry exceeds its shared capacity.')
    }
    const repack =
      reset ||
      tiles.some(({ id, mesh }) => (this.slots.get(id)?.count ?? 0) !== mesh.indices.length / 6)
    if (reset) {
      this.slots.clear()
      this.free = [{ start: 0, count: this.capacity, indexStart: -1 }]
      this.quads = 0
      this.high = 0
    } else {
      for (const { id, mesh } of tiles) {
        const slot = this.slots.get(id)
        if (slot) {
          const count = mesh.indices.length / 6
          if (count !== 0 && count <= slot.count) {
            if (count < slot.count) {
              this.release({ start: slot.start + count, count: slot.count - count, indexStart: -1 })
              slot.count = count
            }
          } else {
            this.release(slot)
            this.slots.delete(id)
          }
        }
      }
      this.free.sort((a, b) => a.start - b.start)
      for (let i = this.free.length - 1; i > 0; i--) {
        const left = this.free[i - 1]!,
          right = this.free[i]!
        if (left.start + left.count === right.start) {
          left.count += right.count
          this.free.splice(i, 1)
        }
      }
    }
    // Allocate positions first. Shrinking/equal tiles keep their vertex addresses. Only an actual
    // contiguous-space shortage moves vertices; shrinking stock never triggers eager compaction.
    for (const { id, mesh } of tiles) {
      const count = mesh.indices.length / 6
      if (count === 0 || this.slots.has(id)) {
        continue
      }
      let available = this.free.find((slot) => slot.count >= count)
      if (!available) {
        this.compact()
        available = this.free[0]!
      }
      const start = available.start
      this.slots.set(id, { start, count, indexStart: -1 })
      available.start += count
      available.count -= count
      this.high = Math.max(this.high, start + count)
    }
    let indexCursor = 0
    if (repack) {
      // Pack only indices, not positions/normals. Source-order leftward moves are overlap-safe;
      // unchanged tiles retain their winding and absolute vertex references without extra buffers.
      for (const [, slot] of Array.from(this.slots)
        .filter(([id]) => !ids.has(id))
        .sort((a, b) => a[1].indexStart - b[1].indexStart)) {
        if (slot.indexStart !== indexCursor) {
          this.indices.array.copyWithin(
            indexCursor * 6,
            slot.indexStart * 6,
            (slot.indexStart + slot.count) * 6,
          )
          this.range(this.indices, indexCursor * 6, slot.count * 6)
        }
        slot.indexStart = indexCursor
        indexCursor += slot.count
      }
    }
    for (const { id, mesh } of tiles) {
      const slot = this.slots.get(id)
      if (!slot) {
        continue
      }
      const { start, count } = slot
      if (repack) {
        slot.indexStart = indexCursor
        indexCursor += count
      }
      this.positions.array.set(mesh.positions, start * 12)
      this.range(this.positions, start * 12, count * 12)
      this.updateNormals(mesh.normals, start * 12)
      let firstChanged = mesh.indices.length,
        lastChanged = -1
      for (let i = 0; i < mesh.indices.length; i++) {
        const at = slot.indexStart * 6 + i,
          value = mesh.indices[i]! + start * 4
        if (this.indices.array[at] !== value) {
          this.indices.array[at] = value
          firstChanged = Math.min(firstChanged, i)
          lastChanged = i
        }
      }
      // Cutter motion often changes vertex positions/normals without changing connectivity.
      // Preserve exact supplied winding, but don't resend byte-identical GPU index spans.
      if (lastChanged >= firstChanged) {
        this.range(this.indices, slot.indexStart * 6 + firstChanged, lastChanged - firstChanged + 1)
      }
    }
    this.high = Array.from(this.slots.values()).reduce(
      (end, slot) => Math.max(end, slot.start + slot.count),
      0,
    )
    this.quads = next
    this.geometry.setDrawRange(0, this.quads * 6)
  }
  get hasMaterial() {
    return this.quads > 0
  }
  dispose() {
    this.geometry.dispose()
    this.slots.clear()
  }
}
