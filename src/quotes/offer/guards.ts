/** The small checks every reader of a request body shares. */

import { isRecord } from '../../common/is-record'

export { isRecord }

export interface Range {
  min: number
  max: number
}

export const inRange = (value: unknown, range: Range): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= range.min && value <= range.max

export const distinct = (values: ReadonlyArray<unknown>): boolean =>
  new Set(values).size === values.length

/** Every entry, or null when any of them is null. */
export const allPresent = <T>(entries: ReadonlyArray<T | null>): Array<T> | null => {
  const present = entries.filter((entry): entry is T => entry !== null)
  return present.length === entries.length ? present : null
}
