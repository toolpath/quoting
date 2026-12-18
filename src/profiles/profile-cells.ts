/**
 * Reading what is typed into a Settings table's cell, before anything is sent: a number the field
 * can hold, or the sentence that says why not. The server checks again; this saves the round trip
 * and says it in the cell's own terms.
 */

export interface AmountRule {
  /** The smallest the field takes: 0 for a cost, 1 for a spindle speed. */
  min: number
  /** Whole numbers only, as RPM are. */
  integer?: boolean
  /** Decimal places kept: two for money. */
  places?: number
}

/** A typed figure as the number it stores, or why it can't be one. Blank reads as the minimum. */
export const parseAmount = (raw: string, rule: AmountRule): number | string => {
  const text = raw
    .trim()
    .replace(/^[$€£]/, '')
    .replace(/,/g, '')
  if (text === '') {
    return rule.min
  }
  const value = Number(text)
  if (!Number.isFinite(value)) {
    return 'Enter a number.'
  }
  if (rule.integer && !Number.isInteger(value)) {
    return 'Enter a whole number.'
  }
  if (value < rule.min) {
    return `Enter ${rule.min} or more.`
  }
  return rule.places === undefined ? value : Number(value.toFixed(rule.places))
}

/** A typed name, or why it can't be one. */
export const parseName = (raw: string): string | { error: string } => {
  const name = raw.trim()
  return name === '' ? { error: 'Give it a name.' } : name
}

/**
 * `base`, or `base 2`, `base 3`… — the first not already taken, since a name is unique per account
 * and a new or duplicated row has to be saved under one before anybody renames it.
 */
export const uniqueName = (base: string, taken: ReadonlyArray<string>): string => {
  const names = new Set(taken.map((name) => name.toLowerCase()))
  if (!names.has(base.toLowerCase())) {
    return base
  }
  let n = 2
  while (names.has(`${base} ${n}`.toLowerCase())) {
    n++
  }
  return `${base} ${n}`
}
