import { Button, Combobox, HelpPopover, Input, TextArea, FormField } from '@toolpath/ui'
import { useEffect, useState, type FC } from 'react'
import { fetchBusiness, saveBusiness, type BusinessStatus } from '../api'
import { COUNTRIES, type Country } from '../common/countries'
import { DEFAULT_CURRENCY } from '../common/currencies'
import { CurrencyPicker } from '../common/currency-picker'
import { dropdownProps, Modal } from '../common/modal'
import { DocsLink } from '../docs/docs-link'
import { useSlots } from '../slots'
import { useAccountCurrency } from './currency-context'

/** The business form's state and its save, shared by Settings → Account Settings and the quote's dialog. */
export const useBusinessForm = (onSaved?: () => void) => {
  const [business, setBusiness] = useState<BusinessStatus | null>(null)
  const [name, setName] = useState('')
  const [address, setAddress] = useState('')
  const [email, setEmail] = useState('')
  const [country, setCountry] = useState('')
  const [currency, setCurrency] = useState(DEFAULT_CURRENCY)
  const account = useAccountCurrency()
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState(false)
  const [reload, setReload] = useState(0)

  useEffect(() => {
    let cancelled = false
    fetchBusiness()
      .then((next) => {
        if (!cancelled) {
          setBusiness(next)
          setName(next.name ?? '')
          setAddress(next.address ?? '')
          setEmail(next.email ?? '')
          setCountry(next.country ?? '')
          setCurrency(next.currency)
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Could not load the business.')
        }
      })
    return () => {
      cancelled = true
    }
  }, [reload])

  const submit = async () => {
    setBusy(true)
    setError(null)
    setSaved(false)
    try {
      const next = await saveBusiness({
        name: name.trim() || null,
        address: address.trim() || null,
        email: email.trim() || null,
        country: country || null,
        currency,
      })
      setBusiness(next)
      // Every rate, material and total on screen is in it, so they follow at once.
      account.setCurrency(next.currency)
      setSaved(true)
      onSaved?.()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the business.')
    } finally {
      setBusy(false)
    }
  }

  return {
    business,
    fields: { name, address, email, country, currency },
    setName,
    setAddress,
    setEmail,
    setCountry,
    setCurrency,
    error,
    busy,
    saved,
    submit,
    /** Read the business again — after the payments section changed the account. */
    refresh: () => setReload((count) => count + 1),
  }
}

export type BusinessForm = ReturnType<typeof useBusinessForm>

/**
 * The business: the name and address every quote is from, and — with payouts — the account it is
 * paid into.
 *
 * One form for both because they are one fact. What is typed here heads every quote the business
 * sends, and it is what its payment account is opened with, so the letterhead is not edited on the
 * quote itself: the document shows it and this is where it changes.
 *
 * With payouts, saving with a country is what opens the payment account, and the app's
 * `BusinessPayments` slot shows where it stands beneath the form. Without them that section is
 * absent: the deployment's own Stripe keys take the money and there is nothing to set up here.
 */
export const BusinessFields: FC<{ form: BusinessForm }> = ({ form }) => {
  const { business, fields, busy } = form
  const { BusinessPayments } = useSlots()
  // Fixed once an account exists: Stripe does not move one, and the server refuses the change.
  const countryFixed = business?.countryFixed ?? false
  const loading = business === null

  return (
    <>
      <FormField label="Business name">
        <Input
          id="business-name"
          name="name"
          variant="secondary"
          value={fields.name}
          disabled={busy || loading}
          onValueChange={(next) => form.setName(next ?? '')}
        />
      </FormField>
      <FormField label="Address">
        <TextArea
          id="business-address"
          name="address"
          variant="secondary"
          rows={3}
          value={fields.address}
          disabled={busy || loading}
          onValueChange={form.setAddress}
        />
      </FormField>
      <FormField label="Email">
        <Input
          id="business-email"
          name="email"
          type="email"
          variant="secondary"
          value={fields.email}
          disabled={busy || loading}
          onValueChange={(next) => form.setEmail(next ?? '')}
        />
      </FormField>
      <FormField
        label="Country"
        help={
          <HelpPopover label="About Country" size="sm" popupProps={dropdownProps}>
            Where the business is. Fixed once a payment account is opened in it, because Stripe does
            not move one. <DocsLink place="settings/account#country" />
          </HelpPopover>
        }
      >
        {/* Searched rather than scrolled, like the currency: forty-odd entries is a list to type
            into. Locked once an account has been opened in it. */}
        <Combobox<Country>
          items={COUNTRIES}
          value={COUNTRIES.find(([code]) => code === fields.country) ?? null}
          onValueChange={(next) => form.setCountry(next?.[0] ?? '')}
          itemToStringLabel={(item: Country | null) => item?.[1] ?? ''}
          itemToStringValue={(item: Country | null) => item?.[0] ?? ''}
          isItemEqualToValue={(a: Country | null, b: Country | null) => a?.[0] === b?.[0]}
          disabled={busy || loading || countryFixed}
          size="lg"
          variant="secondary"
        >
          <Combobox.Button placeholder="Choose a country" />
          <Combobox.Input placeholder="Search countries…" />
          <Combobox.Popover>
            <Combobox.List>
              {(item: Country) => (
                <Combobox.Item key={item[0]} value={item}>
                  {item[1]}
                </Combobox.Item>
              )}
            </Combobox.List>
            <Combobox.Empty>No countries found.</Combobox.Empty>
          </Combobox.Popover>
        </Combobox>
      </FormField>
      <FormField
        label="Currency"
        help={
          <HelpPopover label="About Currency" size="sm" popupProps={dropdownProps}>
            Every rate, material price and total you enter is in this currency. A quote has one
            currency. <DocsLink place="settings/account#currency" />
          </HelpPopover>
        }
      >
        {/* The account's one currency: every rate, material price and total it quotes is in it. */}
        <CurrencyPicker
          value={fields.currency}
          disabled={busy || loading}
          onChange={form.setCurrency}
        />
      </FormField>

      {BusinessPayments && business?.payouts != null ? (
        <BusinessPayments status={business.payouts} busy={busy} onChanged={form.refresh} />
      ) : null}
    </>
  )
}

/**
 * The business on Settings → Account Settings: the same form, saved in place.
 */
export const BusinessProfile: FC = () => {
  const form = useBusinessForm()
  return (
    <form
      className="space-y-4 rounded-xl border border-gray-100 bg-white p-6 dark:border-zinc-800 dark:bg-zinc-900"
      onSubmit={(event) => {
        event.preventDefault()
        void form.submit()
      }}
    >
      <BusinessFields form={form} />
      {form.error ? (
        <p role="alert" className="text-sm text-danger">
          {form.error}
        </p>
      ) : null}
      <div className="flex justify-end">
        <Button type="submit" disabled={form.busy || form.business === null}>
          {form.busy ? 'Saving…' : form.saved ? 'Saved' : 'Save'}
        </Button>
      </div>
    </form>
  )
}

/** The business as a dialog — for the quote, where leaving the page to change it would lose it. */
export const BusinessModal: FC<{
  onClose: () => void
  /** The letterhead changed, so whatever is showing it should read it again. */
  onSaved?: () => void
}> = ({ onClose, onSaved }) => {
  const form = useBusinessForm(onSaved)
  return (
    <Modal
      title="Business"
      submitLabel={form.busy ? 'Saving…' : form.saved ? 'Saved' : 'Save'}
      error={form.error}
      busy={form.busy}
      onSubmit={() => void form.submit()}
      onClose={onClose}
    >
      <BusinessFields form={form} />
    </Modal>
  )
}
