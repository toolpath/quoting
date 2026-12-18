import { Combobox, HelpPopover, Input, Toggle, FormField } from '@toolpath/ui'
import { useEffect, useState, type FC } from 'react'
import {
  createQuote,
  estimateProfileApi,
  fetchCustomers,
  type Customer,
  type CustomerFields as Fields,
  type EstimateProfileSummary,
} from '../api'
import { ProfilePicker } from '../profiles/profile-picker'
import { useProfiles } from '../profiles/use-profiles'
import { dropdownProps, Modal } from '../common/modal'
import { DocsLink } from '../docs/docs-link'
import { Well } from '../common/well'
import { CustomerFields, EMPTY_CUSTOMER, isNamed } from './customer-fields'

interface Props {
  onCreated: (quoteId: string) => void
  onClose: () => void
}

/**
 * Opening a quote: what the shop calls it, and who it is for.
 *
 * A quote is always for a customer, so the only question is whether that customer is already on
 * file. A workspace with none is never asked — there is nothing to pick from, so the choice would
 * be between one real option and an empty list, and the form goes straight to the new-customer
 * fields.
 *
 * The reference is optional and never generated. Shops number their work in ways this app has no
 * business inventing, and a made-up `ABC-1234` would sit on the page looking like theirs.
 */
export const NewQuoteModal: FC<Props> = ({ onCreated, onClose }) => {
  const [customers, setCustomers] = useState<Array<Customer> | null>(null)
  const [existing, setExisting] = useState<Customer | null>(null)
  const [creatingCustomer, setCreatingCustomer] = useState(false)
  const [fields, setFields] = useState<Fields>(EMPTY_CUSTOMER)
  const [reference, setReference] = useState('')
  const [dueAt, setDueAt] = useState('')
  const estimates = useProfiles(estimateProfileApi.list)
  const [chosenEstimate, setEstimate] = useState<EstimateProfileSummary | null>(null)
  // The workspace's first, which for most is the only one, until somebody chooses.
  const estimate = chosenEstimate ?? estimates.profiles[0] ?? null
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let cancelled = false
    fetchCustomers()
      .then(({ customers: next }) => {
        if (!cancelled) {
          setCustomers(next)
          // Nothing to choose from means there is no choice to offer.
          setCreatingCustomer(next.length === 0)
          setExisting(next[0] ?? null)
        }
      })
      .catch(() => {
        if (!cancelled) {
          setCustomers([])
          setCreatingCustomer(true)
        }
      })
    return () => {
      cancelled = true
    }
  }, [])

  const submit = async () => {
    if (creatingCustomer && !isNamed(fields)) {
      setError('Enter a company name, or a first and last name.')
      return
    }
    const customer = creatingCustomer
      ? fields
      : existing === null
        ? null
        : { customerId: existing.id }
    if (customer === null) {
      setError('Choose a customer.')
      return
    }
    setBusy(true)
    setError(null)
    try {
      const quote = await createQuote({
        ...customer,
        reference: reference.trim() || null,
        dueAt: dueAt || null,
        estimateProfileId: estimate?.id ?? null,
      })
      onCreated(quote.id)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create the quote.')
      setBusy(false)
    }
  }

  return (
    <Modal
      title="New quote"
      submitLabel="Create quote"
      error={error ?? estimates.error}
      busy={busy}
      onSubmit={() => void submit()}
      onClose={onClose}
    >
      <QuoteIdFields
        reference={reference}
        dueAt={dueAt}
        onReference={setReference}
        onDueAt={setDueAt}
      />

      <ProfilePicker
        label="Estimate profile"
        noun="estimate profile"
        profiles={estimates.profiles}
        value={estimate}
        loading={estimates.loading}
        disabled={busy}
        onChange={setEstimate}
      />

      <CustomerChoice
        customers={customers}
        creating={creatingCustomer}
        onCreating={setCreatingCustomer}
        existing={existing}
        onExisting={setExisting}
        fields={fields}
        onFields={setFields}
      />
    </Modal>
  )
}

/** A new quote's own number and due date, both optional. */
export const QuoteIdFields: FC<{
  reference: string
  dueAt: string
  onReference: (reference: string) => void
  onDueAt: (dueAt: string) => void
}> = ({ reference, dueAt, onReference, onDueAt }) => (
  <>
    <FormField label="Quote ID">
      <Input
        variant="secondary"
        id="reference"
        name="reference"
        placeholder="Your own number — leave blank if you have none"
        value={reference}
        onValueChange={(value) => onReference(value ?? '')}
      />
    </FormField>
    <FormField
      label="Due date"
      help={
        <HelpPopover label="About Due date" size="sm" popupProps={dropdownProps}>
          An internal date for your own planning, not a deadline for the customer. Expires, on the
          quote document, is when the customer link stops taking orders.{' '}
          <DocsLink place="quote-document#expiry-and-addresses" />
        </HelpPopover>
      }
    >
      <Input
        variant="secondary"
        id="dueAt"
        name="dueAt"
        type="date"
        value={dueAt}
        onValueChange={(value) => onDueAt(value ?? '')}
      />
    </FormField>
  </>
)

/**
 * Who a new quote is for: a customer on file, picked, or a new one's fields. With none on file
 * (`customers` empty), only the fields.
 */
export const CustomerChoice: FC<{
  customers: Array<Customer> | null
  creating: boolean
  onCreating: (creating: boolean) => void
  existing: Customer | null
  onExisting: (customer: Customer | null) => void
  fields: Fields
  onFields: (fields: Fields) => void
}> = ({ customers, creating, onCreating, existing, onExisting, fields, onFields }) => (
  <Well>
    {(customers?.length ?? 0) > 0 ? (
      <span>
        <Toggle
          value={creating ? 'new' : 'existing'}
          onValueChange={(value) => onCreating(value === 'new')}
          size="lg"
        >
          <Toggle.Item value="existing">Existing customer</Toggle.Item>
          <Toggle.Item value="new">New customer</Toggle.Item>
        </Toggle>
      </span>
    ) : null}

    {creating ? (
      <CustomerFields value={fields} onChange={onFields} focusFirst />
    ) : (
      <FormField label="Customer">
        <Combobox<Customer>
          items={customers ?? []}
          value={existing}
          onValueChange={(customer) => onExisting(customer)}
          itemToStringLabel={(customer) => customer.name}
          itemToStringValue={(customer) => customer.id}
          isItemEqualToValue={(a, b) => a.id === b.id}
          size="lg"
          variant="secondary"
        >
          <Combobox.Button placeholder="Choose a customer" />
          <Combobox.Popover>
            <Combobox.List>
              {(customer: Customer) => (
                <Combobox.Item key={customer.id} value={customer}>
                  <span className="flex items-baseline gap-2">
                    {customer.name}
                    {/* The person, when the label is the company they are at. */}
                    {customer.contact ? (
                      <span className="truncate text-xs text-gray-300 dark:text-zinc-400">
                        {customer.contact}
                      </span>
                    ) : null}
                  </span>
                </Combobox.Item>
              )}
            </Combobox.List>
          </Combobox.Popover>
        </Combobox>
      </FormField>
    )}
  </Well>
)
