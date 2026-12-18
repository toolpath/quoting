import { useLayoutEffect, type RefObject } from 'react'
import type { Object3D } from 'three'

/** Pass through to canvas controls without letting an inert part report pointer hits. */
export const NO_RAYCAST = () => {}

/** Each object's own `raycast` from before it was made inert, or null for its class's. */
const ownRaycast = new WeakMap<Object3D, Object3D['raycast'] | null>()

/**
 * Takes everything under `root` out of the pointer's reach, or puts it back as it was.
 *
 * Put back, not reset: the viewer turns raycasting off on its own overlays — the part's edges, and
 * the focus mesh drawn over the same triangles — and deleting their `raycast` gave those back to
 * the pointer. One click then hit the part twice at the same point, which the viewer took for a
 * double click and moved the centre of rotation to. An object that was already `NO_RAYCAST`
 * before is left so.
 */
export const setInert = (root: Object3D, inert: boolean) => {
  root.traverse((object) => {
    if (inert) {
      if (object.raycast !== NO_RAYCAST) {
        // oxlint-disable-next-line typescript/unbound-method -- kept only to be put back on this same object, where it runs with the object as `this` again
        ownRaycast.set(object, Object.hasOwn(object, 'raycast') ? object.raycast : null)
        object.raycast = NO_RAYCAST
      }
      return
    }
    if (!ownRaycast.has(object)) {
      return
    }
    const own = ownRaycast.get(object)
    ownRaycast.delete(object)
    if (own) {
      object.raycast = own
    } else {
      delete (object as { raycast?: unknown }).raycast
    }
  })
}

/**
 * Keeps what `ref` holds inert, or not, as of every render.
 *
 * Every render rather than when `inert` changes: the part's mesh is built when its report parses,
 * after the group first mounts, and has to be caught as soon as it arrives.
 */
export const useInert = (ref: RefObject<Object3D | null>, inert: boolean) => {
  useLayoutEffect(() => {
    if (ref.current) {
      setInert(ref.current, inert)
    }
  })
}
