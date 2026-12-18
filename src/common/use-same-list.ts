import { useState } from 'react'
import { isObject } from './is-record'

/** Two items the same: one value, or records whose fields are each the same value. */
const sameItem = (a: unknown, b: unknown): boolean => {
  if (a === b) {
    return true
  }
  if (!isObject(a) || !isObject(b)) {
    return false
  }
  const fields = Object.keys(a)
  return fields.length === Object.keys(b).length && fields.every((field) => a[field] === b[field])
}

/** Whether two lists hold the same items, in the same order. */
export const sameItems = (a: ReadonlyArray<unknown>, b: ReadonlyArray<unknown>): boolean =>
  a.length === b.length && a.every((item, index) => sameItem(item, b[index]))

/**
 * `value`, or the value it was last while `same` holds between them. Kept in state and updated
 * while rendering, React's way to remember what an earlier render was handed.
 */
const useSameAs = <T>(value: T, same: (kept: T, next: T) => boolean): T => {
  const [kept, setKept] = useState(value)
  if (kept !== value && !same(kept, value)) {
    setKept(value)
    return value
  }
  return kept
}

/**
 * `list`, or the list it was last while it holds the same items: what a memo made again of the
 * same values is handed on as it was, so a memoized component it goes to is not drawn again.
 * Compared only when `list` is a new one; items are values or flat records of them.
 */
export const useSameList = <L extends ReadonlyArray<unknown>>(list: L): L =>
  useSameAs(list, sameItems)

/** Whether two values read the same as JSON. */
const sameJson = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)

/**
 * `value`, or the value it was last while it reads the same as JSON: a list or record the page
 * makes afresh each render, handed on as it was while its contents stay the same.
 */
export const useSameJson = <T>(value: T): T => useSameAs(value, sameJson)
