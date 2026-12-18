import { describeLimit, formatMeasured, opSymbol, subjectLabel, type RuleOp } from '@toolpath/rules'
import { rulesUnits, vocabularyFor, type DfmTarget } from '../../common/dfm-rule-sets'
import type { Units } from '@toolpath/quoting/units'
import {
  byRule,
  capital,
  type DfmFlag,
  type DfmHit,
  type FoldedFlag,
  type FoldedHit,
  hitMetric,
  isOutsideCrib,
  outsideLibraryShort,
  UNMACHINED_METRIC,
  worse,
} from '../../common/dfm-flags'
import { describeTool } from '../tool-format'

/** One reason a row is flagged, said in a sentence, in its rule's colour. */
export interface DfmReason {
  /** Its rule's palette colour; rank-1 red for what nothing machines. */
  color: string
  /** Nothing machines it: said with an octagon, first. */
  unmachined?: boolean
  text: string
  /** The features it is about, by tag — what a click on the flag shows on the part. */
  tags?: Array<string>
}

const NOT_MACHINED = 'not machined · left out of time and price'
const OUTSIDE_LIBRARY = 'not in your tool libraries'

/** What several features, tools or passes are, by the rule's subject: `holes`, `milled features`. */
const subjectNoun = (target: DfmTarget, subject: string): string => {
  const any = target === 'tool' ? 'tools' : target === 'operation' ? 'operations' : 'features'
  if (subject === 'any') {
    return any
  }
  if (target === 'feature' && (subject === 'milled' || subject === 'drilled')) {
    return `${subject} features`
  }
  if (target === 'feature' && subject === 'contour') {
    return '3D surfaces'
  }
  const label = subjectLabel(subject, vocabularyFor(target)).toLowerCase()
  return target === 'operation' ? `${label} operations` : label
}

/** What a rule holds a figure to: `L/D ≥ 8`, `diameter ≤ 0.0625"`, or a built-in check's name. */
const ruleLimit = (hit: DfmHit, units: Units): string =>
  describeLimit(hit.rule, rulesUnits(units), vocabularyFor(hit.rule.target)) ||
  (hitMetric(hit)?.label ?? '')

/**
 * How far past its limit a rule's furthest hit goes: up to a high number, down to a low one. A rule
 * asking for one value has no range to state, so null.
 */
const reach = (op: RuleOp): string | null =>
  op === 'gte' || op === 'gt' ? 'up to' : op === 'lte' || op === 'lt' ? 'down to' : null

/**
 * How far its furthest hit takes a rule: `up to 24.6`, `down to 0.0313"`. Null for a rule with
 * nothing to measure, or one asking for one value.
 */
export const reachOf = (furthest: DfmHit, units: Units): string | null => {
  const metric = hitMetric(furthest)
  const range = reach(furthest.rule.op)
  return !metric || metric.quantity === 'flag' || !range
    ? null
    : `${range} ${formatMeasured(metric.quantity, furthest.value, rulesUnits(units))}`
}

/** The shop's own words for the rule a hit breaks, said in place of the rule's; empty for none. */
const noteOf = (hit: DfmHit): string => hit.rule.note?.trim() ?? ''

/**
 * Why a hit is a hit, short: the figure against the line it crossed. A rule with a note says its
 * note in place of that, the figure kept in brackets; a yes/no rule with a note says the note
 * alone. Starts lower case where it can, to follow a name.
 *
 * `L/D to top of part 10 ≥ 8 (drilling)`; with a note, `Needs the long drill (L/D to top of part
 * 10, drilling)`.
 */
const shortHit = (hit: DfmHit, units: Units): string => {
  const metric = hitMetric(hit)
  if (hit.metric === UNMACHINED_METRIC.key || !metric) {
    return NOT_MACHINED
  }
  const note = noteOf(hit)
  if (isOutsideCrib(hit) && !note) {
    const reasons = hit.reasons ?? []
    return reasons.length > 0
      ? `${OUTSIDE_LIBRARY} · ${outsideLibraryShort(reasons)}`
      : OUTSIDE_LIBRARY
  }
  if (metric.quantity === 'flag' || metric.quantity === 'presence') {
    return note || metric.label
  }
  // How a feature's L/D was read: against a drill's bore, or a milling cutter's clearance.
  const how =
    (hit.metric === 'ld' || hit.metric === 'featureLd') && hit.rule.target === 'feature'
      ? hit.drilling
        ? 'drilling'
        : 'milling'
      : null
  const shown = (value: number) => formatMeasured(metric.quantity, value, rulesUnits(units))
  const value = shown(hit.value)
  if (note) {
    return `${note} (${metric.label} ${value}${how ? `, ${how}` : ''})`
  }
  const reading = how ? ` (${how})` : ''
  if (hit.rule.op === 'between') {
    // A range has two ends: the figure, then the range it fell in.
    return `${metric.label} ${value} in ${shown(hit.rule.min)}–${shown(hit.rule.max)}${reading}`
  }
  return `${metric.label} ${value} ${opSymbol(hit.rule.op)} ${shown(hit.rule.value)}${reading}`
}

