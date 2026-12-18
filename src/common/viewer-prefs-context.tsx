import { isObject } from './is-record'
import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type FC,
  type ReactNode,
} from 'react'
import type { ControlScheme } from '@toolpath/viewer'

/**
 * How the part answers the mouse in every part viewer: which buttons orbit and pan, and whether the
 * orbit goes over the top. The CAD Viewer's two settings (its `viewer-prefs.ts`), with its defaults.
 *
 * Kept as units are (`units-context.tsx`): in `localStorage`, so it is this browser's until changed,
 * and in a Context, so the toolbar's menu and the viewer under it change together.
 */
export interface ViewerPrefs {
  /** Which mouse buttons orbit and pan: one of the viewer package's CAD presets. */
  controls: ControlScheme
  /** Orbit past the poles (`true`) or stop at them. */
  freeOrbit: boolean
}

export const DEFAULT_VIEWER_PREFS: ViewerPrefs = { controls: 'toolpath', freeOrbit: true }

const STORAGE_KEY = 'viewerPrefs'

/**
 * Every preset the viewer package offers (its `CONTROL_SCHEME_OPTIONS`), named here rather than
 * imported: this module loads with the app, and importing the list would bring the viewer package —
 * and three.js — in front of the dashboard. Keyed by the package's own type, so a preset it adds or
 * drops fails the build here until this list follows.
 */
const CONTROL_SCHEMES: Record<ControlScheme, true> = {
  toolpath: true,
  fusion: true,
  alias: true,
  inventor: true,
  solidworks: true,
  tinkercad: true,
  powermill: true,
  onshape: true,
}

const isControlScheme = (value: unknown): value is ControlScheme =>
  typeof value === 'string' && Object.hasOwn(CONTROL_SCHEMES, value)

/** Storage throws in a browser with cookies blocked, where a preference simply cannot be kept. */
const safely = <T,>(read: () => T, fallback: T): T => {
  try {
    return read()
  } catch (_error) {
    return fallback
  }
}

/** What was saved, each field kept only where it reads right; the rest fall back to the defaults. */
const storedPrefs = (): ViewerPrefs => {
  const stored = safely<unknown>(
    () => JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? 'null'),
    null,
  )
  if (!isObject(stored)) {
    return DEFAULT_VIEWER_PREFS
  }
  const { controls, freeOrbit } = stored
  return {
    controls: isControlScheme(controls) ? controls : DEFAULT_VIEWER_PREFS.controls,
    freeOrbit: typeof freeOrbit === 'boolean' ? freeOrbit : DEFAULT_VIEWER_PREFS.freeOrbit,
  }
}

interface ViewerPrefsValue {
  prefs: ViewerPrefs
  update: (change: Partial<ViewerPrefs>) => void
}

const ViewerPrefsContext = createContext<ViewerPrefsValue | null>(null)

export const ViewerPrefsProvider: FC<{ children: ReactNode }> = ({ children }) => {
  const [prefs, setPrefs] = useState<ViewerPrefs>(storedPrefs)
  const update = useCallback((change: Partial<ViewerPrefs>) => {
    setPrefs((current) => {
      const next = { ...current, ...change }
      safely(() => window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next)), undefined)
      return next
    })
  }, [])
  const value = useMemo(() => ({ prefs, update }), [prefs, update])
  return <ViewerPrefsContext value={value}>{children}</ViewerPrefsContext>
}

export const useViewerPrefs = (): ViewerPrefsValue => {
  const context = useContext(ViewerPrefsContext)
  if (!context) {
    throw new Error('useViewerPrefs must be used within a ViewerPrefsProvider')
  }
  return context
}
