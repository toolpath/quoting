import { describe, expect, it } from 'vitest'
import { contactName, displayName, hasName } from './customer-name'

const names = (firstName: string | null, lastName: string | null, companyName: string | null) => ({
  firstName,
  lastName,
  companyName,
})

describe('displayName', () => {
  it('prefers the company, which is what a shop scans a list for', () => {
    expect(displayName(names('Jerri', 'Blank', 'Whatever Labs'))).toBe('Whatever Labs')
  })

  it('falls back to the person when there is no company', () => {
    expect(displayName(names('Jerri', 'Blank', null))).toBe('Jerri Blank')
    expect(displayName(names('Jerri', null, null))).toBe('Jerri')
    expect(displayName(names(null, 'Blank', null))).toBe('Blank')
  })

  it('treats whitespace as absent, so a stray space is not a company', () => {
    expect(displayName(names('Jerri', 'Blank', '   '))).toBe('Jerri Blank')
  })

  it('has nothing to show for a customer with no name at all', () => {
    expect(displayName(names(null, null, null))).toBe('')
  })
})

describe('contactName', () => {
  it('names the person even when a company is what is displayed', () => {
    expect(contactName(names('Jerri', 'Blank', 'Whatever Labs'))).toBe('Jerri Blank')
  })

  it('is null when only a company is known', () => {
    expect(contactName(names(null, null, 'Whatever Labs'))).toBeNull()
  })
})

describe('hasName', () => {
  it('accepts a company alone or a person alone', () => {
    expect(hasName(names(null, null, 'Whatever Labs'))).toBe(true)
    expect(hasName(names('Jerri', null, null))).toBe(true)
  })

  it('rejects a customer nobody could tell apart', () => {
    expect(hasName(names(null, null, null))).toBe(false)
    expect(hasName(names('  ', '', '   '))).toBe(false)
  })
})