/** Why a hit is a hit, after what it is about: `Flat endmill · Ø3 mm · not in your tool libraries`. */
export const explainAbout = (about: string, hit: DfmHit, units: Units): string =>
  `${about} · ${shortHit(hit, units)}`

/** Why a hit is a hit, on its own: `L/D 10 ≥ 8 (drilling)`, `Not machined · …`. */
export const explainHit = (hit: DfmHit, units: Units): string => capital(shortHit(hit, units))

/** Every hit on a flag as a reason, optionally prefixed with what it is about. */
export const flagReasons = (flag: DfmFlag, units: Units, about?: string): Array<DfmReason> =>
  flag.hits.map((hit) => ({
    color: hit.rule.color,
    ...(hit.metric === UNMACHINED_METRIC.key ? { unmachined: true } : {}),
    text: about ? explainAbout(about, hit, units) : explainHit(hit, units),
  }))

/** Flags by what finds them: a feature's lower-cased tag, or a tool's name. */
export interface DfmIndex {
  byTag: ReadonlyMap<string, DfmFlag>
  byTool: ReadonlyMap<string, DfmFlag>
  /** An operation's flag, by the Engine's id for the action. */
  byOperation: ReadonlyMap<string, DfmFlag>
}

export const indexFlags = (flags: ReadonlyArray<DfmFlag> | null): DfmIndex => {
  const byTag = new Map<string, DfmFlag>()
  const byTool = new Map<string, DfmFlag>()
  const byOperation = new Map<string, DfmFlag>()
  for (const flag of flags ?? []) {
    if (flag.target === 'tool') {
      byTool.set(flag.label, flag)
    } else if (flag.target === 'operation') {
      if (flag.actionId) {
        byOperation.set(flag.actionId, flag)
      }
    } else if (flag.tag) {
      byTag.set(flag.tag.toLowerCase(), flag)
    }
  }
  return { byTag, byTool, byOperation }
}

type Line = {
  sourceKey: string
  type: string
  metadata?: Record<string, unknown>
}

/**
 * `Through hole`, `Tool FlatSynth d2.38`: a flag, named short enough to lead a sentence. A feature is
 * named by its kind alone: its tag is a kernel key that tells a person nothing, and picking it shows
 * which one it is.
 */
export const featureName = (flag: DfmFlag): string =>
  flag.target === 'tool' ? `Tool ${flag.label}` : flag.label

/** A flag's name, with a tool named as a machinist would: `Flat endmill · Ø0.0938"`. */
export const flagName = (flag: DfmFlag, units: Units): string =>
  flag.tool ? describeTool(flag.tool, units) : featureName(flag)

/** One rule broken by one feature or tool — what {@link summarizeHits} groups. */
export interface DfmEntry {
  hit: DfmHit
  /** The flag's key: one feature, tool or pass, however it is named. */
  key: string
  /** What broke it, as a sentence starts: `Hole …abc123`, `Tool FaceSynth d50`. */
  about: string
  /** A tool flag's tool: named by type and size rather than its key. */
  tool?: DfmFlag['tool']
  target: DfmTarget
  /** The features it concerns: the feature, or everything the tool cuts. */
  tags: Array<string>
}

/** Every hit on these flags, each with what it is about. */
export const flagEntries = (flags: ReadonlyArray<DfmFlag>): Array<DfmEntry> =>
  flags.flatMap((flag) =>
    flag.hits.map((hit) => ({
      hit,
      key: flag.key,
      about: featureName(flag),
      ...(flag.tool ? { tool: flag.tool } : {}),
      target: flag.target,
      tags: flag.tags,
    })),
  )

const nameOf = (entry: DfmEntry, units: Units): string =>
  entry.tool ? describeTool(entry.tool, units) : entry.about

/**
 * Why something is flagged, a line per rule rather than per feature: `12 holes · L/D ≥ 8 · up to
 * 24.6`. A rule only one feature breaks names it instead. Worst first — not machined, then by the
 * rule's colour, then in the rules' order.
 */
