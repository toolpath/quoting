import { describe, expect, it } from 'vitest'
import { secondsUntil } from './countdown'

describe('seconds until a moment', () => {
  const now = 1_700_000_000_000

  it('counts what is left', () => {
    expect(secondsUntil(now + 7000, now)).toBe(7)
  })

  it('rounds a part-second up, so a countdown never sits on zero while it waits', () => {
    expect(secondsUntil(now + 4200, now)).toBe(5)
    expect(secondsUntil(now + 1, now)).toBe(1)
  })

  it('settles at zero rather than going negative', () => {
    // Past is past: whoever was waiting has stopped needing a number by then.
    expect(secondsUntil(now - 9000, now)).toBe(0)
  })

  it('counts nothing when there is nothing to wait for', () => {
    expect(secondsUntil(null, now)).toBe(0)
  })
})
