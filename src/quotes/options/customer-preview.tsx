import { Alert } from '@toolpath/ui'
import { useMemo, type FC } from 'react'
import { money } from '../../common/currencies'
import { ChargeRows } from '../../pay/charge-rows'
import { OptionsPicker, pickerTotal } from '../../pay/options-picker'
import { defaultPickerSelection } from '../../pay/options-picker-model'
import type { CustomerLine } from '../offer'
import { lineItemTotal, type QuoteLineItem } from '../quote-line-items'

/**
 * Preview as customer: the quote as the customer link shows it, with nothing to click and no Pay
 * area (spec § Throughout). The same picker draws both, so the preview can't drift from the link.
 */

/** What a charge with a price but no name prints as. */
const UNNAMED_CHARGE = 'Line item'

interface PreviewCharge {
  id: string
  name: string
  quantity: number
  total: number
}

/** The charges a customer document lists: one with no name and no price is left out. */
export const previewCharges = (items: ReadonlyArray<QuoteLineItem>): Array<PreviewCharge> =>
  items
    .map((item) => ({
      id: item.id,
      name: item.name.trim(),
      quantity: item.quantity,
      total: lineItemTotal(item),
    }))
    .filter((charge) => charge.name !== '' || charge.total !== 0)
    .map((charge) => ({ ...charge, name: charge.name || UNNAMED_CHARGE }))

const PreviewBanner: FC<{ customerName: string; onBack: () => void }> = ({
  customerName,
  onBack,
}) => (
  // Not a status: it is there when the preview opens, and the button that opened it said so.
  <Alert
    role="note"
    className="mb-6"
    action={
      <button
        type="button"
        onClick={onBack}
        className="rounded font-semibold underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info/75"
      >
        Back to editing
      </button>
    }
  >
    {`Preview of the customer link for ${customerName}: nothing here is editable`}
  </Alert>
)

export const CustomerPreview: FC<{
  lines: Array<CustomerLine>
  currency: string
  customerName: string
  /** The revision's additional charges, as the quote page holds them. */
  charges: Array<QuoteLineItem>
  onBack: () => void
}> = ({ lines, currency, customerName, charges, onBack }) => {
  const listed = useMemo(() => previewCharges(charges), [charges])
  const selection = useMemo(() => defaultPickerSelection(lines), [lines])
  const total = useMemo(() => pickerTotal(lines, selection, listed), [lines, selection, listed])
  return (
    <div>
      <PreviewBanner customerName={customerName} onBack={onBack} />
      <OptionsPicker
        lines={lines}
        currency={currency}
        selection={selection}
        readOnly
        itemWord={lines.some((line) => line.kind === 'assembly') ? 'item' : 'part'}
      />
      {listed.length > 0 ? <ChargeRows charges={listed} currency={currency} /> : null}
      <div className="mt-4 flex items-center justify-end gap-8 px-3 text-sm font-semibold text-gray-600 dark:text-zinc-50">
        <span>Total</span>
        <span className="w-32 text-right tabular-nums">
          {total === null ? '—' : money(total, currency)}
        </span>
      </div>
    </div>
  )
}
