/**
 * The customer-facing numbers a quote template draws. The application builds this from its own
 * records and pricing; everything in this folder reads it and nothing here computes a price.
 */

/** An order charge: what it is, what one costs, how many, and what that comes to. */
export interface QuotePresentationLine {
  id: string
  name: string
  material: string | null
  size: string | null
  priceEach: number
  quantity: number
  total: number
}

/**
 * One billed line of a part's estimate. Never drawn for the customer: an assembly's Estimate page
 * sums these into its cost columns.
 */
export interface QuoteCostDetail {
  id: string
  name: string
  category: 'machining' | 'setup' | 'material' | 'other'
  durationSeconds: number | null
  scope: 'perPart' | 'quote'
  amount: number
}

/** A part's share of a combined assembly option: its pieces and amount, never a price per piece. */
export interface QuoteOptionPart {
  id: string
  name: string
  pieces: number
  amount: number
}

/** One option the customer may choose on a line: a quantity, a delivery and what it comes to. */
export interface QuoteOption {
  id: string
  /** Pieces on a part's line; assemblies on an assembly's. */
  quantity: number
  /** "Rush · 10 business days", the days alone on a Standard-only line, or empty for none. */
  delivery: string
  total: number
  /** The notes to the customer on it, each once. Plain text, however it reads. */
  notes: Array<string>
  /** An assembly option's parts, adding up to `total`. Empty on a part's line. */
  parts: Array<QuoteOptionPart>
}

/**
 * A line of the quote as the customer is offered it: a part, or an assembly, with every option it
 * comes in. An assembly's `rows` are the parts priced on their own under it; with no options of
 * its own it only names them.
 */
export interface QuoteOptionLine {
  id: string
  name: string
  kind: 'part' | 'assembly'
  options: Array<QuoteOption>
  rows: Array<QuoteOptionLine>
}

export interface QuotePresentationModel {
  reference: string | null
  revisionNumber: number
  createdAt: string
  /** The last day the offer stands, as UTC midnight of that day; null when it has no end. */
  expiresAt: string | null
  sender: { name: string | null; address: string | null; email: string | null }
  recipient: {
    name: string
    contact: string | null
    email: string | null
    phone: string | null
    address: string | null
  }
  currency: string
  /** What the customer is offered, in the order the quote lists it. */
  options: Array<QuoteOptionLine>
  additionalCharges: Array<QuotePresentationLine>
  /**
   * The options and the charges together, or null while any line comes in more than one option:
   * there is no one total until the customer has chosen.
   */
  grandTotal: number | null
  customerNote: string | null
  /**
   * The customer's payment page, for the `{{paymentLink}}` token. Null or absent when there is no
   * link to give — a draft, or a deployment without payments — and the token then reads as nothing.
   */
  paymentUrl?: string | null
  /**
   * The ways the shop takes an order from the payment page, which "To accept…" names. Absent
   * reads as both.
   */
  payBy?: { card: boolean; purchaseOrder: boolean }
  /** Parts still awaiting analysis or sign-off; draft exports must identify them. */
  incompletePartNames?: Array<string>
}
