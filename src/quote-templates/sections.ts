import {
  parseTemplateBody,
  type QuoteTemplateConfig,
  type TemplateBlock,
  type TemplateBodyToken,
  type TemplateList,
  type TemplateParagraph,
  type TemplatePart,
  type TemplateSegment,
} from './model'
import type { QuotePresentationModel } from './presentation'
import { money } from './rendering'
import { chargeTable, hasChoice, optionsTable, type OptionsTable, type TextTable } from './tables'

/** A stretch of a sentence the renderers draw; `strong` is the payment page's address. */
export interface SentenceRun {
  text: string
  strong?: true
}

export type QuoteSection =
  | {
      kind: 'options'
      /** Said over the table while a line comes in more than one option (E-6). */
      note?: string
      /** The options, then the order charges unless the template places them itself (E-4). */
      table: OptionsTable
      /** The quote's one total, where there is one and the template asked for complete pricing. */
      total: string | null
      /** How to accept, said under the table while there is a choice to make (E-6). */
      footer?: Array<SentenceRun>
    }
  | { kind: 'charges'; title: string; table: TextTable }

export type QuoteOutputSegment = TemplateParagraph | TemplateList | QuoteSection

export const CHOICE_INTRO =
  'Some items are offered in more than one option. Choose one option for each of those items.'

type Acceptance = Pick<QuotePresentationModel, 'paymentUrl' | 'payBy'>

/**
 * E-6: how to accept a quote with a choice in it. It names the payment page where there is one,
 * and only the ways the shop takes an order there; with no page to name, a reply.
 */
export const acceptanceFooter = ({ paymentUrl, payBy }: Acceptance): Array<SentenceRun> => {
  const { card, purchaseOrder } = payBy ?? { card: true, purchaseOrder: true }
  if (!paymentUrl) {
    return [
      {
        text: purchaseOrder
          ? 'To accept, reply with the options you choose and a purchase order.'
          : 'To accept, reply with the options you choose.',
      },
    ]
  }
  const url: SentenceRun = { text: paymentUrl, strong: true }
  if (!card) {
    return [
      { text: 'To accept, choose your options and send a purchase order at ' },
      url,
      { text: ', or reply with one.' },
    ]
  }
  return [
    { text: 'To accept, choose your options and pay online at ' },
    url,
    { text: purchaseOrder ? ', or reply with a purchase order.' : '.' },
  ]
}

/** The blocks that draw the options table; it is drawn once, at the first of them (E-9). */
const OPTIONS_BLOCKS: ReadonlyArray<TemplateBlock> = ['items', 'quotePricing']

const blocksOf = (segments: Array<TemplateSegment>): Array<TemplateBlock> =>
  segments.flatMap((segment) => (segment.kind === 'block' ? [segment.block] : []))

const namesToken = (parts: Array<TemplatePart>, token: TemplateBodyToken): boolean =>
  parts.some((part) => part.kind === 'token' && part.token === token)

/** A paragraph's parts as its lines, split where its text breaks. */
const linesOf = (parts: Array<TemplatePart>): Array<Array<TemplatePart>> => {
  const lines: Array<Array<TemplatePart>> = [[]]
  for (const part of parts) {
    if (part.kind !== 'text') {
      lines[lines.length - 1]!.push(part)
      continue
    }
    part.text.split('\n').forEach((text, at) => {
      if (at > 0) {
        lines.push([])
      }
      if (text !== '') {
        lines[lines.length - 1]!.push({ ...part, text })
      }
    })
  }
  return lines
}

/** The parts with every line that names a token taken out, so its label goes with it. */
const withoutLinesOf = (
  parts: Array<TemplatePart>,
  token: TemplateBodyToken,
): Array<TemplatePart> =>
  linesOf(parts)
    .filter((line) => !namesToken(line, token))
    .flatMap((line, at) => (at === 0 ? line : [{ kind: 'text' as const, text: '\n' }, ...line]))

/**
 * E-5: while a line comes in more than one option there is no grand total, so text that prints it
 * goes: the line of a paragraph, or the item of a list, that names `{{grandTotal}}`.
 */
const withoutGrandTotal = (
  segment: TemplateParagraph | TemplateList,
): Array<TemplateParagraph | TemplateList> => {
  if (segment.kind === 'list') {
    const items = segment.items.filter((item) => !namesToken(item, 'grandTotal'))
    return items.length > 0 ? [{ ...segment, items }] : []
  }
  if (!namesToken(segment.parts, 'grandTotal')) {
    return [segment]
  }
  const parts = withoutLinesOf(segment.parts, 'grandTotal')
  return parts.length > 0 ? [{ ...segment, parts }] : []
}

/**
 * Resolve each block once, down to the text of its tables, so email and PDF differ only in how
 * a section is drawn.
 *
 * `{{items}}` and `{{quotePricing}}` draw the options table, once even where both appear (E-9),
 * the order charges its last rows unless the template places `{{charges}}` itself (E-4).
 * `{{priceBreaks}}`, `{{pricingSummary}}` and `{{costBreakdown}}` draw nothing: no price break,
 * cost line or price per piece goes to the customer (E-3). A template with neither options block
 * gets the options table after its last line.
 */
export const quoteOutputSegments = (
  config: QuoteTemplateConfig,
  model: QuotePresentationModel,
): Array<QuoteOutputSegment> => {
  const { segments } = parseTemplateBody(config.body)
  const blocks = blocksOf(segments)
  const { currency } = model
  const choice = hasChoice(model.options)
  const charged = model.additionalCharges.length > 0
  const optionsAt = segments.findIndex(
    (segment) => segment.kind === 'block' && OPTIONS_BLOCKS.includes(segment.block),
  )

  const optionsSection = (): Array<QuoteSection> => {
    if (model.options.length === 0 && !charged) {
      return []
    }
    const ownCharges = blocks.includes('charges') ? [] : model.additionalCharges
    const grandTotal = blocks.includes('quotePricing') ? model.grandTotal : null
    return [
      {
        kind: 'options',
        table: optionsTable(model.options, ownCharges, currency),
        total: grandTotal === null ? null : money(grandTotal, currency),
        ...(choice ? { note: CHOICE_INTRO, footer: acceptanceFooter(model) } : {}),
      },
    ]
  }

  const sectionFor = (block: TemplateBlock, at: number): Array<QuoteSection> => {
    if (OPTIONS_BLOCKS.includes(block)) {
      return at === optionsAt ? optionsSection() : []
    }
    if (block === 'charges' && charged) {
      return [
        {
          kind: 'charges',
          title: 'Additional charges',
          table: chargeTable(model.additionalCharges, currency),
        },
      ]
    }
    return []
  }

  const incompletePartNames = model.incompletePartNames ?? []
  const draftNotice: Array<QuoteOutputSegment> =
    incompletePartNames.length > 0
      ? [
          {
            kind: 'paragraph',
            parts: [
              {
                kind: 'text',
                text: `Draft quote: not yet signed off, and left out of the prices below: ${incompletePartNames.join(', ')}.`,
              },
            ],
          },
        ]
      : []

  return [
    ...draftNotice,
    ...segments.flatMap<QuoteOutputSegment>((segment, at) => {
      if (segment.kind === 'block') {
        return sectionFor(segment.block, at)
      }
      return model.grandTotal === null ? withoutGrandTotal(segment) : [segment]
    }),
    // A template with no options block still ends with the table: the customer always reads the
    // prices and the charges (E-4).
    ...(optionsAt === -1 ? optionsSection() : []),
  ]
}
