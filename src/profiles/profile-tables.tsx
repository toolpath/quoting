import { CaretRightIcon } from '@phosphor-icons/react'
import { Button, EmptyState } from '@toolpath/ui'
import { useState, type FC } from 'react'
import { FEED_OVERRIDE_MESSAGE, feedPercent, parseFeedOverride } from '../estimate/feed-override'
import {
  fetchTemplates,
  machineProfileApi,
  type EstimateProfileInput,
  type EstimateProfileSummary,
  type MachineProfileSummary,
  type MaterialInput,
  type MaterialSummary,
} from '../api'
import { useAccountCurrency } from '../account/currency-context'
import { money } from '../common/currencies'
import { MATERIAL_OPTIONS, materialClassInfo, typedOr } from '../common/materials'
import { densityUnit, type Units } from '@toolpath/quoting/units'
import { fromInput, priceUnit, toInput } from '../common/units'
import { useUnits } from '../common/units-context'
import { startingSummary } from '../quotes/offer'
import { parseAmount, parseName, type AmountRule } from './profile-cells'
import { DeliveryPanel } from './profile-delivery-panel'
import { ProfileLineItemsPanel } from './profile-line-items-panel'
import { LIST_ROW, onListKeyDown } from '../common/list-nav'
import { Loading } from '../common/loading'
import { MachineDialog } from './machine-dialog'
import { ESTIMATE_KIND, MATERIAL_KIND } from './profile-kinds'
import { ProfilePanelCell, ProfileTable, type Applied, type ProfileColumn } from './profile-table'
import { useProfiles } from './use-profiles'

/** The name column every table opens with. */
const nameColumn = <Summary extends { name: string }, Input extends { name: string }>(
  placeholder: string,
): ProfileColumn<Summary, Input> => ({
  field: 'name',
  label: 'Name',
  width: 'min-w-32',
  text: (profile) => profile.name || placeholder,
  edit: {
    kind: 'text',
    raw: (profile) => profile.name,
    apply: (raw, input): Applied<Input> => {
      const name = parseName(raw)
      return typeof name === 'string' ? { input: { ...input, name } } : name
    },
  },
})

/** A figure typed in the column's terms and stored as `store` makes it. */
const amountEdit = <Input,>(
  rule: AmountRule,
  set: (input: Input, value: number) => Input,
): ((raw: string, input: Input) => Applied<Input>) => {
  return (raw, input) => {
    const value = parseAmount(raw, rule)
    return typeof value === 'string' ? { error: value } : { input: set(input, value) }
  }
}

const MONEY: AmountRule = { min: 0, places: 2 }

/** What new quotes start with: the profile's ticked deliveries, edited in a panel under the row. */
const NEW_QUOTES_COLUMN: ProfileColumn<EstimateProfileSummary, EstimateProfileInput> = {
  field: 'deliveries',
  label: 'New quotes start with',
  width: 'min-w-28 whitespace-nowrap',
  fill: true,
  text: (profile) => startingSummary(profile.deliveries),
  edit: {
    kind: 'panel',
    cell: (said, summary, open, onToggle) => (
      <ProfilePanelCell
        said={said}
        summary={summary}
        open={open}
        onToggle={onToggle}
        action="Edit delivery options"
      />
    ),
    panel: (profile, save) => (
      <DeliveryPanel
        profileName={profile.name}
        deliveries={profile.deliveries}
        onChange={(deliveries) => save({ ...ESTIMATE_KIND.toInput(profile), deliveries })}
      />
    ),
  },
}

