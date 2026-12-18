import { describe, expect, it } from 'vitest'
import { formatDuration, parseDuration } from './duration'

describe('formatDuration', () => {
  it.each([
    [0, '0s'],
    [24, '24s'],
    [144, '2m 24s'],
    [671, '11m 11s'],
    [1020, '17m'],
    [3600, '1h'],
    [5430, '1h 30m 30s'],
    [90000, '1d 1h'],
  ])('renders %i seconds as %s', (seconds, expected) => {
    expect(formatDuration(seconds)).toBe(expected)
  })

  it('rounds to whole minutes for a rolled-up row', () => {
    expect(formatDuration(1860, { minUnit: 'm' })).toBe('31m')
  })

  it('keeps the seconds of anything under a minute, and never says a moment took no time', () => {
    expect(formatDuration(20, { minUnit: 'm' })).toBe('20s')
    expect(formatDuration(0.2, { minUnit: 'm' })).toBe('1s')
    expect(formatDuration(0, { minUnit: 'm' })).toBe('0s')
  })

  it('rolls days into hours when asked', () => {
    expect(formatDuration(90000, { maxUnit: 'h' })).toBe('25h')
  })

  it('has nothing to show for a line with no duration', () => {
    expect(formatDuration(null)).toBe('')
  })
})

describe('parseDuration', () => {
  it.each([
    ['17m', 1020],
    ['2m 24s', 144],
    ['1h30m', 5400],
    ['1h 30m 30s', 5430],
    ['90', 90],
    ['1.5m', 90],
    ['  45s  ', 45],
    ['4:30', 270],
    ['1:04:30', 3870],
  ])('reads %s as %i seconds', (input, expected) => {
    expect(parseDuration(input)).toBe(expected)
  })

  it.each([
    ['', 'empty'],
    ['banana', 'not a duration'],
    ['17m banana', 'trailing text'],
    ['1m 2m', 'the same unit twice'],
    ['4:70', 'sixty-plus minutes in a clock time'],
    ['1:2:3:4', 'too many clock parts'],
    ['-5m', 'negative'],
  ])('refuses %s (%s)', (input) => {
    expect(parseDuration(input)).toBeNull()
  })

  it('round-trips what it formats', () => {
    for (const seconds of [0, 45, 144, 1020, 5430, 90000]) {
      expect(parseDuration(formatDuration(seconds))).toBe(seconds)
    }
  })
})
