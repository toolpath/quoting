import type { ResolvedLine } from './types'

/** An action row of the estimate table that cuts a feature: the row, and what the card calls it. */
export interface FeatureAction {
  sourceKey: string
  /** The row's name under its setup's: `Setup 1 · Finish pocket`. */
  name: string
}

type Line = Pick<ResolvedLine, 'type' | 'sourceKey' | 'name' | 'parentSourceKey' | 'metadata'>

/**
 * Lower-cased feature tag → the action rows that cut it, in the plan's machining order — setups in
 * order, then the actions within each (`machiningOrder`), with any row the plan's order does not
 * reach after them, as the table lists it. The one rule the estimate page's hover card and its
 * click on the part both read.
 */
export const featureActions = (
  lines: ReadonlyArray<Line>,
  order: ReadonlyArray<{ sourceKey: string }>,
): Map<string, Array<FeatureAction>> => {
  const byKey = new Map(lines.map((line) => [line.sourceKey, line]))
  const ordered = order.flatMap(({ sourceKey }) => {
    const line = byKey.get(sourceKey)
    return line ? [line] : []
  })
  const reached = new Set(ordered.map((line) => line.sourceKey))
  const rows = [...ordered, ...lines.filter((line) => !reached.has(line.sourceKey))]
  const actions = new Map<string, Array<FeatureAction>>()
  for (const line of rows) {
    const tags = line.metadata?.featureTags
    if (line.type !== 'action' || !Array.isArray(tags)) {
      continue
    }
    const parent = line.parentSourceKey ? byKey.get(line.parentSourceKey) : undefined
    const name = parent ? `${parent.name} · ${line.name}` : line.name
    for (const tag of new Set(tags)) {
      if (typeof tag === 'string') {
        const key = tag.toLowerCase()
        actions.set(key, [...(actions.get(key) ?? []), { sourceKey: line.sourceKey, name }])
      }
    }
  }
  return actions
}

/** The feature a click on the part reads, and the action it showed. */
export interface ActionClick {
  tag: string
  sourceKey: string
}

/**
 * The action a click on a feature shows: its first, or — clicked again, on the same feature — the
 * one after the action the last click showed, round to the first after the last. A click on
 * another feature starts at its first. Null where no action cuts the feature.
 */
export const nextAction = (
  actions: ReadonlyArray<FeatureAction>,
  tag: string,
  last: ActionClick | null,
): ActionClick | null => {
  const [first] = actions
  if (!first) {
    return null
  }
  const at =
    last && last.tag.toLowerCase() === tag.toLowerCase()
      ? actions.findIndex((action) => action.sourceKey === last.sourceKey)
      : -1
  return { tag, sourceKey: (at < 0 ? first : actions[(at + 1) % actions.length]!).sourceKey }
}

/**
 * The feature a click on the part means here: of the features under it, most likely first, the
 * first an action cuts. Null where none is.
 */
export const clickedFeature = (
  ranked: ReadonlyArray<string>,
  actions: ReadonlyMap<string, ReadonlyArray<FeatureAction>>,
): string | null => ranked.find((tag) => (actions.get(tag.toLowerCase())?.length ?? 0) > 0) ?? null
