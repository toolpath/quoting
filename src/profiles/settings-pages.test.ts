import { describe, expect, it } from 'vitest'
import {
  DEFAULT_SETTINGS_PAGE,
  pageForKey,
  SETTINGS_PAGES,
  SETTINGS_SECTIONS,
  settingsPageFor,
} from './settings-pages'

describe('settingsPageFor', () => {
  it('opens on Customers, the first page of Business', () => {
    expect(DEFAULT_SETTINGS_PAGE).toBe(SETTINGS_SECTIONS[0].pages[0].value)
    expect(settingsPageFor(undefined)).toBe('customers')
  })

  it('finds a page in any group by its address, nested beneath another or not', () => {
    expect(settingsPageFor('account')).toBe('account')
    expect(settingsPageFor('email-templates')).toBe('email-templates')
    expect(settingsPageFor('processes')).toBe('processes')
    expect(settingsPageFor('machines')).toBe('machines')
    expect(settingsPageFor('dfm-flags')).toBe('dfm-flags')
  })

  it('opens the default for an address that is no page', () => {
    expect(settingsPageFor('profiles')).toBe('customers')
  })

  it('names every page once, in three groups', () => {
    expect(new Set(SETTINGS_PAGES).size).toBe(SETTINGS_PAGES.length)
    expect(SETTINGS_SECTIONS.map((section) => section.label)).toEqual([
      'Business',
      'Shop Toolbox',
      'Process',
    ])
  })

  it('lists Processes first in Process, with what a process is made of beneath it', () => {
    expect(SETTINGS_PAGES).toEqual([
      'customers',
      'account',
      'estimates',
      'email-templates',
      'materials',
      'processes',
      'machines',
      'tool-libraries',
      'stock',
      'dfm-flags',
    ])
  })
})

describe('pageForKey', () => {
  it('walks down and up across the groups', () => {
    expect(pageForKey('ArrowDown', 'customers')).toBe('account')
    expect(pageForKey('ArrowDown', 'email-templates')).toBe('materials')
    expect(pageForKey('ArrowUp', 'materials')).toBe('email-templates')
  })

  it('walks into the pages beneath a page and out of them', () => {
    expect(pageForKey('ArrowDown', 'materials')).toBe('processes')
    expect(pageForKey('ArrowDown', 'processes')).toBe('machines')
    expect(pageForKey('ArrowUp', 'machines')).toBe('processes')
    expect(pageForKey('ArrowUp', 'processes')).toBe('materials')
  })

  it('wraps at either end, and Home and End jump to them', () => {
    expect(pageForKey('ArrowDown', 'dfm-flags')).toBe('customers')
    expect(pageForKey('ArrowUp', 'customers')).toBe('dfm-flags')
    expect(pageForKey('Home', 'stock')).toBe('customers')
    expect(pageForKey('End', 'account')).toBe('dfm-flags')
  })

  it('leaves other keys alone', () => {
    expect(pageForKey('ArrowRight', 'customers')).toBeNull()
    expect(pageForKey('Enter', 'customers')).toBeNull()
  })
})
