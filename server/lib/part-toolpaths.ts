import { parseToolpath, type ActionToolpath } from './engine'
import { jsonBytes } from './part-artifacts'
import { getObjectStore } from './storage'
import type { CalculationRun } from '../../src/common/playback-artifacts'
import { runPrefix } from './playback-artifacts'

/**
 * Durable copies of a part's toolpath geometry — one object per action, in the object store.
 *
 * A toolpath is what the viewer draws over the part when an action is selected, and Engine drops it
 * fifteen days after upload like everything else. So rather than proxy Engine on every selection —
 * which stops working once that window has passed — the route reads here first and falls back to
 * Engine only on a miss, storing what it fetched. The same read-through the report and meshes use,
 * per action.
 *
 * Kept as its own object per action rather than one blob per part: a selection reads one action's
 * path, and a part can have dozens, each thousands of points — so a combined blob would mean reading
 * and parsing megabytes to draw one. Objects use the accepted calculation's plan/run under the
 * durable origin part's prefix, so recalculations cannot collide and revision copies reuse them.
 * The part's existing `deletePrefix` cleanup reclaims them with everything else.
 */

const TOOLPATH_CONTENT_TYPE = 'application/json'

/** Where one action's toolpath lives, under the part's own prefix. */
export const toolpathKey = (
  workspaceId: string,
  partId: string,
  actionId: string,
  run: CalculationRun,
): string =>
  `${runPrefix(workspaceId, partId, run)}actions/${encodeURIComponent(actionId)}/toolpath.json`

/** Store one action's toolpath geometry, replacing any earlier copy. */
export const storeActionToolpath = async (
  workspaceId: string,
  partId: string,
  actionId: string,
  geometry: ActionToolpath,
  run: CalculationRun,
): Promise<void> => {
  await getObjectStore().put(
    toolpathKey(workspaceId, partId, actionId, run),
    jsonBytes(geometry),
    TOOLPATH_CONTENT_TYPE,
  )
}

/**
 * The stored copy of one action's toolpath, or null when this app never kept one (or the object is
 * gone). The caller decides what a miss means — here, fetch it from Engine and store it.
 *
 * Read through the same parser as a fresh fetch, so a copy kept before Engine API 1.18.0 — points in
 * the pass's tool frame, with the `frame` that placed them — is a miss rather than a path drawn off
 * the part. The fetch that follows replaces it once Engine has recalculated the plan.
 */
export const readActionToolpath = async (
  workspaceId: string,
  partId: string,
  actionId: string,
  run: CalculationRun,
): Promise<ActionToolpath | null> => {
  const bytes = await getObjectStore().get(toolpathKey(workspaceId, partId, actionId, run))
  if (!bytes) {
    return null
  }
  try {
    return parseToolpath(JSON.parse(new TextDecoder().decode(bytes)))
  } catch (_error) {
    // A copy we cannot parse is no copy — the route falls back to Engine as if there were none.
    return null
  }
}
