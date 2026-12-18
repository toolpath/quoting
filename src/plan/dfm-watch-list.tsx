import { CaretDownIcon, CaretRightIcon } from '@phosphor-icons/react'
import { colorValue, formatMeasured } from '@toolpath/rules'
import { cn, EmptyState, Tooltip } from '@toolpath/ui'
import { useState, type FC, type ReactNode } from 'react'
import type { EstimateStatePayload, PartDfmView } from '../api'
import type { Units } from '@toolpath/quoting/units'
import {
  type DfmHit,
  type FoldedFlag,
  type FoldedHit,
  hitMetric,
  ruleName,
  withToolsOnFeatures,
} from '../common/dfm-flags'
import { rulesUnits } from '../common/dfm-rule-sets'
import { onListKeyDown, SELECTING_ROW } from '../common/list-nav'
import { useUnits } from '../common/units-context'
import {
  explainAbout,
  explainHit,
  flagName,
  reachOf,
  ruleGroups,
  type RuleGroup,
  type RuleRow,
} from '../estimate/dfm/dfm-explain'
import { DfmStatus } from '../estimate/dfm/dfm-status'
import { FoldSection } from './fold-section'
import { RuleMark } from '../common/rule-mark'

/** A hit's colour, as CSS: its rule's, rank-1 red for what nothing machines. */
const hitColor = (hit: DfmHit): string => colorValue(hit.rule.color)

/** A badge's ground: its hit's colour at 15%, mixed opaque so nothing behind it shows through. */
const badgeGround = (color: string): string =>
  `color-mix(in srgb, ${color} 15%, var(--dfm-badge-ground))`

/** A rule's hit in a few characters — `L/D 10` — said in full on hover. */
const hitLabel = (hit: DfmHit, units: Units): string => {
  const metric = hitMetric(hit)
  return !metric || metric.quantity === 'flag'
    ? (metric?.label ?? hit.metric)
    : `${metric.label} ${formatMeasured(metric.quantity, hit.value, rulesUnits(units))}`
}

/** A chip's hover: the whole reason, naming the tool a folded hit came from. */
const hitTip = (hit: FoldedHit, units: Units): string =>
  hit.fromTool ? explainAbout(flagName(hit.fromTool, units), hit, units) : explainHit(hit, units)

/**
 * The part's DFM flags on its Plan page (16b): a heading per rule broken, worst first and in its
 * colour, over a row per feature, tool or pass that breaks it. What nothing machines heads the list,
 * as the worst there is; a tool made outside the crib is one more rule's. Picking one — anywhere on
 * its card — selects its feature, as any place off the
 * part does: it lights on the model, points the way it is cut, and its setup opens. The flags are
 * the ones found when the part was last priced; an edited plan is checked again once it is confirmed.
 * A first plan in, its times not yet, has none: they are checked once the times land.
 */
