import { Combobox, HelpPopover, Input, Toggle, FormField } from '@toolpath/ui'
import { Fragment, useState, type FC } from 'react'
import { dropdownProps } from '../common/modal'
import { DocsLink } from '../docs/docs-link'
import { defaultStock } from '@toolpath/quoting/inputs'
import type { Units } from '@toolpath/quoting/units'
import type { StockProfileInput } from '../plan/plan-draft'
import { fromInput, stepFor, toInput } from '../common/units'
import { StockDiagrams } from './stock-diagrams'
import { StockModel } from './stock-model'
import { stockSetting } from './stock-setting'

/** Keep draft text local: clearing or typing a decimal must not jump the cursor or become zero. */
export const StockLengthField: FC<{
  id: string
  label: string
  value: number
  units: Units
  min?: number
  disabled?: boolean
  compact?: boolean
  /** Name the input without showing it, for a cell whose row and column say what it is. */
  hideLabel?: boolean
  onChange: (value: number) => void
}> = ({ id, label, value, units, min = 0, disabled, compact = false, hideLabel, onChange }) => {
  const input = (
    <Input
      key={units}
      variant="secondary"
      id={id}
      name={id}
      aria-label={hideLabel ? label : undefined}
      type="number"
      required
      min={min}
      step={stepFor('length', units)}
      suffix={units}
      defaultValue={Number.isFinite(value) ? String(toInput('length', value, units)) : ''}
      disabled={disabled}
      size="md"
      className={compact ? 'h-8 text-xs' : undefined}
      textEnd
      onValueChange={(next) =>
        onChange(
          next === null || next.trim() === '' ? NaN : fromInput('length', Number(next), units),
        )
      }
    />
  )
  if (hideLabel) {
    return input
  }
  return compact ? (
    <label className="flex items-center gap-3 text-xs text-gray dark:text-zinc-300">
      <span className="w-16 shrink-0">{label}</span>
      <span className="min-w-0 flex-1">{input}</span>
    </label>
  ) : (
    <FormField label={label}>{input}</FormField>
  )
}

/**
 * Each stock type's settings as a table: a row per direction, its oversize beside its rounding.
 * Grip is the stock below the part the vise holds, so it has an oversize and nothing to round.
 */
const ROWS: Record<
  StockProfileInput['settings']['mode'],
  ReadonlyArray<{
    label: string
    oversize: readonly [string, string]
    rounding?: readonly [string, string]
  }>
> = {
  automaticFlatBar: [
    {
      label: 'Width (X)',
      oversize: ['oversizeX', 'Width oversize'],
      rounding: ['snapX', 'Width rounding'],
    },
    {
      label: 'Depth (Y)',
      oversize: ['oversizeY', 'Depth oversize'],
      rounding: ['snapY', 'Depth rounding'],
    },
    {
      label: 'Thickness (Z)',
      oversize: ['oversizeZTop', 'Thickness oversize'],
      rounding: ['snapZ', 'Thickness rounding'],
    },
    { label: 'Grip', oversize: ['oversizeZBottom', 'Grip'] },
  ],
  automaticRoundStock: [
    {
      label: 'Diameter',
      oversize: ['radialOversize', 'Radial oversize'],
      rounding: ['diaRoundToNearest', 'Diameter rounding'],
    },
    {
      label: 'Length',
      oversize: ['axialOversize', 'Front oversize'],
      rounding: ['lengthRoundToNearest', 'Length rounding'],
    },
    { label: 'Grip', oversize: ['gripStock', 'Grip'] },
  ],
}

const TYPES = [
  { id: 'automaticFlatBar', name: 'Flat Bar' },
  { id: 'automaticRoundStock', name: 'Round Stock' },
] as const

