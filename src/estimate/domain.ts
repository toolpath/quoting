import {
  DEFAULT_SETTINGS,
  type BaselineLine,
  type EstimateSettings,
  type EstimateState,
  type EstimateTotals,
  type LinePatch,
  type ResolvedEstimate,
  type ResolvedLine,
  type UserLine,
} from './types'

/** Every field a {@link LinePatch} can carry; the record type makes a new field fail to compile here. */
const LINE_PATCH_FIELDS: Record<keyof LinePatch, true> = {
  enabled: true,
  name: true,
  durationSeconds: true,
  quantity: true,
  ratePerHour: true,
  unitPrice: true,
  total: true,
  valueMode: true,
  totalScope: true,
  parentSourceKey: true,
  sortOrder: true,
}

const isLinePatchField = (key: string): key is keyof LinePatch =>
  Object.hasOwn(LINE_PATCH_FIELDS, key)

/** The fields a patch overrides, in the order they were stored. */
const overriddenFieldsOf = (patch: LinePatch): Array<keyof LinePatch> =>
  Object.keys(patch).filter(isLinePatchField)

/**
 * Merging a baseline with a person's edits, ported from the Toolpath frontend's estimate-v2
 * domain. The rules that matter, and why each is here rather than in the table:
 *
 *  - **A patch is an override, and presence is the override.** `{ durationSeconds: 0 }` means
 *    somebody set it to zero; a missing key means they never touched it. So the code asks
 *    `hasOwnProperty`, never truthiness.
 *  - **Parents are driven by their children.** A group's duration is the sum of the durations
 *    under it and its total follows, until somebody overrides the parent — at which point the
 *    parent's own number wins and stops summing. A line at a price among the times leaves the
 *    group a time, summing their money, and is billed on its own, so converting one operation
 *    does not turn the machining above it into "other items".
 *  - **Disabling cascades.** A line under a disabled parent contributes nothing, whatever its own
 *    checkbox says, because the parent is what was excluded from the quote.
 *
 * Keeping all of it here means the table renders numbers rather than computing them, and the same
 * arithmetic answers the quote.
 */

const round = (value: number): number => Math.round(value * 100) / 100

export const isPatched = (patch: LinePatch, field: keyof LinePatch): boolean =>
  Object.prototype.hasOwnProperty.call(patch, field)

/** A line's own total, before any child rolls up into it. */
const ownTotal = (line: BaselineLine, patch: LinePatch): number => {
  if (isPatched(patch, 'total') && patch.total !== null && patch.total !== undefined) {
    return round(patch.total)
  }
  if (line.valueMode === 'price' || line.valueMode === 'weight') {
    return round((line.unitPrice ?? 0) * line.quantity)
  }
  return round(((line.durationSeconds ?? 0) / 3600) * (line.ratePerHour ?? 0))
}

const childrenOf = (lines: Array<ResolvedLine>): Map<string, Array<ResolvedLine>> => {
  const byParent = new Map<string, Array<ResolvedLine>>()
  for (const line of lines) {
    if (!line.parentSourceKey) {
      continue
    }
    byParent.set(line.parentSourceKey, [...(byParent.get(line.parentSourceKey) ?? []), line])
  }
  return byParent
}

/**
 * A line and everything under it, depth first in the order given.
 *
 * What a checkbox on a setup reaches: ticking or clearing a group is meant to tick or clear the
 * actions beneath it too, so the boxes on screen agree with what `calculateTotals` already does.
 */
export const subtreeKeys = (lines: Array<ResolvedLine>, sourceKey: string): Array<string> => {
  const byParent = childrenOf(lines)
  const keys: Array<string> = []
  const walk = (key: string) => {
    keys.push(key)
    for (const child of byParent.get(key) ?? []) {
      walk(child.sourceKey)
    }
  }
  walk(sourceKey)
  return keys
}

/** What a line's checkbox shows. */
export type CheckboxState = 'checked' | 'indeterminate' | 'unchecked'

/**
 * What each line's checkbox shows, keyed by `sourceKey`.
 *
 * The same rule as the tree table in `@toolpath/ui`: a line with lines under it is ticked only
 * when every one of them is ticked, and shows a dash while it is on but some of them are not. A
 * line with nothing under it just shows its own flag. A setup that is off shows clear whatever
 * its actions say, because off is what it is.
 */
