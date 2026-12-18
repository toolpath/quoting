import type { FC } from 'react'
import { money } from '../common/currencies'
import type { OptionPartShare } from '../quotes/offer'
import { RadioMark } from './radio-mark'

/**
 * The small pieces every layout of the options picker is made of: its columns, a radio, an
 * amount, and an assembly option's parts.
 */

/*
  Every column takes a share of the width, so a wide page never leaves a choice far from its
  quantity. Delivery is never narrower than "Standard · 15 business days". Rows are inset like the
  quote's other tables, so the Total line under them shares their edge.
*/
const COLUMNS =
  'grid grid-cols-[minmax(0,1.2fr)_minmax(90px,0.5fr)_minmax(200px,1.2fr)_minmax(110px,0.6fr)] gap-x-4 px-3'
const COLUMNS_WITH_PARTS =
  'grid grid-cols-[minmax(0,0.9fr)_minmax(64px,0.4fr)_minmax(196px,1fr)_minmax(0,1.3fr)_minmax(100px,0.5fr)] gap-x-4 px-3'

export const columnsClass = (withParts: boolean): string =>
  withParts ? COLUMNS_WITH_PARTS : COLUMNS

export const MUTED = 'text-gray-300 dark:text-zinc-400'

/** What one line's radios share: their group, the chosen key, and what a pick does. */
export interface LinePicking {
  /** The radios' `name`, unique to the line on the page. */
  group: string
  chosenKey: string | null
  readOnly: boolean
  currency: string
  onPick: (optionKey: string) => void
}

/** A real radio, drawn as the app's round mark. Sits inside the `<label>` that names it. */
export const PickerRadio: FC<{
  picking: LinePicking
  optionKey: string
  /** Its accessible name, where the label around it doesn't already say what it picks. */
  label?: string
  /** What the `<label>` around it names it by. */
  id?: string
}> = ({ picking, optionKey, label, id }) => {
  const checked = picking.chosenKey === optionKey
  return (
    <span className="flex h-5 items-center">
      <input
        id={id}
        type="radio"
        className="peer sr-only"
        name={picking.group}
        aria-label={label}
        checked={checked}
        disabled={picking.readOnly}
        onChange={() => picking.onPick(optionKey)}
      />
      <RadioMark checked={checked} disabled={picking.readOnly} />
    </span>
  )
}

export const Amount: FC<{ amount: number; currency: string }> = ({ amount, currency }) => (
  <span className="text-right font-semibold tabular-nums">{money(amount, currency)}</span>
)

/** An assembly's name says so, the column being Part. */
export const AssemblyTag: FC = () => (
  <span className="ml-1.5 rounded bg-gray-100 px-1 py-px text-[11px] font-normal text-gray-500 dark:bg-zinc-800 dark:text-zinc-300">
    Assembly
  </span>
)

/** Each part of an assembly option at its pieces and what it comes to: never a price per piece. */
export const PartShares: FC<{
  shares: ReadonlyArray<OptionPartShare>
  currency: string
  className?: string
}> = ({ shares, currency, className = '' }) => (
  <span className={`block text-xs ${MUTED} ${className}`}>
    {shares.map((share) => (
      <span key={share.partId} className="flex justify-between gap-3">
        <span className="truncate">
          {share.name} ×{share.pieces}
        </span>
        <span className="tabular-nums">{money(share.amount, currency)}</span>
      </span>
    ))}
  </span>
)
