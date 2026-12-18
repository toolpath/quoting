import { useSyncExternalStore } from 'react'

/*
  The ids the canvas currently draws — round the planned part in part mode, or the whole assembly
  in assembly mode — for the toolbars to decide from: the part's toolbar offers the Assembly button
  only where something is drawn round the part for it to hide, and assembly mode's offers Explode
  only for two bodies drawn or more. `AssemblyParts` writes one store for each, as it draws; the
  bars read them. Held outside React, as the Assembly toggle is.
*/

export interface DrawnIdsStore {
  get: () => ReadonlyArray<string>
  /** The ids drawn now: the same ids, in order, are no change. */
  set: (ids: ReadonlyArray<string>) => void
  subscribe: (listener: () => void) => () => void
}

const NOTHING: ReadonlyArray<string> = []

export const createDrawnIds = (): DrawnIdsStore => {
  let held = NOTHING
  const listeners = new Set<() => void>()
  return {
    get: () => held,
    set: (ids) => {
      if (ids.length === held.length && ids.every((id, index) => id === held[index])) {
        return
      }
      held = ids.length > 0 ? ids : NOTHING
      listeners.forEach((listener) => listener())
    },
    subscribe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}

const NO_UNSUBSCRIBE = () => undefined

/** Nothing drawn: a viewer of its own. Stands in for a store where there is none. */
export const NOTHING_DRAWN: DrawnIdsStore = {
  get: () => NOTHING,
  set: () => undefined,
  subscribe: () => NO_UNSUBSCRIBE,
}

/** The ids drawn, drawing again as they change. */
export const useDrawnIds = (store: DrawnIdsStore): ReadonlyArray<string> =>
  useSyncExternalStore(store.subscribe, store.get)
