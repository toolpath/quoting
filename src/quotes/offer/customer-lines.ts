import { sumMoney } from '../quote-pricing'
import { deliveryName } from './deliveries'
import {
  BUILT_IN_DELIVERIES,
  deliveriesById,
  isUnspecified,
  optionKey,
  quantitiesById,
  type DeliveryMode,
  type OfferDelivery,
  type OfferOption,
  type OfferQuantity,
  type PartOffer,
} from './model'

/**
 * What the customer is offered: the lines the customer link, Preview as customer, the PDF, the
 * email and the CSV all list. Nothing the shop offers is ever hidden (D-28).
 */

/** One part made, with its offer and each option's total. */
export interface CustomerPart {
  partId: string
  name: string
  /** Its count per assembly. */
  count: number
  offer: PartOffer
  /** An option's total at its quantity. Every part passed in is priced. */
  totalOf: (option: OfferOption, quantity: OfferQuantity) => number
}

export interface CustomerAssembly {
  id: string
  name: string
  /** A part alone ×1 (`isSinglePart`): it reads as that part, with no assembly line. */
  single: boolean
  deliveryMode: DeliveryMode | null
  /** Its parts made, in the order the quote lists them. */
  parts: ReadonlyArray<CustomerPart>
}

/** What the customer's pick of an option means for one part. */
export interface OptionPick {
  quantityId: string
  deliveryId: string
}

/** A part's share of a combined assembly option: its pieces and amount, never a price per piece. */
export interface OptionPartShare {
  partId: string
  name: string
  pieces: number
  amount: number
}

export interface CustomerOption {
  /** Unique within its line. */
  key: string
  /** Pieces on a part's line; assemblies on an assembly's. */
  quantity: number
  /** The delivery's own name ("Rush"), or null for Unspecified lead time. */
  deliveryName: string | null
  businessDays: number | null
  total: number
  /** Each of its parts' notes, once. */
  notes: Array<string>
  /** A combined assembly option's parts, adding up to `total`. Empty on a part's line. */
  parts: Array<OptionPartShare>
  /** The option this stands for on each part it covers. */
  picks: Record<string, OptionPick>
}

export interface CustomerLine {
  id: string
  name: string
  kind: 'part' | 'assembly'
  /** Empty on an assembly line that only names its parts. */
  options: Array<CustomerOption>
  /** The parts listed as their own rows under an assembly line. */
  rows: Array<CustomerLine>
  /** On a part listed under its assembly: how many of it one assembly holds. */
  perAssembly?: number
}

/** The built-in delivery a line shows by its days alone where it offers no other (D-20). */
export const STANDARD_NAME = BUILT_IN_DELIVERIES[0]!.name

interface ResolvedOption {
  option: OfferOption
  quantity: OfferQuantity
  delivery: OfferDelivery
}

const resolvedOptions = (offer: PartOffer): Array<ResolvedOption> => {
  const quantities = quantitiesById(offer)
  const deliveries = deliveriesById(offer)
  return offer.options.flatMap((option) => {
    const quantity = quantities.get(option.quantityId)
    const delivery = deliveries.get(option.deliveryId)
    return quantity && delivery ? [{ option, quantity, delivery }] : []
  })
}

const customerDeliveryName = (delivery: OfferDelivery): string | null =>
  isUnspecified(delivery) ? null : deliveryName(delivery)

const byQuantityThenColumn =
  (offer: PartOffer) =>
  (left: ResolvedOption, right: ResolvedOption): number =>
    left.quantity.quantity !== right.quantity.quantity
      ? left.quantity.quantity - right.quantity.quantity
      : offer.deliveries.indexOf(left.delivery) - offer.deliveries.indexOf(right.delivery)

/** A part as its own line: every option it offers, in pieces. */
const partLine = (part: CustomerPart): CustomerLine => ({
  id: part.partId,
  name: part.name,
  kind: 'part',
  rows: [],
  options: resolvedOptions(part.offer)
    .sort(byQuantityThenColumn(part.offer))
    .map(({ option, quantity, delivery }) => ({
      key: optionKey(option),
      quantity: quantity.quantity,
      deliveryName: customerDeliveryName(delivery),
      businessDays: option.businessDays,
      total: part.totalOf(option, quantity),
      notes: option.note ? [option.note] : [],
      parts: [],
      picks: { [part.partId]: { quantityId: option.quantityId, deliveryId: option.deliveryId } },
    })),
})

/**
 * What an option is to the customer of an assembly: its assembly quantity, delivery name and
 * days. Markup and wording don't count, and a typed-over quantity stays in its assembly option.
 */
const matchKeyOf = ({ option, quantity, delivery }: ResolvedOption): string | null =>
  quantity.assemblyQuantity === undefined
    ? null
    : JSON.stringify([
        quantity.assemblyQuantity,
        customerDeliveryName(delivery),
        option.businessDays,
      ])

/** Strings in UTF-16 code unit order, as `sort()` with no compare orders them. */
const byCodeUnits = (left: string, right: string): number =>
  left < right ? -1 : left > right ? 1 : 0

/** A part's options as one signature, or null where a row is for no assembly quantity. */
const signatureOf = (part: CustomerPart): string | null => {
  const keys = resolvedOptions(part.offer).map(matchKeyOf)
  const present = keys.filter((key): key is string => key !== null)
  if (present.length < keys.length) {
    return null
  }
  const distinctKeys = new Set(present)
  return distinctKeys.size === keys.length
    ? JSON.stringify([...distinctKeys].sort(byCodeUnits))
    : null
}

/**
 * The parts that become the assembly's one line: the largest group offering the same options, the
 * first part's on a tie. It takes two parts, unless the assembly has only one part made.
 */
