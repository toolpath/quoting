import { matchPath } from 'react-router'
import type { TourId } from '../common/tours'
import { settingsPageFor, type SettingsPageName } from '../profiles/settings-pages'
import type { DocsPlace } from './docs-links'

/** The documentation page of each Settings page: Rules is `dfm-flags` in the address. */
const SETTINGS_DOCS: Record<SettingsPageName, DocsPlace> = {
  customers: 'settings/customers',
  account: 'settings/account',
  estimates: 'settings/estimates',
  'email-templates': 'settings/email-templates',
  materials: 'settings/materials',
  processes: 'settings/processes',
  machines: 'settings/machines',
  'tool-libraries': 'settings/tool-libraries',
  stock: 'settings/stock',
  'dfm-flags': 'settings/rules',
}

/**
 * The page a tour belongs to, where it names one: Plan Part and Review Plan share an address, so
 * the tour on offer says which of the two is shown. Settings has a page for each of its addresses,
 * which the address says.
 */
const TOUR_DOCS: Record<TourId, DocsPlace | null> = {
  dashboard: 'quotes',
  'quote-summary': 'quote',
  'quote-document': 'quote-document',
  'plan-part': 'plan-part',
  'review-plan': 'review-plan',
  estimate: 'estimate',
  'assembly-estimate': 'estimate#assembly',
  settings: null,
}

/** The documentation page for an address, where the page offers no tour to say. */
const placeOfRoute = (pathname: string): DocsPlace => {
  if (matchPath('/', pathname)) {
    return 'quotes'
  }
  const settings = matchPath('/settings/:kind?', pathname)
  if (settings) {
    return SETTINGS_DOCS[settingsPageFor(settings.params.kind)]
  }
  if (matchPath('/quotes/:id/quote', pathname)) {
    return 'quote-document'
  }
  if (
    matchPath('/quotes/:id/invoice', pathname) ||
    matchPath('/quotes/:id/purchase-order', pathname)
  ) {
    return 'customer-page'
  }
  if (
    matchPath('/quotes/:id/assemblies/:assemblyId/:tab?', pathname) ||
    matchPath('/quotes/:id/parts/:partId/:tab?', pathname)
  ) {
    return matchPath('/quotes/:id/:kind/:target/plan', pathname) ? 'plan-part' : 'estimate'
  }
  if (matchPath('/quotes/:id', pathname)) {
    return 'quote'
  }
  if (matchPath('/import/:id', pathname)) {
    return 'quotes#import'
  }
  return 'first-quote'
}

/**
 * Where the Help menu's "Help for this page" goes: the page the tour on offer belongs to, else the
 * page the address is.
 */
export const helpPlaceOf = (pathname: string, tour: TourId | null): DocsPlace =>
  (tour === null ? null : TOUR_DOCS[tour]) ?? placeOfRoute(pathname)
