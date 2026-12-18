import { describe, expect, it } from 'vitest'
import { parseAmount, parseName, uniqueName } from './profile-cells'

describe('parseAmount', () => {
  it('reads a figure, with a currency sign or thousands commas left on', () => {
    expect(parseAmount('150', { min: 0 })).toBe(150)
    expect(parseAmount(' $1,250.5 ', { min: 0, places: 2 })).toBe(1250.5)
    expect(parseAmount('12.345', { min: 0, places: 2 })).toBe(12.35)
  })

  it('reads blank as the smallest the field takes', () => {
    expect(parseAmount('', { min: 0 })).toBe(0)
    expect(parseAmount('  ', { min: 1, integer: true })).toBe(1)
  })

  it('says why a figure cannot be taken', () => {
    expect(parseAmount('abc', { min: 0 })).toBe('Enter a number.')
    expect(parseAmount('-5', { min: 0 })).toBe('Enter 0 or more.')
    expect(parseAmount('0', { min: 1, integer: true })).toBe('Enter 1 or more.')
    expect(parseAmount('8000.5', { min: 1, integer: true })).toBe('Enter a whole number.')
  })
})

describe('parseName', () => {
  it('trims a name, and refuses none', () => {
    expect(parseName('  Rush  ')).toBe('Rush')
    expect(parseName('   ')).toEqual({ error: 'Give it a name.' })
  })
})

describe('uniqueName', () => {
  it('keeps a name nobody has, and numbers one that is taken', () => {
    expect(uniqueName('Rush', ['Standard'])).toBe('Rush')
    expect(uniqueName('New machine profile', ['new machine profile'])).toBe('New machine profile 2')
    expect(uniqueName('Rush copy', ['Rush copy', 'Rush copy 2'])).toBe('Rush copy 3')
  })
})
