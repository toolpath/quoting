import { describe, expect, it } from 'vitest'
import { DexelGrid } from './dexels'
import { boxMesh } from './test-support'
import { finishSurface, gridSurface, surfaceBuffer, surfaceCounter } from './surface'

describe('shared anchored surface budget', () => {
  it('preflights the same quads as emission, counts across tiles, and enforces exact buffer capacity', () => {
    const grid = new DexelGrid(boxMesh(), [0, 0, 1], 48)
    const mesh = gridSurface(grid),
      quads = mesh.indices.length / 6
    const counter = surfaceCounter(quads * 2)
    gridSurface(grid, counter)
    expect(counter.quads).toBe(quads)
    expect(counter.positions.byteLength).toBe(0)
    gridSurface(grid, counter)
    expect(counter.quads).toBe(quads * 2)
    expect(() => gridSurface(grid, counter)).toThrow('budget')
    const buffer = surfaceBuffer(quads)
    gridSurface(grid, buffer)
    expect(finishSurface(buffer)).toEqual(mesh)
    expect(() => gridSurface(grid, buffer)).toThrow('budget')
  })
})
