import { renderHook } from '@testing-library/react'
import { Group, LineSegments, Mesh, type Object3D } from 'three'
import { describe, expect, it } from 'vitest'
import { NO_RAYCAST, setInert, useInert } from './inert'

/** The viewer's part: a mesh, and overlays it has taken out of the pointer's reach itself. */
const part = () => {
  const mesh = new Mesh()
  const focus = new Mesh()
  const edges = new LineSegments()
  const off = () => {}
  focus.raycast = off
  edges.raycast = off
  const root = new Group()
  root.add(focus, mesh, edges)
  return { root, mesh, focus, edges, off }
}
const ownsRaycast = (object: Object3D) => Object.hasOwn(object, 'raycast')

describe('setInert', () => {
  it('takes every object out of the pointer’s reach', () => {
    const { root, mesh, focus, edges } = part()
    setInert(root, true)
    for (const object of [root, mesh, focus, edges]) {
      expect(object.raycast).toBe(NO_RAYCAST)
    }
  })

  it('puts back each object’s own raycast, keeping the viewer’s overlays out of reach', () => {
    const { root, mesh, focus, edges, off } = part()
    setInert(root, true)
    setInert(root, false)
    expect(ownsRaycast(mesh)).toBe(false)
    expect(mesh.raycast).toBe(Mesh.prototype.raycast)
    expect(focus.raycast).toBe(off)
    expect(edges.raycast).toBe(off)
  })

  it('leaves the overlays alone on a part that was never inert, however often it is applied', () => {
    const { root, mesh, focus, off } = part()
    setInert(root, false)
    setInert(root, false)
    expect(ownsRaycast(mesh)).toBe(false)
    expect(focus.raycast).toBe(off)
  })

  it('keeps an object that was already inert so, and survives being made inert twice', () => {
    const { root, mesh } = part()
    const preview = new Mesh()
    preview.raycast = NO_RAYCAST
    root.add(preview)
    setInert(root, true)
    setInert(root, true)
    setInert(root, false)
    expect(preview.raycast).toBe(NO_RAYCAST)
    expect(ownsRaycast(mesh)).toBe(false)
  })
})

describe('useInert', () => {
  it('switches the part off and on again without giving the viewer’s overlays to the pointer', () => {
    const { root, mesh, focus, edges, off } = part()
    const { rerender } = renderHook(({ inert }) => useInert({ current: root }, inert), {
      initialProps: { inert: true },
    })
    expect(mesh.raycast).toBe(NO_RAYCAST)
    expect(focus.raycast).toBe(NO_RAYCAST)
    rerender({ inert: false })
    expect(mesh.raycast).toBe(Mesh.prototype.raycast)
    expect(focus.raycast).toBe(off)
    expect(edges.raycast).toBe(off)
  })

  it('catches a mesh added after it mounted, on the next render', () => {
    const root = new Group()
    const { rerender } = renderHook(() => useInert({ current: root }, true))
    const late = new Mesh()
    root.add(late)
    rerender()
    expect(late.raycast).toBe(NO_RAYCAST)
  })
})
