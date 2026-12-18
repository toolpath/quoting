import { describe, expect, it } from 'vitest'
import { fromMinorUnits, isAlreadyRefunded, sessionExpiresAt, toMinorUnits } from './stripe'

describe('toMinorUnits', () => {
  it('counts dollars in cents', () => {
    expect(toMinorUnits(1234.56, 'USD')).toBe(123456)
    expect(toMinorUnits(0.5, 'eur')).toBe(50)
  })

  it('rounds away the float noise a sum of rounded prices leaves', () => {
    // 0.1 + 0.2 style residue must not reach Stripe, which refuses a non-integer amount.
    expect(toMinorUnits(1233.9999999, 'USD')).toBe(123400)
    expect(toMinorUnits(19.005, 'USD')).toBe(1901)
  })

  it('counts yen whole, because Stripe does', () => {
    expect(toMinorUnits(1000, 'JPY')).toBe(1000)
    expect(toMinorUnits(999.6, 'KRW')).toBe(1000)
  })

  it('counts dinars in thousandths, to the nearest ten', () => {
    expect(toMinorUnits(12.34, 'KWD')).toBe(12340)
  })
})

describe('fromMinorUnits', () => {
  it('reverses the conversion for each kind of currency', () => {
    expect(fromMinorUnits(123456, 'USD')).toBe(1234.56)
    expect(fromMinorUnits(1000, 'JPY')).toBe(1000)
    expect(fromMinorUnits(12340, 'KWD')).toBe(12.34)
  })
})

describe('isAlreadyRefunded', () => {
  it('knows the error Stripe answers a second refund of one charge with', () => {
    expect(isAlreadyRefunded({ code: 'charge_already_refunded' })).toBe(true)
  })

  it('leaves every other failure a failure', () => {
    expect(isAlreadyRefunded({ code: 'card_declined' })).toBe(false)
    expect(isAlreadyRefunded(new Error('network'))).toBe(false)
    expect(isAlreadyRefunded(null)).toBe(false)
  })
})

describe('sessionExpiresAt', () => {
  const now = new Date('2026-10-06T12:00:00Z')
  const seconds = now.getTime() / 1000

  it('gives a form an hour when the quote has no expiry, or one further off', () => {
    expect(sessionExpiresAt(null, now)).toBe(seconds + 3600)
    expect(sessionExpiresAt(new Date('2026-10-20T12:00:00Z'), now)).toBe(seconds + 3600)
  })

  it('closes the form when the quote closes, if that is sooner', () => {
    expect(sessionExpiresAt(new Date('2026-10-06T12:45:00Z'), now)).toBe(seconds + 45 * 60)
  })

  it('never goes under the half hour Stripe requires', () => {
    expect(sessionExpiresAt(new Date('2026-10-06T12:05:00Z'), now)).toBe(seconds + 30 * 60)
  })
})
