import { Button, Combobox, HelpPopover, Tooltip, FormField } from '@toolpath/ui'
import { useEffect, type FC, type ReactNode } from 'react'
import { stockProfileApi } from '../api'
import { DocsLink } from '../docs/docs-link'
import { dropdownProps } from '../common/modal'
import { Note } from '../common/note'
import {
  type AutomaticStock,
  type FixedStock,
  STOCK_LABELS,
  type StockPosition,
} from '@toolpath/quoting/inputs'
import { useUnits } from '../common/units-context'
import { initialFixedStock } from '../estimate/stock-preview'
import type { StockSize } from '../estimate/adapter'
import { ProfilePicker } from './profile-picker'
import { StockLengthField } from './stock-fields'
import { fallbackStockProfile } from './part-inputs'
import { useProfiles } from './use-profiles'

export type StockSelection =
  | { profileId?: string | undefined; stock?: never; savedPolicy?: AutomaticStock }
  | { stock: FixedStock; profileId?: never; savedPolicy?: never }
const MODES = [
  { id: 'automatic', name: 'Automatic' },
  { id: 'fixedBox', name: 'Fixed Box' },
  { id: 'fixedCylinder', name: 'Fixed Cylinder' },
] as const
type Mode = { id: (typeof MODES)[number]['id'] | 'body'; name: string }
const FROM_BODY: Mode = { id: 'body', name: 'From body' }

/** The From body mode, offered where a part can be cut from another body of its file. */
export interface FromBodyMode {
  /** It is the mode shown: the stock is a body, or one is being chosen. */
  active: boolean
  onChoose: () => void
  /** What stands in for the inputs while it is the mode shown: the body picker. */
  children: ReactNode
}
const POSITIONS: Array<{ id: StockPosition; name: string }> = [
  { id: 'offsetFromTop', name: 'Offset from top' },
  { id: 'offsetFromBottom', name: 'Offset from bottom' },
  { id: 'modelCentered', name: 'Model centered' },
]

/**
 * The same machining-stock choices on upload and on an existing part — but a fixed box, which is
 * measured from the part's first setup: set in Plan Part, never at upload (`fixedBox` false).
 */
