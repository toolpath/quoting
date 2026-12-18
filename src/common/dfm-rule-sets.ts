import { MILLING_RULES } from '@toolpath/dfm/model'
import {
  OPERATION_RULES,
  TOOL_RULES,
  defineMetric,
  makeRule as packageRule,
  newRuleId,
  readColor,
  readRule,
  type Rule,
  type RuleComparison,
  type RuleOp,
  type RuleVocabulary,
  type Units as RuleUnits,
} from '@toolpath/rules'
import type { Units } from '@toolpath/quoting/units'
import { isObject } from './is-record'

/*
  Quoting's DFM rule sets: `@toolpath/rules`' rule with the fields this app keeps (on/off,
  materials and the time adjustment), the measures it offers, the sets a shop starts with, and the
  server's validation. Wording, comparisons and colours are the package's.
*/

export type DfmTarget = 'feature' | 'tool' | 'operation'

/** A rule as quoting keeps it. */
export type DfmRule = Rule & {
  enabled: boolean
  /** The workspace's materials this rule is for. Empty is every material. */
  materialIds: Array<string>
  /** What breaking it does to the estimate. */
  time?: DfmTimeRule | null
}

/** A rule as a part is checked against it: known by its set and itself. */
export type DfmRuleRef = DfmRule & { setId: string }

/** Seconds added (negative takes time off), or a factor the time is multiplied by. */
export type DfmTimeRule = { kind: 'add'; seconds: number } | { kind: 'multiply'; factor: number }

export interface DfmRuleSetFields {
  name: string
  rules: Array<DfmRule>
}

/** The app's units as `@toolpath/rules` names them. */
export const rulesUnits = (units: Units): RuleUnits => (units === 'in' ? 'inch' : 'mm')

/**
 * The feature measures the checker (`dfm-flags.ts`) reads: those of the part's sheets and report,
 * and the plan's cutting time. The rest of the package's need the raw datasheets, which are not kept.
 */
const FEATURE_MEASURES: ReadonlyArray<string> = [
  'ld',
  'featureLd',
  'depthBelowTop',
  'featureDepth',
  'diameter',
  'cornerRadius',
  'maxTool',
  'floorFillet',
  'threadPitch',
  'sharpCorner',
  'cutTime',
]
const FEATURE_KINDS: ReadonlyArray<string> = [
  'any',
  'milled',
  'drilled',
  'hole',
  'threadedHole',
  'thread',
  'pocket',
  'slot',
  'undercut',
  'contour',
  'wall',
  'face',
  'fillet',
  'chamfer',
]

/** Quoting's feature rules: the package's milling measures it checks, and the plan's cutting time. */
export const QUOTING_FEATURES: RuleVocabulary = (() => {
  const metrics = [
    ...MILLING_RULES.metrics,
    defineMetric({
      key: 'cutTime',
      label: 'cutting time',
      group: 'From the plan',
      quantity: 'minutes',
      op: 'gte',
      start: 300,
      hint: 'Its share of cutting time, split evenly among the features an operation names',
    }),
  ]
  const quickMetrics = [...MILLING_RULES.quickMetrics, 'cutTime']
  return {
    ...MILLING_RULES,
    metrics: metrics.filter((metric) => FEATURE_MEASURES.includes(metric.key)),
    subjects: MILLING_RULES.subjects.filter((subject) => FEATURE_KINDS.includes(subject.value)),
    quickMetrics: quickMetrics.filter((key) => FEATURE_MEASURES.includes(key)),
    quickSubjects: MILLING_RULES.quickSubjects.filter((value) => FEATURE_KINDS.includes(value)),
    ...(MILLING_RULES.prompt
      ? {
          prompt: {
            ...MILLING_RULES.prompt,
            example: MILLING_RULES.prompt.example.filter(
              (rule) =>
                FEATURE_MEASURES.includes(rule.metric) && FEATURE_KINDS.includes(rule.subject),
            ),
          },
        }
      : {}),
  }
})()

/** The vocabulary each kind of rule is written in: every tool and operation measure the plan gives. */
export const vocabularyFor = (target: string): RuleVocabulary =>
  target === 'tool' ? TOOL_RULES : target === 'operation' ? OPERATION_RULES : QUOTING_FEATURES

/** A rule's fields with its comparison as loose as a spread of overrides leaves it. */
type LooseRule = Omit<DfmRule, keyof RuleComparison> & {
  op: RuleOp
  value?: number
  min?: number
  max?: number
  minInclusive?: boolean
  maxInclusive?: boolean
}

/** Whether a rule's comparison is whole: a range with both its ends, any other with its value. */
const isWholeRule = (rule: LooseRule): rule is DfmRule =>
  rule.op === 'between'
    ? rule.min !== undefined && rule.max !== undefined
    : rule.value !== undefined