const DEFAULT_LINE_ITEMS_COLUMN: ProfileColumn<EstimateProfileSummary, EstimateProfileInput> = {
  field: 'defaultLineItems',
  label: 'Default line items',
  width: 'min-w-24 whitespace-nowrap',
  text: (profile) => {
    const count = profile.defaultLineItems?.length ?? 0
    if (count === 0) {
      return 'None'
    }
    return count === 1 ? '1 item' : `${count} items`
  },
  edit: {
    kind: 'panel',
    cell: (said, summary, open, onToggle) => (
      <ProfilePanelCell
        said={said}
        summary={summary}
        open={open}
        onToggle={onToggle}
        action="Edit default line items"
      />
    ),
    panel: (profile, save) => (
      <ProfileLineItemsPanel
        profileName={profile.name}
        items={profile.defaultLineItems ?? []}
        onSave={(defaultLineItems) => save({ ...ESTIMATE_KIND.toInput(profile), defaultLineItems })}
      />
    ),
  },
}

/**
 * Standing in for no template: the workspace's default, whichever that is when the quote is sent.
 */
const WORKSPACE_DEFAULT = { id: '', name: 'Default template' }

/** Estimate profiles: the shop's rates, and the email template each one's quotes are sent with. */
export const EstimateProfileTable: FC = () => {
  const { currency } = useAccountCurrency()
  const templates = useProfiles(fetchTemplates)
  const options = [WORKSPACE_DEFAULT, ...templates.profiles]

  const rate = (
    field: 'machiningRatePerHour' | 'setupCost' | 'nre',
    label: string,
    suffix = '',
  ): ProfileColumn<EstimateProfileSummary, EstimateProfileInput> => ({
    field,
    label,
    numeric: true,
    width: 'min-w-16 whitespace-nowrap',
    text: (profile) => `${money(profile[field], currency)}${suffix}`,
    edit: {
      kind: 'text',
      raw: (profile) => profile[field],
      apply: amountEdit(MONEY, (input, value) => ({ ...input, [field]: value })),
    },
  })

  return (
    <ProfileTable<EstimateProfileSummary, EstimateProfileInput>
      kind={ESTIMATE_KIND}
      blank={() => ESTIMATE_KIND.blank('in')}
      columns={[
        { ...nameColumn('Unnamed'), max: 'max-w-56' },
        rate('machiningRatePerHour', 'Machining', '/hr'),
        {
          field: 'feedOverride',
          label: 'Feed override',
          numeric: true,
          width: 'min-w-16 whitespace-nowrap',
          text: (profile) => feedPercent(profile.feedOverride),
          edit: {
            kind: 'text',
            raw: (profile) => Math.round(profile.feedOverride * 1000) / 10,
            apply: (raw, input) => {
              const feedOverride = parseFeedOverride(raw)
              return feedOverride === null
                ? { error: FEED_OVERRIDE_MESSAGE }
                : { input: { ...input, feedOverride } }
            },
          },
        },
        rate('setupCost', 'Setup'),
        rate('nre', 'NRE'),
        NEW_QUOTES_COLUMN,
        DEFAULT_LINE_ITEMS_COLUMN,
        {
          field: 'templateId',
          label: 'Email template',
          width: 'min-w-28',
          text: (profile) =>
            options.find((option) => option.id === (profile.templateId ?? ''))?.name ??
            (templates.loading ? 'Loading…' : WORKSPACE_DEFAULT.name),
          edit: {
            kind: 'choice',
            options,
            loading: templates.loading,
            current: (profile) => profile.templateId ?? '',
            apply: (id, input) => ({ ...input, templateId: id || null }),
          },
        },
      ]}
    />
  )
}

/**
 * Machines: a list of their names, each opening its dialog (`MachineDialog`) — how fast its spindle
 * turns, how long a tool change takes, its processes and tilt — and Add machine, a new one's.
 */