export const checkboxStates = (lines: Array<ResolvedLine>): Map<string, CheckboxState> => {
  const byParent = childrenOf(lines)
  const states = new Map<string, CheckboxState>()
  /** Whether the line and everything beneath it is on. */
  const visit = (line: ResolvedLine): boolean => {
    const children = byParent.get(line.sourceKey) ?? []
    // Every child is visited, not just until the first one that is off, so each gets a state.
    const allBelowOn = children.map(visit).every(Boolean)
    const allOn = line.enabled && allBelowOn
    states.set(line.sourceKey, !line.enabled ? 'unchecked' : allOn ? 'checked' : 'indeterminate')
    return allOn
  }
  for (const line of lines.filter((candidate) => !candidate.parentSourceKey)) {
    visit(line)
  }
  return states
}

/**
 * Which lines a checkbox reaches when it is set to `enabled`.
 *
 * Clearing a line clears everything under it. Ticking one ticks everything under it and any
 * cleared line above it: `calculateTotals` excludes an action whose setup is off whatever its
 * own box says, so a ticked action under a cleared setup would be a box saying something the
 * price does not. Lines above that are already on are left alone rather than given a patch.
 */
export const enabledToggleKeys = (
  lines: Array<ResolvedLine>,
  sourceKey: string,
  enabled: boolean,
): Array<string> => {
  const keys = subtreeKeys(lines, sourceKey)
  if (!enabled) {
    return keys
  }
  const bySourceKey = new Map(lines.map((line) => [line.sourceKey, line]))
  let parentKey = bySourceKey.get(sourceKey)?.parentSourceKey
  while (parentKey) {
    const parent = bySourceKey.get(parentKey)
    if (!parent) {
      break
    }
    if (!parent.enabled) {
      keys.push(parent.sourceKey)
    }
    parentKey = parent.parentSourceKey
  }
  return keys
}

/** The one rate shared by every child, or null when they disagree — a mixed-rate group. */
const commonRate = (lines: Array<ResolvedLine>): number | null => {
  const first = lines[0]?.ratePerHour
  if (typeof first !== 'number') {
    return null
  }
  return lines.every((line) => line.ratePerHour === first) ? first : null
}

/**
 * Whether a line's money still follows from its time.
 *
 * Read back off the figures rather than tracked, because the question is about the whole subtree
 * beneath a group, not the line in front of it. Only the line somebody edited carries an
 * `overriddenFields` entry saying so, and a cost set by hand two levels down would otherwise be
 * invisible to the group above the one holding it — which would then recompute from seconds and
 * quietly discard the edit.
 *
 * A group whose total no longer matches its own seconds and rate is one where something below has
 * been priced by hand. If an override happens to equal what the time would have produced, this
 * reads as derived — and recomputing gives that same number, so nothing is lost.
 */
const followsFromDuration = (line: ResolvedLine): boolean =>
  line.valueMode === 'duration' &&
  line.ratePerHour !== null &&
  !line.overriddenFields.includes('total') &&
  line.total === round(((line.durationSeconds ?? 0) / 3600) * line.ratePerHour)

/**
 * Whether somebody typed this line's price, so it is billed as typed whatever sits under it. The
 * same test `rollUp` uses to keep a typed price rather than sum the children.
 */
const ownsPrice = (line: ResolvedLine): boolean =>
  (isPatched(line.patch, 'total') && line.patch.total !== null && line.patch.total !== undefined) ||
  isPatched(line.patch, 'unitPrice')

/**
 * The scope a group is charged at: its children's, when they agree. Declared scope otherwise — a
 * group with mixed children is not billed as one line (see `billedLines`), and a group whose price
 * was typed keeps the scope it was given.
 */
const scopeOfGroup = (
  line: ResolvedLine,
  enabled: Array<ResolvedLine>,
): ResolvedLine['totalScope'] => {
  const scopes = new Set(enabled.map((child) => child.totalScope))
  return ownsPrice(line) || scopes.size !== 1 ? line.totalScope : [...scopes][0]!
}

