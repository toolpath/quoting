import { CaretDownIcon, CheckIcon, CopySimpleIcon, PlusIcon } from '@phosphor-icons/react'
import { describeRule, newRuleId } from '@toolpath/rules'
import { useState, type FC } from 'react'
import {
  Button,
  Combobox,
  HelpPopover,
  IconButton,
  Input,
  Menu,
  RulesEditor,
  Switch,
  Tooltip,
  cn,
  type RulesEditorTarget,
  FormField,
} from '@toolpath/ui'
import { materialApi, type DfmRuleSetInput, type MaterialSummary } from '../api'
import { Chip } from '../common/chip'
import { dropdownProps } from '../common/modal'
import { DocsLink } from '../docs/docs-link'
import {
  DFM_PRESETS,
  makeRule,
  presetRule,
  vocabularyFor,
  type DfmRule,
  type DfmTimeRule,
} from '../common/dfm-rule-sets'
import { useUnits } from '../common/units-context'
import { describeMaterialTags, materialTags } from './material-tags'
import { useProfiles } from './use-profiles'

const TARGETS: ReadonlyArray<RulesEditorTarget> = [
  {
    key: 'feature',
    label: 'Features',
    vocabulary: vocabularyFor('feature'),
    placeholder: '+ New feature rule',
  },
  {
    key: 'tool',
    label: 'Tools',
    vocabulary: vocabularyFor('tool'),
    placeholder: '+ New tool rule',
  },
  {
    key: 'operation',
    label: 'Operations',
    vocabulary: vocabularyFor('operation'),
    placeholder: '+ New operation rule',
  },
]

/**
 * A DFM rule set on the shared rules editor: its name, its feature, tool and
 * operation rules, and quoting's own fields — on/off, materials and time —
 * through the editor's slots.
 */
