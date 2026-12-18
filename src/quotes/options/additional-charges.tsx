import { PlusIcon, XIcon } from '@phosphor-icons/react'
import { Input, QuantityInput, Tooltip } from '@toolpath/ui'
import type { FC } from 'react'
import { currencyFor, money } from '../../common/currencies'
import { CHARGE_GRID, DocumentTextButton } from '../document-layout'
import { lineItemTotal, NEW_ITEM_NAME, type QuoteLineItem } from '../quote-line-items'

interface ChargesProps {
  items: Array<QuoteLineItem>
  locked: boolean
  currency: string
  onAdd: () => void
  onRemove: (id: string) => void
  onPatch: (id: string, fields: Partial<Omit<QuoteLineItem, 'id'>>) => void
}

/**
 * The charges a quote carries beyond its parts, as rows of the document.
 *
 * Fields on screen and text on paper, the same bargain the sender's address and the part
 * quantities make above them: this is where a shop types "Freight, $85", and the customer reading
 * the printed copy gets a line rather than a form.
 *
 * The delete button hangs in the card's own padding instead of taking a column, so these rows
 * line up with the priced parts above them. A fifth column here would push the totals out of the
 * column the parts total in, and that column is the one thing on a quote every eye runs straight
 * down.
 */
const ChargeRows: FC<ChargesProps> = ({ items, locked, currency, onAdd, onRemove, onPatch }) => {
  /* The mark on the money, so a field holding 85 says which 85 it is. */
  const [, symbol] = currencyFor(currency)

  /** Blank means zero, which is what clearing a price is meant to say. */
  const amount = (raw: string | null): number => {
    const parsed = Number(raw ?? '')
    return Number.isFinite(parsed) ? Math.max(0, parsed) : 0
  }

  return (
    <>
      {items.map((item) => (
        <div
          key={item.id}
          className={`group relative ${CHARGE_GRID} items-center border-b border-gray-100 py-3 text-sm dark:border-zinc-800`}
        >
          <div className="min-w-0">
            {locked ? (
              <div className="truncate font-semibold text-gray-600 dark:text-zinc-100">
                {item.name}
              </div>
            ) : (
              <>
                <div className="print:hidden">
                  <Input
                    variant="secondary"
                    id={`charge-name-${item.id}`}
                    name={`charge-name-${item.id}`}
                    placeholder="Shipping"
                    value={item.name}
                    onValueChange={(next) => onPatch(item.id, { name: next ?? '' })}
                    // A charge with no name prints as an empty row on a document going to a
                    // customer, and the server will not store one — so an emptied field says on
                    // screen what will be saved rather than waiting for a reload to admit it.
                    onBlur={() =>
                      item.name.trim() === '' ? onPatch(item.id, { name: NEW_ITEM_NAME }) : null
                    }
                  />
                </div>
                <div className="hidden truncate font-semibold text-gray-600 print:block dark:text-zinc-100">
                  {item.name}
                </div>
              </>
            )}
          </div>

          <div className="text-gray dark:text-zinc-300">
            {locked ? (
              money(item.unitPrice, currency)
            ) : (
              <>
                <div className="print:hidden">
                  <Input
                    variant="secondary"
                    id={`charge-price-${item.id}`}
                    name={`charge-price-${item.id}`}
                    type="number"
                    min="0"
                    step="0.01"
                    prefix={symbol}
                    value={String(item.unitPrice)}
                    onValueChange={(next) => onPatch(item.id, { unitPrice: amount(next) })}
                  />
                </div>
                <span className="hidden print:inline">{money(item.unitPrice, currency)}</span>
              </>
            )}
          </div>

          <div className="text-gray dark:text-zinc-300">
            {locked ? (
              item.quantity
            ) : (
              <>
                <QuantityInput
                  id={`charge-quantity-${item.id}`}
                  value={item.quantity}
                  onValueChange={(next) => onPatch(item.id, { quantity: next })}
                  min={1}
                  className="w-24 print:hidden"
                />
                <span className="hidden print:inline">{item.quantity}</span>
              </>
            )}
          </div>

          <div className="text-right text-gray-600 dark:text-zinc-100">
            {money(lineItemTotal(item), currency)}
          </div>

          {locked ? null : (
            <div className="absolute -right-7 top-1/2 -translate-y-1/2 opacity-0 transition group-focus-within:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100 focus-within:opacity-100 print:hidden">
              <Tooltip tip="Delete item">
                <button
                  type="button"
                  onClick={() => onRemove(item.id)}
                  aria-label={`Delete ${item.name}`}
                  className="rounded p-1 text-gray-300 hover:bg-gray-100 hover:text-gray dark:hover:text-zinc-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info/75 dark:text-zinc-400 dark:hover:bg-zinc-800"
                >
                  <XIcon className="size-3.5" aria-hidden />
                </button>
              </Tooltip>
            </div>
          )}
        </div>
      ))}

      {locked ? null : (
        <div className="pt-3 print:hidden">
          <DocumentTextButton
            icon={<PlusIcon className="size-3.5" aria-hidden />}
            edge="start"
            onClick={onAdd}
          >
            Line item
          </DocumentTextButton>
        </div>
      )}
    </>
  )
}

/**
 * The quote's charges under its parts: Item · Price ea. · Qty · Total. Nothing on a locked
 * revision that carries none.
 */
export const AdditionalCharges: FC<ChargesProps> = (props) =>
  props.items.length === 0 && props.locked ? null : (
    <div data-tour={props.locked ? undefined : 'quote-charges'} className="mt-8">
      <div className="mb-1 text-sm text-gray-300 dark:text-zinc-400">Additional charges</div>
      <div
        className={`${CHARGE_GRID} border-b border-gray-100 pb-2 text-sm text-gray-300 dark:border-zinc-800 dark:text-zinc-400`}
      >
        <div>Item</div>
        <div>Price ea.</div>
        <div>Qty</div>
        <div className="text-right">Total</div>
      </div>
      <ChargeRows {...props} />
    </div>
  )
