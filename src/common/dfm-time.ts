import type { PartEstimateResponse } from '../estimate/adapter'
import {
  dfmFlags,
  setupsOf,
  UNMACHINED_METRIC,
  type DfmFlag,
  type FeatureGeometry,
} from './dfm-flags'
import type { DfmRuleRef, DfmTimeRule } from './dfm-rule-sets'
import { isObject } from './is-record'

/** What a pass's DFM rules do to its cutting time: `time × factor + addSeconds`. */
export interface DfmTimeAdjustment {
  addSeconds: number
  factor: number
  rules: Array<DfmRuleRef>
}

/** `+2 min`, `−30 s`, `×1.25`: a rule's time adjustment as a chip says it. */
export const describeTime = (time: DfmTimeRule): string => {
  if (time.kind === 'multiply') {
    return `×${Number(time.factor.toFixed(3))}`
  }
  const sign = time.seconds < 0 ? '−' : '+'
  const seconds = Math.abs(time.seconds)
  return seconds % 60 === 0 || seconds >= 600
    ? `${sign}${Number((seconds / 60).toFixed(2))} min`
    : `${sign}${Number(seconds.toFixed(1))} s`
}

/**
 * What the shop's DFM rules do to each pass's cutting time, by `actionId`: every timed rule that
 * the pass breaks, its tool breaks, or a feature it machines breaks — once per pass, however many of
 * its features break it. Minutes add and factors multiply: two rules at ×1.2 make ×1.44. A pass no
 * such rule touches is left out.
 *
 * Read from Toolpath's own times, so an adjustment never feeds the cutting-time rule that caused it.
 * A feature nothing machines adjusts nothing: there is no pass to add its time to. Nor does a set of
 * rules that leaves the time as it was — a ×1, a +0 s, or a minute added and taken off again: an
 * entry that changes nothing is no entry, so it can never read as a price that moved.
 */
export const dfmTimeAdjustments = (
  times: PartEstimateResponse,
  geometry: FeatureGeometry | null,
  rules: ReadonlyArray<DfmRuleRef>,
): Record<string, DfmTimeAdjustment> => {
  const timed = rules.filter((rule) => rule.time)
  if (timed.length === 0) {
    return {}
  }
  const byKey = new Map<string, DfmFlag>()
  for (const flag of dfmFlags(times, geometry, timed, { everyRule: true })) {
    byKey.set(flag.target === 'feature' ? flag.key.toLowerCase() : flag.key, flag)
  }
  const rulesOf = (key: string): Array<DfmRuleRef> =>
    (byKey.get(key)?.hits ?? [])
      .filter(
        (hit) =>
          hit.metric !== UNMACHINED_METRIC.key &&
          hit.rule.time !== undefined &&
          hit.rule.time !== null,
      )
      .map((hit) => hit.rule)

  const adjustments: Record<string, DfmTimeAdjustment> = {}
  for (const action of setupsOf(times).flatMap((setup) => setup.actions)) {
    // Each rule once, known by its set and itself.
    const applied = new Map<string, DfmRuleRef>()
    for (const rule of [
      ...rulesOf(`tool:${action.toolName}`),
      ...rulesOf(`op:${action.actionId}`),
      ...(action.featureTags ?? []).flatMap((tag) => rulesOf(tag.toLowerCase())),
    ]) {
      applied.set(`${rule.setId}:${rule.id}`, rule)
    }
    if (applied.size === 0) {
      continue
    }
    const all = [...applied.values()]
    const adjustment = {
      addSeconds: all.reduce(
        (sum, rule) => sum + (rule.time?.kind === 'add' ? rule.time.seconds : 0),
        0,
      ),
      factor: all.reduce(
        (product, rule) => product * (rule.time?.kind === 'multiply' ? rule.time.factor : 1),
        1,
      ),
      rules: all,
    }
    if (hasEffect(adjustment)) {
      adjustments[action.actionId] = adjustment
    }
  }
  return adjustments
}

/** Whether an adjustment changes a pass's time at all: a factor other than one, or time added. */
export const hasEffect = ({
  addSeconds,
  factor,
}: Pick<DfmTimeAdjustment, 'addSeconds' | 'factor'>) => factor !== 1 || addSeconds !== 0

/** A line's stored adjustment that reads as one: its time added, its factor and its rules. */
const isTimeAdjustment = (value: unknown): value is DfmTimeAdjustment =>
  isObject(value) &&
  typeof value.addSeconds === 'number' &&
  typeof value.factor === 'number' &&
  Array.isArray(value.rules)

/** What the shop's DFM rules did to an estimate line's time, or null for nothing. */
export const adjustmentOf = (
  metadata: Record<string, unknown> | undefined,
): DfmTimeAdjustment | null => {
  const adjustment = metadata?.dfmAdjustment
  // Times kept before no-op entries were dropped may still hold one.
  return isTimeAdjustment(adjustment) && hasEffect(adjustment) ? adjustment : null
}

/** `×1.2 +2m`: an adjustment as its chip says it. */
export const adjustmentLabel = ({ addSeconds, factor }: DfmTimeAdjustment): string =>
  [
    factor !== 1 ? `×${Number(factor.toFixed(2))}` : null,
    addSeconds !== 0
      ? `${addSeconds < 0 ? '−' : '+'}${Number((Math.abs(addSeconds) / 60).toFixed(1))}m`
      : null,
  ]
    .filter(Boolean)
    .join(' ')
