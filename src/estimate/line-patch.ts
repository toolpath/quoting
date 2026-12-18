import { MACHINING_KEY, MATERIALS_KEY, OTHER_KEY, SETUP_CHARGES_KEY } from './adapter'
import { isPatched, subtreeKeys } from './domain'
import { NEW_LINE_NAME, newUserLine, patchedUserLine, USER_LINE_SORT_BASE } from './user-line'
import type { BaselineLine, EstimateState, LinePatch, ResolvedLine, UserLine } from './types'

/** The prefix `resolveUserLine` gives a hand-added line's `sourceKey`. */
export const USER_KEY_PREFIX = 'user:'

/**
 * The state with one field set or cleared on one line.
 *
 * `undefined` removes the override rather than storing it, which is what makes a line resettable
 * — the absence of a key is how the domain knows a field was never touched. A patch left with no
 * keys is dropped entirely so the stored document does not accumulate empty objects.
 *
 * One entry point for both kinds of line, because the table has one kind of row: a person
 * typing a quantity into a line they added is doing what they do to every other line, and the
 * fact that this one has no analysis behind it is not theirs to keep track of. A hand-added line
 * has no baseline behind it, so its edit lands on the line itself: stored in `patches` it would
 * be written, saved and never read, since `resolveUserLine` only looks at the line's own patch.
 */
export const withLinePatch = (
  current: EstimateState,
  sourceKey: string,
  field: keyof LinePatch,
  value: LinePatch[keyof LinePatch],
): EstimateState => {
  if (sourceKey.startsWith(USER_KEY_PREFIX)) {
    const id = sourceKey.slice(USER_KEY_PREFIX.length)
    return {
      ...current,
      userLines: current.userLines.map((line) =>
        line.id === id ? patchedUserLine(line, field, value) : line,
      ),
    }
  }
  const { [field]: _cleared, ...kept }: LinePatch = current.patches[sourceKey] ?? {}
  const next: LinePatch = value === undefined ? kept : { ...kept, [field]: value }
  const { [sourceKey]: _replaced, ...others } = current.patches
  const patches = Object.keys(next).length === 0 ? others : { ...others, [sourceKey]: next }
  return { ...current, patches }
}

/** A resolved line the caller is acting on, which has to be there. */
const lineIn = (lines: Array<ResolvedLine>, sourceKey: string): ResolvedLine => {
  const line = lines.find((candidate) => candidate.sourceKey === sourceKey)
  if (!line) {
    throw new Error(`No estimate line ${sourceKey}`)
  }
  return line
}

const childrenIn = (lines: Array<ResolvedLine>, sourceKey: string | null): Array<ResolvedLine> =>
  lines.filter((line) => line.parentSourceKey === sourceKey)

/** A hand-added line's position lives on the line, an analysis line's in its patch. */
const withSortOrder = (
  current: EstimateState,
  sourceKey: string,
  sortOrder: number,
): EstimateState =>
  sourceKey.startsWith(USER_KEY_PREFIX)
    ? {
        ...current,
        userLines: current.userLines.map((line) =>
          `${USER_KEY_PREFIX}${line.id}` === sourceKey ? { ...line, sortOrder } : line,
        ),
      }
    : withLinePatch(current, sourceKey, 'sortOrder', sortOrder)

/**
 * The state with a line given a position among `siblings` (resolved, in order, without the line),
 * before `beforeSourceKey`, or last when that is null.
 *
 * An analysis line whose own sort order, `analysisSortOrder`, already puts it there keeps no
 * position in its patch, so moving it away and back leaves nothing behind. Otherwise it goes
 * halfway between its new neighbours, so only the line itself is written. When that is not
 * strictly between them — hand-added lines can share a sort order, and halving runs out of
 * precision eventually — the siblings are numbered again one apart from the first one's place.
 */
const placed = (
  current: EstimateState,
  sourceKey: string,
  siblings: Array<ResolvedLine>,
  beforeSourceKey: string | null,
  analysisSortOrder?: number,
): EstimateState => {
  const at =
    beforeSourceKey === null ? siblings.length : siblings.indexOf(lineIn(siblings, beforeSourceKey))
  const prev = siblings[at - 1]?.sortOrder
  const next = siblings[at]?.sortOrder
  const fits = (sortOrder: number) =>
    (prev === undefined || prev < sortOrder) && (next === undefined || sortOrder < next)
  if (analysisSortOrder !== undefined && fits(analysisSortOrder)) {
    return withLinePatch(current, sourceKey, 'sortOrder', undefined)
  }
  let sortOrder: number
  if (prev !== undefined && next !== undefined) {
    sortOrder = (prev + next) / 2
  } else if (prev !== undefined) {
    sortOrder = prev + 1
  } else if (next !== undefined) {
    sortOrder = next - 1
  } else {
    return current
  }
  if (fits(sortOrder)) {
    return withSortOrder(current, sourceKey, sortOrder)
  }
  const order = [
    ...siblings.slice(0, at).map((line) => line.sourceKey),
    sourceKey,
    ...siblings.slice(at).map((line) => line.sourceKey),
  ]
  const first = siblings[0]!.sortOrder
  return order.reduce((state, key, index) => withSortOrder(state, key, first + index), current)
}

