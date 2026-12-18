import type { FC } from 'react'
import { money } from '../common/currencies'

const CHARGE_COLUMNS = 'grid grid-cols-[minmax(0,1fr)_6rem_8rem] gap-x-4 px-3'

/** A charge as the customer reads it: its name, quantity and total. */
export interface ListedCharge {
  name: string
  quantity: number
  total: number
}

/**
 * The additional charges, listed after the lines (C-8): name, quantity and total. The customer
 * does not choose them, and they always count in the total.
 */
export const ChargeRows: FC<{ charges: ReadonlyArray<ListedCharge>; currency: string }> = ({
  charges,
  currency,
}) => (
  <div className="mt-8 text-sm text-gray-600 dark:text-zinc-100">
    <div className="px-3 pb-1.5 font-bold">Additional charges</div>
    {charges.map((charge, at) => (
      <div
        // Two charges may share a name; their order is fixed for the page's life.
        key={`${at}:${charge.name}`}
        className={`${CHARGE_COLUMNS} border-b border-gray-100 py-2.5 dark:border-zinc-800`}
      >
        <span className="truncate font-semibold">{charge.name}</span>
        <span className="tabular-nums">{charge.quantity}</span>
        <span className="text-right font-semibold tabular-nums">
          {money(charge.total, currency)}
        </span>
      </div>
    ))}
  </div>
)
