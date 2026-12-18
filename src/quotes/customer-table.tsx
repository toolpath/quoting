import { useState, type FC } from 'react'
import {
  createCustomer,
  deleteCustomer,
  fetchCustomers,
  saveCustomer,
  type Customer,
  type CustomerFields,
} from '../api'
import { contactName, displayName } from '../common/customer-name'
import {
  ProfileTable,
  type Naming,
  type ProfileColumn,
  type TableSource,
} from '../profiles/profile-table'
import { CustomerEditModal } from './customer-edit-modal'
import { DeleteCustomerDialog } from './delete-customer-dialog'

const toFields = ({
  firstName,
  lastName,
  companyName,
  email,
  phone,
  address,
}: Customer): CustomerFields => ({ firstName, lastName, companyName, email, phone, address })

/** A customer as the server would list it, from what was just saved: the names it derives too. */
const customerOf = (id: string, fields: CustomerFields): Customer => ({
  id,
  ...fields,
  name: displayName(fields),
  contact: contactName(fields),
})

const CUSTOMERS: TableSource<Customer, CustomerFields> = {
  noun: 'customer',
  api: {
    list: async () => (await fetchCustomers()).customers,
    create: async (fields) => customerOf((await createCustomer(fields)).id, fields),
    update: async (id, fields) => {
      await saveCustomer(id, fields)
      return customerOf(id, fields)
    },
    remove: deleteCustomer,
  },
  toInput: toFields,
}

/**
 * A customer is named by its company, or by the person when there is none — so a new or copied
 * one is renamed there: the company, or the person's last name.
 */
const BY_COMPANY: Naming<CustomerFields> = {
  field: 'companyName',
  get: displayName,
  set: (fields, name) => {
    const first = fields.firstName?.trim()
    if (!fields.companyName && first && contactName(fields) && name.startsWith(`${first} `)) {
      return { ...fields, lastName: name.slice(first.length + 1) }
    }
    return { ...fields, companyName: name }
  },
}

const EMPTY: CustomerFields = {
  firstName: null,
  lastName: null,
  companyName: null,
  email: null,
  phone: null,
  address: null,
}

/** Blank is none. */
const optional = (raw: string): string | null => raw.trim() || null

const textColumn = (
  field: 'companyName' | 'email' | 'phone',
  label: string,
  width: string,
): ProfileColumn<Customer, CustomerFields> => ({
  field,
  label,
  width,
  text: (customer) => customer[field] ?? '—',
  edit: {
    kind: 'text',
    raw: (customer) => customer[field] ?? '',
    apply: (raw, fields) => ({ input: { ...fields, [field]: optional(raw) } }),
  },
})

const COLUMNS: ReadonlyArray<ProfileColumn<Customer, CustomerFields>> = [
  textColumn('companyName', 'Company', 'min-w-40'),
  {
    field: 'contact',
    label: 'Contact',
    width: 'min-w-36',
    text: (customer) => customer.contact ?? '—',
    edit: {
      kind: 'text',
      raw: (customer) => customer.contact ?? '',
      // One cell for the person: the first word is their first name, the rest their last.
      apply: (raw, fields) => {
        const [first = '', ...rest] = raw.trim().split(/\s+/)
        return {
          input: { ...fields, firstName: optional(first), lastName: optional(rest.join(' ')) },
        }
      },
    },
  },
  textColumn('email', 'Email', 'min-w-48'),
  textColumn('phone', 'Phone', 'min-w-32'),
]

/**
 * The workspace's customers — Settings → Customers — as a table edited where it stands: company,
 * the person to address, and how to reach them. The address and the rest open in the customer's
 * dialog, from the row's Edit details button.
 *
 * Customers are shared by every quote addressed to them, so this is where a moved company or a new
 * contact is fixed once rather than on each quote. Deleting one with quotes is refused by the
 * server, which says how many are in the way.
 */
export const CustomerTable: FC = () => {
  const [editing, setEditing] = useState<{ customer: Customer; reload: () => void } | null>(null)

  return (
    <>
      <ProfileTable<Customer, CustomerFields>
        kind={CUSTOMERS}
        columns={COLUMNS}
        blank={() => EMPTY}
        naming={BY_COMPANY}
        deleteDialog={(customer) => <DeleteCustomerDialog name={customer.name} />}
        rowButton={(customer, reload) => ({
          label: 'Edit details',
          onClick: () => setEditing({ customer, reload }),
        })}
      />
      {editing ? (
        <CustomerEditModal
          customer={editing.customer}
          onSaved={() => {
            editing.reload()
            setEditing(null)
          }}
          onClose={() => setEditing(null)}
        />
      ) : null}
    </>
  )
}
