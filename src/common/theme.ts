import { useCallback, useEffect, useState } from 'react'

/**
 * Light or dark, and where the first answer comes from.
 *
 * The machine decides until a person does. With nothing stored, the app follows
 * `prefers-color-scheme` and keeps following it — somebody whose laptop turns dark at sunset gets
 * a quoting app that turns with it, without having said anything. The moment they press the
 * toggle they have said something, and from then on it is their setting: stored, and no longer
 * moved by the machine.
 *
 * `system` is therefore a starting state rather than a choice on offer. It is read — the Toolpath
 * Portal writes it under the same key, and it means the same thing there — but the toggle never
 * writes it back, because a two-state button has no press that means "stop deciding".
 *
 * The key and vocabulary are the Portal's, so a preference set in one app is not asked for again
 * by the other in the same browser. The first application is not here: `index.html` reads the same
 * key in a blocking script before the first paint, because a theme applied once React has mounted
 * is a white page that turns dark in front of the person who asked for dark.
 */

export type Theme = 'light' | 'dark'

const STORAGE_KEY = 'theme'

const DARK_QUERY = '(prefers-color-scheme: dark)'

/** Storage throws in a browser with cookies blocked, where a preference simply cannot be kept. */
const safely = <T>(read: () => T, fallback: T): T => {
  try {
    return read()
  } catch (_error) {
    return fallback
  }
}

/** The theme somebody chose, or null while nobody has — which includes a stored `system`. */
export const storedTheme = (): Theme | null => {
  const stored = safely(() => window.localStorage.getItem(STORAGE_KEY), null)
  return stored === 'light' || stored === 'dark' ? stored : null
}

export const systemPrefersDark = (): boolean => window.matchMedia(DARK_QUERY).matches

const apply = (dark: boolean): void => {
  document.documentElement.classList.toggle('dark', dark)
}

/**
 * Whether the app is dark, and a way to change its mind.
 *
 * The media query is watched only while nothing is stored. Once there is a choice the listener is
 * not merely ignored but removed, so a machine that flips at sunset cannot undo it.
 */
export const useTheme = (): { dark: boolean; toggle: () => void } => {
  const [theme, setTheme] = useState<Theme | null>(storedTheme)
  const [systemDark, setSystemDark] = useState(systemPrefersDark)

  useEffect(() => {
    if (theme !== null) {
      return
    }
    const media = window.matchMedia(DARK_QUERY)
    const follow = (event: MediaQueryListEvent) => setSystemDark(event.matches)
    media.addEventListener('change', follow)
    return () => media.removeEventListener('change', follow)
  }, [theme])

  const dark = theme === null ? systemDark : theme === 'dark'

  useEffect(() => apply(dark), [dark])

  const toggle = useCallback(() => {
    const next: Theme = dark ? 'light' : 'dark'
    // Written, not merely remembered: the pre-paint script in `index.html` reads this key, and a
    // preference that is not stored is one the next visit opens without.
    safely(() => window.localStorage.setItem(STORAGE_KEY, next), undefined)
    setTheme(next)
  }, [dark])

  return { dark, toggle }
}