/**
 * Fold a line's enabled children into it.
 *
 * A group with any time under it stays a time — its seconds are the sum of its children's times
 * and its money follows from their shared rate — so editing one operation's time visibly moves the
 * group above it. One operation converted to `$/qty` leaves its setup, and Machining Time, the
 * time they are rather than turning them into a lump price. A group with no time under it becomes
 * a price, which is the sum of what is under it.
 *
 * An override on the parent wins over the roll-up. That is what lets a shop say "this whole setup
 * is 45 minutes, never mind the per-action detail" without deleting the detail.
 */
const rollUp = (line: ResolvedLine, children: Array<ResolvedLine>): ResolvedLine => {
  const enabled = children.filter((child) => child.enabled)
  if (enabled.length === 0) {
    return { ...line, total: ownTotal(line, line.patch) }
  }
  const totalScope = scopeOfGroup(line, enabled)

  const childTotal = round(enabled.reduce((sum, child) => sum + child.total, 0))
  // A priced child can still carry the seconds of the time it was converted from: only times count.
  const timed = enabled.filter((child) => child.valueMode === 'duration')
  const totalOverridden =
    isPatched(line.patch, 'total') && line.patch.total !== null && line.patch.total !== undefined

  if (timed.length > 0 && line.type !== 'part') {
    const durationSeconds = isPatched(line.patch, 'durationSeconds')
      ? line.durationSeconds
      : timed.reduce((sum, child) => sum + (child.durationSeconds ?? 0), 0)
    const ratePerHour = isPatched(line.patch, 'ratePerHour') ? line.ratePerHour : commonRate(timed)
    // A subtree holding a hand-priced or priced line no longer follows from its duration, so the
    // group has to sum its children rather than recompute from seconds — otherwise the edit, or the
    // priced line, is dropped. The same when a child charges a rate of its own: the group's seconds
    // are not all at its rate.
    const anyChildPricedByHand = enabled.some((child) => !followsFromDuration(child))
    const total = totalOverridden
      ? round(line.patch.total ?? 0)
      : anyChildPricedByHand || ratePerHour === null || commonRate(timed) !== ratePerHour
        ? childTotal
        : round(((durationSeconds ?? 0) / 3600) * ratePerHour)

    return {
      ...line,
      totalScope,
      valueMode: 'duration',
      durationSeconds,
      ratePerHour,
      total,
      metadata: { ...(line.metadata ?? {}), mixedRate: commonRate(timed) === null },
    }
  }

  const unitPrice = isPatched(line.patch, 'unitPrice') ? line.unitPrice : childTotal
  return {
    ...line,
    totalScope,
    valueMode: 'price',
    unitPrice,
    total: totalOverridden ? round(line.patch.total ?? 0) : round(line.quantity * (unitPrice ?? 0)),
  }
}

/** Roll up depth-first, so a group sees children that have already folded their own in. */
const rollUpAll = (lines: Array<ResolvedLine>): Array<ResolvedLine> => {
  const byParent = childrenOf(lines)
  const bySourceKey = new Map(lines.map((line) => [line.sourceKey, line]))

  const visit = (line: ResolvedLine): ResolvedLine => {
    const children = byParent.get(line.sourceKey) ?? []
    if (children.length === 0) {
      return line
    }
    const resolvedChildren = children.map((child) => {
      const next = visit(child)
      bySourceKey.set(next.sourceKey, next)
      return next
    })
    const next = rollUp(line, resolvedChildren)
    bySourceKey.set(next.sourceKey, next)
    return next
  }

  for (const line of lines.filter((candidate) => !candidate.parentSourceKey)) {
    visit(line)
  }
  return lines.map((line) => bySourceKey.get(line.sourceKey) ?? line)
}

export const resolveSettings = (patch: Partial<EstimateSettings>): EstimateSettings => ({
  ...DEFAULT_SETTINGS,
  ...patch,
})

