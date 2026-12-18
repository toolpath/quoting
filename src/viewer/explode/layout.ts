import { tagKey } from '@toolpath/plan'
import { tagSet } from '@toolpath/plan/parts'
import type { ExplodeAssignment, PartModel, PartModelFeature } from '@toolpath/viewer'
import type { ExplodePlan } from './input'

/** A piece to explode: one feature's surfaces and the approach they move out along. */
export interface ExplodePiece extends ExplodeAssignment {
  /** The feature, spelled as the model spells it. */
  readonly featureTags: ReadonlyArray<string>
}

/**
 * A piece per feature each calculated orientation machines, along that orientation: a feature
 * machined from several orientations is a piece for each. Tags the model lacks are left out. The
 * viewer's `explodeLayout` places them.
 */
export const planPiecesOf = (
  byTag: ReadonlyMap<string, PartModelFeature>,
  plan: ExplodePlan,
): Array<ExplodePiece> =>
  plan.orientations.flatMap((orientation) =>
    [...tagSet(orientation.featureTags)].flatMap((tag) => {
      const feature = byTag.get(tag)
      return feature
        ? [
            {
              id: `plan:${orientation.id}:${tag}`,
              regionIdxs: feature.regionIdxs,
              direction: orientation.direction,
              color: orientation.color,
              featureTags: [feature.tag],
            },
          ]
        : []
    }),
  )

/**
 * Rules: the violated pieces of the Plan layout, where Plan placed them, and the violations no
 * orientation machines, to be laid out in place. Shared surfaces do not imply shared violations.
 */
export const rulePiecesOf = <Placed extends { readonly featureTags?: ReadonlyArray<string> }>(
  model: PartModel,
  planned: ReadonlyArray<Placed>,
  violatedTags: ReadonlyArray<string>,
): { violated: Array<Placed>; unassigned: Array<ExplodePiece> } => {
  const violations = tagSet(violatedTags)
  const tagsOf = (piece: Placed) => piece.featureTags ?? []
  const assigned = tagSet(planned.flatMap(tagsOf))
  return {
    violated: planned.filter((piece) => tagsOf(piece).some((tag) => violations.has(tagKey(tag)))),
    // Unmachined violations have no planned approach. They stay at their source, without an
    // invented assignment or the feature's candidate direction.
    unassigned: model.features
      .filter(
        (feature) => violations.has(tagKey(feature.tag)) && !assigned.has(tagKey(feature.tag)),
      )
      .map((feature) => ({
        id: `unassigned:${tagKey(feature.tag)}`,
        regionIdxs: feature.regionIdxs,
        direction: null,
        color: 0xffffff,
        featureTags: [feature.tag],
      })),
  }
}
