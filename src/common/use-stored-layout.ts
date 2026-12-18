import { useCallback, useMemo } from 'react'
import { isObject } from './is-record'
import { storageOf } from './storage'

/**
 * What `Panels.Group` hands back when it is resized: each panel's size, in percent, by its id.
 *
 * Written out rather than imported: `@toolpath/ui` does not re-export the type (and the props its
 * `Panels.Group` declares read as `any` here), and reaching past it into `react-resizable-panels`
 * would depend on a package this app does not otherwise use and did not choose.
 */
type Layout = Record<string, number>

/** A stored layout that reads as one: sizes by panel id. */
const isLayout = (value: unknown): value is Layout =>
  isObject(value) &&
  !Array.isArray(value) &&
  Object.values(value).every((size) => typeof size === 'number')

const key = (id: string): string => `toolpath.layout.${id}`

/**
 * Where a person left the panel edges, remembered.
 *
 * A split is a decision about how much room the thing they are working on deserves, and it holds
 * for as long as they are doing that kind of work — so it should outlive a page load rather than
 * snapping back to a default chosen for somebody who has never seen the screen.
 *
 * Written on `onLayoutChanged` rather than `onLayoutChange`, which fires on every pointer move
 * while dragging; the settled one fires once on release, which is what a stored layout wants.
 *
 * A stored layout that cannot be read — different browser, cleared storage, a value from an older
 * shape of the screen — is not an error worth surfacing. `undefined` means "use the defaults",
 * which is the same thing a first visit means.
 */
export const useStoredLayout = (
  id: string,
): { defaultLayout: Layout | undefined; onLayoutChanged: (layout: Layout) => void } => {
  const defaultLayout = useMemo(() => {
    try {
      const stored = storageOf()?.getItem(key(id))
      if (!stored) {
        return undefined
      }
      const layout: unknown = JSON.parse(stored)
      return isLayout(layout) ? layout : undefined
    } catch (_error) {
      // Safari in private mode throws on access rather than returning null, and a half-written
      // value throws on parse. Either way there is no layout to restore.
      return undefined
    }
  }, [id])

  const onLayoutChanged = useCallback(
    (layout: Layout) => {
      try {
        storageOf()?.setItem(key(id), JSON.stringify(layout))
      } catch (_error) {
        // Storage full or unavailable. The panels still work; they just start where they always did.
      }
    },
    [id],
  )

  return { defaultLayout, onLayoutChanged }
}