const resolveUserLine = (
  userLine: UserLine,
  ratePerHour: number,
  parentSourceKey: string | null,
): ResolvedLine => {
  const baseline: BaselineLine = {
    sourceKey: `user:${userLine.id}`,
    type: 'generic',
    enabled: userLine.patch.enabled ?? true,
    name: userLine.patch.name,
    durationSeconds: userLine.patch.durationSeconds ?? null,
    quantity: userLine.patch.quantity,
    ratePerHour,
    unitPrice: userLine.patch.unitPrice ?? 0,
    valueMode: userLine.patch.valueMode ?? 'price',
    totalScope: userLine.patch.totalScope ?? 'perPart',
    sortOrder: userLine.sortOrder,
    parentSourceKey,
  }
  const line = { ...baseline, ...userLine.patch, parentSourceKey }
  return {
    ...line,
    patch: userLine.patch,
    overriddenFields: overriddenFieldsOf(userLine.patch),
    total: ownTotal(line, userLine.patch),
    isUserCreated: true,
  }
}

/**
 * Where each line sits. An analysis line sits where the analysis puts it, whatever its patch says:
 * only a hand-added line moves to another parent. A hand-added line sits under the row stored on
 * it while that row exists and is not the line itself or a line under it, and at the top level
 * otherwise.
 *
 * The server stores the document as sent, and a re-plan can remove the row a line was added
 * under; such a line stays in the price, at the top level, rather than vanishing. Of hand-added
 * lines stored under each other in a loop, the first in the document keeps its row, so every
 * walk up the tree ends at a root.
 */
const effectiveParents = (
  baselineLines: Array<BaselineLine>,
  userLines: Array<UserLine>,
): Map<string, string | null> => {
  const parentOf = new Map<string, string | null>([
    ...baselineLines.map((line): [string, string | null] => [line.sourceKey, line.parentSourceKey]),
    ...userLines.map((line): [string, string | null] => [`user:${line.id}`, null]),
  ])
  const isAtOrUnder = (key: string | null, ancestor: string): boolean => {
    for (; key !== null; key = parentOf.get(key) ?? null) {
      if (key === ancestor) {
        return true
      }
    }
    return false
  }
  for (const line of userLines) {
    const sourceKey = `user:${line.id}`
    const target = line.patch.parentSourceKey ?? null
    if (target !== null && parentOf.has(target) && !isAtOrUnder(target, sourceKey)) {
      parentOf.set(sourceKey, target)
    }
  }
  return parentOf
}

/**
 * Lines depth first: roots in sort order, each followed by the lines under it in sort order. The
 * order the table shows, so the CSV and the quote's cost details list lines the same way.
 */
const treeOrder = (lines: Array<ResolvedLine>): Array<ResolvedLine> => {
  // A stable sort, so lines that tie keep the analysis's before the hand-added ones.
  const sorted = [...lines].sort((left, right) => left.sortOrder - right.sortOrder)
  const byParent = childrenOf(sorted)
  const ordered: Array<ResolvedLine> = []
  const walk = (line: ResolvedLine) => {
    ordered.push(line)
    for (const child of byParent.get(line.sourceKey) ?? []) {
      walk(child)
    }
  }
  for (const line of sorted.filter((candidate) => !candidate.parentSourceKey)) {
    walk(line)
  }
  return ordered
}

/**
 * Baseline plus patches plus hand-added lines, rolled up, in tree order.
 *
 * A rate typed on a line reaches everything under it that has no rate of its own — set the
 * machining group to $200/hr and every setup and action beneath it is charged $200/hr, until one of
 * them is given its own, which then reaches the lines under it. Past any typed rate, a line takes
 * the analysis's rate, then the shop's from settings, so changing that re-prices the whole estimate.
 */