export const DfmWatchList: FC<{
  partId: string
  dfm: PartDfmView | null
  hasTimes: boolean
  /** Toolpath has planned the part's setups, their times still to come. */
  planned: boolean
  readOnly: boolean
  /** The plan has changed since the part was priced, and with it what is machined. */
  edited: boolean
  pickedKey: string | null
  onPick: (key: string | null) => void
  onChecked: (estimate: EstimateStatePayload) => void
  /**
   * What a tool's or a pass's flag is about, by its features' tags: `Pocket, Blind hole`, said
   * after the tool. None where the page cannot name them.
   */
  featuresNamed?: (tags: ReadonlyArray<string>) => string | null
}> = ({
  partId,
  dfm,
  hasTimes,
  planned,
  readOnly,
  edited,
  pickedKey,
  onPick,
  onChecked,
  featuresNamed,
}) => {
  const { units } = useUnits()
  // A tool's flag is folded into the features it cuts, as the parts list counts them. What nothing
  // machines is listed first, as the worst there is.
  const flags = withToolsOnFeatures(dfm?.flags ?? [])
  const checked = dfm?.checked
  const groups = ruleGroups(flags)
  // Here rather than each rule's, as a section folded draws nothing and would forget them.
  const [openRules, setOpenRules] = useState<ReadonlySet<string>>(new Set())
  const toggleRule = (key: string) =>
    setOpenRules((was) => {
      const next = new Set(was)
      if (!next.delete(key)) {
        next.add(key)
      }
      return next
    })
  return (
    <FoldSection
      id="summary.dfm"
      title="Rules"
      tour="plan-dfm"
      // What Review Plan opens to: open on each entry, however it was left.
      remember={false}
      summary={dfm ? (flags.length > 0 ? `${flags.length}` : 'None') : null}
    >
      <DfmStatus
        partId={partId}
        dfm={dfm}
        hasTimes={hasTimes}
        readOnly={readOnly}
        onChecked={onChecked}
      />
      {edited && dfm ? (
        <p className="mb-2 text-2xs text-gray-300 dark:text-zinc-400">
          Flags are from the plan as priced.
        </p>
      ) : null}
      {flags.length > 0 ? (
        <div role="presentation" onKeyDown={onListKeyDown} className="flex flex-col gap-1 pl-2">
          {groups.map((group) => (
            <FlagGroup
              key={group.key}
              group={group}
              shown={openRules.has(group.key)}
              onToggle={() => toggleRule(group.key)}
            >
              {() => {
                const labels = rowLabels(group.rows, units)
                return group.rows.map(({ flag, hit, others }, index) => (
                  <FlagRow
                    key={flag.key}
                    flag={flag}
                    about={flag.target === 'feature' ? null : (featuresNamed?.(flag.tags) ?? null)}
                    label={labels[index]!}
                    hit={hit}
                    others={others}
                    picked={flag.key === pickedKey}
                    onPick={onPick}
                  />
                ))
              }}
            </FlagGroup>
          ))}
        </div>
      ) : dfm ? (
        // Nothing flagged is the fold's None; no rule to check by is worth saying.
        checked?.rules === 0 ? (
          <EmptyState size="compact" title="No rules apply" />
        ) : null
      ) : planned && !hasTimes ? (
        <p className="text-xs text-gray-300 dark:text-zinc-400">
          Rules are checked once machining times land.
        </p>
      ) : null}
    </FoldSection>
  )
}

/**
 * What each row is called to a screen reader: its name, and where rows under one rule share a name —
 * 52 rows of `Through hole` — which of them it is: `Through hole, 3 of 52`.
 */
const rowLabels = (rows: ReadonlyArray<RuleRow>, units: Units): Array<string> => {
  const names = rows.map((row) => flagName(row.flag, units))
  const total = new Map<string, number>()
  for (const name of names) {
    total.set(name, (total.get(name) ?? 0) + 1)
  }
  const nth = new Map<string, number>()
  return names.map((name) => {
    const of = total.get(name) ?? 1
    if (of === 1) {
      return name
    }
    const index = (nth.get(name) ?? 0) + 1
    nth.set(name, index)
    return `${name}, ${index} of ${of}`
  })
}

/**
 * One rule under its heading — `Holes · L/D ≥ 8`, how far its flags go and how many — folded at
 * first, so a long list reads as its rules. Opened, it stays so until the list goes: each entry to
 * Review Plan, and each part, starts with every rule folded.
 */
const FlagGroup: FC<{
  group: RuleGroup
  shown: boolean
  onToggle: () => void
  /** Its rows: drawn only while it is open, so a long folded rule costs nothing. */
  children: () => ReactNode
}> = ({ group, shown, onToggle, children }) => {
  const { units } = useUnits()
  const Caret = shown ? CaretDownIcon : CaretRightIcon
  const furthest = group.rows[0]!.hit
  const name = ruleName(furthest, units)
  const reached = reachOf(furthest, units)
  const count = group.rows.length
  return (
    <section>
      <h4>
        <button
          type="button"
          aria-expanded={shown}
          aria-label={[`${count} · ${name}`, reached].filter(Boolean).join(' · ')}
          onClick={onToggle}
          className="flex w-full items-center gap-1.5 rounded px-1 py-1 text-left text-xs font-semibold text-gray dark:text-zinc-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info/75"
        >
          <Caret
            weight="bold"
            aria-hidden
            className="size-3 shrink-0 text-gray-300 dark:text-zinc-500"
          />
          <RuleMark color={hitColor(furthest)} className="size-3.5" />
          <span className="min-w-0 flex-1 truncate">{name}</span>
          <span className="shrink-0 font-normal tabular-nums text-gray-300 dark:text-zinc-400">
            {reached ? `${reached} · ` : null}
            <span className="font-semibold text-gray dark:text-zinc-300">{count}</span>
          </span>
        </button>
      </h4>
      {shown ? (
        <ul aria-label={name} className="flex flex-col gap-0.5 pl-4">
          {children()}
        </ul>
      ) : null}
    </section>
  )
}

