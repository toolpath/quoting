/** The three names a customer has, any of which may be missing. */
export interface CustomerNames {
  firstName: string | null
  lastName: string | null
  companyName: string | null
}

/**
 * The one line that stands for a customer — in a list, on an avatar, at the head of a quote.
 *
 * The company wins when there is one. A quote is for a business and addressed to a person inside
 * it, so "Whatever Labs" is what a shop scans a dashboard for; the contact is who they then ring.
 * With no company the person *is* the customer, and their name is the answer instead.
 */
export const displayName = (customer: CustomerNames): string => {
  const company = customer.companyName?.trim()
  if (company) {
    return company
  }
  return [customer.firstName, customer.lastName]
    .map((part) => part?.trim())
    .filter((part): part is string => Boolean(part))
    .join(' ')
}

/**
 * The person's name on its own, or null when only a company is known.
 *
 * Separate from {@link displayName} because the two answer different questions: one labels the
 * customer, the other names who to address. A quote shows both, and they are only the same string
 * when there is no company.
 */
export const contactName = (customer: CustomerNames): string | null => {
  const person = [customer.firstName, customer.lastName]
    .map((part) => part?.trim())
    .filter((part): part is string => Boolean(part))
    .join(' ')
  return person || null
}

/** Whether these names identify anybody at all. A customer with none could not be told apart. */
export const hasName = (customer: CustomerNames): boolean => displayName(customer) !== ''
