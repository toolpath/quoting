import { Input, TextArea, FormField } from '@toolpath/ui'
import type { FC } from 'react'
import type { CustomerFields as Fields } from '../api'
import { focusOnMount } from '../common/focus-on-mount'

interface Props {
  value: Fields
  onChange: (value: Fields) => void
  /** Puts the caret in the first field: for fields that appear because the person asked for them. */
  focusFirst?: boolean
}

/**
 * The inputs a customer is made of, shared by creating one and editing one.
 *
 * One component rather than two copies, because the two forms have to agree about what a customer
 * *is* — a divergence here would be a field you could set on creation and never edit again.
 *
 * None of the three names is marked required. A company on its own is a customer and so is a
 * person with no company; what is required is having *some* name, which is a rule about the three
 * together and lives with the code that reads them as one.
 */
export const CustomerFields: FC<Props> = ({ value, onChange, focusFirst = false }) => {
  const set = (patch: Partial<Fields>) => onChange({ ...value, ...patch })
  /** A cleared field is no value, not an empty one. */
  const orNull = (text: string | null): string | null => (text === '' ? null : text)

  return (
    <>
      <FormField label="Company">
        <Input
          variant="secondary"
          id="companyName"
          name="companyName"
          ref={focusFirst ? focusOnMount : null}
          value={value.companyName ?? ''}
          onValueChange={(next) => set({ companyName: orNull(next) })}
        />
      </FormField>
      <div className="grid grid-cols-2 gap-3">
        <FormField label="First name">
          <Input
            variant="secondary"
            id="firstName"
            name="firstName"
            value={value.firstName ?? ''}
            onValueChange={(next) => set({ firstName: orNull(next) })}
          />
        </FormField>
        <FormField label="Last name">
          <Input
            variant="secondary"
            id="lastName"
            name="lastName"
            value={value.lastName ?? ''}
            onValueChange={(next) => set({ lastName: orNull(next) })}
          />
        </FormField>
      </div>
      <FormField label="Email">
        <Input
          variant="secondary"
          id="email"
          name="email"
          type="email"
          value={value.email ?? ''}
          onValueChange={(next) => set({ email: orNull(next) })}
        />
      </FormField>
      <FormField label="Phone">
        <Input
          variant="secondary"
          id="phone"
          name="phone"
          type="tel"
          value={value.phone ?? ''}
          onValueChange={(next) => set({ phone: orNull(next) })}
        />
      </FormField>
      <FormField label="Address">
        <TextArea
          variant="secondary"
          id="address"
          name="address"
          rows={2}
          value={value.address ?? ''}
          onValueChange={(next) => set({ address: orNull(next) })}
        />
      </FormField>
    </>
  )
}

/** An empty customer, and the check that says whether one has been named. */
export const EMPTY_CUSTOMER: Fields = {
  firstName: null,
  lastName: null,
  companyName: null,
  email: null,
  phone: null,
  address: null,
}

export const isNamed = (fields: Fields): boolean =>
  [fields.companyName, fields.firstName, fields.lastName].some(
    (name) => name !== null && name.trim() !== '',
  )