/** The chip of a rule a flag breaks: the figure, in the rule's colour, said in full on hover. */
const HitChip: FC<{ hit: DfmHit }> = ({ hit }) => {
  const { units } = useUnits()
  return (
    <Tooltip tip={<span className="block max-w-xs">{hitTip(hit, units)}</span>}>
      <span
        className="relative z-10 inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded px-1.5 py-0.5 text-2xs font-semibold tabular-nums text-gray-600 [--dfm-badge-ground:white] dark:text-zinc-100 dark:[--dfm-badge-ground:var(--color-zinc-900)]"
        style={{ backgroundColor: badgeGround(hitColor(hit)) }}
      >
        <span
          aria-hidden
          className="size-1.5 shrink-0 rounded-full"
          style={{ backgroundColor: hitColor(hit) }}
        />
        {hitLabel(hit, units)}
      </span>
    </Tooltip>
  )
}

/**
 * A flag's row under a rule: what it is about, its figure for that rule, how many other rules it
 * breaks — named on hover, each under its own heading too.
 */
const FlagRow: FC<{
  flag: FoldedFlag
  /** For a tool's or a pass's flag, the features it is about, named: said after its name. */
  about: string | null
  /** What it is called to a screen reader: its name, told apart from rows of the same name. */
  label: string
  /** Its hit of the rule it is listed under. */
  hit: DfmHit
  /** Its worst hit of each other rule it breaks. */
  others: Array<FoldedHit>
  picked: boolean
  onPick: (key: string | null) => void
}> = ({ flag, about, label, hit, others, picked, onPick }) => {
  const { units } = useUnits()
  // Picked again, it is put down.
  const pick = () => onPick(picked ? null : flag.key)
  return (
    <li
      className={cn(
        'relative flex items-start gap-2 rounded px-1 py-1',
        picked ? 'bg-info/10' : 'hover:bg-gray-50 dark:hover:bg-zinc-800/60',
      )}
    >
      {/* Centred on the name's first line: 14px in its 16px. */}
      <RuleMark color={hitColor(hit)} className="mt-px size-3.5" />
      <div className="min-w-0 flex-1">
        <button
          type="button"
          {...SELECTING_ROW}
          aria-pressed={picked}
          aria-label={about ? `${label} · ${about}` : label}
          title={about ? `${flagName(flag, units)} · ${about}` : undefined}
          onClick={pick}
          // Stretched over the card, so all of it picks the flag; the chips sit above, for their tips.
          className="block w-full min-w-0 cursor-pointer truncate text-left text-xs text-gray-600 after:absolute after:inset-0 after:rounded focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-info/75 dark:text-zinc-100"
        >
          {flagName(flag, units)}
          {about ? <span className="text-gray-300 dark:text-zinc-400">{` · ${about}`}</span> : null}
        </button>
        {/*
          One line: what does not fit is said in the tooltips of what does. Its chips sit above the
          card's button for their tips; a click on one picks as the card does, the button staying
          its one control.
        */}
        <div role="presentation" className="mt-0.5 flex gap-1 overflow-hidden" onClick={pick}>
          <HitChip hit={hit} />
          {others.length > 0 ? (
            <Tooltip
              tip={
                <span className="flex max-w-xs flex-col gap-0.5">
                  {others.map((other) => (
                    <span
                      key={`${other.rule.setId}:${other.rule.id}:${other.metric}:${other.fromTool?.key ?? ''}`}
                    >
                      {hitTip(other, units)}
                    </span>
                  ))}
                </span>
              }
            >
              <span className="relative z-10 inline-flex shrink-0 items-center whitespace-nowrap rounded bg-gray-50 px-1.5 py-0.5 text-2xs font-semibold tabular-nums text-gray-300 dark:bg-zinc-800 dark:text-zinc-400">
                <span aria-hidden>+{others.length}</span>
                <span className="sr-only">
                  Also breaks {others.length} more rule{others.length === 1 ? '' : 's'}
                </span>
              </span>
            </Tooltip>
          ) : null}
        </div>
      </div>
    </li>
  )
}
