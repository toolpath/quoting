import { useRef, useState, type FC } from 'react'
import {
  COST_BUCKETS,
  OFFER_LIMITS,
  withNote,
  type CostBucket,
  type OfferOption,
  type OptionPrice,
} from '../offer'
import { StaleTotal } from './chips'
import { typedCost, typedNre, typedPriceEach, typedTotal } from './option-edits'
import { hoursText, noteCounter, type PricedOption } from './options-view'
import type { PartEdits } from './part-edits'
import { GHOST_FIELD, MUTED } from './styles'
import { TypedNumber } from './typed-number'

const COST_LABELS: Record<CostBucket, string> = {
  material: 'Material',
  machining: 'Machining',
  setup: 'Setup',
  other: 'Other',
}

const FIELD_CELL = 'flex min-w-0 items-center justify-end gap-0.5'

/** Whether a person typed over any of the option's cost lines. */
const hasTypedCost = (option: OfferOption): boolean =>
  COST_BUCKETS.some((bucket) => option[bucket] !== undefined)

/**
 * Material, Machining, Setup and Other: the part's estimate at this quantity, each typed over in
 * place for this option only (D-31).
 */
export const CostFields: FC<{
  cell: PricedOption
  price: OptionPrice
  label: string
  format: (value: number) => string
  locked: boolean
  edits: PartEdits
  /** The plain table puts the hours before the figure; the details panel after it. */
  hoursFirst?: boolean
}> = ({ cell, price, label, format, locked, edits, hoursFirst = false }) => {
  const hours = (
    <span className={`shrink-0 whitespace-nowrap text-xs ${MUTED}`}>
      {hoursText(price.machiningHours)}
    </span>
  )
  return (
    <>
      {COST_BUCKETS.map((bucket) => {
        const estimated = price.estimated[bucket]
        const showsHours = bucket === 'machining'
        return (
          <span key={bucket} className={FIELD_CELL}>
            {showsHours && hoursFirst ? hours : null}
            <TypedNumber
              value={price[bucket]}
              format={format}
              edited={cell.option[bucket] !== undefined}
              locked={locked}
              label={`${label} ${COST_LABELS[bucket]}`}
              tip={`For this option only · Estimate ${format(estimated)} · Clear to reset`}
              className="text-right tabular-nums"
              onCommit={(typed) =>
                edits.changeOption(cell.key, (o) => typedCost(o, bucket, typed, estimated))
              }
            />
            {showsHours && !hoursFirst ? hours : null}
          </span>
        )
      })}
    </>
  )
}

/** NRE, Price ea. and Total: the option's own, each typed over in place. */
export const PriceFields: FC<{
  cell: PricedOption
  price: OptionPrice
  /** The part's own NRE, which a cleared field goes back to. */
  partNre: number
  label: string
  format: (value: number) => string
  locked: boolean
  edits: PartEdits
}> = ({ cell, price, partNre, label, format, locked, edits }) => {
  const { key, option, quantity } = cell
  const typedOver = option.total !== undefined
  return (
    <>
      <span className={FIELD_CELL}>
        <TypedNumber
          value={price.nre}
          format={format}
          edited={option.nre !== undefined}
          locked={locked}
          label={`${label} NRE`}
          tip={`One-time, for this option only · Default ${format(partNre)} · Clear to reset`}
          className="text-right tabular-nums"
          onCommit={(typed) => edits.changeOption(key, (o) => typedNre(o, typed, partNre))}
        />
      </span>
      <span className={FIELD_CELL}>
        <TypedNumber
          value={price.priceEach}
          format={format}
          edited={typedOver}
          locked={locked}
          label={`${label} price each`}
          tip={`Calculated ${format(price.calculated / quantity.quantity)} · Clear to reset`}
          className="text-right tabular-nums"
          onCommit={(typed) =>
            edits.changeOption(key, (o) => typedPriceEach(o, typed, price, quantity.quantity))
          }
        />
      </span>
      <span className={FIELD_CELL}>
        <StaleTotal option={option} price={price} format={format} />
        <TypedNumber
          value={price.total}
          format={format}
          edited={typedOver || option.nre !== undefined || hasTypedCost(option)}
          locked={locked}
          label={`${label} total`}
          tip={`Calculated ${format(price.calculated)} · Clear to reset`}
          className="text-right font-semibold tabular-nums"
          onCommit={(typed) => edits.changeOption(key, (o) => typedTotal(o, typed, price))}
        />
      </span>
    </>
  )
}

/** The note to the customer: saved on Enter or leaving, with a counter in its last 40 characters. */
export const NoteField: FC<{
  cell: PricedOption
  label: string
  locked: boolean
  edits: PartEdits
  /** The field's id, for a `<label htmlFor>` beside it. */
  id?: string
}> = ({ cell, label, locked, edits, id }) => {
  const stored = cell.option.note ?? ''
  const [draft, setDraft] = useState<string | null>(null)
  const dropped = useRef(false)
  const text = draft ?? stored
  const counter = noteCounter(text.length, OFFER_LIMITS.noteLength)
  if (locked) {
    return <span className="whitespace-pre-line">{stored}</span>
  }
  const leave = () => {
    setDraft(null)
    if (dropped.current) {
      dropped.current = false
    } else if (draft !== null && draft !== stored) {
      edits.changeOption(cell.key, (option) => withNote(option, draft))
    }
  }
  return (
    <span className="flex items-center gap-2">
      <input
        id={id}
        type="text"
        aria-label={label}
        placeholder="e.g. Includes first-article inspection"
        maxLength={OFFER_LIMITS.noteLength}
        value={text}
        className={`${GHOST_FIELD} min-w-0 flex-1 border-gray-200 bg-white dark:border-zinc-600 dark:bg-zinc-900`}
        onFocus={() => setDraft(stored)}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={leave}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.currentTarget.blur()
          } else if (event.key === 'Escape') {
            event.preventDefault()
            dropped.current = true
            event.currentTarget.blur()
          }
        }}
      />
      {counter ? <span className={`text-xs tabular-nums ${MUTED}`}>{counter}</span> : null}
    </span>
  )
}
