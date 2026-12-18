import { useState, type FC } from 'react'
import { createCustomer, saveCustomer, type Customer, type CustomerFields as Fields } from '../api'
import { Modal } from '../common/modal'
import { CustomerFields, EMPTY_CUSTOMER, isNamed } from './customer-fields'

const toFields = (customer: Customer): Fields => ({
  firstName: customer.firstName,
  lastName: customer.lastName,
  companyName: customer.companyName,
  email: customer.email,
  phone: customer.phone,
  address: customer.address,
})

/**
 * One customer, created or edited from the customer list.
 *
 * The same shape as the profile editor: null means a new one, and the same fields serve both, so
 * the two forms cannot come to disagree about what a customer is.
 *
 * Unlike the dialog reached from a quote, this one only edits the customer — there is no quote in
 * front of it to re-address. It says the edit reaches every quote for them anyway, because that is
 * the part nobody expects and the reason to correct an address here rather than on one quote.
 */
export const CustomerEditModal: FC<{
  customer: Customer | null
  onSaved: () => void
  onClose: () => void
}> = ({ customer, onSaved, onClose }) => {
  const [fields, setFields] = useState<Fields>(customer ? toFields(customer) : EMPTY_CUSTOMER)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const submit = async () => {
    if (!isNamed(fields)) {
      setError('Enter a company name, or a first and last name.')
      return
    }
    setBusy(true)
    setError(null)
    try {
      // Every field is sent, cleared ones included: this is the whole customer as the form shows
      // it, so a field emptied here has to be emptied on the record too.
      await (customer ? saveCustomer(customer.id, fields) : createCustomer(fields))
      onSaved()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the customer.')
      setBusy(false)
    }
  }

  return (
    <Modal
      title={customer ? 'Edit customer' : 'New customer'}
      submitLabel={busy ? 'Saving…' : 'Save customer'}
      error={error}
      busy={busy}
      onSubmit={() => void submit()}
      onClose={onClose}
    >
      <CustomerFields value={fields} onChange={setFields} focusFirst />
      {customer ? (
        <p className="pt-1 text-xs text-gray-300 dark:text-zinc-400">
          Changing these updates every quote for them.
        </p>
      ) : null}
    </Modal>
  )
}