export const summarizeHits = (entries: ReadonlyArray<DfmEntry>, units: Units): Array<DfmReason> =>
  byRule(entries).map((group): DfmReason => {
    const first = group[0]!
    const { hit } = first
    const unmachined = hit.metric === UNMACHINED_METRIC.key
    const tags = [...new Set(group.flatMap((entry) => entry.tags))]
    const base = {
      color: hit.rule.color,
      ...(unmachined ? { unmachined: true } : {}),
      ...(tags.length > 0 ? { tags } : {}),
    }
    if (group.length === 1) {
      return { ...base, text: `${nameOf(first, units)} · ${shortHit(hit, units)}` }
    }
    const noun = subjectNoun(first.target, hit.rule.subject)
    if (unmachined) {
      return { ...base, text: `${group.length} ${noun} ${NOT_MACHINED}` }
    }
    if (isOutsideCrib(hit)) {
      return { ...base, text: `${group.length} ${noun} · ${noteOf(hit) || OUTSIDE_LIBRARY}` }
    }
    const furthest = group.reduce((a, b) => (b.hit.over > a.hit.over ? b : a)).hit
    const reached = reachOf(furthest, units)
    return {
      ...base,
      text: `${group.length} ${noun} · ${noteOf(hit) || ruleLimit(hit, units)}${reached ? ` · ${reached}` : ''}`,
    }
  })

/**
 * The rules one feature breaks, as its details and its row say them: its own, then those of the
 * tools and operations that cut it — a shop whose rules are about tools still sees them on the
 * feature. One line per rule, worst first: a rule one tool or operation breaks names it, several
 * are counted with how far the furthest goes (`2 tools · stickout ≥ 30 mm · up to 30.162 mm`).
 * What nothing machines is the feature's own line to say, so it is left out.
 */
export const featureReasons = (
  flags: ReadonlyArray<DfmFlag>,
  tag: string,
  units: Units,
): Array<DfmReason> => {
  const key = tag.toLowerCase()
  const own = flags.find((flag) => flag.target === 'feature' && flag.tag?.toLowerCase() === key)
  const ownHits = (own?.hits ?? []).filter((hit) => hit.metric !== UNMACHINED_METRIC.key)
  const cutters = flags.filter(
    (flag) => flag.target !== 'feature' && flag.tags.some((each) => each.toLowerCase() === key),
  )
  const reasons: Array<{ hit: DfmHit; reason: DfmReason }> = [
    ...ownHits.map((hit) => ({
      hit,
      reason: { color: hit.rule.color, text: explainHit(hit, units) },
    })),
    ...byRule(flagEntries(cutters)).map((group) => ({
      hit: group[0]!.hit,
      reason: summarizeHits(group, units)[0]!,
    })),
  ]
  return reasons
    .sort((a, b) => worse(a.hit, b.hit))
    .map(({ reason }) => ({ color: reason.color, text: reason.text }))
}

/** A flag under a rule it breaks: the flag, its hit of that rule, and of each other rule. */
export interface RuleRow {
  flag: FoldedFlag
  hit: DfmHit
  /** Its worst hit of each other rule it breaks; one a tool brought names that tool. */
  others: Array<FoldedHit>
}

/** Which rule a hit breaks, as {@link byRule} gathers them. */
const ruleKeyOf = ({ rule, metric }: DfmHit): string =>
  `${rule.setId}:${rule.id}|${metric}|${rule.target}`

/** A rule a part breaks, as a list heads it: the rule's key and every flag that breaks it. */
export interface RuleGroup {
  key: string
  /** Furthest past the rule first; each flag once, by its furthest hit of the rule. */
  rows: Array<RuleRow>
}

/**
 * Where a hit is listed: under its own flag, or — a tool's hit folded into a feature — under the
 * tool, so a rule about tools lists and counts tools, as the parts list's badge does.
 */
const listedAs = (flag: FoldedFlag, hit: FoldedHit): { flag: FoldedFlag; hit: DfmHit } => {
  const tool = hit.fromTool
  if (!tool) {
    return { flag, hit }
  }
  const own = tool.hits.find((each) => ruleKeyOf(each) === ruleKeyOf(hit)) ?? hit
  return { flag: tool, hit: own }
}

/**
 * Flags gathered under each rule they break, worst rule first (see {@link byRule}): a flag that
 * breaks two rules is under both. A rule about tools lists the tools, even where a tool's flag is
 * folded into the features it cuts; a tool cutting several flagged features is under it once.
 */
