import type { ConstraintsCoverage, ResultsCoverage } from '@toolpath/plan/parts'
import type { CoverageFeature, CoverageKind } from '@toolpath/plan'
import type { FeatureHome } from './dfm-plan'
import type { FeatureWhere } from './feature-section'
import { isObject } from '../common/is-record'

/**
 * What `classifyFaces` weighs a face by, in the view the page is in: the constraints' — the tags
 * pinned — or the results' — the tags Toolpath's plan cuts, and the regions its stock body leaves
 * at shape — and the faces ignored in either.
 */
export type Weighed =
  | Pick<ConstraintsCoverage, 'assigned' | 'machined' | 'done' | 'materialFree'>
  | Pick<ResultsCoverage, 'machined' | 'done' | 'materialFree'>

/**
 * One feature's kind: weighed as `classifyFaces` weighs a face — in the constraints view pinned,
 * else ignored once every face of it is, else open, left to Toolpath; in the results view at shape
 * in stock once every face of it is, else machined, else ignored the same way, else not machined.
 */
export const kindOf = (feature: CoverageFeature, weighed: Weighed): CoverageKind => {
  const regions = feature.regionIdxs ?? []
  const every = (set: ReadonlyArray<number> | undefined) => {
    const within = new Set(set ?? [])
    return regions.length > 0 && regions.every((region) => within.has(region))
  }
  const key = feature.tag.toLowerCase()
  const results = weighed.machined !== undefined
  if (results && every(weighed.materialFree)) {
    return 'atShape'
  }
  if (results ? weighed.machined.has(key) : weighed.assigned.has(key)) {
    return results ? 'machined' : 'assigned'
  }
  return every(weighed.done) ? 'done' : results ? 'notMachined' : 'open'
}

/** In a folder: pinned there by the person. */
export const placed = (kind: CoverageKind): boolean => kind === 'assigned'

/** Named by where it is: a pin's folder, or the setup Toolpath machines it in. */
const housed = (kind: CoverageKind): boolean => placed(kind) || kind === 'machined'

/**
 * Where a feature is, as the view weighs it: its kind, and the folder or setup it is in.
 */
export const whereIs = (
  feature: CoverageFeature,
  {
    weighed,
    homeOf,
  }: {
    weighed: Weighed
    /** The folder a placed feature is in, or the setup a machined one is in, by tag, with the tag as the plan spells it. */
    homeOf: (tag: string) => FeatureHome | null
  },
): FeatureWhere => {
  const kind = kindOf(feature, weighed)
  return {
    kind,
    home: housed(kind) ? homeOf(feature.tag) : null,
  }
}

/** A feature's entry in the part's report as the API sent it, by tag: half of its raw record. */
export const reportEntryOf = (report: unknown, tag: string): unknown => {
  const features = isObject(report) ? report.features : undefined
  const wanted = tag.toLowerCase()
  const entries: ReadonlyArray<unknown> = Array.isArray(features) ? features : []
  return (
    entries.find(
      (each) =>
        isObject(each) &&
        typeof each.featureTag === 'string' &&
        each.featureTag.toLowerCase() === wanted,
    ) ?? null
  )
}
