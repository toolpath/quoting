import type { FeatureHighlight, RegionHighlight } from '@toolpath/viewer'
import type { TiltReach } from './tilt-reach'

/*
  What the part is painted with, and which arrows stand by it, as the toolbar has them. Pure and
  type-only toward the package, so it is tested without three.js; `viewer-canvas.tsx` draws it.
*/

/** The page's paint, and the toolbar's direction wash when it is on. */
export interface PaintInput {
  /** The toolbar's Directions. */
  directions: boolean
  /** `directionHighlights` of the part: every feature's faces in its direction's colour. */
  wash: () => ReadonlyArray<RegionHighlight>
  highlights?: ReadonlyArray<FeatureHighlight> | undefined
  regionHighlights?: ReadonlyArray<RegionHighlight> | undefined
}

export interface PartPaint {
  highlights?: ReadonlyArray<FeatureHighlight> | undefined
  regionHighlights?: ReadonlyArray<RegionHighlight> | undefined
}

/**
 * The direction wash in place of the page's feature paint — the plan page already paints its
 * folders' work in the same direction colours, so a wash laid over that paint showed nothing new
 * — and under its face paint, so faces it marks (ignored, not machined) keep their colour. The
 * viewer paints the selection, picked faces and hover over all of it.
 */
export const partPaint = ({
  directions,
  wash,
  highlights,
  regionHighlights,
}: PaintInput): PartPaint =>
  directions
    ? { highlights: undefined, regionHighlights: [...wash(), ...(regionHighlights ?? [])] }
    : { highlights, regionHighlights }

/**
 * Which arrows stand by the part: the wash's own, one for each way it is cut from, while
 * Directions is on — except while the plan page is picking a direction with its arrows, which
 * keep the pointer; else the plan page's, while Arrows is on or they pick; else none.
 */
export const shownArrows = ({
  directions,
  planArrows,
  picking,
  arrows,
}: {
  directions: boolean
  /** The page draws arrows of its own (the plan page). */
  planArrows: boolean
  /** Those arrows pick a direction now. */
  picking: boolean
  /** The toolbar's Arrows: the plan page's arrows shown. */
  arrows: boolean
}): 'wash' | 'plan' | null =>
  directions && !picking ? 'wash' : planArrows && (arrows || picking) ? 'plan' : null

/**
 * The 3+2 setup's reach drawn round the part, or null: drawn while the toolbar's Arrows is on, or
 * while a Z axis is picked on it (`TiltReach.picking`: Add frame, a frame's Pick on part), as the
 * page's arrows are while they pick.
 */
export const shownReach = <R extends Pick<TiltReach, 'picking'>>({
  reach,
  arrows,
}: {
  reach: R | null | undefined
  /** The toolbar's Arrows. */
  arrows: boolean
}): R | null => (reach && (arrows || reach.picking) ? reach : null)