export const StockInputFields: FC<{
  value: StockSelection
  onChange: (value: StockSelection) => void
  disabled?: boolean
  sizeMm?: StockSize | null
  compact?: boolean
  fixedBox?: boolean
  /** From body, listed after the rest where given. */
  fromBody?: FromBodyMode | undefined
}> = ({
  value,
  onChange,
  disabled = false,
  sizeMm = null,
  compact = false,
  fixedBox = true,
  fromBody,
}) => {
  const modes: Array<Mode> = [
    ...(fixedBox ? MODES : MODES.filter((item) => item.id !== 'fixedBox')),
    ...(fromBody ? [FROM_BODY] : []),
  ]
  const { units } = useUnits()
  const stocks = useProfiles(stockProfileApi.list)
  const fixed = value.stock
  /** Whether top and bottom mean something: stock not centred on the model. */
  const offAxis = fixed !== undefined && fixed.position !== 'modelCentered'
  const bodyShown = fromBody?.active ?? false
  const mode = bodyShown ? 'body' : (fixed?.mode ?? 'automatic')
  const profile = stocks.profiles.find((stock) => stock.id === value.profileId) ?? null
  useEffect(() => {
    const defaultProfile = fallbackStockProfile(stocks.profiles)
    if (!bodyShown && !fixed && !value.savedPolicy && !value.profileId && defaultProfile) {
      onChange({ profileId: defaultProfile.id })
    }
  }, [bodyShown, fixed, value.savedPolicy, value.profileId, stocks.profiles, onChange])
  return (
    <>
      {stocks.error ? (
        <Note kind="failed" role="alert" action={{ label: 'Retry', onClick: stocks.reload }}>
          {stocks.error}
        </Note>
      ) : null}
      <FormField
        label={compact ? 'Mode' : 'Stock mode'}
        help={
          <HelpPopover
            label={`About ${compact ? 'Mode' : 'Stock mode'}`}
            size="sm"
            popupProps={dropdownProps}
          >
            Automatic sizes the stock around the part from a stock setting. Fixed Box and Fixed
            Cylinder state its size, measured from the first setup. From body cuts the part from
            another body of its file, priced from that body’s size.{' '}
            <DocsLink place="plan-part#stock" />
          </HelpPopover>
        }
      >
        <Combobox
          items={modes}
          value={modes.find((item) => item.id === mode) ?? null}
          itemToStringLabel={(item) => item.name}
          isItemEqualToValue={(a, b) => a.id === b.id}
          disabled={disabled}
          variant="secondary"
          size={compact ? 'sm' : 'lg'}
          onValueChange={(item) => {
            if (!item || item.id === mode) {
              return
            }
            if (item.id === 'body') {
              fromBody?.onChoose()
            } else {
              onChange(
                item.id === 'automatic'
                  ? { profileId: fallbackStockProfile(stocks.profiles)?.id }
                  : { stock: initialFixedStock(sizeMm, item.id) },
              )
            }
          }}
        >
          <Combobox.Button />
          <Combobox.Popover>
            <Combobox.List>
              {(item: Mode) => (
                <Combobox.Item key={item.id} value={item}>
                  {item.name}
                </Combobox.Item>
              )}
            </Combobox.List>
          </Combobox.Popover>
        </Combobox>
      </FormField>
      {bodyShown ? (
        fromBody?.children
      ) : !fixed ? (
        <>
          <ProfilePicker
            label="Stock settings"
            noun="stock setting"
            profiles={stocks.profiles}
            value={profile}
            loading={stocks.loading}
            disabled={disabled}
            onChange={(stock) => onChange({ profileId: stock.id })}
            compact={compact}
          />
          {value.savedPolicy ? (
            <>
              <Note kind="hint">
                Using this part’s saved {STOCK_LABELS[value.savedPolicy.mode]} settings. Choose a
                profile or apply its current settings to replace them.
              </Note>
              {profile ? (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={disabled}
                  onClick={() => onChange({ profileId: profile.id })}
                >
                  Use current profile settings
                </Button>
              ) : null}
            </>
          ) : null}
          {!compact ? (
            <Tooltip tip="Sized around the part automatically">
              <p className="w-fit text-xs text-gray-300 dark:text-zinc-400">
                {value.savedPolicy
                  ? STOCK_LABELS[value.savedPolicy.mode]
                  : profile
                    ? STOCK_LABELS[profile.settings.mode]
                    : 'Choose stock settings.'}
              </p>
            </Tooltip>
          ) : null}
        </>
      ) : (
        <>
          <div className={compact ? 'space-y-2' : 'grid grid-cols-3 gap-3'}>
            {fixed.mode === 'fixedBox' ? (
              (['x', 'y', 'z'] as const).map((axis) => (
                <StockLengthField
                  key={`box-${axis}`}
                  id={`fixed-stock-${axis}`}
                  label={axis.toUpperCase()}
                  units={units}
                  value={fixed.dimensions[axis]}
                  disabled={disabled}
                  compact={compact}
                  onChange={(next) =>
                    onChange({
                      stock: { ...fixed, dimensions: { ...fixed.dimensions, [axis]: next } },
                    })
                  }
                />
              ))
            ) : (
              <>
                <StockLengthField
                  key="cylinder-diameter"
                  id="fixed-stock-diameter"
                  label="Diameter"
                  units={units}
                  value={fixed.diameter}
                  disabled={disabled}
                  compact={compact}
                  onChange={(diameter) => onChange({ stock: { ...fixed, diameter } })}
                />
                <StockLengthField
                  key="cylinder-length"
                  id="fixed-stock-length"
                  label="Length"
                  units={units}
                  value={fixed.length}
                  disabled={disabled}
                  compact={compact}
                  onChange={(length) => onChange({ stock: { ...fixed, length } })}
                />
              </>
            )}
          </div>
          <div className="flex items-end gap-1">
            <div className="min-w-0 flex-1">
              <FormField label={compact ? 'Position' : 'Stock position'}>
                <Combobox
                  items={POSITIONS}
                  value={POSITIONS.find((item) => item.id === fixed.position) ?? null}
                  itemToStringLabel={(item) => item.name}
                  isItemEqualToValue={(a, b) => a.id === b.id}
                  variant="secondary"
                  disabled={disabled}
                  size={compact ? 'sm' : 'lg'}
                  onValueChange={(item) => {
                    if (item) {
                      onChange({ stock: { ...fixed, position: item.id } })
                    }
                  }}
                >
                  <Combobox.Button />
                  <Combobox.Popover>
                    <Combobox.List>
                      {(item: (typeof POSITIONS)[number]) => (
                        <Combobox.Item key={item.id} value={item}>
                          {item.name}
                        </Combobox.Item>
                      )}
                    </Combobox.List>
                  </Combobox.Popover>
                </Combobox>
              </FormField>
            </div>
            {offAxis || !compact ? (
              <HelpPopover
                label="About stock position"
                size={compact ? 'md' : 'lg'}
                popupProps={dropdownProps}
              >
                {!compact
                  ? 'Fixed stock is placed along the first setup’s cutting direction. Toolpath checks that the part fits when calculating. '
                  : null}
                {offAxis
                  ? 'Top is the part’s face toward the first setup’s direction; bottom, the face away from it. '
                  : null}
                <DocsLink place="plan-part#stock-position" />
              </HelpPopover>
            ) : null}
          </div>
          {offAxis ? (
            <>
              <StockLengthField
                id="fixed-stock-offset"
                label="Offset"
                units={units}
                value={fixed.positionOffset ?? 0}
                min={units === 'in' ? -80 : -2032}
                disabled={disabled}
                compact={compact}
                onChange={(positionOffset) => onChange({ stock: { ...fixed, positionOffset } })}
              />
            </>
          ) : null}
        </>
      )}
    </>
  )
}
