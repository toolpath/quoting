import {
  type CoverageFeature,
  isFallback,
  type PlanDirection,
  regionsKey,
  sameDirection,
  tagKey,
} from '@toolpath/plan'

/*
  What a click on the part means, on this app's Plan page: which features a click reads — the open
  folder (its direction alone), Ignore (the most specific feature, profiles last) and everywhere
  else (every direction, largest first).
*/

/** Where a click is read from: an open folder's way, Ignore, or the whole part. */
export type ReadingScope =
  /**
   * The folder's direction alone — a 3+2 setup's, each it `reaches` — largest first, the viewer's
   * rank breaking ties.
   */
  | {
      kind: 'folder'
      id: string
      direction: PlanDirection
      reaches?: (direction: PlanDirection) => boolean
    }
  /** The most specific feature first; profiles offered but never the default. */
  | { kind: 'ignore' }
  /** Every direction, largest first, the viewer's rank breaking ties. */
  | { kind: 'all' }

/** What a click gives: the faces it is on, the viewer's ranking of their owners, and a feature meant. */
export interface ReadingAt {
  regions: ReadonlyArray<number>
  /** The viewer's ranking of the owners, best first — breaking ties in size. */
  ranked?: ReadonlyArray<string>
  /** A feature to take as the default where it is among the readings: a list row's own, say. */
  prefer?: string | null
}

/** What the readings need of the part and the plan. */
export interface ReadingContext {
  /** The part's features, in report order. */
  features: ReadonlyArray<CoverageFeature>
  /** A feature by tag in any case: the way it is cut. */
  featureOf: (tag: string) => { direction: PlanDirection } | null
  /** The group a feature is assigned in, or null: a reading already assigned is the default. */
  assignedIn?: (tag: string) => string | null
}

/** The features a click reads, in the scope's order, and the one it means by default. */
interface Readings {
  tags: Array<string>
  default: string | null
}

const regionsOf = (feature: CoverageFeature): ReadonlyArray<number> => feature.regionIdxs ?? []

/**
 * The features a click on `at.regions` reads in `scope`, and which it means by default: `prefer`
 * where it is among them, else one already assigned — in the folder for `folder`, anywhere for
 * `all` — else the first; for `ignore`, the first that is not a profile, else null.
 */
export const readingsFor = (
  at: ReadingAt,
  scope: ReadingScope,
  context: ReadingContext,
): Readings => {
  const wanted = new Set(at.regions)
  const owners = context.features.filter((feature) =>
    regionsOf(feature).some((region) => wanted.has(region)),
  )
  const read =
    scope.kind === 'ignore' ? ignoreOrder(owners) : sizeOrder(owners, scope, at.ranked, context)
  const tags = read.map((feature) => feature.tag)
  return { tags, default: defaultOf(read, at.prefer ?? null, scope, context) }
}

/** The viewer's rank of a tag: its place in `ranked`, or past the end for one not ranked. */
const rankOf = (ranked: ReadonlyArray<string> | undefined, tag: string): number => {
  const at = ranked?.indexOf(tag) ?? -1
  return at < 0 ? (ranked?.length ?? 0) : at
}

/**
 * Largest first, the viewer's best-ranked among equals: from the folder's direction alone, or from
 * every direction. Each tag once.
 */
const sizeOrder = (
  owners: ReadonlyArray<CoverageFeature>,
  scope: Extract<ReadingScope, { kind: 'folder' | 'all' }>,
  ranked: ReadingAt['ranked'],
  context: ReadingContext,
): Array<CoverageFeature> => {
  const seen = new Set<string>()
  return owners
    .filter((feature) => {
      const key = tagKey(feature.tag)
      if (seen.has(key)) {
        return false
      }
      seen.add(key)
      if (scope.kind === 'all') {
        return true
      }
      const direction = context.featureOf(feature.tag)?.direction
      return (
        direction !== undefined &&
        (sameDirection(direction, scope.direction) || scope.reaches?.(direction) === true)
      )
    })
    .sort((a, b) => {
      const bySize = regionsOf(b).length - regionsOf(a).length
      return bySize !== 0 ? bySize : rankOf(ranked, a.tag) - rankOf(ranked, b.tag)
    })
}

/**
 * The most specific first — fewest regions, then by tag — and profiles (`isFallback`) last. From
 * every direction alike: the kernel reads a feature once per direction it is cut from, so owners
 * of exactly the same regions are one.
 */
const ignoreOrder = (owners: ReadonlyArray<CoverageFeature>): Array<CoverageFeature> => {
  const sorted = [...owners].sort((a, b) => {
    const byFallback = Number(isFallback(a.featureType)) - Number(isFallback(b.featureType))
    if (byFallback !== 0) {
      return byFallback
    }
    const bySize = regionsOf(a).length - regionsOf(b).length
    return bySize !== 0 ? bySize : a.tag.localeCompare(b.tag)
  })
  const seen = new Set<string>()
  return sorted.filter((feature) => {
    const key = regionsKey(regionsOf(feature))
    return seen.has(key) ? false : (seen.add(key), true)
  })
}

const defaultOf = (
  read: ReadonlyArray<CoverageFeature>,
  prefer: string | null,
  scope: ReadingScope,
  context: ReadingContext,
): string | null => {
  const preferred = prefer ? read.find((feature) => tagKey(feature.tag) === tagKey(prefer)) : null
  if (preferred) {
    return preferred.tag
  }
  if (scope.kind === 'ignore') {
    return read.find((feature) => !isFallback(feature.featureType))?.tag ?? null
  }
  const assigned = read.find((feature) => {
    const home = context.assignedIn?.(feature.tag) ?? null
    return scope.kind === 'folder' ? home === scope.id : home !== null
  })
  return assigned?.tag ?? read[0]?.tag ?? null
}