export const DfmRuleSetFields: FC<{
  value: DfmRuleSetInput
  disabled?: boolean
  onChange: (next: DfmRuleSetInput) => void
}> = ({ value, disabled = false, onChange }) => {
  const { units } = useUnits()
  const editorUnits = units === 'in' ? 'inch' : 'mm'
  const { profiles, loading, error } = useProfiles(materialApi.list)
  const materials = loading || error ? null : profiles
  const setRules = (rules: Array<DfmRule>) => onChange({ ...value, rules })
  /** A copy of a rule, under a new id, just after it. */
  const duplicate = (rule: DfmRule) => {
    const at = value.rules.findIndex((each) => each.id === rule.id)
    setRules([
      ...value.rules.slice(0, at + 1),
      { ...rule, id: newRuleId() },
      ...value.rules.slice(at + 1),
    ])
  }

  return (
    <div className="space-y-5">
      <FormField label="Name">
        <Input
          variant="secondary"
          id="dfm-set-name"
          name="name"
          required
          placeholder="Aluminium plate"
          value={value.name}
          disabled={disabled}
          onValueChange={(next) => onChange({ ...value, name: next ?? '' })}
        />
      </FormField>

      {error ? (
        <p role="alert" className="text-sm text-danger">
          Couldn’t load your materials, so the rules’ materials can’t be shown or changed. They’re
          kept as they were.
        </p>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        <span className="mr-1 text-sm text-gray dark:text-zinc-300">Quick add</span>
        {DFM_PRESETS.map((preset) => (
          <Chip
            key={preset.label}
            pressed={false}
            disabled={disabled}
            onClick={() => setRules([...value.rules, presetRule(preset, units)])}
          >
            <span className="flex items-center gap-1">
              <PlusIcon className="size-3" aria-hidden />
              {preset.label}
            </span>
          </Chip>
        ))}
      </div>

      <RulesEditor<DfmRule>
        rules={value.rules}
        onChange={setRules}
        units={editorUnits}
        targets={TARGETS}
        createRule={(rule, target) => ({
          ...rule,
          target,
          enabled: true,
          materialIds: [],
          time: null,
        })}
        disabled={disabled}
        dimmed={(rule) => !rule.enabled}
        detailsInline
        fileActions
        llmPrompt
        layout="page"
        notes={(rule) => describeRule(rule, editorUnits, vocabularyFor(rule.target))}
        renderLead={(rule, update) => (
          <span className="mt-1 flex shrink-0 items-center">
            <Switch
              aria-label={rule.enabled ? 'Turn rule off' : 'Turn rule on'}
              checked={rule.enabled}
              disabled={disabled}
              onCheckedChange={(enabled: boolean) => update({ ...rule, enabled })}
            />
          </span>
        )}
        renderDetails={(rule, update) => (
          <div className="ml-auto flex items-center gap-2">
            <div className="w-44">
              <MaterialPicker
                label="Materials"
                materials={materials}
                value={rule.materialIds}
                disabled={disabled}
                noteId={`dfm-rule-${rule.id}-materials`}
                onChange={(materialIds) => update({ ...rule, materialIds })}
              />
            </div>
            <TimeControl
              place="Rule"
              id={rule.id}
              time={rule.time ?? null}
              disabled={disabled}
              onChange={(time) => update({ ...rule, time })}
            />
            <HelpPopover label="About Time" size="sm" popupProps={dropdownProps}>
              A rule can change the time of every operation it flags: minutes added, or a factor.
              The changed time is in the estimate, so the price follows. Two rules that both apply
              compound. <DocsLink place="settings/rules#time-adjustment" />
            </HelpPopover>
            <Tooltip tip="Duplicate">
              <IconButton
                aria-label="Duplicate rule"
                variant="muted"
                disabled={disabled}
                onClick={() => duplicate(rule)}
              >
                <CopySimpleIcon />
              </IconButton>
            </Tooltip>
          </div>
        )}
        actions={
          <Button
            variant="secondary"
            disabled={disabled}
            onClick={() => setRules([...value.rules, makeRule('feature', 'any', 'ld', units)])}
          >
            Add feature rule
          </Button>
        }
      />
    </div>
  )
}

/**
 * Which materials a rule is for: every one, or those ticked. Stays open while ticking. Tags it
 * cannot name are said as such, never as every material.
 */
const MaterialPicker: FC<{
  label: string
  materials: ReadonlyArray<MaterialSummary> | null
  value: ReadonlyArray<string>
  disabled: boolean
  noteId: string
  onChange: (next: Array<string>) => void
}> = ({ label, materials, value, disabled, noteId, onChange }) => {
  const tags = materialTags(value, materials)
  const shown = describeMaterialTags(tags)
  const lost = tags.kind === 'lost'
  const names =
    tags.kind === 'named'
      ? tags.names.join(', ') + (tags.missing > 0 ? ` (and ${tags.missing} deleted)` : '')
      : undefined
  return (
    <>
      <Tooltip tip={names ?? shown} disabled={names === undefined}>
        <Menu>
          <Menu.Trigger>
            <button
              type="button"
              aria-label={`${label}: ${shown}`}
              aria-describedby={lost ? noteId : undefined}
              disabled={disabled || !materials}
              className={cn(
                'flex h-8 w-full items-center justify-between gap-1 rounded-md border px-2 text-xs font-semibold outline-none focus-visible:ring-2 focus-visible:ring-info/75 disabled:opacity-60',
                lost
                  ? 'border-danger bg-danger/10 text-danger'
                  : tags.kind === 'all'
                    ? 'border-gray-200 text-gray-400 hover:border-gray-300 dark:border-zinc-700 dark:text-zinc-300'
                    : 'border-info bg-info/10 text-info dark:bg-info/20',
              )}
            >
              <span className="truncate">{shown}</span>
              <CaretDownIcon className="size-3 shrink-0" aria-hidden />
            </button>
          </Menu.Trigger>
          <Menu.Popover className="min-w-48">
            <Menu.Item closeOnClick={false} onClick={() => onChange([])}>
              <span className="flex items-center gap-2">
                <CheckIcon
                  className={cn('size-3.5', value.length > 0 && 'invisible')}
                  aria-hidden
                />
                All materials
              </span>
            </Menu.Item>
            <Menu.Divider />
            {(materials ?? []).map((material) => {
              const ticked = value.includes(material.id)
              return (
                <Menu.Item
                  key={material.id}
                  closeOnClick={false}
                  onClick={() =>
                    onChange(
                      (materials ?? [])
                        .map((each) => each.id)
                        .filter((id) => (id === material.id ? !ticked : value.includes(id))),
                    )
                  }
                >
                  <span className="flex items-center gap-2">
                    <CheckIcon className={cn('size-3.5', !ticked && 'invisible')} aria-hidden />
                    {material.name}
                  </span>
                </Menu.Item>
              )
            })}
          </Menu.Popover>
        </Menu>
      </Tooltip>
      {lost ? (
        <p id={noteId} className="pt-1 text-xs text-danger">
          Its materials were deleted, so it flags nothing; choose materials or All materials.
        </p>
      ) : null}
    </>
  )
}

interface Option {
  value: string
  label: string
}

const TIME_OPTIONS = [
  { value: 'none', label: 'Time: no change' },
  { value: 'add', label: 'Time: + add' },
  { value: 'multiply', label: 'Time: × multiply' },
]

const Choice: FC<{
  label: string
  options: ReadonlyArray<Option>
  value: string
  disabled: boolean
  onChange: (value: string) => void
}> = ({ label, options, value, disabled, onChange }) => (
  <label className="block min-w-0">
    <span className="sr-only">{label}</span>
    <Combobox<Option>
      items={options}
      value={options.find((option) => option.value === value) ?? null}
      onValueChange={(option) => {
        if (option) {
          onChange(option.value)
        }
      }}
      // Typed as the kit has them, but the combobox hands over null where nothing is chosen.
      itemToStringLabel={(option: Option | null) => option?.label ?? ''}
      itemToStringValue={(option: Option | null) => option?.value ?? ''}
      isItemEqualToValue={(a: Option | null, b: Option | null) => a?.value === b?.value}
      disabled={disabled}
      size="md"
      variant="secondary"
    >
      <Combobox.Button />
      <Combobox.Popover>
        <Combobox.List>
          {(option: Option) => (
            <Combobox.Item key={option.value} value={option}>
              {option.label}
            </Combobox.Item>
          )}
        </Combobox.List>
      </Combobox.Popover>
    </Combobox>
  </label>
)

/** What breaking the rule does to every operation it flags: nothing, minutes added, or a factor. */
const TimeControl: FC<{
  place: string
  id: string
  time: DfmTimeRule | null
  disabled: boolean
  onChange: (time: DfmTimeRule | null) => void
}> = ({ place, id, time, disabled, onChange }) => {
  const kind = time?.kind ?? 'none'
  const shown =
    time?.kind === 'add'
      ? String(Number((time.seconds / 60).toFixed(2)))
      : time?.kind === 'multiply'
        ? String(time.factor)
        : ''
  const [draft, setDraft] = useState<string | null>(null)
  const parsed = draft === null ? null : Number(draft.trim())
  const invalid =
    draft !== null &&
    (draft.trim() === '' ||
      !Number.isFinite(parsed) ||
      (kind === 'multiply' && parsed !== null && parsed < 0))
  return (
    <span className="grid grid-cols-[1fr_5rem] items-center gap-1">
      <Choice
        label={`${place} machining time`}
        options={TIME_OPTIONS}
        value={kind}
        disabled={disabled}
        onChange={(next) => {
          setDraft(null)
          onChange(
            next === 'add'
              ? { kind: 'add', seconds: 60 }
              : next === 'multiply'
                ? { kind: 'multiply', factor: 1.25 }
                : null,
          )
        }}
      />
      {time ? (
        <Input
          variant="secondary"
          id={`dfm-rule-${id}-time`}
          name="time"
          aria-label={`${place} ${time.kind === 'add' ? 'minutes added' : 'time factor'}`}
          type="text"
          inputMode="decimal"
          textEnd
          invalid={invalid}
          prefix={time.kind === 'multiply' ? '×' : undefined}
          suffix={time.kind === 'add' ? 'min' : undefined}
          value={draft ?? shown}
          disabled={disabled}
          onValueChange={(text) => {
            setDraft(text ?? '')
            const value = Number((text ?? '').trim())
            if ((text ?? '').trim() === '' || !Number.isFinite(value)) {
              return
            }
            if (time.kind === 'add') {
              onChange({ kind: 'add', seconds: value * 60 })
            } else if (value >= 0) {
              onChange({ kind: 'multiply', factor: value })
            }
          }}
          onBlur={() => setDraft(null)}
        />
      ) : (
        <span />
      )}
    </span>
  )
}
