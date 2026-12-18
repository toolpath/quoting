import { Combobox } from '@toolpath/ui'
import { useEffect, useState, type FC } from 'react'
import {
  fetchCustomers,
  saveCustomer,
  setQuoteCustomer,
  type Customer,
  type CustomerFields as Fields,
} from '../api'
import { Modal } from '../common/modal'
import { CustomerFields, isNamed } from './customer-fields'
import { Well } from '../common/well'

const toFields = (customer: Customer): Fields => ({
  firstName: customer.firstName,
  lastName: customer.lastName,
  companyName: customer.companyName,
  email: customer.email,
  phone: customer.phone,
  address: customer.address,
})

/**
 * Who this quote is for.
 *
 * The same shape as the quote's estimate settings, because it is the same question asked about a
 * different record: the picker changes which customer the quote is addressed to, and the fields
 * below edit whichever is picked. Saving does both.
 *
 * Editing here edits the customer, not the quote's copy of one — so a corrected address is
 * corrected everywhere they appear, which is the point of them having a record at all. The dialog
 * says so, for the same reason the estimate settings do: it is the part nobody expects. That it also
 * changes quotes already sent is answered by a snapshot taken at send time, and there is no send
 * history yet to hang one on.
 */
export const CustomerModal: FC<{
  quoteId: string
  current: Customer
  onSaved: () => void
  onClose: () => void
}> = ({ quoteId, current, onSaved, onClose }) => {
  const [customers, setCustomers] = useState<Array<Customer>>([])
  const [loading, setLoading] = useState(true)
  const [selected, setSelected] = useState<Customer>(current)
  const [fields, setFields] = useState<Fields>(toFields(current))
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let cancelled = false
    fetchCustomers()
      .then(({ customers: next }) => {
        if (!cancelled) {
          setCustomers(next)
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Could not load customers.')
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false)
        }
      })
    return () => {
      cancelled = true
    }
  }, [])

  const choose = (customer: Customer) => {
    setSelected(customer)
    setFields(toFields(customer))
  }

  const submit = async () => {
    if (!isNamed(fields)) {
      setError('Enter a company name, or a first and last name.')
      return
    }
    setBusy(true)
    setError(null)
    try {
      /*
        The customer's own details first, then the quote. Every field is sent, cleared ones
        included: this is the whole customer as the form shows it, so a field emptied here has to
        be emptied on the record too.
      */
      await saveCustomer(selected.id, fields)
      if (selected.id !== current.id) {
        await setQuoteCustomer(quoteId, selected.id)
      }
      onSaved()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the customer.')
      setBusy(false)
    }
  }

  return (
    <Modal
      title="Customer"
      submitLabel={busy ? 'Saving…' : 'Save customer'}
      error={error}
      busy={busy}
      onSubmit={() => void submit()}
      onClose={onClose}
    >
      <Combobox<Customer>
        items={customers.length > 0 ? customers : [current]}
        value={selected}
        onValueChange={(customer) => {
          if (customer) {
            choose(customer)
          }
        }}
        itemToStringLabel={(customer) => customer.name}
        itemToStringValue={(customer) => customer.id}
        isItemEqualToValue={(a, b) => a.id === b.id}
        disabled={busy || loading}
        size="lg"
        variant="secondary"
      >
        <Combobox.Button placeholder={loading ? 'Loading customers…' : 'Choose a customer'} />
        <Combobox.Input placeholder="Search customers…" />
        <Combobox.Popover>
          <Combobox.List>
            {(customer: Customer) => (
              <Combobox.Item key={customer.id} value={customer}>
                {customer.name}
              </Combobox.Item>
            )}
          </Combobox.List>
          <Combobox.Empty>No customers found.</Combobox.Empty>
        </Combobox.Popover>
      </Combobox>

      <Well>
        <CustomerFields value={fields} onChange={setFields} />
      </Well>
    </Modal>
  )
}
