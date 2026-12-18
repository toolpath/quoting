import { ArrowDownIcon, ArrowUpIcon, WarningIcon, XIcon } from '@phosphor-icons/react'
import { Tooltip, cn } from '@toolpath/ui'
import type { FC } from 'react'
import type { DeliveryDefault, OfferOption, OptionPrice } from '../offer'
import { CHIP, ICON_BUTTON, IN_CHIP } from './styles'
import { TypedNumber } from './typed-number'

const signed = (percent: number): string => `${percent > 0 ? '+' : ''}${percent}%`

const markupTone = (percent: number): string => {
  if (percent > 0) {
    return CHIP.markup
  }
  return percent < 0 ? CHIP.reduction : CHIP.none
}

/**
 * An option's markup: grey at 0%, orange with a rising arrow for a markup, green with a falling
 * arrow for a reduction. The percent shows without a sign; "-10" typed makes a reduction.
 */
export const MarkupChip: FC<{
  option: OfferOption
  fallback: DeliveryDefault
  label: string
  locked: boolean
  onCommit: (percent: number | null) => void
}> = ({ option, fallback, label, locked, onCommit }) => {
  const percent = option.markupPercent
  const Arrow = percent < 0 ? ArrowDownIcon : ArrowUpIcon
  return (
    <span
      className={cn(
        'inline-flex h-5 items-center rounded-full pr-1.5 text-xs',
        percent === 0 ? 'pl-0' : 'pl-1',
        markupTone(percent),
      )}
    >
      {percent === 0 ? null : <Arrow weight="bold" className="size-2.5 shrink-0" aria-hidden />}
      <TypedNumber
        value={Math.abs(percent)}
        edited={percent !== fallback.markupPercent}
        locked={locked}
        fit
        label={`${label} markup percent`}
        tip={`Markup on this option · Default ${signed(fallback.markupPercent)} · Clear to reset`}
        className={IN_CHIP}
        onCommit={onCommit}
      />
      <span className="-ml-0.5">%</span>
    </span>
  )
}

/** A quantity's discount on machining: "0% off" in grey until one is typed, then green. */
export const DiscountChip: FC<{
  percent: number
  /** What it takes off machining, as money, or null without a price. */
  saving: string | null
  label: string
  locked: boolean
  onCommit: (percent: number | null) => void
}> = ({ percent, saving, label, locked, onCommit }) => (
  <span
    className={cn(
      'inline-flex h-5 items-center gap-0.5 rounded-full px-1.5 text-xs',
      percent > 0 ? CHIP.reduction : CHIP.none,
    )}
  >
    <TypedNumber
      value={percent}
      edited={false}
      locked={locked}
      fit
      label={`${label} discount percent`}
      tip={[
        'Discount on machining for this quantity',
        ...(saving ? [`${saving} off machining`] : []),
        'Default 0%',
      ].join(' · ')}
      className={IN_CHIP}
      onCommit={onCommit}
    />
    <span className="-ml-0.5">% off</span>
  </span>
)

/** The warning on a typed total whose calculation moved since it was typed (D-22). */
export const StaleTotal: FC<{
  option: OfferOption
  price: OptionPrice
  format: (value: number) => string
}> = ({ option, price, format }) => {
  if (!price.stale || option.totalBasis === undefined) {
    return null
  }
  return (
    <Tooltip
      tip={`Estimate changed since typed: was ${format(option.totalBasis)}, now ${format(price.calculated)}. Retype or clear it`}
    >
      <span
        role="img"
        aria-label="Estimate changed since this total was typed"
        className="inline-flex text-warning-darken dark:text-warning"
      >
        <WarningIcon weight="fill" className="size-3.5 shrink-0" aria-hidden />
      </span>
    </Tooltip>
  )
}

/** A ✕ at reduced opacity until hovered or focused. */
export const RemoveButton: FC<{ label: string; tip?: string; onClick: () => void }> = ({
  label,
  tip,
  onClick,
}) => (
  <Tooltip tip={tip ?? label}>
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      className={`${ICON_BUTTON} opacity-40 hover:opacity-100 focus-visible:opacity-100`}
    >
      <XIcon weight="bold" className="size-2.5" aria-hidden />
    </button>
  </Tooltip>
)
