import { HelpPopover, Input, FormField } from '@toolpath/ui'
import { useState, type FC, type ReactNode } from 'react'
import {
  FEED_OVERRIDE_HELP,
  FEED_OVERRIDE_MESSAGE,
  parseFeedOverride,
} from '../estimate/feed-override'
import { fetchTemplates, type EstimateProfileInput } from '../api'
import { useAccountCurrency } from '../account/currency-context'
import { currencyFor } from '../common/currencies'
import { dropdownProps } from '../common/modal'
import { DocsLink } from '../docs/docs-link'
import { ProfilePicker } from './profile-picker'
import { useProfiles } from './use-profiles'

/** A money field. Blank means zero, which is what clearing one is meant to say. */
const amount = (raw: string | null): number => {
  const parsed = Number(raw ?? '')
  return Number.isFinite(parsed) ? Math.max(0, parsed) : 0
}

/**
 * Standing in for no template: the workspace's default, whichever that is when the quote is sent.
 */
const WORKSPACE_DEFAULT = { id: '', name: 'Default template' }

/**
 * The fields of an estimate profile: the shop's rates, in the account's currency, and the email
 * template its quotes are sent with. What stock costs is each material's; what money it is all in
 * is the account's.
 *
 * Numbers are `type="number"` with `min="0"`, so a negative rate is refused by the browser before it
 * can be sent — there is no such thing as an hour of machining that pays the customer.
 */
export const EstimateProfileFields: FC<{
  value: EstimateProfileInput
  disabled?: boolean
  onChange: (next: EstimateProfileInput) => void
}> = ({ value, disabled = false, onChange }) => {
  const [feedDraft, setFeedDraft] = useState(() =>
    String(Math.round((value.feedOverride ?? 1) * 1000) / 10),
  )
  const [, symbol] = currencyFor(useAccountCurrency().currency)
  const templates = useProfiles(fetchTemplates)
  const templateOptions = [WORKSPACE_DEFAULT, ...templates.profiles]

  /** A rate, in cents: the columns keep two places, so the field steps by them too. */
  const rate = (
    key: 'machiningRatePerHour' | 'setupCost' | 'nre',
    label: string,
    help: ReactNode,
    suffix?: string,
  ) => (
    <FormField label={label} help={help}>
      <Input
        variant="secondary"
        id={`estimate-profile-${key}`}
        name={key}
        type="number"
        min="0"
        step="0.01"
        textEnd
        prefix={symbol}
        suffix={suffix}
        value={String(value[key])}
        disabled={disabled}
        onValueChange={(next) => onChange({ ...value, [key]: Number(amount(next).toFixed(2)) })}
      />
    </FormField>
  )

  return (
    <>
      <FormField label="Name">
        <Input
          variant="secondary"
          id="estimate-profile-name"
          name="name"
          required
          placeholder="Standard"
          value={value.name}
          disabled={disabled}
          onValueChange={(next) => onChange({ ...value, name: next ?? '' })}
        />
      </FormField>
      <div className="grid grid-cols-2 gap-3">
        {rate(
          'machiningRatePerHour',
          'Machining rate',
          <HelpPopover label="About Machining rate" size="sm" popupProps={dropdownProps}>
            What an hour of machining costs: each operation’s time is charged at this rate.{' '}
            <DocsLink place="settings/estimates#machining-rate" />
          </HelpPopover>,
          '/hr',
        )}
        {rate(
          'setupCost',
          'Cost per setup',
          <HelpPopover label="About Cost per setup" size="sm" popupProps={dropdownProps}>
            Charged once for each setup in the plan, however many parts are made, so a longer run
            costs less each. <DocsLink place="settings/estimates#cost-per-setup" />
          </HelpPopover>,
        )}
        {rate(
          'nre',
          'NRE',
          <HelpPopover label="About NRE" size="sm" popupProps={dropdownProps}>
            A one-time charge for the part, however many are made. A quote option can type over it.{' '}
            <DocsLink place="settings/estimates#nre" />
          </HelpPopover>,
        )}
        <FormField
          label="Feed override"
          help={
            <HelpPopover label="About Feed override" size="sm" popupProps={dropdownProps}>
              {FEED_OVERRIDE_HELP} <DocsLink place="settings/estimates#feed-override" />
            </HelpPopover>
          }
        >
          <Input
            variant="secondary"
            id="estimate-profile-feedOverride"
            name="feedOverride"
            inputMode="decimal"
            suffix="%"
            textEnd
            required
            value={feedDraft}
            disabled={disabled}
            onValueChange={(raw) => {
              const text = raw ?? ''
              setFeedDraft(text)
              const feedOverride = parseFeedOverride(text)
              onChange({ ...value, feedOverride: feedOverride ?? Number.NaN })
            }}
            onChange={(event) =>
              event.currentTarget.setCustomValidity(
                parseFeedOverride(event.currentTarget.value) === null ? FEED_OVERRIDE_MESSAGE : '',
              )
            }
          />
        </FormField>
      </div>
      <ProfilePicker
        label="Email template"
        noun="template"
        profiles={templateOptions}
        value={templateOptions.find((template) => template.id === (value.templateId ?? '')) ?? null}
        loading={templates.loading}
        disabled={disabled}
        onChange={(template) => onChange({ ...value, templateId: template.id || null })}
      />
    </>
  )
}