/** The legacy stock asset's oversize, rounding and grip groups, using the current Engine fields. */
export const StockFields: FC<{
  value: StockProfileInput
  disabled?: boolean
  onChange: (next: StockProfileInput) => void
}> = ({ value, disabled = false, onChange }) => {
  const { settings, units } = value
  const [view, setView] = useState<'3d' | 'drawings'>('3d')
  const [active, setActive] = useState<string | null>(null)
  const update = (key: string, next: number) =>
    onChange({ ...value, settings: { ...settings, [key]: next } })
  const cell = ([key, label]: readonly [string, string]) => (
    <StockLengthField
      key={`${settings.mode}-${key}`}
      id={`stock-${key}`}
      label={label}
      hideLabel
      units={units}
      value={stockSetting(settings, units, key)}
      disabled={disabled}
      onChange={(next) => update(key, next)}
    />
  )
  const viewToggle = (
    <Toggle value={view} onValueChange={(next) => setView(next === 'drawings' ? 'drawings' : '3d')}>
      <Toggle.Item value="3d">3D</Toggle.Item>
      <Toggle.Item value="drawings">Drawings</Toggle.Item>
    </Toggle>
  )
  return (
    <div className="grid gap-6 md:grid-cols-[minmax(0,0.75fr)_minmax(0,1.25fr)]">
      {/* Which setting has the cursor, so the model can point at it. Focus bubbles in React. */}
      <div
        className="space-y-3"
        onFocus={(event) => setActive(event.target.id.replace(/^stock-/, '') || null)}
        onBlur={() => setActive(null)}
      >
        <FormField label="Name">
          <Input
            id="stock-name"
            name="name"
            required
            variant="secondary"
            value={value.name}
            disabled={disabled}
            onValueChange={(name) => onChange({ ...value, name: name ?? '' })}
          />
        </FormField>
        <FormField label="Type">
          <Combobox
            items={TYPES}
            value={TYPES.find((type) => type.id === settings.mode) ?? null}
            itemToStringLabel={(type) => type.name}
            isItemEqualToValue={(a, b) => a.id === b.id}
            disabled={disabled}
            variant="secondary"
            onValueChange={(type) => {
              if (type) {
                onChange({ ...value, settings: defaultStock(type.id, units) })
              }
            }}
          >
            <Combobox.Button />
            <Combobox.Popover>
              <Combobox.List>
                {(type: (typeof TYPES)[number]) => (
                  <Combobox.Item key={type.id} value={type}>
                    {type.name}
                  </Combobox.Item>
                )}
              </Combobox.List>
            </Combobox.Popover>
          </Combobox>
        </FormField>
        <FormField label="Entered in">
          <Toggle
            value={units}
            disabled={disabled}
            onValueChange={(next) => onChange({ ...value, units: next === 'mm' ? 'mm' : 'in' })}
          >
            <Toggle.Item value="in">Imperial</Toggle.Item>
            <Toggle.Item value="mm">Metric</Toggle.Item>
          </Toggle>
        </FormField>
        <fieldset className="space-y-2">
          <legend className="sr-only">Stock size</legend>
          <div className="grid grid-cols-[minmax(0,7rem)_minmax(0,1fr)_minmax(0,1fr)] items-center gap-x-3 gap-y-2">
            <span />
            <span className="flex items-center gap-1 text-sm font-medium text-gray-600 dark:text-zinc-100">
              Oversize
              <HelpPopover label="About oversize" popupProps={dropdownProps}>
                Oversize is the least extra material on each side; grip is what the vise holds.
                Sizes then round up by the Rounding figure; zero leaves one unrounded. A part keeps
                its own copy, so editing these leaves existing plans alone.{' '}
                <DocsLink place="settings/stock#oversize" />
              </HelpPopover>
            </span>
            <span className="text-sm font-medium text-gray-600 dark:text-zinc-100">Rounding</span>
            {ROWS[settings.mode].map((row) => (
              <Fragment key={`${settings.mode}-${row.label}`}>
                <span className="text-sm text-gray dark:text-zinc-300">{row.label}</span>
                {cell(row.oversize)}
                {row.rounding ? cell(row.rounding) : <span />}
              </Fragment>
            ))}
          </div>
        </fieldset>
      </div>
      {/* Stretched to the form's height, so the two columns end together. */}
      <div className="flex flex-col gap-2">
        <div className="flex justify-end">{viewToggle}</div>
        {view === '3d' ? (
          <div className="min-h-0 flex-1">
            <StockModel settings={settings} units={units} active={active} />
          </div>
        ) : (
          <StockDiagrams mode={settings.mode} />
        )}
      </div>
    </div>
  )
}
