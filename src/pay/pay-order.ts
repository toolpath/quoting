import {
  choosableLines,
  isRecord,
  type CustomerLine,
  type CustomerOption,
  type OptionPick,
} from '../quotes/offer'

/**
 * What a customer orders: one option of every line, sent as the option chosen of every part made
 * (D-8). Shared by the payment page, which builds the choice, and the server, which reads it back
 * against the offer and prices it. A request names options, never a total.
 */

/** The option chosen of each part made, by part id. */
export type PaySelection = Record<string, OptionPick>

const isPick = (value: unknown): value is OptionPick =>
  isRecord(value) && typeof value.quantityId === 'string' && typeof value.deliveryId === 'string'

/**
 * The selection a request sent, or null where it is anything else: a body from before quote
 * options named a quantity for each assembly, and is refused whole (C-7).
 */
export const parsePaySelection = (value: unknown): PaySelection | null => {
  if (!isRecord(value)) {
    return null
  }
  const entries = Object.entries(value)
  const picks = entries.filter((entry): entry is [string, OptionPick] => isPick(entry[1]))
  if (entries.length === 0 || picks.length !== entries.length) {
    return null
  }
  return Object.fromEntries(
    picks.map(([partId, { quantityId, deliveryId }]) => [partId, { quantityId, deliveryId }]),
  )
}

/** A line and the option chosen on it. */
export interface ChosenOption {
  line: CustomerLine
  option: CustomerOption
}

const picksMatch = (option: CustomerOption, selection: PaySelection): boolean =>
  Object.entries(option.picks).every(([partId, pick]) => {
    const chosen = selection[partId]
    return chosen?.quantityId === pick.quantityId && chosen.deliveryId === pick.deliveryId
  })

/**
 * The option the selection chooses on every line, or null where it does not choose exactly one
 * option of each: a part left out, a part the quote does not make, an option since removed (C-6),
 * or picks that belong to different options of one assembly line.
 */
export const chosenOptions = (
  lines: ReadonlyArray<CustomerLine>,
  selection: PaySelection,
): Array<ChosenOption> | null => {
  const chosen: Array<ChosenOption> = []
  for (const line of choosableLines(lines)) {
    const option = line.options.find((candidate) => picksMatch(candidate, selection))
    if (!option) {
      return null
    }
    chosen.push({ line, option })
  }
  const covered = chosen.reduce((count, { option }) => count + Object.keys(option.picks).length, 0)
  return covered === Object.keys(selection).length ? chosen : null
}

/** The selection that orders these options: every part's pick, by part id. */
export const selectionOf = (options: ReadonlyArray<CustomerOption>): PaySelection =>
  Object.fromEntries(options.flatMap((option) => Object.entries(option.picks)))
