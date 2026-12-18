import {
  customFeaturesOf,
  customKey,
  customLabel,
  featureTypeLabel,
  isTagFeature,
  sameDirection,
  type DraftSetup,
  type PlanDirection,
} from '@toolpath/plan'
import type { PartModelFeature } from '@toolpath/viewer'

import { regionsWords } from './plan-words'

/*
  A setup's own features — region lists, beside the features it assigns by
  tag — shown on the Plan page as if they were part features of their own, so the tree, the
  coverage bar and the paint read them as they read a pin. Each is keyed `custom:<setup>:<n>`
  (`customKey`, by its place among the setup's features), read from its direction, and typed
  `custom`. Nothing here is stored or sent: the draft keeps them as `custom`, and only the plan spec
  carries them.
*/

/** The feature type a setup's own feature is shown as. */
export const CUSTOM_TYPE = 'custom'

/**
 * A setup's own feature's name (spec D-25, D-83): the type of the part feature read from its
 * direction that is exactly its regions, else that holds most of them, marked custom — "Wall
 * (custom)", "Pocket (custom)" — or "Custom feature" when no reading from that direction holds any of
 * them. Ties go to the first read.
 */
export const customName = (
  regions: ReadonlyArray<number>,
  direction: PartModelFeature['machiningDirection'],
  features: ReadonlyArray<PartModelFeature>,
): string => {
  const own = new Set(regions)
  let best: { type: string; held: number } | null = null
  for (const feature of features) {
    if (feature.featureType === CUSTOM_TYPE) {
      continue
    }
    if (!sameDirection(feature.machiningDirection, direction)) {
      continue
    }
    const held = feature.regionIdxs.filter((region) => own.has(region)).length
    if (held === own.size && feature.regionIdxs.length === own.size) {
      return customLabel(featureTypeLabel(feature.featureType))
    }
    if (held > 0 && (!best || held > best.held)) {
      best = { type: feature.featureType, held }
    }
  }
  return best ? customLabel(featureTypeLabel(best.type)) : 'Custom feature'
}

/**
 * The setups' own features' names, by lower-cased key (`customKey`): each its `customName`, and
 * where two in a setup would read the same, each with its regions added — "Profile (custom) ·
 * regions 41–43" (spec D-83).
 */
export const customNames = (
  custom: ReadonlyArray<Pick<PartModelFeature, 'tag' | 'regionIdxs' | 'machiningDirection'>>,
  features: ReadonlyArray<PartModelFeature>,
  tiltTypes: ReadonlyMap<string, string> = new Map(),
): Map<string, string> =>
  namedApart(
    custom.map((feature) => {
      const key = feature.tag.toLowerCase()
      const tiltType = tiltTypes.get(key)
      return {
        key,
        group: customRef(feature.tag)?.setupId ?? null,
        regions: feature.regionIdxs,
        name: tiltType
          ? featureTypeLabel(tiltType)
          : customName(feature.regionIdxs, feature.machiningDirection, features),
      }
    }),
  )

/**
 * The type each setup's own feature stated from a tilt direction (`isTilt`) was read as, by
 * lower-cased key (`customKey`): adopted in a 3+2 setup, it is named by it as it was read
 * (`customNames`), whatever a report read since says of its direction.
 */
export const tiltTypesOf = (
  setups: ReadonlyArray<DraftSetup>,
  isTilt: (direction: PlanDirection) => boolean,
): Map<string, string> =>
  new Map(
    setups.flatMap((setup) =>
      setup.features.flatMap((feature, index) =>
        !isTagFeature(feature) &&
        feature.custom.featureType &&
        feature.direction &&
        isTilt(feature.direction)
          ? [[customKey(setup.id, index).toLowerCase(), feature.custom.featureType] as const]
          : [],
      ),
    ),
  )

/**
 * Names by key, each as given, but where two in a group (a frame, a setup) would read the same:
 * those add their regions — "Profile (custom) · regions 41–43" (spec D-83).
 */
export const namedApart = (
  named: ReadonlyArray<{
    key: string
    group: string | null
    name: string
    regions: ReadonlyArray<number>
  }>,
): Map<string, string> => {
  const alike = (a: (typeof named)[number]) =>
    named.filter((b) => b.group === a.group && b.name === a.name).length > 1
  return new Map(
    named.map((each) => [
      each.key,
      alike(each) ? `${each.name} · ${regionsWords(each.regions)}` : each.name,
    ]),
  )
}

/** Whether a tag is one of a setup's own features, as `customView` keys them. */
export const isCustomKey = (tag: string): boolean => tag.startsWith('custom:')

/** Where a setup's own feature is: its setup, and its place among the setup's features. */
export interface CustomRef {
  setupId: string
  index: number
}

/** A setup's own feature's place, from its key; null for any other tag. */
export const customRef = (tag: string): CustomRef | null => {
  const match = /^custom:(.+):(\d+)$/.exec(tag)
  return match ? { setupId: match[1]!, index: Number(match[2]) } : null
}

/** The setups' own features among some tags, by their place. */
export const customRefs = (tags: ReadonlyArray<string>): Array<CustomRef> =>
  tags.map(customRef).filter((ref): ref is CustomRef => ref !== null)

/**
 * The draft's setups with each one's own features listed by key, in their places and from their
 * directions, as its assigned ones are, and the part's features with one for each: what
 * `planDetails` reads to show them.
 */
export const customView = <T extends { setups: Array<DraftSetup> }>(
  draft: T | null,
  features: ReadonlyArray<PartModelFeature>,
): { draft: T | null; features: ReadonlyArray<PartModelFeature> } => {
  if (!draft) {
    return { draft, features }
  }
  const custom = customFeaturesOf(draft.setups)
  if (custom.length === 0) {
    return { draft, features }
  }
  const shown = custom.map((each): PartModelFeature => ({
    tag: each.key,
    featureType: CUSTOM_TYPE as PartModelFeature['featureType'],
    machiningDirection: each.direction,
    axis: null,
    regionIdxs: each.regions,
  }))
  const listed = (setup: DraftSetup): DraftSetup => ({
    ...setup,
    features: setup.features.map((feature, index) =>
      isTagFeature(feature)
        ? feature
        : {
            tag: customKey(setup.id, index),
            ...(feature.direction ? { direction: feature.direction } : {}),
          },
    ),
  })
  return {
    draft: { ...draft, setups: draft.setups.map(listed) },
    features: [...features, ...shown],
  }
}
