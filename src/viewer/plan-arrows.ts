import type { NamedDirection, Vec3 } from '@toolpath/viewer'
import { chosenColor, type DirectionColor } from '../common/direction-colors'

/** The gray of an arrow for a direction Toolpath has not analyzed: no features yet, no colour. */
export const UNANALYZED_ARROW_COLOR = 0x9ca3af

/** Whether the arrow at `index` is drawn, as `DirectionArrows` reads `shownDirection`. */
const drawn = (shown: number | ReadonlyArray<number> | null, index: number): boolean =>
  shown === null || (typeof shown === 'number' ? shown === index : shown.includes(index))

/**
 * The plan's arrows, split as `DirectionArrows` draws them: the analyzed directions as candidates,
 * whose index — and colour — are the report's own, and the others Toolpath detected as named
 * arrows, gray, so picking one reads as asking for an analysis. Named arrows are not filtered by
 * `shownDirection`, so only the shown ones are listed.
 *
 * An analyzed direction somebody chose a colour for (`colors`) is drawn as a named arrow in it, at
 * its own index, and left out of the candidates shown (`shown`): the viewer colours a candidate
 * only by its index.
 *
 * The arrow of a folder pointed at in the tree (`bounce`), where it is drawn, comes out of both
 * lists as `bouncing`, in its colour, to be drawn on its own and moved: the viewer moves no arrow
 * of its own. Arrows drawn elsewhere already — still in the air from an earlier jump (`aside`) —
 * are left out of both lists too.
 */
export const planArrows = (
  analyzed: ReadonlyArray<Vec3>,
  plannable: ReadonlyArray<Vec3>,
  shown: number | ReadonlyArray<number> | null,
  colors: ReadonlyArray<DirectionColor> = [],
  bounce: { index: number; colorOf: (index: number) => number } | null = null,
  aside: ReadonlyArray<number> = [],
): {
  directions: ReadonlyArray<Vec3>
  shown: number | ReadonlyArray<number> | null
  unanalyzed: Array<NamedDirection>
  bouncing: NamedDirection | null
} => {
  const recolored = analyzed.flatMap((direction, index) => {
    const color = chosenColor(colors, direction)
    return color === undefined ? [] : [{ direction, color, index }]
  })
  const bounced = bounce && drawn(shown, bounce.index) ? bounce.index : null
  // Candidates drawn some other way: in a colour chosen for them, or moving.
  const apart = new Set([
    ...recolored.map((named) => named.index),
    ...(bounced !== null && bounced < analyzed.length ? [bounced] : []),
    ...aside.filter((index) => index < analyzed.length),
  ])
  const candidates =
    apart.size === 0
      ? shown
      : analyzed
          .map((_, index) => index)
          .filter((index) => drawn(shown, index) && !apart.has(index))
  const named = [
    ...recolored,
    // Gray until analyzed — unless a colour was chosen for it, which it keeps throughout (D-56).
    ...plannable.slice(analyzed.length).map((direction, offset) => ({
      direction,
      color: chosenColor(colors, direction) ?? UNANALYZED_ARROW_COLOR,
      index: analyzed.length + offset,
    })),
  ].filter((each) => drawn(shown, each.index))
  const bouncing =
    bounce === null || bounced === null
      ? null
      : (named.find((each) => each.index === bounced) ??
        (bounced < analyzed.length
          ? { direction: analyzed[bounced]!, color: bounce.colorOf(bounced), index: bounced }
          : null))
  return {
    directions: analyzed,
    // None left: -1 rather than an empty list, as `DirectionArrows` says none.
    shown: Array.isArray(candidates) && candidates.length === 0 ? -1 : candidates,
    unanalyzed: named.filter((each) => each.index !== bounced && !aside.includes(each.index)),
    bouncing,
  }
}