export const ruleGroups = (flags: ReadonlyArray<FoldedFlag>): Array<RuleGroup> => {
  // Each flag once under each rule, by its furthest hit of it — before the rules are ranked, so a
  // rule is ranked by the rows it shows: one tool cutting five features is one row, not five. Rules
  // keep the flags' order within a colour (D-4); how far past orders only a rule's own rows.
  const furthest = new Map<string, { flag: FoldedFlag; hit: DfmHit }>()
  for (const { flag, hit } of flags.flatMap((flag) =>
    flag.hits.map((hit) => listedAs(flag, hit)),
  )) {
    const key = `${ruleKeyOf(hit)}|${flag.key}`
    const seen = furthest.get(key)
    if (!seen || hit.over > seen.hit.over) {
      furthest.set(key, { flag, hit })
    }
  }
  return byRule([...furthest.values()]).map((group) => {
    const key = ruleKeyOf(group[0]!.hit)
    const rows = [...group]
      .sort((a, b) => b.hit.over - a.hit.over)
      .map(({ flag, hit }): RuleRow => {
        // A flag's hits are worst first, so the first of each other rule is its worst.
        const others = new Map<string, FoldedHit>()
        for (const each of flag.hits) {
          const rule = ruleKeyOf(each)
          if (rule !== key && !others.has(rule)) {
            others.set(rule, each)
          }
        }
        return { flag, hit, others: [...others.values()] }
      })
    return { key, rows }
  })
}

/**
 * What each estimate row is flagged for, by its source key: an operation for its tool, its own
 * figures and the features it machines; a setup for the features it leaves unmachined.
 */
export const lineEntries = (
  lines: ReadonlyArray<Line>,
  flags: ReadonlyArray<DfmFlag> | null,
): Map<string, Array<DfmEntry>> => {
  const { byTag, byTool, byOperation } = indexFlags(flags)
  const found = new Map<string, Array<DfmEntry>>()
  for (const line of lines) {
    const entries: Array<DfmEntry> = []
    if (line.type === 'action') {
      const tags = line.metadata?.featureTags
      const own = new Set(
        (Array.isArray(tags) ? tags : []).flatMap((tag) =>
          typeof tag === 'string' ? [tag.toLowerCase()] : [],
        ),
      )
      const tool = line.metadata?.toolName
      const toolFlag = typeof tool === 'string' ? byTool.get(tool) : undefined
      if (toolFlag) {
        // On an operation's row, the tool is about the features this operation cuts with it; a row
        // that names none of the tool's keeps all of them, as it is the tool that is flagged.
        entries.push(
          ...flagEntries([toolFlag]).map((entry) => {
            const here = entry.tags.filter((tag) => own.has(tag.toLowerCase()))
            return here.length > 0 ? { ...entry, tags: here } : entry
          }),
        )
      }
      const actionId = line.metadata?.actionId
      const operationFlag = typeof actionId === 'string' ? byOperation.get(actionId) : undefined
      if (operationFlag) {
        entries.push(...flagEntries([operationFlag]))
      }
      const seen = new Set<string>()
      for (const tag of Array.isArray(tags) ? tags : []) {
        const key = typeof tag === 'string' ? tag.toLowerCase() : ''
        const flag = byTag.get(key)
        if (flag && !seen.has(key)) {
          seen.add(key)
          // What the operation does not machine is its setup's to say, not the operation's.
          entries.push(
            ...flagEntries([flag]).filter((entry) => entry.hit.metric !== UNMACHINED_METRIC.key),
          )
        }
      }
    } else if (line.type === 'setup') {
      const tags = line.metadata?.unmachined
      for (const tag of Array.isArray(tags) ? tags : []) {
        const flag = typeof tag === 'string' ? byTag.get(tag.toLowerCase()) : undefined
        const hit = flag?.hits.find((each) => each.metric === UNMACHINED_METRIC.key)
        if (flag && hit) {
          entries.push({
            hit,
            key: flag.key,
            about: featureName(flag),
            target: 'feature',
            tags: flag.tags,
          })
        }
      }
    }
    if (entries.length > 0) {
      found.set(line.sourceKey, entries)
    }
  }
  return found
}

/** Why a row is flagged, summarized by rule. On its own row, a pass is "this operation". */
export const rowReasons = (entries: ReadonlyArray<DfmEntry>, units: Units): Array<DfmReason> =>
  summarizeHits(
    entries.map((entry) =>
      entry.target === 'operation' ? { ...entry, about: 'This operation' } : entry,
    ),
    units,
  )

/**
 * Why a collapsed row is flagged: its own entries and every row's under it, each feature's, tool's
 * or pass's hit once, summarized together — so a flag is never folded out of sight.
 */
export const reasonsUnder = (
  sourceKey: string,
  childrenOf: (sourceKey: string) => ReadonlyArray<{ sourceKey: string }>,
  entries: ReadonlyMap<string, ReadonlyArray<DfmEntry>>,
  units: Units,
): Array<DfmReason> => {
  const found = new Map<string, DfmEntry>()
  const walk = (key: string) => {
    for (const entry of entries.get(key) ?? []) {
      const { rule } = entry.hit
      found.set(`${entry.key}|${rule.setId}:${rule.id}|${entry.hit.metric}`, entry)
    }
    for (const child of childrenOf(key)) {
      walk(child.sourceKey)
    }
  }
  walk(sourceKey)
  return summarizeHits([...found.values()], units)
}
