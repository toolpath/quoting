/**
 * The currencies a shop can quote in: ISO code, symbol, name, and whether the symbol leads.
 *
 * Ported from the Toolpath frontend's own table so the two apps agree about what a currency is
 * called and how it is written. The top fifty by use — a list rather than every ISO 4217 code,
 * because a picker of 180 entries is a worse answer to "which one is mine" than a picker of 50.
 *
 * `prefixed` is the part `Intl.NumberFormat` gets wrong for this purpose. Asked to format EUR it
 * follows the *locale*, so an en-US page writes `€1,234.56` while a shop in Berlin expects
 * `1.234,56 €` — and picking a locale per currency guesses at something nobody stated. The symbol
 * and its side are facts about the currency, so they are stated here and the number is formatted
 * separately.
 */
export type Currency = readonly [iso: string, symbol: string, name: string, prefixed: boolean]

export const CURRENCIES: ReadonlyArray<Currency> = [
  ['USD', '$', 'United States Dollar', true],
  ['EUR', '€', 'Euro', true],
  ['JPY', '¥', 'Japanese Yen', true],
  ['GBP', '£', 'Pound sterling', true],
  ['AUD', '$', 'Australian Dollar', true],
  ['CAD', '$', 'Canadian Dollar', true],
  ['CHF', 'CHF', 'Swiss Franc', false],
  ['CNY', '¥', 'Chinese Yuan', true],
  ['HKD', '$', 'Hong Kong Dollar', true],
  ['NZD', '$', 'New Zealand Dollar', true],
  ['SEK', 'kr', 'Swedish Krona', false],
  ['KRW', '₩', 'South Korean won', true],
  ['SGD', '$', 'Singapore Dollar', true],
  ['NOK', 'kr', 'Norwegian Krone', false],
  ['MXN', '$', 'Mexican Peso', true],
  ['INR', '₹', 'Indian Rupee', true],
  ['RUB', '₽', 'Russian Ruble', true],
  ['ZAR', 'R', 'South African Rand', true],
  ['TRY', '₺', 'Turkish lira', true],
  ['BRL', 'R$', 'Brazilian Real', true],
  ['TWD', '$', 'New Taiwan dollar', true],
  ['DKK', 'kr', 'Danish Krone', false],
  ['PLN', 'zł', 'Polish złoty', false],
  ['THB', '฿', 'Thai Baht', true],
  ['IDR', 'Rp', 'Indonesian Rupiah', true],
  ['HUF', 'Ft', 'Hungarian Forint', false],
  ['CZK', 'Kč', 'Czech Koruna', false],
  ['ILS', '₪', 'Israeli New Shekel', true],
  ['CLP', '$', 'Chilean Peso', true],
  ['PHP', '₱', 'Philippine peso', true],
  ['AED', 'د.إ', 'United Arab Emirates Dirham', true],
  ['COP', '$', 'Colombian Peso', true],
  ['SAR', 'ر.س', 'Saudi Riyal', true],
  ['MYR', 'RM', 'Malaysian Ringgit', true],
  ['RON', 'lei', 'Romanian Leu', false],
  ['VND', '₫', 'Vietnamese dong', true],
  ['EGP', '£', 'Egyptian Pound', true],
  ['ARS', '$', 'Argentine Peso', true],
  ['NGN', '₦', 'Nigerian Naira', true],
  ['BDT', '৳', 'Bangladeshi Taka', true],
  ['PKR', '₨', 'Pakistani Rupee', true],
  ['UAH', '₴', 'Ukrainian hryvnia', true],
  ['MAD', 'DH', 'Moroccan Dirham', false],
  ['KZT', '₸', 'Kazakhstani Tenge', true],
  ['LKR', '₨', 'Sri Lankan Rupee', true],
  ['QAR', 'ر.ق', 'Qatari Riyal', true],
  ['KWD', 'د.ك', 'Kuwaiti Dinar', true],
  ['KES', 'Sh', 'Kenyan Shilling', true],
  ['DZD', 'دج', 'Algerian Dinar', true],
]

const BY_ISO = new Map(CURRENCIES.map((currency) => [currency[0], currency]))

/** The fallback, and what a new account's currency starts as. */
export const DEFAULT_CURRENCY = 'USD'

/** A currency by code, falling back to the code itself for one not in the table. */
export const currencyFor = (iso: string): Currency =>
  BY_ISO.get(iso) ?? ([iso, iso, iso, true] as const)

/** `USD — United States Dollar`, which is what the picker lists and searches. */
export const currencyLabel = ([iso, , name]: Currency): string => `${iso} — ${name}`

/**
 * An amount, written the way its currency is written.
 *
 * The number is formatted on its own — grouped, two decimal places — and the symbol placed on the
 * side the currency puts it. A trailing symbol is spaced off the number, which is how every
 * currency that trails writes it; a leading one is not, which is how every currency that leads
 * writes it.
 *
 * One function for the whole app: the estimate table, the quote, the CSV exports and the profile
 * list all showed money through their own copy of this, which is four places for the same rule to
 * drift apart in.
 */
export const money = (value: number, iso: string = DEFAULT_CURRENCY): string => {
  const [, symbol, , prefixed] = currencyFor(iso)
  const amount = new Intl.NumberFormat('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value)
  return prefixed ? `${symbol}${amount}` : `${amount} ${symbol}`
}
