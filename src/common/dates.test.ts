import { describe, expect, it } from 'vitest'
import { formatDue, formatDueDate } from './dates'

/** A due date arrives from a `<input type="date">` as UTC midnight. */
const DUE = '2026-09-04T00:00:00.000Z'

describe('formatDueDate', () => {
  it('shows the day that was typed, not the one local time shifts it to', () => {
    // Read in a western timezone, UTC midnight on the 4th is the evening of the 3rd. Formatting
    // it locally would show a date nobody entered.
    expect(formatDueDate(DUE)).toBe('September 4, 2026')
  })
})

describe('formatDue', () => {
  it('counts whole days ahead', () => {
    expect(formatDue(DUE, new Date(2026, 8, 1, 9, 0))).toBe('Due in 3 days')
  })

  it('says today on the day itself, at any hour', () => {
    expect(formatDue(DUE, new Date(2026, 8, 4, 23, 30))).toBe('Due today')
  })

  it('counts days past, singular when it is one', () => {
    expect(formatDue(DUE, new Date(2026, 8, 5, 1, 0))).toBe('1 day overdue')
    expect(formatDue(DUE, new Date(2026, 8, 6, 1, 0))).toBe('2 days overdue')
  })

  it('is singular a day out too', () => {
    expect(formatDue(DUE, new Date(2026, 8, 3, 22, 0))).toBe('Due in 1 day')
  })

  it('has nothing to say about a quote with no due date', () => {
    expect(formatDue(null)).toBeNull()
  })
})
