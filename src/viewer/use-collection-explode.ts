import { useCallback, useEffect, useLayoutEffect, useState, useSyncExternalStore } from 'react'
import type { ExplodeMotion } from '@toolpath/viewer'

/** An exploded view, as the viewer holds it: whether it is wanted out, and the move between. */
export interface CollectionExplode {
  /**
   * The viewer's motion: it eases, honours reduced motion, and holds a move until any pieces it
   * drives are warm. Loaded with the viewer once exploding is available; null until then.
   */
  motion: ExplodeMotion | null
  /** Explode is pressed: the pieces are wanted out. */
  enabled: boolean
  /** Pulled apart, or on the way out or back. */
  active: boolean
  /** Pressed, or on the way back: what is pulled apart is drawn so. */
  shown: boolean
  /** Pieces the motion drives are warming up; a move waits for them. A collection's never do. */
  preparing: boolean
  /** Explode, or Collapse. */
  toggle: () => void
  /** Back together at once: something else is taking the view. */
  close: () => void
}

const NO_UNSUBSCRIBE = () => undefined

/**
 * Whether something is pulled apart, and the motion that pulls it: Review Plan's part
 * (`estimate/use-explode.ts`) or the Plan page's assembly. Collapsed, at once, whenever it stops
 * being `available` or its `source` is replaced.
 */
export const useCollectionExplode = ({
  available,
  source,
}: {
  /** There is something to pull apart. */
  available: boolean
  /** What is pulled apart: it being replaced starts the view collapsed. */
  source: unknown
}): CollectionExplode => {
  const [motion, setMotion] = useState<ExplodeMotion | null>(null)
  // The package comes with three.js, which stays behind the canvas's lazy boundary: a static
  // import here would put it in front of the dashboard. By the time exploding is available the
  // canvas has loaded the same chunk.
  useEffect(() => {
    if (!available || motion) {
      return
    }
    let live = true
    import('@toolpath/viewer').then(
      ({ createExplodeMotion }) => {
        if (live) {
          setMotion(createExplodeMotion(0))
        }
      },
      // The canvas reports a viewer that cannot load; until one does, there is no Explode.
      () => {},
    )
    return () => {
      live = false
    }
  }, [available, motion])
  const [enabled, setEnabled] = useState(false)
  const subscribe = useCallback(
    (listener: () => void) => (motion ? motion.subscribe(listener) : NO_UNSUBSCRIBE),
    [motion],
  )
  const active = useSyncExternalStore(subscribe, () => motion?.getSnapshot().active ?? false)
  const preparing = useSyncExternalStore(subscribe, () => motion?.getSnapshot().preparing ?? false)
  const close = useCallback(() => {
    setEnabled(false)
    motion?.set(0)
  }, [motion])
  const toggle = () => {
    if (!motion) {
      return
    }
    if (enabled || active) {
      setEnabled(false)
      // Nothing has moved yet: stop the waiting move, rather than run one that goes nowhere.
      if (active) {
        motion.moveTo(0)
      } else {
        motion.set(0)
      }
      return
    }
    setEnabled(true)
    // Mounts what is pulled apart, whose pieces may hold the move until they are warm.
    motion.moveTo(1)
  }
  // A move in flight ends with the view: the motion asks for no frames after it.
  useEffect(() => () => motion?.set(0), [motion])
  // `source` and `available` are triggers only: either changing starts it collapsed. Closed
  // while rendering; the motion, outside React, is set back once it commits.
  const [collapsedFor, setCollapsedFor] = useState({ source, available, motion })
  if (
    collapsedFor.source !== source ||
    collapsedFor.available !== available ||
    collapsedFor.motion !== motion
  ) {
    setCollapsedFor({ source, available, motion })
    setEnabled(false)
  }
  useLayoutEffect(() => {
    motion?.set(0)
  }, [source, available, motion])
  return {
    motion,
    enabled,
    active,
    shown: available && motion !== null && (enabled || active),
    preparing,
    toggle,
    close,
  }
}
