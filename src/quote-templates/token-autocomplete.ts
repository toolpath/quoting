import {
  RETIRED_TEMPLATE_BLOCKS,
  TEMPLATE_BLOCKS,
  TEMPLATE_BLOCK_LABELS,
  TEMPLATE_TOKENS,
  TEMPLATE_TOKEN_LABELS,
  type OfferedTemplateBlock,
  type TemplateBodyToken,
  type TemplateToken,
} from './model'

export interface TokenChoice {
  key: TemplateBodyToken | OfferedTemplateBlock
  label: string
  kind: 'value' | 'table'
  group: TokenGroup
  description: string
  source: string
}

const TOKEN_GROUPS = [
  { key: 'quote', label: 'Quote details', source: 'quote and revision' },
  { key: 'shop', label: 'Your shop', source: 'quote sender and shop settings' },
  { key: 'customer', label: 'Customer', source: 'customer record' },
  { key: 'sections', label: 'Quote sections', source: 'pricing and estimates' },
] as const

export type TokenGroup = (typeof TOKEN_GROUPS)[number]['key']

const VALUE_DETAILS: Record<
  TemplateToken,
  Pick<TokenChoice, 'group' | 'description' | 'source'>
> = {
  quoteReference: {
    group: 'quote',
    description: 'The reference shown on this quote.',
    source: 'Quote details',
  },
  revision: {
    group: 'quote',
    description: 'The current revision number.',
    source: 'Quote revision',
  },
  createdDate: {
    group: 'quote',
    description: 'When the quote was created.',
    source: 'Quote details',
  },
  expirationDate: {
    group: 'quote',
    description: 'The last day the quote can be paid or ordered, if set.',
    source: 'Quote details',
  },
  senderName: {
    group: 'shop',
    description: 'The name sending this quote.',
    source: 'Quote sender',
  },
  senderAddress: {
    group: 'shop',
    description: 'Your business address.',
    source: 'Quote sender',
  },
  senderEmail: {
    group: 'shop',
    description: 'Your quote sender email.',
    source: 'Shop settings',
  },
  customerName: {
    group: 'customer',
    description: 'The customer receiving this quote.',
    source: 'Customer record',
  },
  customerContact: {
    group: 'customer',
    description: 'The contact person, if set.',
    source: 'Customer record',
  },
  customerEmail: {
    group: 'customer',
    description: 'The customer email, if set.',
    source: 'Customer record',
  },
  customerPhone: {
    group: 'customer',
    description: 'The customer phone, if set.',
    source: 'Customer record',
  },
  customerAddress: {
    group: 'customer',
    description: 'The billing address on this quote.',
    source: 'Customer record',
  },
  grandTotal: {
    group: 'sections',
    description: 'Total for saved quantities and order charges.',
    source: 'Quote pricing',
  },
  note: {
    group: 'quote',
    description: 'The customer-facing note, if set.',
    source: 'Quote revision',
  },
  paymentLink: {
    group: 'quote',
    description:
      'A link the customer pays this quote at, or uploads a purchase order at when payments are not set up.',
    source: 'Payments',
  },
}

const BLOCK_DETAILS: Record<
  OfferedTemplateBlock,
  Pick<TokenChoice, 'group' | 'description' | 'source'>
> = {
  quotePricing: {
    group: 'sections',
    description: 'Quoted items or quantity options, and any order charges.',
    source: 'Quote pricing and estimates',
  },
  items: {
    group: 'sections',
    description: 'Saved item quantities and prices.',
    source: 'Quote items and estimates',
  },
  charges: {
    group: 'sections',
    description: 'Shipping, tooling, and other order fees.',
    source: 'Quote charges',
  },
}

export interface TokenQuery {
  start: number
  end: number
  search: string
  choices: Array<TokenChoice>
}

