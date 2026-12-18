import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type FC,
  type ReactNode,
} from 'react'
import type { Units } from '@toolpath/quoting/units'

/**
 * The reader's chosen display units, shared across the whole app.
 *
 * A per-user preference like the theme, and kept the same way — in `localStorage`, so it survives a
 * reload and is the reader's until they change it. A Context rather than the theme's per-caller hook
 * because every readout has to turn together the instant the toggle is pressed, which one shared
 * reactive value gives and independent copies do not.
 *
 * Millimetres to start. The Engine speaks millimetres and the tool detail is native to them; a reader
 * who wants inches says so once.
 */

const STORAGE_KEY = 'units'

/** Storage throws in a browser with cookies blocked, where a preference simply cannot be kept. */
const safely = <T,>(read: () => T, fallback: T): T => {
  try {
    return read()
  } catch (_error) {
    return fallback
  }
}

const storedUnits = (): Units => {
  const stored = safely(() => window.localStorage.getItem(STORAGE_KEY), null)
  return stored === 'in' || stored === 'mm' ? stored : 'mm'
}

interface UnitsValue {
  units: Units
  setUnits: (units: Units) => void
}

const UnitsContext = createContext<UnitsValue | null>(null)

export const UnitsProvider: FC<{ children: ReactNode }> = ({ children }) => {
  const [units, setUnitsState] = useState<Units>(storedUnits)
  const setUnits = useCallback((next: Units) => {
    safely(() => window.localStorage.setItem(STORAGE_KEY, next), undefined)
    setUnitsState(next)
  }, [])
  const value = useMemo(() => ({ units, setUnits }), [units, setUnits])
  return <UnitsContext value={value}>{children}</UnitsContext>
}

export const useUnits = (): UnitsValue => {
  const context = useContext(UnitsContext)
  if (!context) {
    throw new Error('useUnits must be used within a UnitsProvider')
  }
  return context
}
