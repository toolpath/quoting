import { describe, expect, it, vi } from 'vitest'
import { EXCLUDE_FROM_FRAME, HIGHLIGHT_COLORS } from '@toolpath/viewer'
import { Group, type Mesh, type LineSegments, type MeshLambertMaterial, type Material } from 'three'
import { RemovalStockRenderer } from './renderer'
import type { SurfaceMesh } from './surface'

// Only constants are consumed; avoid initializing viewer camera controls in Node tests.
vi.mock('@toolpath/viewer', () => ({
  EXCLUDE_FROM_FRAME: 'viewerExcludeFromFrame',
  HIGHLIGHT_COLORS: { default: 0xffa31a },
}))

const mesh = (): SurfaceMesh => ({
  positions: new Float32Array([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0]),
  normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]),
  indices: new Uint32Array([0, 1, 2, 0, 2, 3]),
})
const fixture = () => {
  const endpoint = mesh()
  const renderer = new RemovalStockRenderer(endpoint, new Float32Array([0, 0, 0, 1, 0, 0]), 4)
  renderer.update([{ id: 'a', mesh: mesh() }], true, 4)
  const [base, surface] = renderer.object.children as [Mesh, Mesh, ...Array<Mesh>]
  const edges = renderer.object.children[2] as LineSegments
  return { renderer, endpoint, base, surface, edges }
}
describe('removal rendering resource owner', () => {
  it('uses one opaque pass per surface with stable exact endpoint buffers and depth-tested outlines', () => {
    const f = fixture()
    const geometry = f.surface.geometry
    expect(f.base.geometry.getAttribute('position').array).toBe(f.endpoint.positions)
    expect(f.renderer.object.userData[EXCLUDE_FROM_FRAME]).toBe(true)
    expect(f.renderer.object.children).toHaveLength(3)
    expect(f.edges.visible).toBe(true)
    const baseMaterial = f.base.material as MeshLambertMaterial
    const cuttingMaterial = f.surface.material as MeshLambertMaterial
    expect(baseMaterial.color.getHex()).toBe(0x999999)
    expect(cuttingMaterial.color.getHex()).toBe(HIGHLIGHT_COLORS.default)
    expect(baseMaterial.transparent).toBe(false)
    expect(cuttingMaterial.transparent).toBe(false)
    expect(baseMaterial.depthWrite).toBe(true)
    expect(cuttingMaterial.depthWrite).toBe(true)
    f.renderer.update([], false, 4)
    expect(f.edges.visible).toBe(true)
    expect((f.edges.material as Material).depthTest).toBe(true)
    expect(f.surface.geometry).toBe(geometry)
    expect(f.base.material).toBe(baseMaterial)
    expect(f.surface.material).toBe(cuttingMaterial)
    f.renderer.dispose()
  })
  it('keeps residual shell at completion and removes only tiles supplied by cutter updates', () => {
    const f = fixture()
    const before = f.surface.geometry.index!.array.slice()
    f.renderer.update([], false, 4)
    expect(f.surface.visible).toBe(true)
    expect(f.surface.geometry.index!.array).toEqual(before)
    f.renderer.update([], true, 4)
    expect(f.surface.visible).toBe(false)
    expect(f.base.visible).toBe(true)
    expect(f.edges.visible).toBe(true)
    f.renderer.dispose()
  })
  it('requires authoritative resets for capacity changes and disposes replaced buffers', () => {
    const f = fixture()
    const old = f.surface.geometry
    const dispose = vi.spyOn(old, 'dispose')
    expect(() => f.renderer.update([], false, 8)).toThrow('authoritative tile reset')
    expect(f.surface.geometry).toBe(old)
    expect(dispose).not.toHaveBeenCalled()
    f.renderer.update([{ id: 'a', mesh: mesh() }], true, 8)
    expect(dispose).toHaveBeenCalledOnce()
    expect(f.surface.geometry).not.toBe(old)
    f.renderer.dispose()
    expect(dispose).toHaveBeenCalledOnce()
  })
  it('releases each owned geometry/material once and detaches without disposing another action', () => {
    const f = fixture()
    const next = fixture()
    const parent = new Group()
    parent.add(f.renderer.object, next.renderer.object)
    const resources = new Set(
      f.renderer.object.children.flatMap((item) => {
        const mesh = item as Mesh
        return [mesh.geometry, ...(Array.isArray(mesh.material) ? mesh.material : [mesh.material])]
      }),
    )
    const disposals = [...resources].map((resource) => vi.spyOn(resource, 'dispose'))
    f.renderer.dispose()
    f.renderer.dispose()
    expect(disposals.every((dispose) => dispose.mock.calls.length === 1)).toBe(true)
    expect(parent.children).toEqual([next.renderer.object])
    next.renderer.dispose()
  })
})
