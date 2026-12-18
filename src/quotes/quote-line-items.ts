import { isRecord } from './offer/guards'

/**
 * The charges a quote carries that no part does — shipping, an expedite fee, a one-off tooling
 * charge, a minimum-order adjustment.
 *
 * Deliberately not part lines. A part's price is the estimate resolving: it moves when the
 * quantity moves, it is discounted at a price break, and it is argued about setup by setup. A
 * shipping charge is none of those things. It is quoted once for the order however many parts are
 * on it, which is why it belongs to the revision rather than to any part's estimate — putting
 * freight inside one part's estimate would spread it across that part's quantity and discount it
 * on a bigger run, and a courier does not offer volume pricing on somebody else's aluminium.
 *
 * A quantity all the same, because "3 fixtures at $120" is a thing a shop charges for and it is
 * how the customer wants to read it. The total is quantity times price and is not typed over:
 * with nothing rolling up into it there is no second number for an override to settle.
 */

/** What a new charge is called until somebody types over it. */
export const NEW_ITEM_NAME = 'New item'

export interface QuoteLineItem {
  id: string
  name: string
  quantity: number
  unitPrice: number
}

const round = (value: number): number => Math.round(value * 100) / 100

export const newQuoteLineItem = (id: string): QuoteLineItem => ({
  id,
  name: NEW_ITEM_NAME,
  quantity: 1,
  unitPrice: 0,
})

export const lineItemTotal = (item: QuoteLineItem): number => round(item.quantity * item.unitPrice)

export const lineItemsTotal = (items: ReadonlyArray<QuoteLineItem>): number =>
  round(items.reduce((sum, item) => sum + lineItemTotal(item), 0))

/**
 * What was stored, read as charges.
 *
 * The column is `jsonb` and arrives as `unknown`, so this is the boundary where it becomes a
 * number the document can multiply. Anything malformed is dropped rather than repaired into a
 * row of `$NaN`: a charge nobody can read is worse on a quote than a charge that is missing,
 * because the missing one is noticed.
 */
export const toQuoteLineItems = (value: unknown): Array<QuoteLineItem> => {
  if (!Array.isArray(value)) {
    return []
  }
  const items: Array<QuoteLineItem> = []
  for (const entry of value) {
    if (!isRecord(entry)) {
      continue
    }
    const { id, name, quantity, unitPrice } = entry
    if (typeof id !== 'string' || id === '') {
      continue
    }
    items.push({
      id,
      name: typeof name === 'string' && name.trim() !== '' ? name : NEW_ITEM_NAME,
      quantity:
        typeof quantity === 'number' && Number.isFinite(quantity) ? Math.max(0, quantity) : 1,
      unitPrice:
        typeof unitPrice === 'number' && Number.isFinite(unitPrice) ? Math.max(0, unitPrice) : 0,
    })
  }
  return items
}
