/** Whether a free string is one of a closed list's values, and so of its type. */
export const isOneOf = <T extends string>(values: ReadonlyArray<T>, value: string): value is T =>
  values.some((member) => member === value)

export const TEMPLATE_COST_CATEGORIES = ['machining', 'setup', 'material', 'other'] as const
export type TemplateCostCategory = (typeof TEMPLATE_COST_CATEGORIES)[number]

/**
 * Inline data tokens; expandable anywhere in template text. These are the primitives the quote
 * exposes — users compose documents by placing them in free text.
 */
export const TEMPLATE_TOKENS = [
  'quoteReference',
  'revision',
  'createdDate',
  'expirationDate',
  'senderName',
  'senderAddress',
  'senderEmail',
  'customerName',
  'customerContact',
  'customerEmail',
  'customerPhone',
  'customerAddress',
  'grandTotal',
  'note',
  'paymentLink',
] as const

export type TemplateToken = (typeof TEMPLATE_TOKENS)[number]
export type TemplateBodyToken = TemplateToken | 'logo'

export const isTemplateToken = (value: string): value is TemplateToken =>
  isOneOf(TEMPLATE_TOKENS, value)

export const TEMPLATE_TOKEN_LABELS: Record<TemplateToken, string> = {
  quoteReference: 'Quote reference',
  revision: 'Revision',
  createdDate: 'Prepared date',
  expirationDate: 'Valid through',
  senderName: 'Shop name',
  senderAddress: 'Shop address',
  senderEmail: 'Shop email',
  customerName: 'Customer name',
  customerContact: 'Customer contact',
  customerEmail: 'Customer email',
  customerPhone: 'Customer phone',
  customerAddress: 'Customer address',
  grandTotal: 'Total',
  note: 'Customer note',
  paymentLink: 'Payment link',
}

/** Structured quote sections. Each block must sit alone on its line. */
export const TEMPLATE_BLOCKS = [
  'quotePricing',
  'items',
  'priceBreaks',
  'charges',
  'costBreakdown',
  'pricingSummary',
] as const

export type TemplateBlock = (typeof TEMPLATE_BLOCKS)[number]

export const isTemplateBlock = (value: string): value is TemplateBlock =>
  isOneOf(TEMPLATE_BLOCKS, value)
/** Still read, so a saved template keeps parsing, but drawn as nothing (E-3) and no longer offered. */
export const RETIRED_TEMPLATE_BLOCKS = ['priceBreaks', 'costBreakdown', 'pricingSummary'] as const
export type OfferedTemplateBlock = Exclude<TemplateBlock, (typeof RETIRED_TEMPLATE_BLOCKS)[number]>
/** Blocks whose columns are labelled here; `{{items}}` draws with the quantity-option columns. */
export type TemplateTableBlock = Exclude<TemplateBlock, 'quotePricing' | 'pricingSummary' | 'items'>

export const TEMPLATE_BLOCK_LABELS: Record<TemplateBlock, string> = {
  quotePricing: 'Complete quote pricing (recommended)',
  items: 'Items table',
  priceBreaks: 'Quantity options',
  charges: 'Additional order charges',
  costBreakdown: 'Price details',
  pricingSummary: 'Price summary and total',
}

/** Columns each table block shows, in the fixed order the renderers use. */
export const BLOCK_FIELDS: Record<
  Exclude<TemplateTableBlock, 'priceBreaks'>,
  ReadonlyArray<string>
> = {
  charges: ['name', 'quantity', 'priceEach', 'total'],
  costBreakdown: ['name', 'category', 'billableTime', 'scope', 'amount'],
}

export const BLOCK_DEFAULT_FIELD_LABELS: Record<TemplateTableBlock, Record<string, string>> = {
  priceBreaks: {
    name: 'Item',
    quantity: 'Qty',
    total: 'Item total',
    // Beneath an assembly, each part's: "Pieces: 10 assy × 2 = 20".
    pieces: 'Pieces',
  },
  charges: { name: 'Item', quantity: 'Qty', priceEach: 'Each', total: 'Total' },
  costBreakdown: {
    name: 'Cost item',
    category: 'Category',
    billableTime: 'Billable time',
    scope: 'Basis',
    amount: 'Amount',
    other: 'Other costs',
  },
}

/**
 * Text colors a template may name, as `[text]{red}`, or give as six hex digits, as
 * `[text]{#ff0000}`. Nothing else is read as a color, so no style text an author types reaches an
 * email; each named value reads on white in email and PDF.
 */
export const TEMPLATE_COLORS = ['gray', 'red', 'orange', 'green', 'blue', 'purple'] as const
export type TemplateColor = (typeof TEMPLATE_COLORS)[number]

export const TEMPLATE_COLOR_VALUES: Record<TemplateColor, string> = {
  gray: '#6b7280',
  red: '#dc2626',
  orange: '#c2410c',
  green: '#15803d',
  blue: '#1d4ed8',
  purple: '#7e22ce',
}

/** A custom text color: `#` and six lowercase hex digits. */
export type TemplateHexColor = `#${string}`
export type TemplateTextColor = TemplateColor | TemplateHexColor

const HEX_COLOR = /^#[0-9a-f]{6}$/i

const isHexColor = (value: string): value is TemplateHexColor => HEX_COLOR.test(value)

/** A palette name or six-digit hex color as a template color (hex lowercased); null otherwise. */
export const readTemplateColor = (value: string): TemplateTextColor | null => {
  if (isOneOf(TEMPLATE_COLORS, value)) {
    return value
  }
  const lowered = value.toLowerCase()
  return isHexColor(lowered) ? lowered : null
}

/** The CSS color a template color draws with, in email and PDF alike. */
export const templateColorValue = (color: TemplateTextColor): string =>
  isOneOf(TEMPLATE_COLORS, color) ? TEMPLATE_COLOR_VALUES[color] : color

export const TEMPLATE_COLOR_LABELS: Record<TemplateColor, string> = {
  gray: 'Gray',
  red: 'Red',
  orange: 'Orange',
  green: 'Green',
  blue: 'Blue',
  purple: 'Purple',
}

export interface QuoteTemplateConfig {
  /**
   * The document body: free text with inline tokens, standalone block tokens, and the formatting
   * marks read by `marks.ts`.
   */
  body: string
  subject: string
  footer: string
  /** Kept as stored and validated, but no document reads it since E-3. */
  costCategories: Array<TemplateCostCategory>
}

const DEFAULT_TEMPLATE_BODY = [
  '{{logo}}',
  '',
  'Thank you for the opportunity to quote your project.',
  '',
  'Quote {{quoteReference}}',
  'Valid through {{expirationDate}}',
  '{{senderName}}',
  '{{senderAddress}}',
  '{{senderEmail}}',
  '',
  'Bill to:',
  '{{customerName}}',
  '{{customerAddress}}',
  '',
  '{{quotePricing}}',
].join('\n')

export const DEFAULT_TEMPLATE_CONFIG: QuoteTemplateConfig = {
  body: DEFAULT_TEMPLATE_BODY,
  subject: 'Quote {{quoteReference}} from {{senderName}}',
  footer: '',
  costCategories: [],
}

export const defaultTemplateConfig = (): QuoteTemplateConfig =>
  structuredClone(DEFAULT_TEMPLATE_CONFIG)