/** A new rule, with quoting's own fields at their starting values. */
export const makeRule = (
  target: DfmTarget,
  subject: string,
  metricKey: string,
  units: Units,
  overrides: Partial<DfmRule> = {},
): DfmRule => {
  const color = readColor(overrides.color) ?? 'yellow'
  const base = packageRule(vocabularyFor(target), subject, metricKey, rulesUnits(units), {
    ...(overrides.id ? { id: overrides.id } : {}),
    color,
    ...(overrides.note ? { note: overrides.note } : {}),
  })
  const rule = { ...base, enabled: true, materialIds: [], ...overrides, color }
  if (!isWholeRule(rule)) {
    throw new Error('A new rule’s overrides must give its whole comparison')
  }
  return rule
}

/** The one-click rules a set is most often built from. */
export interface DfmPreset {
  label: string
  target: DfmTarget
  subject: string
  metric: string
  value: { mm: number; in: number }
  color?: string
}

const both = (value: number) => ({ mm: value, in: value })

export const DFM_PRESETS: ReadonlyArray<DfmPreset> = [
  { label: 'Deep holes', target: 'feature', subject: 'hole', metric: 'ld', value: both(8) },
  {
    label: 'Deep pockets',
    target: 'feature',
    subject: 'pocket',
    metric: 'depthBelowTop',
    value: { mm: 50, in: 50.8 },
  },
  {
    label: 'Tight corners',
    target: 'feature',
    subject: 'any',
    metric: 'cornerRadius',
    value: { mm: 1, in: 0.79375 },
  },
  {
    label: 'Small holes',
    target: 'feature',
    subject: 'hole',
    metric: 'diameter',
    value: { mm: 1.5, in: 1.5875 },
  },
  {
    label: 'Fine threads',
    target: 'feature',
    subject: 'thread',
    metric: 'threadPitch',
    value: { mm: 0.5, in: 0.4536 },
  },
  {
    label: 'Sharp corners',
    target: 'feature',
    subject: 'any',
    metric: 'sharpCorner',
    value: both(0),
    color: 'red',
  },
  {
    label: 'Slow features',
    target: 'feature',
    subject: 'any',
    metric: 'cutTime',
    value: both(600),
  },
  {
    label: 'Small tools',
    target: 'tool',
    subject: 'any',
    metric: 'diameter',
    value: { mm: 3, in: 3.175 },
  },
  { label: 'Long reach', target: 'tool', subject: 'any', metric: 'ld', value: both(6) },
  {
    label: 'Long passes',
    target: 'operation',
    subject: 'any',
    metric: 'cutTime',
    value: both(600),
  },
]

export const presetRule = (preset: DfmPreset, units: Units): DfmRule =>
  makeRule(preset.target, preset.subject, preset.metric, units, {
    value: preset.value[units],
    ...(preset.color ? { color: preset.color } : {}),
  })

/**
 * A tool the plan made past the crib, because none of its libraries' tools fit: an ordinary rule,
 * red in the standard set, which a shop can recolour or turn off. The `DfmRuleColors` migration
 * added it to each org's oldest set.
 */
export const OUTSIDE_CRIB_RULE: DfmRule = {
  id: 'outside-crib',
  target: 'tool',
  subject: 'any',
  metric: 'outsideCrib',
  op: 'gte',
  value: 0,
  color: 'red',
  enabled: true,
  materialIds: [],
}

/** What a shop starts with, kept small. */
export const STANDARD_RULES: ReadonlyArray<DfmRule> = [
  {
    id: 'std-1',
    target: 'feature',
    subject: 'milled',
    metric: 'ld',
    op: 'gte',
    value: 8,
    color: 'yellow',
    enabled: true,
    materialIds: [],
  },
  {
    id: 'std-2',
    target: 'feature',
    subject: 'hole',
    metric: 'ld',
    op: 'gte',
    value: 12,
    color: 'yellow',
    enabled: true,
    materialIds: [],
  },
  {
    id: 'std-3',
    target: 'feature',
    subject: 'any',
    metric: 'sharpCorner',
    op: 'gte',
    value: 0,
    color: 'red',
    enabled: true,
    materialIds: [],
  },
  OUTSIDE_CRIB_RULE,
]

export const STANDARD_RULE_SET: DfmRuleSetFields = {
  name: 'Standard checks',
  rules: [...STANDARD_RULES],
}

/* ---------- Validation ---------- */

const MAX_RULES = 200
const MAX_MATERIALS = 100
const MAX_TIME_SECONDS = 24 * 60 * 60
const MAX_FACTOR = 20