/**
 * Whether a row is one of the four groups every estimate has — the analysis's only top-level
 * lines. They never move: the group a line sits under is what it is charged as.
 */
export const isTopLevelGroup = (line: ResolvedLine): boolean =>
  !line.isUserCreated && line.parentSourceKey === null

/**
 * Whether a line may be moved under `parentSourceKey` (null for the top level): the one rule the
 * drag, Move up and Move down, and `withMovedLine` itself all ask.
 *
 * An analysis line only changes places among its siblings: an operation belongs to the setup it is
 * cut in, and a setup to the analysis's plan. A hand-added line goes under any row but itself or
 * one beneath it, which would leave it nowhere — and never to the top level, where it would sit in
 * no group at all.
 */
export const canMoveUnder = (
  lines: Array<ResolvedLine>,
  sourceKey: string,
  parentSourceKey: string | null,
): boolean => {
  const line = lineIn(lines, sourceKey)
  if (!line.isUserCreated) {
    return !isTopLevelGroup(line) && parentSourceKey === line.parentSourceKey
  }
  return parentSourceKey !== null && !subtreeKeys(lines, sourceKey).includes(parentSourceKey)
}

/**
 * The state with a line moved under `parentSourceKey`, before `beforeSourceKey` or last among the
 * lines there, or unchanged where `canMoveUnder` refuses. Everything under it comes along. A
 * hand-added line stores the row it is under; an analysis line only its place.
 */
export const withMovedLine = (
  current: EstimateState,
  lines: Array<ResolvedLine>,
  baselineLines: Array<BaselineLine>,
  sourceKey: string,
  parentSourceKey: string | null,
  beforeSourceKey: string | null,
): EstimateState => {
  if (!canMoveUnder(lines, sourceKey, parentSourceKey)) {
    return current
  }
  const moved = sourceKey.startsWith(USER_KEY_PREFIX)
    ? withLinePatch(current, sourceKey, 'parentSourceKey', parentSourceKey)
    : current
  const siblings = childrenIn(lines, parentSourceKey).filter((line) => line.sourceKey !== sourceKey)
  const analysisSortOrder = baselineLines.find((line) => line.sourceKey === sourceKey)?.sortOrder
  return placed(moved, sourceKey, siblings, beforeSourceKey, analysisSortOrder)
}

/**
 * The state with a copy of a line, and of every line under it, added by hand right after it.
 *
 * Each copy carries what the line resolves to — its quantity, whether it is on, how it is priced
 * and charged — and the figures somebody typed on it. A line with nothing under it carries its own
 * figure too, so the copy costs what it does; a line with lines under it does not, because a
 * rolled-up figure stored on the copy would win over its copied children and stop it summing them.
 */
export const withDuplicatedLine = (
  current: EstimateState,
  lines: Array<ResolvedLine>,
  sourceKey: string,
  newId: () => string,
): EstimateState => {
  const copies: Array<UserLine> = []
  const copy = (line: ResolvedLine, parentSourceKey: string | null, name: string): string => {
    const id = newId()
    const children = childrenIn(lines, line.sourceKey)
    const typed: LinePatch = {}
    for (const field of ['durationSeconds', 'ratePerHour', 'unitPrice', 'total'] as const) {
      if (isPatched(line.patch, field)) {
        Object.assign(typed, { [field]: line.patch[field] })
      }
    }
    copies.push({
      id,
      sortOrder: line.sortOrder,
      patch: {
        name,
        quantity: line.quantity,
        enabled: line.enabled,
        valueMode: line.valueMode,
        totalScope: line.totalScope,
        parentSourceKey,
        ...typed,
        ...(children.length > 0
          ? {}
          : line.valueMode === 'duration'
            ? { durationSeconds: line.durationSeconds }
            : { unitPrice: line.unitPrice }),
      },
    })
    for (const child of children) {
      copy(child, `${USER_KEY_PREFIX}${id}`, child.name)
    }
    return `${USER_KEY_PREFIX}${id}`
  }

  const source = lineIn(lines, sourceKey)
  const copyKey = copy(source, source.parentSourceKey, `${source.name} Copy`)
  const siblings = childrenIn(lines, source.parentSourceKey)
  const after = siblings[siblings.indexOf(source) + 1]?.sourceKey ?? null
  return placed(
    { ...current, userLines: [...current.userLines, ...copies] },
    copyKey,
    siblings,
    after,
  )
}

/** The four groups every estimate has, where lines start as the lines of that group do. */
const GROUP_KEYS = [MACHINING_KEY, MATERIALS_KEY, SETUP_CHARGES_KEY, OTHER_KEY]

