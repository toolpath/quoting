import type { FC } from 'react'
import {
  quantityOverridden,
  removeQuantity,
  resetQuantity,
  retypeQuantity,
  setDiscount,
  type OfferQuantity,
} from '../offer'
import { DiscountChip, RemoveButton } from './chips'
import { typedDiscount, type Typed } from './option-edits'
import type { OptionsPart } from './options-view'
import type { PartEdits } from './part-edits'
import { TypedNumber } from './typed-number'

const overriddenTip = (row: OfferQuantity, count: number): string | undefined =>
  row.assemblyQuantity === undefined
    ? undefined
    : `Pieces for ${row.assemblyQuantity} ${row.assemblyQuantity === 1 ? 'assembly' : 'assemblies'} (×${count} = ${row.assemblyQuantity * count}). Clear to reset`

/**
 * A quantity's row header: its pieces, typed over in place; its discount chip above one piece;
 * and the ✕ that removes it, unless it is the part's only quantity.
 */
export const QuantityHeader: FC<{
  part: OptionsPart
  row: OfferQuantity
  /** What the discount takes off machining, as money, or null without a price. */
  saving: string | null
  locked: boolean
  edits: PartEdits
}> = ({ part, row, saving, locked, edits }) => {
  const label = `${part.name}, quantity ${row.quantity}`
  const retype = (typed: Typed) =>
    edits.change((offer) =>
      typed === null
        ? resetQuantity(offer, row.id, part.count)
        : retypeQuantity(offer, row.id, typed),
    )
  return (
    <span className="flex w-full items-center gap-1">
      <TypedNumber
        value={row.quantity}
        edited={quantityOverridden(row, part.count)}
        locked={locked}
        fit
        label={label}
        tip={overriddenTip(row, part.count)}
        className="font-semibold tabular-nums"
        onCommit={retype}
      />
      {row.quantity > 1 ? (
        <DiscountChip
          percent={row.discountPercent}
          saving={saving}
          label={label}
          locked={locked}
          onCommit={(typed) =>
            edits.change((offer) => setDiscount(offer, row.id, typedDiscount(typed)))
          }
        />
      ) : null}
      {locked || part.offer.quantities.length <= 1 ? null : (
        <span className="ml-auto">
          <RemoveButton
            label={`Remove quantity ${row.quantity} of ${part.name}`}
            tip="Remove this quantity"
            onClick={() => edits.change((offer) => removeQuantity(offer, row.id))}
          />
        </span>
      )}
    </span>
  )
}
