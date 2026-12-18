import { tagKey } from '@toolpath/plan'
import type { FeatureHighlight, PartModel, PartModelFeature } from '@toolpath/viewer'

/** The model's features by `tagKey`: the plan, the rules and the analysis spell tags differently. */
export const featureByTag = (model: PartModel): Map<string, PartModelFeature> =>
  new Map(model.features.map((feature) => [tagKey(feature.tag), feature]))

/** Tags as the model spells them, which is how the viewer looks them up. Unknown tags drop out. */
export const modelTags = (
  byTag: ReadonlyMap<string, PartModelFeature>,
  tags: ReadonlyArray<string> = [],
): Array<string> => tags.flatMap((tag) => byTag.get(tagKey(tag))?.tag ?? [])

/** Feature paint under the model's spelling of each tag, in the same order. */
export const modelHighlights = (
  byTag: ReadonlyMap<string, PartModelFeature>,
  highlights: ReadonlyArray<FeatureHighlight> = [],
): Array<FeatureHighlight> =>
  highlights.flatMap((layer) => {
    const feature = byTag.get(tagKey(layer.tag))
    return feature ? [{ ...layer, tag: feature.tag }] : []
  })
