const LONG = { month: 'long', day: 'numeric', year: 'numeric' } as const

/** `September 1, 2026` — a moment in time, shown in the reader's own timezone. */
export const formatDate = (value: string): string =>
  new Date(value).toLocaleDateString('en-US', LONG)

/**
 * The same long form for a due date, read in UTC.
 *
 * A due date is a day on a calendar, not an instant: it arrives from a `<input type="date">` as
 * `2026-09-04`, which `Date` reads as UTC midnight. Formatted in local time that renders as the
 * 3rd for anyone west of Greenwich — the app would show a date nobody typed.
 */
export const formatDueDate = (value: string): string =>
  new Date(value).toLocaleDateString('en-US', { ...LONG, timeZone: 'UTC' })

/**
 * A due date as `<input type="date">` wants it: `2026-09-04`.
 *
 * Sliced off the ISO string rather than built from `getFullYear` and friends, which read in local
 * time and would hand back the day before for anyone west of Greenwich — the same trap
 * {@link formatDueDate} exists to avoid, at the other end of the round trip.
 */
export const toDateInputValue = (value: string | null): string =>
  value ? new Date(value).toISOString().slice(0, 10) : ''

/**
 * A due date said the way a person would: `Due in 3 days`, `Due today`, `2 days overdue`.
 *
 * Both sides are reduced to a calendar day before subtracting, so the answer changes when the
 * date does rather than 24 hours after whatever time the quote happened to be opened. The due
 * date is read in UTC because that is the frame it was stored in, and today is read locally
 * because that is the frame the person reading it is in.
 */
export const formatDue = (value: string | null, now: Date = new Date()): string | null => {
  if (value === null) {
    return null
  }
  const due = new Date(value)
  const dueDay = Date.UTC(due.getUTCFullYear(), due.getUTCMonth(), due.getUTCDate())
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())
  const days = Math.round((dueDay - today) / (24 * 60 * 60 * 1000))
  if (days === 0) {
    return 'Due today'
  }
  if (days < 0) {
    const overdue = Math.abs(days)
    return `${overdue} ${overdue === 1 ? 'day' : 'days'} overdue`
  }
  return `Due in ${days} ${days === 1 ? 'day' : 'days'}`
}