const combiningGroup = (parts: ReadonlyArray<CustomerPart>): Array<CustomerPart> => {
  const groups = new Map<string, Array<CustomerPart>>()
  for (const part of parts) {
    const signature = signatureOf(part)
    if (signature !== null) {
      groups.set(signature, [...(groups.get(signature) ?? []), part])
    }
  }
  const largest = [...groups.values()].reduce<Array<CustomerPart>>(
    (best, group) => (group.length > best.length ? group : best),
    [],
  )
  const enough = largest.length >= 2 || (parts.length === 1 && largest.length === 1)
  return enough ? largest : []
}

const uniqueNotes = (notes: Array<string | undefined>): Array<string> => [
  ...new Set(notes.filter((note): note is string => note !== undefined)),
]

/** The group's matching options, summed in cents into one option of the assembly's line. */
const combinedOptions = (group: Array<CustomerPart>): Array<CustomerOption> => {
  // Called only with a group of at least one part.
  const lead = group[0]!
  const resolved = group.map((part) => ({
    part,
    byKey: new Map(resolvedOptions(part.offer).map((entry) => [matchKeyOf(entry), entry])),
  }))
  return resolvedOptions(lead.offer)
    .sort(byQuantityThenColumn(lead.offer))
    .flatMap((leadEntry): Array<CustomerOption> => {
      const key = matchKeyOf(leadEntry)
      const quantity = leadEntry.quantity.assemblyQuantity
      // The group's parts share one signature: each holds every key, and a key has a quantity.
      const entries =
        key === null
          ? []
          : resolved.flatMap(({ part, byKey }) => {
              const entry = byKey.get(key)
              return entry === undefined ? [] : [{ part, entry }]
            })
      if (key === null || quantity === undefined || entries.length < resolved.length) {
        return []
      }
      const shares = entries.map(({ part, entry }) => ({
        partId: part.partId,
        name: part.name,
        pieces: entry.quantity.quantity,
        amount: part.totalOf(entry.option, entry.quantity),
      }))
      return [
        {
          key,
          quantity,
          deliveryName: customerDeliveryName(leadEntry.delivery),
          businessDays: leadEntry.option.businessDays,
          total: sumMoney(shares.map((share) => share.amount)),
          notes: uniqueNotes(entries.map(({ entry }) => entry.option.note)),
          parts: shares,
          picks: Object.fromEntries(
            entries.map(({ part, entry }) => [
              part.partId,
              { quantityId: entry.option.quantityId, deliveryId: entry.option.deliveryId },
            ]),
          ),
        },
      ]
    })
}

const assemblyLine = (assembly: CustomerAssembly): CustomerLine => {
  const group = assembly.deliveryMode === 'parts' ? [] : combiningGroup(assembly.parts)
  const combined = new Set(group.map((part) => part.partId))
  return {
    id: assembly.id,
    name: assembly.name,
    kind: 'assembly',
    options: group.length > 0 ? combinedOptions(group) : [],
    rows: assembly.parts
      .filter((part) => !combined.has(part.partId))
      .map((part) => ({ ...partLine(part), perAssembly: part.count })),
  }
}

/** The quote's lines as the customer reads them, assembly by assembly. */
export const customerLines = (assemblies: ReadonlyArray<CustomerAssembly>): Array<CustomerLine> =>
  assemblies.flatMap((assembly) => {
    if (assembly.parts.length === 0) {
      return []
    }
    return assembly.single ? [partLine(assembly.parts[0]!)] : [assemblyLine(assembly)]
  })

const realDeliveryNames = (line: CustomerLine): Set<string> =>
  new Set(
    line.options.flatMap((option) => (option.deliveryName === null ? [] : [option.deliveryName])),
  )

/** D-20: a line whose only real delivery is Standard shows its days without the name. */
export const namesNoDelivery = (line: CustomerLine): boolean => {
  const names = realDeliveryNames(line)
  return names.size === 1 && names.has(STANDARD_NAME)
}

export const businessDaysText = (days: number): string =>
  `${days} business ${days === 1 ? 'day' : 'days'}`

/**
 * What an option's delivery reads to the customer: nothing for Unspecified lead time, the days
 * alone on a Standard-only line, otherwise "Rush · 10 business days".
 */
export const deliveryWording = (line: CustomerLine, option: CustomerOption): string => {
  if (option.deliveryName === null || option.businessDays === null) {
    return ''
  }
  const days = businessDaysText(option.businessDays)
  return namesNoDelivery(line) ? days : `${option.deliveryName} · ${days}`
}

export type ChoiceLayout = 'single' | 'list' | 'grid'

const distinctCount = (values: ReadonlyArray<unknown>): number => new Set(values).size

/**
 * How a line's options are laid out for choosing: one option is already chosen; options varying
 * in quantity or delivery alone are a radio list; ones varying in both are a grid, unless two
 * would share a cell (custom deliveries may share a name).
 */
export const choiceLayoutOf = (line: CustomerLine): ChoiceLayout => {
  const { options } = line
  if (options.length <= 1) {
    return 'single'
  }
  const quantities = distinctCount(options.map((option) => option.quantity))
  const columns = distinctCount(options.map((option) => option.deliveryName))
  const cells = distinctCount(
    options.map((option) => `${option.quantity}|${String(option.deliveryName)}`),
  )
  return quantities > 1 && columns > 1 && cells === options.length ? 'grid' : 'list'
}

/** Every line a customer chooses on, an assembly's own rows included. */
export const choosableLines = (lines: ReadonlyArray<CustomerLine>): Array<CustomerLine> =>
  lines.flatMap((line) => [
    ...(line.options.length > 0 ? [line] : []),
    ...choosableLines(line.rows),
  ])
