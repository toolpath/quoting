/**
 * The countries a business can be in, as ISO 3166-1 alpha-2 codes with names.
 *
 * The list is the countries Stripe opens Express accounts in, because hosted mode opens one in the
 * country chosen here and Stripe does not move an account afterwards. A business elsewhere can
 * still use the app; it cannot yet take payment through it, which is Stripe's constraint and not
 * this app's. Self-hosted mode reads the country for nothing but the letterhead.
 */
export type Country = readonly [code: string, name: string]

export const COUNTRIES: ReadonlyArray<Country> = [
  ['US', 'United States'],
  ['CA', 'Canada'],
  ['GB', 'United Kingdom'],
  ['AU', 'Australia'],
  ['NZ', 'New Zealand'],
  ['IE', 'Ireland'],
  ['DE', 'Germany'],
  ['FR', 'France'],
  ['NL', 'Netherlands'],
  ['BE', 'Belgium'],
  ['LU', 'Luxembourg'],
  ['CH', 'Switzerland'],
  ['AT', 'Austria'],
  ['IT', 'Italy'],
  ['ES', 'Spain'],
  ['PT', 'Portugal'],
  ['DK', 'Denmark'],
  ['SE', 'Sweden'],
  ['NO', 'Norway'],
  ['FI', 'Finland'],
  ['PL', 'Poland'],
  ['CZ', 'Czechia'],
  ['SK', 'Slovakia'],
  ['HU', 'Hungary'],
  ['RO', 'Romania'],
  ['BG', 'Bulgaria'],
  ['HR', 'Croatia'],
  ['SI', 'Slovenia'],
  ['GR', 'Greece'],
  ['CY', 'Cyprus'],
  ['MT', 'Malta'],
  ['EE', 'Estonia'],
  ['LV', 'Latvia'],
  ['LT', 'Lithuania'],
  ['LI', 'Liechtenstein'],
  ['GI', 'Gibraltar'],
  ['JP', 'Japan'],
  ['SG', 'Singapore'],
  ['HK', 'Hong Kong'],
  ['MY', 'Malaysia'],
  ['TH', 'Thailand'],
  ['AE', 'United Arab Emirates'],
  ['MX', 'Mexico'],
  ['BR', 'Brazil'],
]

const BY_CODE = new Map(COUNTRIES.map((country) => [country[0], country[1]]))

/** The name for a code, or the code itself for one not in the table. */
export const countryName = (code: string): string => BY_CODE.get(code) ?? code
