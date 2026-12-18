import { Combobox } from '@toolpath/ui'
import type { FC } from 'react'
import {
  CURRENCIES,
  DEFAULT_CURRENCY,
  currencyFor,
  currencyLabel,
  money,
  type Currency,
} from './currencies'

/** By name, so the list reads alphabetically rather than in the order the table happens to be in. */
const CURRENCY_OPTIONS: ReadonlyArray<Currency> = [...CURRENCIES].sort((a, b) =>
  currencyLabel(a).localeCompare(currencyLabel(b)),
)

/**
 * Picking a currency. Picked rather than typed: three letters is a small thing to get wrong and a
 * hard thing to check, and the code alone does not say what symbol a quote will carry — the list says
 * both, and searching it finds a currency by name.
 */
export const CurrencyPicker: FC<{
  value: string
  disabled?: boolean
  onChange: (code: string) => void
}> = ({ value, disabled = false, onChange }) => (
  <Combobox<Currency>
    items={CURRENCY_OPTIONS}
    value={currencyFor(value)}
    // Typed as the kit has them, but the combobox hands over null where nothing is chosen.
    onValueChange={(currency: Currency | null) => onChange(currency?.[0] ?? DEFAULT_CURRENCY)}
    itemToStringLabel={(currency: Currency | null) => (currency ? currencyLabel(currency) : '')}
    itemToStringValue={(currency: Currency | null) => currency?.[0] ?? ''}
    isItemEqualToValue={(a: Currency | null, b: Currency | null) => a?.[0] === b?.[0]}
    disabled={disabled}
    size="lg"
    variant="secondary"
  >
    <Combobox.Button placeholder="Choose a currency" />
    <Combobox.Input placeholder="Search currencies…" />
    <Combobox.Popover>
      <Combobox.List>
        {(currency: Currency) => (
          <Combobox.Item key={currency[0]} value={currency}>
            <span className="flex items-baseline gap-2">
              {currencyLabel(currency)}
              {/* What a price in it will look like, which is the thing being chosen. */}
              <span className="truncate text-xs text-gray-300 dark:text-zinc-400">
                {money(1234.5, currency[0])}
              </span>
            </span>
          </Combobox.Item>
        )}
      </Combobox.List>
      <Combobox.Empty>No currencies found.</Combobox.Empty>
    </Combobox.Popover>
  </Combobox>
)