export const resolveLines = (
  baselineLines: Array<BaselineLine>,
  state: EstimateState,
  settings: EstimateSettings,
): Array<ResolvedLine> => {
  /** Each line's own patch, by source key: a hand-added line is its own. */
  const patchOf = new Map<string, LinePatch>([
    ...baselineLines.map((line): [string, LinePatch] => [
      line.sourceKey,
      state.patches[line.sourceKey] ?? {},
    ]),
    ...state.userLines.map((line): [string, LinePatch] => [`user:${line.id}`, line.patch]),
  ])
  const parentOf = effectiveParents(baselineLines, state.userLines)
  const parentOfKey = (sourceKey: string): string | null => parentOf.get(sourceKey) ?? null
  /** The rate typed on the nearest line at or above this one, if any. */
  const inheritedRate = (sourceKey: string): number | undefined => {
    for (let key: string | null = sourceKey; key !== null; key = parentOfKey(key)) {
      const rate = patchOf.get(key)?.ratePerHour
      if (typeof rate === 'number') {
        return rate
      }
    }
    return undefined
  }

  const fromBaseline = baselineLines.map((baselineLine) => {
    const patch = state.patches[baselineLine.sourceKey] ?? {}
    const line: BaselineLine = {
      ...baselineLine,
      ...patch,
      ratePerHour:
        inheritedRate(baselineLine.sourceKey) ?? baselineLine.ratePerHour ?? settings.ratePerHour,
      parentSourceKey: parentOfKey(baselineLine.sourceKey),
    }
    return {
      ...line,
      patch,
      overriddenFields: overriddenFieldsOf(patch),
      total: ownTotal(line, patch),
      isUserCreated: false,
    }
  })

  const fromUser = state.userLines.map((userLine) => {
    const sourceKey = `user:${userLine.id}`
    return resolveUserLine(
      userLine,
      inheritedRate(sourceKey) ?? settings.ratePerHour,
      parentOfKey(sourceKey),
    )
  })
  return rollUpAll(treeOrder([...fromBaseline, ...fromUser]))
}

/**
 * Whether a line of these counts: switched on, and under nothing switched off. Disabling a group
 * excludes everything under it, whatever the children's own boxes say.
 */
export const liveIn = (lines: ReadonlyArray<ResolvedLine>): ((line: ResolvedLine) => boolean) => {
  const bySourceKey = new Map(lines.map((line) => [line.sourceKey, line]))
  return (line) => {
    if (!line.enabled) {
      return false
    }
    let parentKey = line.parentSourceKey
    while (parentKey) {
      const parent = bySourceKey.get(parentKey)
      if (!parent?.enabled) {
        return false
      }
      parentKey = parent.parentSourceKey
    }
    return true
  }
}

/**
 * What the estimate costs.
 *
 * Machining is charged at the root of each subtree, not at its leaves. A group recomputes its
 * total from its summed seconds while every leaf rounds to cents on its own, so the two differ by
 * a cent or two; the quote bills the group, and summing leaves instead would strand that
 * difference in "other items" as a phantom line.
 */
export const billedLines = (lines: Array<ResolvedLine>): Array<ResolvedLine> => {
  const bySourceKey = new Map(lines.map((line) => [line.sourceKey, line]))
  const byParent = childrenOf(lines)
  const isLive = liveIn(lines)

  /*
    A group is billed as one line only while everything under it is charged the same way. Under
    a mixed group — a per-part base cost beside the quote-scoped stock, say — billing the group
    would charge its per-part children once, so its children are billed instead, each at its own
    scope. The same for a group of times beside a line at a price: billed whole, the time row would
    count the priced line as machining, so each child is billed and counted as what it is. A
    group whose price was typed is billed as typed, whatever is under it.
  */
  const mixed = new Map<string, boolean>()
  const isMixed = (line: ResolvedLine): boolean => {
    const cached = mixed.get(line.sourceKey)
    if (cached !== undefined) {
      return cached
    }
    const enabled = (byParent.get(line.sourceKey) ?? []).filter((child) => child.enabled)
    const result =
      enabled.length > 0 &&
      !ownsPrice(line) &&
      (enabled.some(isMixed) ||
        new Set(enabled.map((child) => child.totalScope)).size > 1 ||
        new Set(enabled.map((child) => child.valueMode === 'duration')).size > 1)
    mixed.set(line.sourceKey, result)
    return result
  }

  /** The outermost live line of each subtree that is charged one way — what actually gets billed. */
  const isBilled = (line: ResolvedLine): boolean => {
    if (!isLive(line) || isMixed(line)) {
      return false
    }
    let parentKey = line.parentSourceKey
    while (parentKey) {
      const parent = bySourceKey.get(parentKey)
      if (!parent) {
        return false
      }
      if (isLive(parent) && (byParent.get(parent.sourceKey)?.length ?? 0) > 0 && !isMixed(parent)) {
        return false
      }
      parentKey = parent.parentSourceKey
    }
    return true
  }

  /*
    Every line above a billed one is a mixed group, whose row multiplies what is under it by its
    quantity when it is priced. A quantity typed there has to reach the children billed in its
    place, or the row would show a charge the quote never makes.
  */
  const scaled = (line: ResolvedLine): ResolvedLine => {
    let factor = 1
    let parent = line.parentSourceKey ? bySourceKey.get(line.parentSourceKey) : undefined
    while (parent) {
      if (parent.valueMode === 'price') {
        factor *= parent.quantity
      }
      parent = parent.parentSourceKey ? bySourceKey.get(parent.parentSourceKey) : undefined
    }
    return factor === 1 ? line : { ...line, total: round(line.total * factor) }
  }

  return lines.filter(isBilled).map(scaled)
}