export const MachineProfileTable: FC = () => {
  const { profiles, loading, error, reload } = useProfiles(machineProfileApi.list)
  const [open, setOpen] = useState<MachineProfileSummary | 'new' | null>(null)
  return (
    <div className="max-w-lg">
      <div className="mb-3 flex items-center justify-end gap-2">
        <h2 className="mr-auto text-sm font-semibold text-gray-600 dark:text-zinc-100">Machines</h2>
        <Button variant="secondary" onClick={() => setOpen('new')}>
          Add machine
        </Button>
      </div>
      {error ? (
        <p role="alert" className="mb-2 text-sm text-danger">
          {error}
        </p>
      ) : null}
      {loading ? (
        <Loading />
      ) : profiles.length === 0 ? (
        <EmptyState size="compact" title="None yet" />
      ) : (
        <div role="presentation" onKeyDown={onListKeyDown}>
          <ul aria-label="Machines" className="flex flex-col gap-1.5">
            {profiles.map((machine) => (
              <li key={machine.id}>
                <button
                  type="button"
                  {...LIST_ROW}
                  onClick={() => setOpen(machine)}
                  className="flex w-full items-center gap-2 rounded-lg border border-gray-100 bg-white px-3 py-2 text-left text-sm font-semibold text-gray-600 hover:bg-gray-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info/75 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
                >
                  <span className="min-w-0 flex-1 truncate">{machine.name}</span>
                  <CaretRightIcon className="size-3.5 shrink-0 text-gray-300" aria-hidden />
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {open !== null ? (
        <MachineDialog
          machine={open === 'new' ? null : open}
          onClose={() => setOpen(null)}
          onDone={() => {
            setOpen(null)
            reload()
          }}
        />
      ) : null}
    </div>
  )
}

/**
 * Materials, with price and density in each material's own units — per pound and lb/in³, or per
 * kilogram and kg/m³ — the way the shop buys it, switched from the row's menu. A new one starts in
 * the reader's units. The stored figures are canonical either way, so switching changes only how
 * the row reads and is typed in.
 */
export const MaterialTable: FC = () => {
  const { currency } = useAccountCurrency()
  const { units } = useUnits()

  const figure = (
    field: 'pricePerKg' | 'density',
    quantity: 'price' | 'density',
    label: string,
    show: (shown: number, units: Units) => string,
  ): ProfileColumn<MaterialSummary, MaterialInput> => ({
    field,
    label,
    numeric: true,
    text: (material) => show(toInput(quantity, material[field], material.units), material.units),
    edit: {
      kind: 'text',
      raw: (material) => toInput(quantity, material[field], material.units),
      apply: amountEdit({ min: 0 }, (input, value) => ({
        ...input,
        [field]: fromInput(quantity, value, input.units),
      })),
    },
  })

  return (
    <ProfileTable<MaterialSummary, MaterialInput>
      kind={MATERIAL_KIND}
      blank={() => MATERIAL_KIND.blank(units)}
      menuItems={(material, save) => [
        material.units === 'in'
          ? {
              label: 'Use metric',
              onClick: () =>
                save({ ...MATERIAL_KIND.toInput(material), units: 'mm' }, 'pricePerKg'),
            }
          : {
              label: 'Use imperial',
              onClick: () =>
                save({ ...MATERIAL_KIND.toInput(material), units: 'in' }, 'pricePerKg'),
            },
      ]}
      columns={[
        nameColumn('Unnamed'),
        {
          field: 'family',
          label: 'Family',
          width: 'min-w-48',
          text: (material) => materialClassInfo(material.family)?.label ?? material.family,
          edit: {
            kind: 'choice',
            options: MATERIAL_OPTIONS.map((family) => ({ id: family.code, name: family.label })),
            current: (material) => material.family,
            // A family's starting figures only where the material has none of its own, as the dialog does.
            apply: (code, input) => {
              const family = materialClassInfo(code)
              return {
                ...input,
                family: code,
                pricePerKg: typedOr(input.pricePerKg, family?.price ?? 0),
                density: typedOr(input.density, family?.density ?? 0),
              }
            },
          },
        },
        figure(
          'pricePerKg',
          'price',
          'Price',
          (shown, at) => `${money(shown, currency)}${priceUnit(at)}`,
        ),
        figure('density', 'density', 'Density', (shown, at) => `${shown} ${densityUnit(at)}`),
      ]}
    />
  )
}
