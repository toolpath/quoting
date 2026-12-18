import { useSyncExternalStore } from 'react'
import { storageOf } from '../common/storage'

/*
  Whether the Plan page's viewer shows the assembly round the part planned: the toolbar's Assembly
  toggle, kept by the shell across part switches and remembered across visits. Held outside React,
  so a toggle draws again only what reads it — the canvas and the active part's toolbar — and not
  the parts' pages.
*/

/** The Assembly toggle's state: shown unless somebody hid it. */
export interface AssemblyShownStore {
  get: () => boolean
  toggle: () => void
  subscribe: (listener: () => void) => () => void
}

/** Whether the assembly was left hidden; shown for one never toggled, or storage that can't be read. */
const storedShown = (key: string): boolean => {
  try {
    return storageOf()?.getItem(key) !== 'hidden'
  } catch (_error) {
    return true
  }
}

const writeShown = (key: string, shown: boolean) => {
  try {
    storageOf()?.setItem(key, shown ? 'shown' : 'hidden')
  } catch (_error) {
    // Storage unavailable: it still toggles, it just is not remembered.
  }
}

/** The toggle, read from storage once, as the shell opens, and written there on each toggle. */
export const createAssemblyShownStore = (key = 'toolpath.viewer.assembly'): AssemblyShownStore => {
  let shown = storedShown(key)
  const listeners = new Set<() => void>()
  return {
    get: () => shown,
    toggle: () => {
      shown = !shown
      writeShown(key, shown)
      listeners.forEach((listener) => listener())
    },
    subscribe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}

const NO_UNSUBSCRIBE = () => undefined

/** No assembly to hide: always shown. Stands in for a store where there is none. */
export const ALWAYS_SHOWN: AssemblyShownStore = {
  get: () => true,
  toggle: () => undefined,
  subscribe: () => NO_UNSUBSCRIBE,
}

/** Whether the assembly is shown, drawing again as it is toggled. */
export const useAssemblyShown = (store: AssemblyShownStore): boolean =>
  useSyncExternalStore(store.subscribe, store.get)
