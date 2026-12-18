import { setupIdxOfKey, type PlanSetup } from './adapter'
import type { ResolvedLine } from './types'

/** A unit vector from the part toward the camera — how the viewer names a viewing direction. */
export interface Direction {
  x: number
  y: number
  z: number
}

export const isDirection = (value: unknown): value is Direction => {
  if (typeof value !== 'object' || value === null) {
    return false
  }
  const { x, y, z } = value as { x?: unknown; y?: unknown; z?: unknown }
  return typeof x === 'number' && typeof y === 'number' && typeof z === 'number'
}

/** What `read` answers of a line, else of the group it sits under, and so on up. */
const readUp = <T>(
  lines: ReadonlyArray<ResolvedLine>,
  sourceKey: string,
  read: (line: ResolvedLine) => T | null,
  seen = new Set<string>(),
): T | null => {
  // A malformed tree could loop; nothing read up it is worth hanging the page for.
  if (seen.has(sourceKey)) {
    return null
  }
  seen.add(sourceKey)
  const line = lines.find((candidate) => candidate.sourceKey === sourceKey)
  if (!line) {
    return null
  }
  return (
    read(line) ?? (line.parentSourceKey ? readUp(lines, line.parentSourceKey, read, seen) : null)
  )
}

/**
 * The direction a line is machined from.
 *
 * Only setups carry one, because a direction is a property of how the part is *held* — every
 * action under a setup is cut from that same direction, which is what a setup means. So a line
 * without one asks its parent, and an action inherits from the setup it belongs to.
 */
const directionOf = (lines: Array<ResolvedLine>, sourceKey: string): Direction | null =>
  readUp(lines, sourceKey, (line) =>
    isDirection(line.metadata?.direction) ? line.metadata.direction : null,
  )

/**
 * Where to look from, given what is selected — or null to leave the camera alone.
 *
 * Every selected row resolves to the setup it belongs to, so selecting an action turns the part
 * the same way selecting its setup does: an operation is only meaningful from the direction it is
 * cut from, and that is the view a machinist wants when they click one.
 *
 * Several rows agree as long as they are under one setup, which is the ordinary case for a
 * multi-select. Two setups have two directions and there is no view that is both, so that answers
 * null rather than picking one of them arbitrarily.
 */
export const directionForSelection = (
  lines: Array<ResolvedLine>,
  selected: ReadonlySet<string>,
): Direction | null => {
  if (selected.size === 0) {
    return null
  }
  let agreed: Direction | null = null
  for (const sourceKey of selected) {
    const direction = directionOf(lines, sourceKey)
    if (!direction) {
      return null
    }
    if (agreed === null) {
      agreed = direction
      continue
    }
    if (agreed.x !== direction.x || agreed.y !== direction.y || agreed.z !== direction.z) {
      return null
    }
  }
  return agreed
}

/**
 * The Engine ids of the actions whose toolpaths a selection draws: each selected action, and every
 * action of a selected setup (or of the setups in a selected hold), in the table's order.
 */
export const toolpathActionIds = (
  lines: ReadonlyArray<ResolvedLine>,
  selected: ReadonlySet<string>,
): Array<string> => {
  const parentOf = new Map(lines.map((line) => [line.sourceKey, line.parentSourceKey]))
  const setups = new Set(
    lines
      .filter((line) => line.type === 'setup' && selected.has(line.sourceKey))
      .map((line) => line.sourceKey),
  )
  const underSetup = (key: string | null | undefined, seen = new Set<string>()): boolean =>
    !!key && !seen.has(key) && (setups.has(key) || underSetup(parentOf.get(key), seen.add(key)))
  return lines
    .filter(
      (line) =>
        line.type === 'action' &&
        (selected.has(line.sourceKey) || underSetup(line.parentSourceKey)),
    )
    .map((line) => line.metadata?.actionId)
    .filter((id): id is string => typeof id === 'string')
}

/**
 * The setup in view, by Toolpath's `idx`: the one every selected row belongs to — an action by the
 * plan's own setup of it, as playback plays it, so it follows playback from setup to setup; a setup
 * row, or a hold by its first. Null with nothing selected, or rows of several setups or of none.
 */
export const setupForSelection = (
  lines: ReadonlyArray<ResolvedLine>,
  selected: ReadonlySet<string>,
  setups: ReadonlyArray<PlanSetup>,
): number | null => {
  const ofAction = (actionId: unknown): number | null =>
    setups.find((setup) => setup.actions.some((action) => action.actionId === actionId))?.idx ??
    null
  const idxs = new Set(
    [...selected].map((sourceKey) =>
      readUp(
        lines,
        sourceKey,
        (line) => ofAction(line.metadata?.actionId) ?? setupIdxOfKey(line.sourceKey),
      ),
    ),
  )
  const [only] = idxs
  return idxs.size === 1 && typeof only === 'number' ? only : null
}
