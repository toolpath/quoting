import { useLayoutEffect, useMemo } from 'react'
import {
  ExplodedPart,
  explodeFits,
  explodeLayout,
  usePartContext,
  type PartPick,
} from '@toolpath/viewer'
import type { ExplodePreview } from './input'
import { planPiecesOf, rulePiecesOf } from './layout'
import { featureByTag, modelHighlights, modelTags } from './features'
import { explodeView } from './views'
import type { PartPaint } from '../part-paint'

const TOO_COMPLEX = 'Too complex to explode'

/**
 * Review Plan's exploded part, inside the part it stands in for: the calculated plan's pieces, or
 * in Rules only the violated ones, laid out, moved, painted and picked by the viewer. Tags reach
 * the viewer as the model spells them, which is how it looks them up.
 */
export const ExplodeScene = ({
  preview,
  paint,
  selection,
  hoveredFeatures,
  hover,
  onHover,
}: {
  preview: ExplodePreview
  paint: PartPaint
  selection?: ReadonlyArray<string> | undefined
  hoveredFeatures?: ReadonlyArray<string> | undefined
  hover: boolean
  onHover?: ((pick: PartPick | null) => void) | undefined
}) => {
  const { model, geometry } = usePartContext()
  const { plan, ruleFeatureTags, motion, onProblem, onInspect } = preview
  const byTag = useMemo(() => featureByTag(model), [model])
  const planned = useMemo(() => planPiecesOf(byTag, plan), [byTag, plan])
  const rules = ruleFeatureTags !== undefined
  // One displayed piece keeps one renderer identity, whatever its surfaces' colours.
  const placed = useMemo(() => explodeLayout(model, geometry, planned), [model, geometry, planned])
  // Rules shows Plan's own pieces where Plan put them, so switching moves nothing; violations
  // nothing machines are laid out apart, with no approach, so they stay where they are.
  const groups = useMemo(() => {
    if (!ruleFeatureTags) {
      return placed
    }
    const { violated, unassigned } = rulePiecesOf(model, placed, ruleFeatureTags)
    return [...violated, ...explodeLayout(model, geometry, unassigned)]
  }, [model, geometry, placed, ruleFeatureTags])
  const fits = useMemo(() => explodeFits(model, groups), [model, groups])
  const problem = !fits ? TOO_COMPLEX : groups.length === 0 ? explodeView(rules).empty : null
  // Before the motion's first frame, so a scene that cannot draw closes before the part hides.
  useLayoutEffect(() => {
    onProblem(problem)
  }, [problem, onProblem])
  // Rules: their own colours over the page's face paint. Plan: the page's highlights over the
  // plan's ignored and not-machined faces.
  const [featurePaint, regionPaint] = rules
    ? [preview.ruleHighlights, paint.regionHighlights]
    : [paint.highlights, plan.regionHighlights]
  const highlights = useMemo(() => modelHighlights(byTag, featurePaint), [byTag, featurePaint])
  const selected = useMemo(() => modelTags(byTag, selection), [byTag, selection])
  const hovered = useMemo(() => modelTags(byTag, hoveredFeatures), [byTag, hoveredFeatures])
  const explode = useMemo(() => ({ groups, amount: motion }), [groups, motion])
  if (problem) {
    return null
  }
  return (
    <ExplodedPart
      explode={explode}
      visible={preview.active}
      selectedFeatures={selected}
      hoveredFeatures={hovered}
      hover={hover}
      highlights={highlights}
      {...(regionPaint === undefined ? {} : { regionHighlights: regionPaint })}
      // A piece's pick names only its own feature, and carries its planned approach.
      onPick={(pick) => {
        if (!pick.doubled && !pick.modifiers.secondary) {
          onInspect?.(pick)
        }
      }}
      {...(onHover === undefined ? {} : { onHover })}
    />
  )
}