/**
 * The state with a line added by hand under a row, last among the lines there.
 *
 * Under one of the four groups it starts as `newUserLine` says. Under any other row it follows the
 * row: a time when the row is a time, otherwise one at a price, charged at the row's scope. A row
 * with nothing under it hands its own figure to its first line and drops its override of it, so it
 * goes on costing what it did, now as the sum of its lines — an override left on the row would
 * win over every line added under it.
 */
export const withAddedLine = (
  current: EstimateState,
  lines: Array<ResolvedLine>,
  id: string,
  parentSourceKey: string,
  setupCharge: number,
): EstimateState => {
  const children = childrenIn(lines, parentSourceKey)
  const sortOrder = Math.max(
    USER_LINE_SORT_BASE + current.userLines.length,
    ...children.map((child) => child.sortOrder + 1),
  )
  if (GROUP_KEYS.includes(parentSourceKey)) {
    const line = newUserLine(id, parentSourceKey, current.userLines.length, {
      setupCharge,
      setupsCharged: children.length,
    })
    return { ...current, userLines: [...current.userLines, { ...line, sortOrder }] }
  }

  const row = lineIn(lines, parentSourceKey)
  const figure = row.valueMode === 'duration' ? 'durationSeconds' : 'unitPrice'
  const own = children.length === 0 ? row[figure] : null
  const line: UserLine = {
    id,
    sortOrder,
    patch: {
      name: NEW_LINE_NAME,
      quantity: 1,
      totalScope: row.totalScope,
      parentSourceKey,
      ...(figure === 'durationSeconds'
        ? { valueMode: 'duration', durationSeconds: own ?? 0 }
        : { unitPrice: own ?? 0 }),
    },
  }
  const added = { ...current, userLines: [...current.userLines, line] }
  return own === null ? added : withLinePatch(added, parentSourceKey, figure, undefined)
}

/**
 * Whether a row can switch between a time at a rate and a quantity at a price: only a row priced
 * one of those two ways with nothing under it. Stock is weighed, and a row with lines under it
 * takes how it is priced from them.
 */
export const isConvertible = (line: ResolvedLine, hasChildren: boolean): boolean =>
  !hasChildren &&
  line.type !== 'material' &&
  (line.valueMode === 'duration' || line.valueMode === 'price')

/**
 * The state with a row switched between `$/hr` and `$/qty`, costing what it did.
 *
 * Hours become the quantity, unrounded, and the rate the unit price — or back, the quantity as
 * seconds. Analysis times are fractional, so a quantity that is still exactly the analysis's time
 * in hours goes back to that time itself; any other is rounded to the millisecond, only to shed the
 * float noise of the division. A typed total stays as it is. On an analysis line a figure that
 * comes out as the analysis's own is cleared rather than stored, and a rate is stored only when it
 * is not the one the line would be charged anyway, so switching an untouched line there and back
 * leaves no patch behind.
 */
export const withConvertedLine = (
  current: EstimateState,
  lines: Array<ResolvedLine>,
  baselineLines: Array<BaselineLine>,
  sourceKey: string,
): EstimateState => {
  const line = lineIn(lines, sourceKey)
  const baseline = baselineLines.find((candidate) => candidate.sourceKey === sourceKey)
  const seconds =
    baseline && (baseline.durationSeconds ?? 0) / 3600 === line.quantity
      ? baseline.durationSeconds
      : Math.round(line.quantity * 3_600_000) / 1000
  type Figure = 'valueMode' | 'durationSeconds' | 'quantity' | 'unitPrice'
  const figures: Array<[Figure, LinePatch[Figure]]> =
    line.valueMode === 'duration'
      ? [
          ['valueMode', 'price'],
          ['quantity', (line.durationSeconds ?? 0) / 3600],
          ['unitPrice', line.ratePerHour ?? 0],
          ['durationSeconds', undefined],
        ]
      : [
          ['valueMode', 'duration'],
          ['durationSeconds', seconds],
          ['quantity', undefined],
          ['unitPrice', undefined],
        ]
  // A price line has no rate of its own, so the one it resolves to is the one it would inherit.
  const unitPrice = line.unitPrice ?? 0
  const rate =
    line.valueMode === 'duration' || unitPrice === line.ratePerHour ? undefined : unitPrice
  return figures.reduce(
    (state, [field, value]) =>
      withLinePatch(state, sourceKey, field, baseline?.[field] === value ? undefined : value),
    withLinePatch(current, sourceKey, 'ratePerHour', rate),
  )
}

/**
 * The state without a hand-added line and the lines under it, which are all hand-added: an
 * analysis line never moves under one.
 */
export const withoutUserLine = (
  current: EstimateState,
  lines: Array<ResolvedLine>,
  id: string,
): EstimateState => {
  const removed = new Set(subtreeKeys(lines, `${USER_KEY_PREFIX}${id}`))
  return {
    ...current,
    userLines: current.userLines.filter((line) => !removed.has(`${USER_KEY_PREFIX}${line.id}`)),
  }
}
