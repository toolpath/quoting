import {
  BLOCK_DEFAULT_FIELD_LABELS,
  expandTemplateText,
  parseTemplateFooter,
  templateColorValue,
  type TemplateTextColor,
  type TemplateMarks,
  type TemplateTableBlock,
  type TemplateToken,
  type TemplatePart,
} from './model'
import type { QuotePresentationModel } from './presentation'

export const money = (value: number, currency: string): string =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(value)

export const shortDate = (value: string | null): string =>
  value
    ? new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'UTC' }).format(
        new Date(value),
      )
    : ''

const tokensFor = (model: QuotePresentationModel): Record<TemplateToken, string> => ({
  quoteReference: model.reference ?? `Revision ${model.revisionNumber}`,
  revision: String(model.revisionNumber),
  createdDate: shortDate(model.createdAt),
  expirationDate: shortDate(model.expiresAt),
  senderName: model.sender.name ?? 'Our team',
  senderAddress: model.sender.address ?? '',
  senderEmail: model.sender.email ?? '',
  customerName: model.recipient.name,
  customerContact: model.recipient.contact ?? '',
  customerEmail: model.recipient.email ?? '',
  customerPhone: model.recipient.phone ?? '',
  customerAddress: model.recipient.address ?? '',
  // None while a line comes in more than one option (E-5).
  grandTotal: model.grandTotal === null ? '' : money(model.grandTotal, model.currency),
  note: model.customerNote ?? '',
  paymentLink: model.paymentUrl ?? '',
})

const renderedText = (value: string, model: QuotePresentationModel): string =>
  expandTemplateText(value, tokensFor(model))

/** Token values can span lines even when the template subject itself cannot. */
export const renderedSubject = (value: string, model: QuotePresentationModel): string =>
  renderedText(value, model).replace(/\s+/g, ' ').trim()

/** A stretch of paragraph text in one style; one with an `href` is drawn as a link to it. */
export interface TextRun {
  text: string
  href?: string
  bold?: true
  italic?: true
  underline?: true
  color?: TemplateTextColor
}

export type ParagraphContent = { kind: 'text'; runs: Array<TextRun> } | { kind: 'logo' }

/**
 * The style a run's marks ask for, in the vocabulary email CSS and @react-pdf share, so the two
 * renderers cannot disagree about what bold or a color means.
 */
export const runStyle = (
  run: TextRun,
): {
  fontWeight?: 700
  fontStyle?: 'italic'
  textDecoration?: 'underline'
  color?: string
} => ({
  ...(run.bold ? { fontWeight: 700 } : {}),
  ...(run.italic ? { fontStyle: 'italic' } : {}),
  ...(run.underline ? { textDecoration: 'underline' } : {}),
  ...(run.color ? { color: templateColorValue(run.color) } : {}),
})

const RUN_STYLE_KEYS = ['href', 'bold', 'italic', 'underline', 'color'] as const

const sameStyle = (a: TextRun, b: TextRun): boolean =>
  RUN_STYLE_KEYS.every((key) => a[key] === b[key])

/**
 * Template parts as runs of final text. Every value is plain text the renderers escape. An `href`
 * is either the payment link's address, taken from the model, or an `https:`/`mailto:` address
 * the author typed, which the parser has already checked. Neighbouring text in the same style
 * joins one run, so unformatted text renders as one text node; a payment link stays its own run.
 */
const partRuns = (parts: Array<TemplatePart>, model: QuotePresentationModel): Array<TextRun> => {
  const tokens = tokensFor(model)
  const runs: Array<TextRun> = []
  const pushText = (text: string, marks: TemplateMarks = {}) => {
    const run = { text, ...marks }
    const last = runs[runs.length - 1]
    if (last && sameStyle(last, run)) {
      runs[runs.length - 1] = { ...last, text: last.text + text }
    } else {
      runs.push(run)
    }
  }
  for (const part of parts) {
    if (part.kind === 'text') {
      pushText(part.text, part.marks)
    } else if (part.token === 'paymentLink' && model.paymentUrl) {
      runs.push({ ...part.marks, text: model.paymentUrl, href: model.paymentUrl })
    } else if (part.token !== 'logo') {
      pushText(tokens[part.token], part.marks)
    }
  }
  return runs
}

/**
 * A single line of template text — the footer — resolved into runs, so a payment link or a
 * formatting mark placed there draws like one in the body. A footer that prints the grand total
 * is left out whole while there is none (E-5): its label goes with the figure.
 */
export const textRuns = (value: string, model: QuotePresentationModel): Array<TextRun> => {
  const { parts } = parseTemplateFooter(value)
  const printsTotal = parts.some((part) => part.kind === 'token' && part.token === 'grandTotal')
  if (model.grandTotal === null && printsTotal) {
    return []
  }
  return partRuns(parts, model).filter((run) => run.text)
}

/** Trim a paragraph at its two ends, dropping runs left empty, and cap blank lines at one. */
const tidyRuns = (runs: Array<TextRun>): Array<TextRun> => {
  const tidied = runs.map((run) => ({ ...run, text: run.text.replace(/\n{3,}/g, '\n\n') }))
  while (tidied.length > 0 && tidied[0]!.text.trimStart() === '') {
    tidied.shift()
  }
  while (tidied.length > 0 && tidied[tidied.length - 1]!.text.trimEnd() === '') {
    tidied.pop()
  }
  if (tidied.length > 0) {
    tidied[0] = { ...tidied[0]!, text: tidied[0]!.text.trimStart() }
    const last = tidied.length - 1
    tidied[last] = { ...tidied[last]!, text: tidied[last]!.text.trimEnd() }
  }
  return tidied
}

/**
 * Resolves a template paragraph into final display text, split around the logo.
 *
 * Text comes back in runs rather than one string so links and formatting can be drawn inside their
 * sentence; see {@link partRuns} for where a run's `href` may come from.
 */
export const paragraphContent = (
  parts: Array<TemplatePart>,
  model: QuotePresentationModel,
): Array<ParagraphContent> => {
  const content: Array<ParagraphContent> = []
  let pending: Array<TemplatePart> = []
  const flush = () => {
    const runs = tidyRuns(partRuns(pending, model))
    if (runs.length > 0) {
      content.push({ kind: 'text', runs })
    }
    pending = []
  }
  for (const part of parts) {
    if (part.kind === 'token' && part.token === 'logo') {
      flush()
      content.push({ kind: 'logo' })
    } else {
      pending.push(part)
    }
  }
  flush()
  return content
}

/** The runs of each list item, leaving out items whose tokens all came out empty. */
export const listItemRuns = (
  items: Array<Array<TemplatePart>>,
  model: QuotePresentationModel,
): Array<Array<TextRun>> =>
  items.map((item) => tidyRuns(partRuns(item, model))).filter((runs) => runs.length > 0)

export const fieldLabel = (block: TemplateTableBlock, field: string): string =>
  BLOCK_DEFAULT_FIELD_LABELS[block][field] ?? field