/** What a billed line counts as: in the estimate's summary, a price break and the quote's columns. */
export type CostCategory = 'material' | 'setup' | 'machining' | 'other'

/**
 * The category of each billed line, from the top-level group it sits under: anything under
 * Materials is material and anything under Setup Charges a setup charge, whether it is the group
 * billed whole or a line billed on its own beside lines of another scope. Elsewhere per-part time
 * is machining and the rest is other.
 *
 * By group rather than by the line's own type, because a line added by hand is `generic` wherever
 * it is added, and a setup under Machining is a `setup` that is machining time.
 */
export const costCategoryIn = (
  lines: ReadonlyArray<ResolvedLine>,
): ((line: ResolvedLine) => CostCategory) => {
  const bySourceKey = new Map(lines.map((line) => [line.sourceKey, line]))
  return (line) => {
    let root = line
    let parent = root.parentSourceKey ? bySourceKey.get(root.parentSourceKey) : undefined
    while (parent) {
      root = parent
      parent = root.parentSourceKey ? bySourceKey.get(root.parentSourceKey) : undefined
    }
    if (root.type === 'material') {
      return 'material'
    }
    if (root.type === 'setup') {
      return 'setup'
    }
    return line.totalScope === 'perPart' && line.valueMode === 'duration' ? 'machining' : 'other'
  }
}

export const calculateTotals = (lines: Array<ResolvedLine>, quantity: number): EstimateTotals => {
  const billed = billedLines(lines)
  const categoryOf = costCategoryIn(lines)
  const parts = Math.max(1, Math.floor(quantity))
  // One bucket each, so the four add up to everything billed. `run` counts a per-part line once
  // per part, as `extended` does, so its four add up to `extended`.
  const sum = (category: CostCategory, count = 1): number =>
    round(
      billed
        .filter((line) => categoryOf(line) === category)
        .reduce(
          (total, line) => total + line.total * (line.totalScope === 'perPart' ? count : 1),
          0,
        ),
    )

  const perPart = billed.filter((line) => line.totalScope === 'perPart')
  const quoteScoped = billed.filter((line) => line.totalScope === 'quote')
  const machining = sum('machining')
  const material = sum('material')
  const setup = sum('setup')
  const generic = sum('other')
  const perPartTotal = round(perPart.reduce((total, line) => total + line.total, 0))
  const quoteTotal = round(quoteScoped.reduce((total, line) => total + line.total, 0))

  return {
    machining,
    material,
    setup,
    generic,
    run: {
      machining: sum('machining', parts),
      material: sum('material', parts),
      setup: sum('setup', parts),
      generic: sum('other', parts),
    },
    perPart: perPartTotal,
    quantity: parts,
    // Per-part work is multiplied; setup, stock and other quote-scoped charges are paid once
    // however many parts are made, which is what makes a bigger run cheaper each.
    //
    // Summed from the scope rather than from the display buckets, so a line that is quote-scoped
    // but in none of `setup`/`material`/`generic` could never be quietly left out of the total.
    extended: round(perPartTotal * parts + quoteTotal),
  }
}

/**
 * One call from stored state to everything the table and the quote need.
 *
 * `settings` is what the part is priced with — its material, its machine and its quote's estimate
 * profile, already translated. Defaulted so tests and any caller with none in hand still get a
 * priced estimate rather than having to invent one.
 */
export const resolveEstimate = (
  baselineLines: Array<BaselineLine>,
  state: EstimateState,
  settings: EstimateSettings = DEFAULT_SETTINGS,
): ResolvedEstimate => {
  const lines = resolveLines(baselineLines, state, settings)
  return { settings, lines, totals: calculateTotals(lines, state.quantity) }
}
