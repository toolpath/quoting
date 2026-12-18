import {
  OFFER_LIMITS,
  PROFILE_LIMITS,
  clamp,
  sameName,
  type ProfileDeliveries,
  type ProfileDelivery,
} from '../quotes/offer'
import { uniqueName } from './profile-cells'

/**
 * Every edit Settings › Estimates makes to a profile's delivery options, and how what is typed
 * there is read. Each edit returns the deliveries to save, or null where the typing reverts.
 */

export const NEW_DELIVERY = { name: 'New delivery', businessDays: 10, markupPercent: 0 } as const

export const TOO_MANY_TICKED = `At most ${PROFILE_LIMITS.onNewQuotes} on new quotes`

const tickedCount = (deliveries: ProfileDeliveries): number =>
  deliveries.options.filter((option) => option.onNewQuotes).length

/** Whether one more option may start new quotes. */
export const canTickAnother = (deliveries: ProfileDeliveries): boolean =>
  tickedCount(deliveries) < PROFILE_LIMITS.onNewQuotes

export const canAddOption = (deliveries: ProfileDeliveries): boolean =>
  deliveries.options.length < PROFILE_LIMITS.options

const withOption = (
  deliveries: ProfileDeliveries,
  id: string,
  change: Partial<ProfileDelivery>,
): ProfileDeliveries => ({
  ...deliveries,
  options: deliveries.options.map((option) =>
    option.id === id ? { ...option, ...change } : option,
  ),
})

/** A typed figure with `$`, `,`, `%` and spaces removed, or null where it isn't a number. */
const typedNumber = (raw: string): number | null => {
  const text = raw.replace(/[$,%\s]/g, '')
  const value = Number(text)
  return text !== '' && Number.isFinite(value) ? value : null
}

/** S-4: the switch. The options are kept either way. */
export const withSwitch = (
  deliveries: ProfileDeliveries,
  useDefaults: boolean,
): ProfileDeliveries => ({
  ...deliveries,
  useDefaults,
})

/** S-3, S-6: an option ticked or unticked. A tick past the limit changes nothing. */
export const withTick = (
  deliveries: ProfileDeliveries,
  id: string,
  onNewQuotes: boolean,
): ProfileDeliveries | null =>
  onNewQuotes && !canTickAnother(deliveries) ? null : withOption(deliveries, id, { onNewQuotes })

/** S-7: an option renamed. A blank name, or another option's ignoring case, reverts. */
export const withName = (
  deliveries: ProfileDeliveries,
  id: string,
  raw: string,
): ProfileDeliveries | null => {
  const name = raw.trim().slice(0, OFFER_LIMITS.nameLength)
  const taken = deliveries.options.some((option) => option.id !== id && sameName(option.name, name))
  return name === '' || taken ? null : withOption(deliveries, id, { name })
}

/** Days rounded and kept within 1–365; anything that isn't a number reverts. */
export const withDays = (
  deliveries: ProfileDeliveries,
  id: string,
  raw: string,
): ProfileDeliveries | null => {
  const days = typedNumber(raw)
  return days === null
    ? null
    : withOption(deliveries, id, {
        businessDays: clamp(Math.round(days), OFFER_LIMITS.businessDays),
      })
}

/** Markup kept within −100…1000; anything that isn't a number reverts. */
export const withMarkup = (
  deliveries: ProfileDeliveries,
  id: string,
  raw: string,
): ProfileDeliveries | null => {
  const markup = typedNumber(raw.replace('−', '-'))
  return markup === null
    ? null
    : withOption(deliveries, id, { markupPercent: clamp(markup, OFFER_LIMITS.markupPercent) })
}

/** S-5: an option deleted. Parts already offering it keep their copy. */
export const withoutOption = (deliveries: ProfileDeliveries, id: string): ProfileDeliveries => ({
  ...deliveries,
  options: deliveries.options.filter((option) => option.id !== id),
})

/**
 * "+ Delivery option": "New delivery" under a name no option has, ticked unless six already are.
 * Null at eight options.
 */
export const withNewOption = (
  deliveries: ProfileDeliveries,
  id: string,
): ProfileDeliveries | null => {
  if (!canAddOption(deliveries)) {
    return null
  }
  const name = uniqueName(
    NEW_DELIVERY.name,
    deliveries.options.map((option) => option.name),
  )
  const option = { ...NEW_DELIVERY, id, name, onNewQuotes: canTickAnother(deliveries) }
  return { ...deliveries, options: [...deliveries.options, option] }
}

/** A markup as its field shows it: "25", or "−10" for a reduction, never "+-10". */
export const markupText = (markupPercent: number): string =>
  markupPercent < 0 ? `−${Math.abs(markupPercent)}` : String(markupPercent)