const VALUES: Array<TokenChoice> = TEMPLATE_TOKENS.map((key) => ({
  key,
  label: TEMPLATE_TOKEN_LABELS[key],
  kind: 'value',
  ...VALUE_DETAILS[key],
}))
const LOGO: TokenChoice = {
  key: 'logo',
  label: 'Shop logo',
  kind: 'value',
  group: 'shop',
  description: 'The uploaded shop logo, if available.',
  source: 'Shop settings',
}
const OFFERED_BLOCKS = TEMPLATE_BLOCKS.filter(
  (block): block is OfferedTemplateBlock =>
    !(RETIRED_TEMPLATE_BLOCKS as ReadonlyArray<string>).includes(block),
)
const TABLES: Array<TokenChoice> = OFFERED_BLOCKS.map((key) => ({
  key,
  label: TEMPLATE_BLOCK_LABELS[key],
  kind: 'table',
  ...BLOCK_DETAILS[key],
}))

export const TEMPLATE_TOKEN_CHOICES: ReadonlyArray<TokenChoice> = [...VALUES, LOGO, ...TABLES]

export const groupTokenChoices = (
  choices: ReadonlyArray<TokenChoice>,
): Array<{
  key: TokenGroup
  label: string
  source: string
  choices: Array<{ choice: TokenChoice; index: number }>
}> =>
  TOKEN_GROUPS.map((group) => ({
    ...group,
    choices: choices.flatMap((choice, index) =>
      choice.group === group.key ? [{ choice, index }] : [],
    ),
  })).filter((group) => group.choices.length > 0)

export const tokenQueryAt = (value: string, caret: number, body: boolean): TokenQuery | null => {
  const start = value.lastIndexOf('{{', caret)
  if (start < 0 || value.lastIndexOf('}}', caret - 1) > start) {
    return null
  }
  const prefix = value.slice(start + 2, caret)
  const match = /^\s*([a-zA-Z]*)$/.exec(prefix)
  if (!match) {
    return null
  }
  const suffix = /^[a-zA-Z]*\s*\}\}/.exec(value.slice(caret))
  const end = caret + (suffix?.[0].length ?? 0)
  const lineStart = value.lastIndexOf('\n', start - 1) + 1
  const nextLine = value.indexOf('\n', end)
  const lineEnd = nextLine < 0 ? value.length : nextLine
  const tableAllowed =
    body && value.slice(lineStart, start).trim() === '' && value.slice(end, lineEnd).trim() === ''
  const search = match[1]!.toLowerCase()
  const rank = (choice: TokenChoice): number => {
    const key = choice.key.toLowerCase()
    const label = choice.label.toLowerCase()
    const description = choice.description.toLowerCase()
    const source = choice.source.toLowerCase()
    if (key.startsWith(search)) {
      return 0
    }
    if (label.startsWith(search)) {
      return 1
    }
    if (key.includes(search)) {
      return 2
    }
    if (label.includes(search)) {
      return 3
    }
    if (description.includes(search) || source.includes(search)) {
      return 4
    }
    return 5
  }
  const groupOrder = (choice: TokenChoice): number =>
    TOKEN_GROUPS.findIndex((group) => group.key === choice.group)
  const available = [...(tableAllowed ? TABLES : []), ...VALUES, ...(body ? [LOGO] : [])]
  const choices = available
    .filter((choice) => rank(choice) < 5)
    .sort((left, right) => {
      const byGroup = groupOrder(left) - groupOrder(right)
      if (byGroup !== 0) {
        return byGroup
      }
      const byRank = rank(left) - rank(right)
      return byRank !== 0 ? byRank : available.indexOf(left) - available.indexOf(right)
    })
  return { start, end, search, choices }
}

export const insertTokenChoice = (
  value: string,
  query: TokenQuery,
  choice: TokenChoice,
): { value: string; caret: number } => {
  const replacement = `{{${choice.key}}}`
  return {
    value: value.slice(0, query.start) + replacement + value.slice(query.end),
    caret: query.start + replacement.length,
  }
}

export const nextSuggestionIndex = (
  key: 'ArrowDown' | 'ArrowUp',
  current: number,
  count: number,
): number => (count === 0 ? 0 : (current + (key === 'ArrowDown' ? 1 : count - 1)) % count)
