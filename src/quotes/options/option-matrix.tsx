import { ChatTeardropTextIcon, ClockIcon, PencilSimpleIcon } from '@phosphor-icons/react'
import { Tooltip, cn } from '@toolpath/ui'
import { Fragment, type FC } from 'react'
import {
  optionKey,
  deliveryDefault,
  deliveryName,
  isCustom,
  isUnspecified,
  offerAt,
  removeOption,
  type OfferDelivery,
  type OfferQuantity,
} from '../offer'
import { MarkupChip, RemoveButton, StaleTotal } from './chips'
import { typedMarkup, typedTotal } from './option-edits'
import { OptionDetails } from './option-details'
import { optionLabel, type OptionsPart, type PricedOption } from './options-view'
import type { PartEdits } from './part-edits'
import { QuantityHeader } from './quantity-header'
import { EDITED, GHOST_FIELD, ICON_BUTTON, LABEL, MUTED, ROW_LINE, SELECTED_CELL } from './styles'
import { TypedNumber, TypedText } from './typed-number'

const CELL = `flex min-h-[38px] items-center gap-0.5 border-l border-l-gray-50 pl-2 pr-1 whitespace-nowrap dark:border-l-zinc-800 ${ROW_LINE}`

interface MatrixProps {
  part: OptionsPart
  priced: Array<PricedOption>
  partNre: number
  format: (value: number) => string
  locked: boolean
  edits: PartEdits
  /** The option whose details are open, when it is one of this part's. */
  detailsKey: string | null
  onDetails: (key: string | null) => void
}

const ColumnHeader: FC<{
  delivery: OfferDelivery
  lone: boolean
  locked: boolean
  edits: PartEdits
}> = ({ delivery, lone, locked, edits }) => {
  const name = deliveryName(delivery)
  return (
    <span
      className={`flex items-end justify-between gap-0.5 border-b border-gray-300 pb-1.5 pl-2 pr-1 pt-1 dark:border-zinc-600 ${LABEL}`}
    >
      {isCustom(delivery) ? (
        <TypedText
          value={delivery.name}
          label="Delivery name"
          locked={locked}
          className={`${GHOST_FIELD} w-24 text-xs ${EDITED}`}
          // A blank name reverts: the model changes nothing for one.
          onCommit={(typed) => edits.renameDelivery(delivery, typed)}
        />
      ) : (
        <span className="text-gray-600 dark:text-zinc-100">{name}</span>
      )}
      {locked || lone ? null : (
        <RemoveButton
          label={`Stop offering ${name}`}
          onClick={() => edits.removeDelivery(delivery)}
        />
      )}
    </span>
  )
}

/**
 * Room for the days and the widest markup chip, so the totals of a column line up straight after
 * them and do not drift to the far edge of a wide page.
 */
const LEAD_TIME_WIDTH = 'min-w-[5.75rem]'

const LeadTime: FC<{
  cell: PricedOption
  label: string
  locked: boolean
  edits: PartEdits
  part: OptionsPart
}> = ({ cell, label, locked, edits, part }) => {
  const fallback = deliveryDefault(cell.delivery, part.profile)
  return (
    <span className={`flex shrink-0 items-center text-xs ${LEAD_TIME_WIDTH}`}>
      <span className="flex min-w-10 shrink-0 items-center gap-px">
        <ClockIcon className={`size-3 shrink-0 ${MUTED}`} aria-hidden />
        <TypedNumber
          value={cell.option.businessDays}
          edited={cell.option.businessDays !== fallback.businessDays}
          locked={locked}
          fit
          label={`${label} business days`}
          tip={`Lead time · business days · Default ${String(fallback.businessDays)} · Clear to reset`}
          className="h-5 text-xs"
          onCommit={(typed) => edits.setDays(cell, typed)}
        />
        <span className="text-gray-500 dark:text-zinc-300">d</span>
      </span>
      <span className="ml-1">
        <MarkupChip
          option={cell.option}
          fallback={fallback}
          label={label}
          locked={locked}
          onCommit={(typed) => edits.changeOption(cell.key, (o) => typedMarkup(o, typed, fallback))}
        />
      </span>
    </span>
  )
}

