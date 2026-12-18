import { CaretUpDownIcon } from '@phosphor-icons/react'
import { Checkbox } from '@toolpath/ui'
import { useId, type FC } from 'react'
import type { DfmRuleSetSummary } from '../api'
import { partSets } from '../common/dfm-rule-sets'
import { FieldPopover } from '../common/field-popover'
import { Note } from '../common/note'
import { describeDfmRuleSet } from './profile-descriptions'
import type { ProfilesState } from './use-profiles'

/*
  The choice of DFM rule sets a part is checked against, wherever it is made — Plan Part's field, a
  row of the upload table. None chosen is every set (`partSets`); the choice is a list of sets,
  ticked and unticked, kept sorted.
*/

/**
 * A line of the choice: All sets (`id` empty), one of the workspace's sets, or one held since
 * deleted.
 */
export interface RuleSetChoice {
  id: string
  name: string
  /** The workspace's set the line is, where it is one. */
  set?: DfmRuleSetSummary
}

/** The line for no set chosen: every set. */
const ALL_ID = ''

/**
 * Every line the choice offers: All sets, then each of the workspace's sets, then each set the part
 * holds that the workspace no longer has — "(deleted)", unticked, as the server passes it over, and
 * let go with the next change.
 */
export const ruleSetChoices = (
  sets: ReadonlyArray<DfmRuleSetSummary>,
  chosen: ReadonlyArray<string>,
): Array<RuleSetChoice> => [
  { id: ALL_ID, name: 'All sets' },
  ...sets.map((set) => ({ id: set.id, name: set.name, set })),
  ...chosen
    .filter((id) => !sets.some((set) => set.id === id))
    .map((id) => ({ id, name: 'Rule set (deleted)' })),
]

/**
 * The lines ticked: the sets the part is checked against as the server resolves them (`partSets`) —
 * those it chose that the workspace still has — or All sets, where it chose none or every one is
 * gone.
 */
const ticked = (
  sets: ReadonlyArray<DfmRuleSetSummary>,
  choices: ReadonlyArray<RuleSetChoice>,
  chosen: ReadonlyArray<string>,
): Array<RuleSetChoice> => {
  const resolved = partSets(sets, chosen)
  return resolved.some((set) => chosen.includes(set.id))
    ? choices.filter((choice) => resolved.some((set) => set.id === choice.id))
    : choices.filter((choice) => choice.id === ALL_ID)
}

/**
 * The part's sets once its lines are ticked so: All sets ticked over sets of its own, or the last
 * of them unticked, is every set again — never a choice of no sets that is not All sets.
 */
export const chooseRuleSets = (
  was: ReadonlyArray<string>,
  lines: ReadonlyArray<RuleSetChoice>,
): Array<string> => {
  const ids = lines.map((line) => line.id)
  return was.length > 0 && ids.includes(ALL_ID) ? [] : ids.filter((id) => id !== ALL_ID).sort()
}

/** What the choice reads as, closed: All sets, or the names of the part's sets. */
export const ruleSetsLabel = (
  sets: ReadonlyArray<DfmRuleSetSummary>,
  chosen: ReadonlyArray<string>,
): string =>
  ticked(sets, ruleSetChoices(sets, chosen), chosen)
    .map((choice) => choice.name)
    .join(', ')

/** What a line says beneath its name. */
const detailOf = (choice: RuleSetChoice): string =>
  choice.set
    ? describeDfmRuleSet(choice.set)
    : choice.id
      ? 'No longer exists'
      : 'Every set, while none is chosen'

/**
 * The rule sets, each a checkbox, ticked or not: the list a table cell and Plan Part's field both
 * open. Standing for several parts whose sets differ (`value` null), none is ticked, and what is
 * ticked becomes every part's.
 */
export const RuleSetChecklist: FC<{
  sets: ProfilesState<DfmRuleSetSummary>
  /** The part's sets; null where it stands for several parts whose sets differ. */
  value: ReadonlyArray<string> | null
  disabled: boolean
  onChange: (ids: Array<string>) => void
}> = ({ sets, value, disabled, onChange }) => {
  const checklistId = useId()
  const chosen = value ?? []
  const choices = ruleSetChoices(sets.profiles, chosen)
  const lines = value === null ? [] : ticked(sets.profiles, choices, chosen)
  // The part's own sets as they resolve: a deleted one is let go with the next change.
  const own = lines.flatMap((line) => (line.id === ALL_ID ? [] : [line.id]))
  const toggle = (choice: RuleSetChoice, checked: boolean) =>
    onChange(
      chooseRuleSets(
        own,
        checked ? [...lines, choice] : lines.filter((line) => line.id !== choice.id),
      ),
    )
  return (
    <div className="text-sm text-gray dark:text-zinc-300">
      {sets.error ? (
        <Note kind="failed" className="mb-1" action={{ label: 'Retry', onClick: sets.reload }}>
          {sets.error}
        </Note>
      ) : null}
      <ul className="space-y-1">
        {choices.map((choice) => (
          <li key={choice.id}>
            <label
              htmlFor={`${checklistId}-${choice.id}`}
              className="flex cursor-pointer items-start gap-2 rounded-md px-1 py-1 hover:bg-gray-50 dark:hover:bg-zinc-800"
            >
              <Checkbox
                id={`${checklistId}-${choice.id}`}
                name="dfmRuleSetIds"
                aria-label={choice.name}
                className="mt-0.5 shrink-0"
                checked={lines.some((line) => line.id === choice.id)}
                disabled={disabled}
                onChange={(checked) => toggle(choice, checked)}
              />
              <span className="min-w-0">
                <span className="block truncate text-gray-600 dark:text-zinc-100">
                  {choice.name}
                </span>
                <span className="block truncate text-xs text-gray-300 dark:text-zinc-400">
                  {detailOf(choice)}
                </span>
              </span>
            </label>
          </li>
        ))}
      </ul>
    </div>
  )
}

/** A field's face, sized as the panel's other pickers are. */
const FIELD_TRIGGER =
  'flex h-7 w-full min-w-0 items-center gap-1 rounded border border-gray-200 bg-white px-2 text-left text-sm font-medium text-gray-400 outline-none focus-visible:border-info focus-visible:ring-1 focus-visible:ring-info/75 disabled:cursor-not-allowed disabled:bg-gray-50 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-100 dark:disabled:bg-zinc-800 dark:disabled:text-zinc-400'

/** The DFM rule sets a part is checked against, picked in Plan Part beside its material. */
export const DfmRuleSetPicker: FC<{
  sets: ProfilesState<DfmRuleSetSummary>
  value: ReadonlyArray<string>
  disabled: boolean
  onChange: (ids: Array<string>) => void
}> = ({ sets, value, disabled, onChange }) => {
  const label = sets.loading ? 'Loading…' : ruleSetsLabel(sets.profiles, value)
  return (
    <div className="block text-sm text-gray dark:text-zinc-300">
      <span aria-hidden>Rules</span>
      <div className="mt-1">
        <FieldPopover
          name="Rules"
          label={label}
          triggerClassName={FIELD_TRIGGER}
          disabled={disabled || sets.loading}
          face={
            <>
              <span className="min-w-0 flex-1 truncate">{label}</span>
              <CaretUpDownIcon
                weight="bold"
                className="size-3.5 shrink-0 text-gray-200 dark:text-zinc-400"
                aria-hidden
              />
            </>
          }
        >
          <RuleSetChecklist sets={sets} value={value} disabled={disabled} onChange={onChange} />
        </FieldPopover>
      </div>
    </div>
  )
}
