import { describe, expect, it } from 'vitest'
import { helpPlaceOf } from './help-page'

describe('the page "Help for this page" opens', () => {
  it.each([
    ['/', 'quotes'],
    ['/settings', 'settings/customers'],
    ['/settings/account', 'settings/account'],
    ['/settings/email-templates', 'settings/email-templates'],
    ['/settings/tool-libraries', 'settings/tool-libraries'],
    ['/settings/dfm-flags', 'settings/rules'],
    ['/settings/nothing-like-it', 'settings/customers'],
    ['/quotes/q1', 'quote'],
    ['/quotes/q1/quote', 'quote-document'],
    ['/quotes/q1/invoice', 'customer-page'],
    ['/quotes/q1/purchase-order', 'customer-page'],
    ['/quotes/q1/assemblies/a1/plan', 'plan-part'],
    ['/quotes/q1/assemblies/a1', 'estimate'],
    ['/quotes/q1/assemblies/a1/estimate', 'estimate'],
    ['/quotes/q1/assemblies/a1/program', 'estimate'],
    ['/quotes/q1/parts/p1/plan', 'plan-part'],
    ['/quotes/q1/parts/p1/estimate', 'estimate'],
    ['/import/i1', 'quotes#import'],
    ['/nowhere', 'first-quote'],
  ] as const)('is, from the address %s, %s', (pathname, place) => {
    expect(helpPlaceOf(pathname, null)).toBe(place)
  })

  it.each([
    ['dashboard', '/', 'quotes'],
    ['quote-summary', '/quotes/q1', 'quote'],
    ['quote-document', '/quotes/q1/quote', 'quote-document'],
    ['estimate', '/quotes/q1/assemblies/a1/estimate', 'estimate'],
    ['assembly-estimate', '/quotes/q1/assemblies/a1', 'estimate#assembly'],
  ] as const)('is, for the tour %s, %s', (tour, pathname, place) => {
    expect(helpPlaceOf(pathname, tour)).toBe(place)
  })

  it('is told apart, on the one address Plan Part and Review Plan share, by the tour offered', () => {
    const pathname = '/quotes/q1/assemblies/a1/plan'
    expect(helpPlaceOf(pathname, 'plan-part')).toBe('plan-part')
    expect(helpPlaceOf(pathname, 'review-plan')).toBe('review-plan')
  })

  it('is, for Settings, the page the address names, not one page for the whole tour', () => {
    expect(helpPlaceOf('/settings/stock', 'settings')).toBe('settings/stock')
  })
})
