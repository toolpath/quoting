import { isObject } from './is-record'

/*
  Holes taken out of their group by hand (D-13): each a group of its own on the Plan page until
  added back. How the page groups holes only — kept with the plan draft, held in Undo and Discard,
  saved with Apply, but never sent to Toolpath and never planned from.
*/

/** A hole taken out of its group: its faces, the analysis that numbered them, and its folder then. */
export interface HoleSplit {
  regions: Array<number>
  preparationId: string
  /** The folder it was taken out of, by id; null where Toolpath decided it. Add back returns it there. */
  from: string | null
}

/** The most splits a draft keeps: past this, a save's list is cut short. */
const MAX_SPLITS = 5000
/** The most faces one hole may have: a hole has a few; more is no hole. */
const MAX_HOLE_FACES = 64
/** The longest id kept: ids are UUIDs or the like. */
const MAX_ID_LENGTH = 128

const isRegion = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0

const isId = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= MAX_ID_LENGTH

/** A hole's faces, distinct and ascending; null unless a short list of face numbers alone. */
const regionsOf = (value: unknown): Array<number> | null => {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_HOLE_FACES) {
    return null
  }
  return value.every(isRegion) ? [...new Set(value)].sort((a, b) => a - b) : null
}

/** One split as stored or sent, checked; null for anything malformed. */
const parseHoleSplit = (raw: unknown): HoleSplit | null => {
  if (!isObject(raw)) {
    return null
  }
  const { regions, preparationId, from } = raw
  const faces = regionsOf(regions)
  if (!faces || !isId(preparationId) || !(from === null || from === undefined || isId(from))) {
    return null
  }
  return { regions: faces, preparationId, from: from ?? null }
}

/**
 * Holes taken out of their groups, as stored or sent, checked: each malformed split is dropped
 * whole, and the list is cut short past `MAX_SPLITS`.
 */
export const parseHoleSplits = (value: unknown): Array<HoleSplit> =>
  Array.isArray(value)
    ? value.slice(0, MAX_SPLITS).flatMap((raw) => {
        const split = parseHoleSplit(raw)
        return split ? [split] : []
      })
    : []