const parseTime = (raw: unknown): DfmTimeRule | null | string => {
  if (raw === null || raw === undefined) {
    return null
  }
  // A value that is no object has no kind: it is neither added nor multiplied.
  const time = isObject(raw) ? raw : {}
  if (time.kind === 'add') {
    const seconds = typeof time.seconds === 'number' ? time.seconds : Number.NaN
    return Number.isFinite(seconds) && Math.abs(seconds) <= MAX_TIME_SECONDS
      ? { kind: 'add', seconds }
      : 'needs a time adjustment of at most a day either way'
  }
  if (time.kind === 'multiply') {
    const factor = typeof time.factor === 'number' ? time.factor : Number.NaN
    return Number.isFinite(factor) && factor > 0 && factor <= MAX_FACTOR
      ? { kind: 'multiply', factor }
      : `needs a time factor above 0, up to ${MAX_FACTOR}`
  }
  return 'has a time adjustment that is neither added nor multiplied'
}

/**
 * A set's rules as sent, checked against the package's vocabularies, and quoting's own fields
 * with them. Returns the sentence saying what is wrong instead.
 */
export const parseDfmRules = (raw: unknown): Array<DfmRule> | string => {
  if (!Array.isArray(raw)) {
    return 'Rules must be a list.'
  }
  if (raw.length > MAX_RULES) {
    return `A set holds at most ${MAX_RULES} rules.`
  }
  const rules: Array<DfmRule> = []
  const ids = new Set<string>()
  for (const [index, entry] of raw.entries()) {
    if (!isObject(entry)) {
      return `Rule ${index + 1} is not a rule.`
    }
    const stored = entry
    if (
      stored.target !== undefined &&
      stored.target !== 'feature' &&
      stored.target !== 'tool' &&
      stored.target !== 'operation'
    ) {
      return `Rule ${index + 1} must flag features, tools or operations.`
    }
    const target: DfmTarget =
      stored.target === 'tool' || stored.target === 'operation' ? stored.target : 'feature'
    // Quoting's own defaults, as its API has always taken them: a rule that names no comparison
    // flags at or above its value, and one with neither a colour nor an old severity is the lowest
    // but one. A severity alone is the package's to read (a tab open since saves the old shape).
    const withDefaults = {
      ...stored,
      ...(stored.op === undefined ? { op: 'gte' } : {}),
      ...(stored.color === undefined && stored.severity === undefined ? { color: 'yellow' } : {}),
    }
    const read = readRule(withDefaults, vocabularyFor(target), index)
    if ('problem' in read) {
      return read.problem.message
    }
    const time = parseTime(stored.time)
    if (typeof time === 'string') {
      return `Rule ${index + 1} ${time}.`
    }
    const id = ids.has(read.rule.id) ? newRuleId() : read.rule.id
    ids.add(id)
    rules.push({
      ...read.rule,
      id,
      target,
      enabled: stored.enabled !== false,
      materialIds: Array.isArray(stored.materialIds)
        ? [
            ...new Set(
              stored.materialIds.filter((each): each is string => typeof each === 'string'),
            ),
          ].slice(0, MAX_MATERIALS)
        : [],
      ...(time ? { time } : {}),
    })
  }
  return rules
}

/* ---------- Which rules apply ---------- */

const suits = (rule: Pick<DfmRule, 'materialIds'>, materialId: string | null): boolean =>
  rule.materialIds.length === 0 || (materialId !== null && rule.materialIds.includes(materialId))

/** Every enabled rule of these sets that suits the material, each known by its set. In order. */
export const rulesFor = (
  sets: ReadonlyArray<Pick<DfmRuleSetFields, 'rules'> & { id: string }>,
  materialId: string | null,
): Array<DfmRuleRef> =>
  sets.flatMap((set) =>
    set.rules
      .filter((rule) => rule.enabled && suits(rule, materialId))
      .map((rule) => ({ ...rule, setId: set.id })),
  )

/** The sets a part chose that still exist, else every set. */
export const partSets = <Set extends { id: string }>(
  sets: ReadonlyArray<Set>,
  chosenIds: ReadonlyArray<string>,
): Array<Set> => {
  const chosen = sets.filter((set) => chosenIds.includes(set.id))
  return chosen.length > 0 ? chosen : [...sets]
}

export const partRules = (
  sets: ReadonlyArray<Pick<DfmRuleSetFields, 'rules'> & { id: string }>,
  part: { materialId: string | null; dfmRuleSetIds: ReadonlyArray<string> },
): Array<DfmRuleRef> => rulesFor(partSets(sets, part.dfmRuleSetIds), part.materialId)

/** Whether two choices of sets are the same, whatever their order. */
export const sameRuleSetIds = (a: ReadonlyArray<string>, b: ReadonlyArray<string>): boolean => {
  const left = new Set(a)
  const right = new Set(b)
  return left.size === right.size && [...left].every((id) => right.has(id))
}
