import {
  createContext,
  useContext,
  useLayoutEffect,
  useState,
  useSyncExternalStore,
  type RefObject,
} from 'react'
import type { ViewerHandle } from '@toolpath/viewer'
import type { AssemblyShownStore } from './assembly-shown'
import type { DrawnIdsStore } from './drawn-round'
import type { PartSceneProps } from './viewer-canvas'
import { isObject } from '../common/is-record'

/*
  The Plan page's one viewer, kept by its shell across part and mode switches, and what the page of
  the part being planned hands it: props and data, never elements — a part's page is outside the
  canvas, and what it draws is drawn by the shell's scene. Type-only toward the viewer, so the
  pages read it without three.js.
*/

/** What a part's page hands the shell's viewer: its part, drawn as the part being planned. */
export interface PublishedPart {
  partId: string
  /** Among the assembly's other parts, the one whose shape this part is cut from: drawn as stock. */
  stockPartId: string | null
  /** The part, its overlays and its handlers; null while it has nothing to draw yet. */
  scene: PartSceneProps | null
}

/** The part published, held outside React so the shell alone draws again when it changes. */
export interface PartStore {
  get: () => PublishedPart | null
  subscribe: (listener: () => void) => () => void
  /** Hand the viewer `part`, as `owner`'s: a part the same as the last, prop for prop, is no change. */
  publish: (owner: object, part: PublishedPart) => void
  /** Take `owner`'s part back, if it is still the one published. */
  withdraw: (owner: object) => void
}

/** The same values, prop for prop: what the canvas, memoized, would not draw again for. */
const shallowSame = (a: object | null, b: object | null): boolean => {
  if (a === b) {
    return true
  }
  if (!isObject(a) || !isObject(b)) {
    return false
  }
  const was = a
  const now = b
  const keys = Object.keys(was)
  return keys.length === Object.keys(now).length && keys.every((key) => was[key] === now[key])
}

const samePart = (a: PublishedPart, b: PublishedPart): boolean =>
  a.partId === b.partId && a.stockPartId === b.stockPartId && shallowSame(a.scene, b.scene)

export const createPartStore = (): PartStore => {
  let held: { owner: object; part: PublishedPart } | null = null
  const listeners = new Set<() => void>()
  const tell = () => listeners.forEach((listener) => listener())
  return {
    get: () => held?.part ?? null,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    publish: (owner, part) => {
      if (held?.owner === owner && samePart(held.part, part)) {
        return
      }
      held = { owner, part }
      tell()
    },
    withdraw: (owner) => {
      if (held?.owner === owner) {
        held = null
        tell()
      }
    },
  }
}

/** The shell's viewer, as the part's page reaches it. */
export interface ViewerSlot {
  parts: PartStore
  /** The one viewer's handle: the toolbar's views, Fit and cut act on it. */
  viewerRef: RefObject<ViewerHandle | null>
  /** Over the canvas, where a part's toolbar, hover card and playback bar go; null until laid out. */
  overlay: HTMLElement | null
  /** Whether the assembly is shown round the part planned: the toolbar's Assembly toggle. */
  assemblyShown: AssemblyShownStore
  /**
   * What the viewer draws round the part planned, which the toggle hides: the toolbar offers its
   * button only where there is something.
   */
  drawnRound: DrawnIdsStore
}

export const ViewerSlotContext = createContext<ViewerSlot | null>(null)

/** The shell's viewer around this page, or null: a viewer of its own, as on the Estimate page. */
export const useViewerSlot = (): ViewerSlot | null => useContext(ViewerSlotContext)

/** The part the page being planned has published. */
export const usePublishedPart = (store: PartStore): PublishedPart | null =>
  useSyncExternalStore(store.subscribe, store.get)

/**
 * Hands the shell's viewer `part` as of every render, in a layout effect so it lands in the commit
 * that drew it, and takes it back as the page goes. Nothing without a shell.
 */
export const usePublishPart = (slot: ViewerSlot | null, part: PublishedPart) => {
  const [owner] = useState(() => ({}))
  const store = slot?.parts
  useLayoutEffect(() => {
    store?.publish(owner, part)
  })
  useLayoutEffect(() => () => store?.withdraw(owner), [store, owner])
}
