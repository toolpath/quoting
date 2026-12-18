import { useSyncExternalStore } from 'react'
import type { PartPick } from '@toolpath/viewer'

/** The pick under the pointer, or null off the part, and a way to be told when it changes. */
export interface HoverStore {
  get: () => PartPick | null
  set: (pick: PartPick | null) => void
  subscribe: (listener: () => void) => () => void
}

/**
 * Holds the hovered pick outside React's state: the part reports every face the pointer crosses,
 * and only the hover card has to draw again for it, not the viewer or the page around it.
 */
export const createHoverStore = (): HoverStore => {
  let pick: PartPick | null = null
  const listeners = new Set<() => void>()
  return {
    get: () => pick,
    set: (next) => {
      if (next === pick) {
        return
      }
      pick = next
      listeners.forEach((listener) => listener())
    },
    subscribe: (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}

/** The hovered pick, for a component that should draw again each time it changes. */
export const useHoverPick = (store: HoverStore): PartPick | null =>
  useSyncExternalStore(store.subscribe, store.get, store.get)
