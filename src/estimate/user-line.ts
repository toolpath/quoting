import { MACHINING_KEY, SETUP_CHARGES_KEY } from './adapter'
import type { LinePatch, UserLine } from './types'

/**
 * The lines somebody adds to an estimate by hand.
 *
 * A hand-added line *is* its patch. Nothing from the analysis stands behind it, which is what
 * makes editing one different from editing a baseline line in the one way that matters: clearing
 * a cell on a baseline line removes the override and the analysis's number comes back, while
 * clearing one here has nothing to come back to. A name and a quantity are what the row cannot be
 * read or priced without, so those return to what a new line starts with rather than leaving a
 * nameless row totalling `NaN`.
 */

/** What a new line is called until somebody types over it. */
export const NEW_LINE_NAME = 'New item'

/** Where a hand-added line sorts: past every baseline line, so it lands at the end of its group. */
export const USER_LINE_SORT_BASE = 9000

/**
 * A line somebody just added, starting as the lines of its group do: under Machining Time, a time
 * charged at the shop rate; under Setup Charges, the next setup (`Setup 3`) at the shop's setup
 * charge, once for the quote; anywhere else, priced at nothing until they say what it costs.
 */
export const newUserLine = (
  id: string,
  parentSourceKey: string | null,
  index: number,
  {
    name = NEW_LINE_NAME,
    setupCharge = 0,
    setupsCharged = 0,
  }: {
    name?: string
    /** The shop's charge per setup, and how many setups Setup Charges lists already. */
    setupCharge?: number
    setupsCharged?: number
  } = {},
): UserLine => ({
  id,
  sortOrder: USER_LINE_SORT_BASE + index,
  patch:
    parentSourceKey === MACHINING_KEY
      ? { name, quantity: 1, valueMode: 'duration', durationSeconds: 0, parentSourceKey }
      : parentSourceKey === SETUP_CHARGES_KEY
        ? {
            name: `Setup ${setupsCharged + 1}`,
            quantity: 1,
            unitPrice: setupCharge,
            totalScope: 'quote',
            parentSourceKey,
          }
        : { name, quantity: 1, unitPrice: 0, parentSourceKey },
})

/**
 * One field set or cleared on a hand-added line.
 *
 * The same rules the table uses everywhere else — a value is an override, `undefined` clears it —
 * written against the line's own patch, because that is the only place a resolved user line reads
 * from. Anything stored beside it would never be read back.
 */
export const patchedUserLine = (
  line: UserLine,
  field: keyof LinePatch,
  value: LinePatch[keyof LinePatch],
): UserLine => {
  const { [field]: _cleared, ...kept }: LinePatch = line.patch
  const patch: LinePatch = value === undefined ? kept : { ...kept, [field]: value }
  return {
    ...line,
    patch: { ...patch, name: patch.name ?? NEW_LINE_NAME, quantity: patch.quantity ?? 1 },
  }
}