const OptionCell: FC<{
  part: OptionsPart
  cell: PricedOption
  format: (value: number) => string
  locked: boolean
  edits: PartEdits
  selected: boolean
  /** Hidden on a lone Unspecified lead time option, which is always offered. */
  canRemove: boolean
  /** Whether any option of the part has a note: only then is room kept for the note mark. */
  withNotes: boolean
  onDetails: (key: string | null) => void
}> = ({ part, cell, format, locked, edits, selected, canRemove, withNotes, onDetails }) => {
  const { key, option, price } = cell
  const label = optionLabel(part.name, cell)
  return (
    <span className={cn(CELL, selected ? SELECTED_CELL : null)}>
      {option.businessDays === null ? null : (
        <LeadTime cell={cell} label={label} locked={locked} edits={edits} part={part} />
      )}
      <span className="flex items-center tabular-nums">
        {price ? (
          <>
            <StaleTotal option={option} price={price} format={format} />
            <TypedNumber
              value={price.total}
              format={format}
              edited={option.total !== undefined}
              locked={locked}
              label={`${label} total`}
              tip={`Calculated ${format(price.calculated)} · Clear to reset`}
              className="w-[78px] text-right font-semibold"
              onCommit={(typed) => edits.changeOption(key, (o) => typedTotal(o, typed, price))}
            />
          </>
        ) : (
          <span className="px-1">—</span>
        )}
      </span>
      <span
        className={cn('ml-auto inline-flex shrink-0 justify-center', withNotes ? 'w-3.5' : null)}
      >
        {option.note ? (
          <Tooltip tip={option.note}>
            <span
              role="img"
              aria-label="Has a note to the customer"
              className={`inline-flex ${MUTED}`}
            >
              <ChatTeardropTextIcon className="size-3.5" aria-hidden />
            </span>
          </Tooltip>
        ) : null}
      </span>
      {locked ? null : (
        <span className="flex shrink-0 items-center">
          <Tooltip tip="Details">
            <button
              type="button"
              aria-pressed={selected}
              aria-label={`Details for ${label}`}
              onClick={() => onDetails(selected ? null : key)}
              className={cn(
                ICON_BUTTON,
                selected ? 'bg-[#5b8bd9] text-white dark:text-white' : null,
              )}
            >
              <PencilSimpleIcon className="size-3" aria-hidden />
            </button>
          </Tooltip>
          {canRemove ? (
            <RemoveButton
              label={`Stop offering ${label}`}
              onClick={() => edits.change((offer) => removeOption(offer, key))}
            />
          ) : (
            <span className="size-5" />
          )}
        </span>
      )}
    </span>
  )
}

const EmptyCell: FC<{ locked: boolean; label: string; onOffer: () => void }> = ({
  locked,
  label,
  onOffer,
}) => (
  <span className={`${CELL} justify-end`}>
    {locked ? null : (
      <button
        type="button"
        aria-label={`Offer ${label}`}
        onClick={onOffer}
        className={`rounded px-1.5 py-px text-xs ${MUTED} hover:bg-gray-50 hover:text-gray-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info/75 dark:hover:bg-zinc-800`}
      >
        + Offer
      </button>
    )}
  </span>
)

/**
 * A part with any delivery: quantities down the side, deliveries across the top, one cell per
 * option offered. The open option's details sit under its row.
 */
/**
 * A delivery's column: the columns share the page's width equally, and none is narrower than its
 * cells, so a cell's buttons never spill into the next column.
 */
const DELIVERY_COLUMN = 'minmax(max-content, 1fr)'

export const OptionMatrix: FC<MatrixProps> = ({
  part,
  priced,
  partNre,
  format,
  locked,
  edits,
  detailsKey,
  onDetails,
}) => {
  const { offer } = part
  const columns = offer.deliveries
  const byKey = new Map(priced.map((cell) => [cell.key, cell]))
  const cellAt = (row: OfferQuantity, delivery: OfferDelivery) =>
    byKey.get(optionKey({ quantityId: row.id, deliveryId: delivery.id }))
  const chosen = detailsKey === null ? undefined : byKey.get(detailsKey)
  const loneColumn = columns.length === 1 && isUnspecified(columns[0]!)
  const withNotes = offer.options.some((option) => option.note !== undefined)
  return (
    <div
      role="group"
      aria-label={`${part.name} options`}
      data-tour={locked ? undefined : 'quote-options'}
      // Many deliveries can be wider than the page: the matrix then scrolls sideways.
      className="grid items-stretch overflow-x-auto"
      style={{ gridTemplateColumns: `132px repeat(${columns.length}, ${DELIVERY_COLUMN})` }}
    >
      <span
        className={`flex items-end border-b border-gray-300 pb-1.5 pt-1 dark:border-zinc-600 ${LABEL}`}
      >
        Quantity
      </span>
      {columns.map((delivery) => (
        <ColumnHeader
          key={delivery.id}
          delivery={delivery}
          lone={loneColumn}
          locked={locked}
          edits={edits}
        />
      ))}
      {offer.quantities.map((row) => {
        const cells = columns.map((delivery) => ({ delivery, cell: cellAt(row, delivery) }))
        const saving = cells.find(({ cell }) => cell?.price)?.cell?.price?.discount
        return (
          <Fragment key={row.id}>
            <span className={`flex items-center pr-3 ${ROW_LINE}`}>
              <QuantityHeader
                part={part}
                row={row}
                saving={saving === undefined ? null : format(saving)}
                locked={locked}
                edits={edits}
              />
            </span>
            {cells.map(({ delivery, cell }) =>
              cell ? (
                <OptionCell
                  key={delivery.id}
                  part={part}
                  cell={cell}
                  format={format}
                  locked={locked}
                  edits={edits}
                  selected={cell.key === detailsKey}
                  canRemove={!(offer.options.length === 1 && isUnspecified(delivery))}
                  withNotes={withNotes}
                  onDetails={onDetails}
                />
              ) : (
                <EmptyCell
                  key={delivery.id}
                  locked={locked}
                  label={`${part.name}, ${row.quantity}, ${deliveryName(delivery)}`}
                  onOffer={() =>
                    edits.change((current) => offerAt(current, row.id, delivery, part.profile))
                  }
                />
              ),
            )}
            {chosen?.quantity.id === row.id ? (
              <OptionDetails
                cell={chosen}
                partNre={partNre}
                format={format}
                locked={locked}
                edits={edits}
              />
            ) : null}
          </Fragment>
        )
      })}
    </div>
  )
}
