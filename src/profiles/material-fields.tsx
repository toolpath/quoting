import { Combobox, HelpPopover, Input, Toggle, FormField } from '@toolpath/ui'
import type { FC } from 'react'
import type { MaterialInput } from '../api'
import { useAccountCurrency } from '../account/currency-context'
import { currencyFor } from '../common/currencies'
import { dropdownProps } from '../common/modal'
import { DocsLink } from '../docs/docs-link'
import {
  MATERIAL_OPTIONS,
  materialClassInfo,
  typedOr,
  type MaterialClassInfo,
} from '../common/materials'
import { densityUnit } from '@toolpath/quoting/units'
import { fromInput, priceUnit, stepFor, toInput } from '../common/units'

/** A figure at least zero. Blank means zero, which is what clearing one is meant to say. */
const amount = (raw: string | null): number => {
  const parsed = Number(raw ?? '')
  return Number.isFinite(parsed) ? Math.max(0, parsed) : 0
}

/**
 * The fields of a material: its name, the family it machines as, and what its stock costs and
 * weighs.
 *
 * The family is an ISO 513 class, which names the feeds-and-speeds chart the Engine synthesizes tools
 * against — only the families the kernel models are offered. Picking one fills the price and density
 * with that family's starting figures when they are still unset; both stay editable, a starting
 * point a shop corrects to what it actually pays.
 *
 * Price and density are stored canonical — $/kg and kg/m³, in the account's currency — and shown and
 * typed in the material's own units (per lb and lb/in³ in imperial), at the places `PRECISION` sets.
 */
export const MaterialFields: FC<{
  value: MaterialInput
  disabled?: boolean
  onChange: (next: MaterialInput) => void
}> = ({ value, disabled = false, onChange }) => {
  const [, symbol] = currencyFor(useAccountCurrency().currency)
  const units = value.units

  const setFamily = (family: MaterialClassInfo) =>
    onChange({
      ...value,
      family: family.code,
      pricePerKg: typedOr(value.pricePerKg, family.price),
      density: typedOr(value.density, family.density),
    })

  return (
    <>
      <FormField label="Name">
        <Input
          variant="secondary"
          id="material-name"
          name="name"
          required
          placeholder="6061-T6 plate"
          value={value.name}
          disabled={disabled}
          onValueChange={(next) => onChange({ ...value, name: next ?? '' })}
        />
      </FormField>
      <FormField
        label="Family"
        help={
          <HelpPopover label="About Family" size="sm" popupProps={dropdownProps}>
            Sets the feeds and speeds Toolpath synthesizes tools for, and which per-material tool
            list a library uses. Choosing one fills Price and Density where they are blank.{' '}
            <DocsLink place="settings/materials#family" />
          </HelpPopover>
        }
      >
        <Combobox<MaterialClassInfo>
          items={MATERIAL_OPTIONS}
          value={materialClassInfo(value.family)}
          onValueChange={(family) => {
            if (family) {
              setFamily(family)
            }
          }}
          // Typed as the kit has them, but the combobox hands over null where nothing is chosen.
          itemToStringLabel={(family: MaterialClassInfo | null) => family?.label ?? ''}
          itemToStringValue={(family: MaterialClassInfo | null) => family?.code ?? ''}
          isItemEqualToValue={(a: MaterialClassInfo | null, b: MaterialClassInfo | null) =>
            a?.code === b?.code
          }
          disabled={disabled}
          size="lg"
          variant="secondary"
        >
          <Combobox.Button placeholder="Choose a family" />
          <Combobox.Popover>
            <Combobox.List>
              {(family: MaterialClassInfo) => (
                <Combobox.Item key={family.code} value={family}>
                  {family.label}
                </Combobox.Item>
              )}
            </Combobox.List>
          </Combobox.Popover>
        </Combobox>
      </FormField>
      {/* How the shop buys it, not how anybody reads the page: a price off an invoice per pound is
          typed per pound. Switching reunits the fields in place; the stored figures do not change. */}
      <FormField label="Entered in">
        <Toggle
          value={units}
          onValueChange={(next) => onChange({ ...value, units: next === 'mm' ? 'mm' : 'in' })}
          disabled={disabled}
        >
          <Toggle.Item value="in">Imperial</Toggle.Item>
          <Toggle.Item value="mm">Metric</Toggle.Item>
        </Toggle>
      </FormField>
      <div className="grid grid-cols-2 gap-3">
        <FormField
          label="Price"
          help={
            <HelpPopover label="About Price" size="sm" popupProps={dropdownProps}>
              The cost of the stock: a part’s blank is weighed at the density and priced at this.{' '}
              <DocsLink place="settings/materials#price" />
            </HelpPopover>
          }
        >
          <Input
            variant="secondary"
            id="material-price"
            name="pricePerKg"
            type="number"
            min="0"
            step={stepFor('price', units)}
            textEnd
            prefix={symbol}
            suffix={priceUnit(units)}
            value={String(toInput('price', value.pricePerKg, units))}
            disabled={disabled}
            onValueChange={(next) =>
              onChange({ ...value, pricePerKg: fromInput('price', amount(next), units) })
            }
          />
        </FormField>
        <FormField label="Density">
          <Input
            variant="secondary"
            id="material-density"
            name="density"
            type="number"
            min="0"
            step={stepFor('density', units)}
            textEnd
            suffix={densityUnit(units)}
            value={String(toInput('density', value.density, units))}
            disabled={disabled}
            onValueChange={(next) =>
              onChange({ ...value, density: fromInput('density', amount(next), units) })
            }
          />
        </FormField>
      </div>
    </>
  )
}
