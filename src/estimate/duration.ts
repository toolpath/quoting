/**
 * Reading and writing durations the way a machinist types them.
 *
 * Ported from the Toolpath frontend's estimate tab (`duration-input.ts`) so a cell here accepts
 * exactly what a cell there does: `17m`, `2m 24s`, `1h 30m`, `90` (bare seconds), and clock forms
 * like `4:30` and `1:04:30`. Anything else is rejected rather than silently read as zero — a typo
 * in a machining time is a wrong quote, so it has to fail visibly.
 */
const UNIT_SECONDS = { d: 86400, h: 3600, m: 60, s: 1 } as const

type DurationUnit = keyof typeof UNIT_SECONDS

const isDurationUnit = (unit: string): unit is DurationUnit => Object.hasOwn(UNIT_SECONDS, unit)

const TOKEN = '(\\d+(?:\\.\\d+)?)\\s*([dhms])?'

/**
 * Seconds as text: `2m 24s`, `1h 30m`, `31m`.
 *
 * `minUnit: 'm'` rounds to whole minutes for the rolled-up rows the design shows as `31m`, but
 * keeps the seconds of anything under a minute, at least `1s`: a part cut in 40 seconds reads
 * `40s`, and one that took a moment is never `0s`.
 */
export const formatDuration = (
  seconds: number | null | undefined,
  options: { maxUnit?: 'd' | 'h'; minUnit?: 'm' | 's' } = {},
): string => {
  if (seconds === null || seconds === undefined) {
    return ''
  }

  if (options.minUnit === 'm' && seconds > 0 && seconds < UNIT_SECONDS.m) {
    return formatDuration(Math.max(1, seconds))
  }

  const totalSeconds =
    options.minUnit === 'm'
      ? Math.round(seconds / UNIT_SECONDS.m) * UNIT_SECONDS.m
      : Math.round(seconds)

  const days = options.maxUnit === 'h' ? 0 : Math.floor(totalSeconds / UNIT_SECONDS.d)
  const hours = Math.floor(
    (options.maxUnit === 'h' ? totalSeconds : totalSeconds % UNIT_SECONDS.d) / UNIT_SECONDS.h,
  )
  const minutes = Math.floor((totalSeconds % UNIT_SECONDS.h) / UNIT_SECONDS.m)
  const remainingSeconds = totalSeconds % UNIT_SECONDS.m

  const parts: Array<string> = []
  if (days > 0) {
    parts.push(`${days}d`)
  }
  if (hours > 0) {
    parts.push(`${hours}h`)
  }
  if (minutes > 0) {
    parts.push(`${minutes}m`)
  }
  // Always say something, so an empty cell is never mistaken for an unedited one.
  if (remainingSeconds > 0 || parts.length === 0) {
    parts.push(`${remainingSeconds}s`)
  }
  return parts.join(' ')
}

/** `4:30` is four minutes thirty; `1:04:30` is an hour four and a half. */
const parseClock = (input: string): number | null => {
  const parts = input.split(':')
  if (parts.length !== 2 && parts.length !== 3) {
    return null
  }
  const values = parts.map(Number)
  if (values.some((value) => !Number.isFinite(value) || value < 0)) {
    return null
  }
  const [first = 0, second = 0, third = 0] = values
  if (parts.length === 2) {
    return second >= 60 ? null : Math.round(first * UNIT_SECONDS.m + second)
  }
  return second >= 60 || third >= 60
    ? null
    : Math.round(first * UNIT_SECONDS.h + second * UNIT_SECONDS.m + third)
}

/**
 * Text back to seconds, or null when it is not a duration.
 *
 * A unit may appear only once — `1m 2m` is a mistake, not three minutes — and every character has
 * to be accounted for, so `17m banana` is rejected rather than read as seventeen minutes.
 */
export const parseDuration = (input: string): number | null => {
  const normalized = input.trim()
  if (!normalized) {
    return null
  }
  if (normalized.includes(':')) {
    return parseClock(normalized)
  }

  const seenUnits = new Set<DurationUnit>()
  let parsedLength = 0
  let totalSeconds = 0
  const pattern = new RegExp(TOKEN, 'gi')

  for (let match = pattern.exec(normalized); match; match = pattern.exec(normalized)) {
    const [token, valueText, rawUnit] = match
    const unit = rawUnit?.toLowerCase() ?? 's'
    const value = Number(valueText)
    if (!isDurationUnit(unit) || !Number.isFinite(value) || seenUnits.has(unit)) {
      return null
    }
    seenUnits.add(unit)
    totalSeconds += value * UNIT_SECONDS[unit]
    parsedLength += token.length
  }

  const unmatched = normalized.replace(new RegExp(TOKEN, 'gi'), '').trim()
  return unmatched || parsedLength === 0 ? null : Math.round(totalSeconds)
}
