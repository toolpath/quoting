import { afterEach, describe, expect, it, vi } from 'vitest'
import { boxMesh } from './test-support'
import { prepareEndpoint } from './endpoint'
import { RemovalBudgetError } from './errors'
import * as edges from './edges'
import * as glb from './glb'

afterEach(() => vi.restoreAllMocks())
describe('authoritative endpoint resource handling', () => {
  it('keeps the exact endpoint when its optional outline exceeds the edge budget', () => {
    const source = boxMesh()
    vi.spyOn(glb, 'stockTriangles').mockReturnValue(source)
    vi.spyOn(edges, 'endpointEdges').mockImplementation(() => {
      throw new RemovalBudgetError('Outline too large')
    })
    const result = prepareEndpoint(new ArrayBuffer(1))
    expect(result.mesh.positions).toBe(source.positions)
    expect(result.mesh.indices).toBe(source.indices)
    expect(result.mesh.normals.every(Number.isFinite)).toBe(true)
    expect(result.edges.length).toBe(0)
  })
  it('does not hide actual endpoint errors as an optional-outline fallback', () => {
    vi.spyOn(glb, 'stockTriangles').mockReturnValue(boxMesh())
    vi.spyOn(edges, 'endpointEdges').mockImplementation(() => {
      throw new Error('Invalid geometry')
    })
    expect(() => prepareEndpoint(new ArrayBuffer(1))).toThrow('Invalid geometry')
  })
})
