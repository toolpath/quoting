import { isObject } from './is-record'
import type { PlanDirection } from '@toolpath/plan'

/*
  The colours somebody picked for a part's rows, as the part keeps them: presentation, not the
  plan — no constraint, sent to Toolpath with nothing, changing no fingerprint, saved as picked
  rather than held for Apply, and copied with the part when a revision is made.

  - `parts.rowColors` (`RowColor`): a setup's or frame's colour by its row (`rowColorKey` in
    `src/plan/row-colors.ts`), written by `PUT /api/parts/:id/row-color`.
  - `parts.directionColors` (`DirectionColor`): what releases before row colours picked for a
    direction. Read only, as a fallback (`rowColorsOf`), until the migration that contracts the old
    columns drops it.
*/

/** One direction's colour (`0xRRGGBB`), the direction as Toolpath served it. */
export interface DirectionColor {
  direction: PlanDirection
  color: number
}

/** One row's colour (`0xRRGGBB`): a setup's id, or a frame's (`frameIdOf`). */
export interface RowColor {
  row: string
  color: number
}

/** No part keeps more colours than this: a row's, or before rows a direction's. */
export const MAX_DIRECTION_COLORS = 64

/** A row is a setup's id or a frame's (an id and a direction, as JSON): none is longer. */
export const MAX_ROW_LENGTH = 256

/** The same direction, bit for bit: Toolpath's own token, as every folder and candidate copies it. */
const sameToken = (a: PlanDirection, b: PlanDirection): boolean =>
  a.x === b.x && a.y === b.y && a.z === b.z

/** The colour given to a direction, or undefined where none was: it keeps the viewer's. */
export const chosenColor = (
  colors: ReadonlyArray<DirectionColor>,
  direction: PlanDirection,
): number | undefined => colors.find((each) => sameToken(each.direction, direction))?.color

/**
 * The colours with a row's set — or, with null, taken back to its own — kept in the order they were
 * last set: one set again moves to the end, and past `MAX_DIRECTION_COLORS` the oldest go, so picks
 * of rows long deleted give way rather than fill the part for good.
 */
export const withRowColor = (
  colors: ReadonlyArray<RowColor>,
  row: string,
  color: number | null,
): Array<RowColor> => {
  const others = colors.filter((each) => each.row !== row)
  return (color === null ? others : [...others, { row, color }]).slice(-MAX_DIRECTION_COLORS)
}

/** A direction as sent: three finite numbers. */
export const isDirection = (value: unknown): value is PlanDirection => {
  if (!isObject(value)) {
    return false
  }
  const { x, y, z } = value
  return [x, y, z].every((n) => typeof n === 'number' && Number.isFinite(n))
}

/** A colour as `0xRRGGBB`: a whole number in 24 bits. */
export const isColor = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 0xffffff

/** A control character, which no setup id or frame id holds (and Postgres's jsonb refuses NUL). */
// oxlint-disable-next-line no-control-regex -- the control characters are what it finds
const CONTROL = /[\u0000-\u001f\u007f]/

/** A row as sent: 1 to `MAX_ROW_LENGTH` characters, none a control character. */
export const isRow = (value: unknown): value is string =>
  typeof value === 'string' &&
  value.length > 0 &&
  value.length <= MAX_ROW_LENGTH &&
  !CONTROL.test(value)

/** A direction as sent, or null where it is not three numbers. */
const parseDirection = (value: unknown): PlanDirection | null => {
  if (!isDirection(value)) {
    return null
  }
  return { x: value.x, y: value.y, z: value.z }
}

/** A part's direction colours as stored: what is not a direction and a colour is dropped. */
export const readDirectionColors = (value: unknown): Array<DirectionColor> =>
  (Array.isArray(value) ? value : []).flatMap((entry: unknown) => {
    if (!isObject(entry)) {
      return []
    }
    const { direction, color } = entry
    const parsed = parseDirection(direction)
    return parsed && isColor(color) ? [{ direction: parsed, color }] : []
  })

/** A part's row colours as stored: what is not a row and a colour is dropped. */
export const readRowColors = (value: unknown): Array<RowColor> =>
  (Array.isArray(value) ? value : []).flatMap((entry: unknown) => {
    if (!isObject(entry)) {
      return []
    }
    const { row, color } = entry
    return isRow(row) && isColor(color) ? [{ row, color }] : []
  })
