import { parseWithoutProcessing, type AST } from '@handlebars/parser'

import {
  RETIRED_TEMPLATE_BLOCKS,
  TEMPLATE_BLOCKS,
  TEMPLATE_TOKENS,
  isOneOf,
  isTemplateBlock,
  isTemplateToken,
  type QuoteTemplateConfig,
  type TemplateBodyToken,
  type TemplateToken,
} from './catalog'
import {
  buildSegments,
  isTemplateLinkAddress,
  parseInlineAtoms,
  type Atom,
  type InlineAtom,
  type ReportProblem,
  type TemplatePart,
  type TemplateSegment,
} from './marks'

export { isTemplateLinkAddress }

// ---------------------------------------------------------------------------
// Body parsing — a thin adapter over the official Handlebars parser. Parse
// only: the AST is classified against our token inventory; nothing is compiled
// or evaluated.
// ---------------------------------------------------------------------------

export interface TemplateDiagnostic {
  line: number
  column: number
  message: string
  suggestion?: string
  /** How many characters the problem spans, when it is a formatting mark rather than a token. */
  length?: number
}

export type {
  TemplateAlign,
  TemplateBlockSegment,
  TemplateList,
  TemplateMarks,
  TemplateParagraph,
  TemplateParagraphStyle,
  TemplatePart,
  TemplateSegment,
} from './marks'

/** Kept here, not shared: the quote template system imports only its own modules (boundary.test.ts). */
const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null

export interface ParsedTemplateBody {
  segments: Array<TemplateSegment>
  diagnostics: Array<TemplateDiagnostic>
}

const suggestion = (id: string): string | undefined => {
  // Retired blocks still read, but are not offered: a typo is not pointed at one.
  const candidates: Array<string> = [
    ...TEMPLATE_TOKENS,
    'logo',
    ...TEMPLATE_BLOCKS.filter((block) => !isOneOf(RETIRED_TEMPLATE_BLOCKS, block)),
  ]
  const distance = (from: string, to: string): number => {
    const rows = Array.from({ length: from.length + 1 }, (_, at) => at)
    for (let at = 1; at <= to.length; at += 1) {
      let previous = rows[0]!
      rows[0] = at
      for (let index = 1; index <= from.length; index += 1) {
        const above = rows[index]!
        rows[index] = Math.min(
          rows[index]! + 1,
          rows[index - 1]! + 1,
          previous + (from[index - 1] === to[at - 1] ? 0 : 1),
        )
        previous = above
      }
    }
    return rows[from.length]!
  }
  const ranked = candidates
    .map((candidate) => ({ candidate, distance: distance(id, candidate) }))
    .sort((a, b) => a.distance - b.distance)
  return ranked[0] && ranked[0].distance <= Math.max(2, Math.ceil(id.length / 3))
    ? `{{${ranked[0].candidate}}}`
    : undefined
}

const blockTokenOnOwnLine = (
  lines: Array<string>,
  id: string,
  loc: AST.SourceLocation | null,
): boolean => {
  const line = lines[loc?.start.line != null ? loc.start.line - 1 : 0] ?? ''
  return new RegExp(`^\\{\\{\\s*${id}\\s*\\}\\}$`).test(line.trim())
}

const unsupportedMessages = {
  block: (id: string) =>
    `Logic helpers like {{#${id}}} aren't supported — use plain tokens such as {{customerName}}.`,
  partial: "Partials like {{> name}} aren't supported — use plain tokens.",
  comment: "Handlebars comments {{! }} aren't supported — remove them.",
  arguments: "Tokens can't take arguments — write a single name inside {{ }}.",
  path: "Dotted paths like {{a.b}} aren't supported — use a flat token such as {{customerName}}.",
  triple: "Triple braces {{{ }}} aren't supported — use {{ }}.",
  plain: 'Use a plain token such as {{customerName}}.',
  other: 'Only plain text and tokens like {{customerName}} can be used here.',
}

/** Where the parser's own error says it stopped (`hash.loc`), as far as it says. */
const parserErrorLocation = (
  error: unknown,
): { line: number | undefined; column: number | undefined } => {
  const hash = isObject(error) ? error['hash'] : undefined
  const loc = isObject(hash) ? hash['loc'] : undefined
  if (!isObject(loc)) {
    return { line: undefined, column: undefined }
  }
  return {
    line: typeof loc['first_line'] === 'number' ? loc['first_line'] : undefined,
    column: typeof loc['first_column'] === 'number' ? loc['first_column'] : undefined,
  }
}

const syntaxDiagnostic = (value: string, error: unknown): TemplateDiagnostic => {
  let unclosedAt = -1
  let searchFrom = 0
  while (searchFrom < value.length) {
    const open = value.indexOf('{{', searchFrom)
    if (open === -1) {
      break
    }
    const close = value.indexOf('}}', open + 2)
    const nextOpen = value.indexOf('{{', open + 2)
    const lineEnd = value.indexOf('\n', open + 2)
    if (
      close === -1 ||
      (nextOpen !== -1 && nextOpen < close) ||
      (lineEnd !== -1 && lineEnd < close)
    ) {
      unclosedAt = open
      break
    }
    searchFrom = close + 2
  }

  const location = parserErrorLocation(error)
  const lines = value.split('\n')
  const parserLine = Math.max(1, Math.min(location.line ?? 1, lines.length))
  const parserColumn = Math.max(0, Math.min(location.column ?? 0, lines[parserLine - 1]!.length))
  const parserLineStart = lines
    .slice(0, parserLine - 1)
    .reduce((total, line) => total + line.length + 1, 0)
  const parserAt = parserLineStart + parserColumn
  const nearbyOpen = value.lastIndexOf('{{', parserAt)
  const at = unclosedAt !== -1 ? unclosedAt : nearbyOpen >= 0 ? nearbyOpen : parserAt
  const before = value.slice(0, at)

  return {
    line: before.split('\n').length,
    column: at - (before.lastIndexOf('\n') + 1),
    message:
      unclosedAt !== -1
        ? 'There is unclosed template syntax — every `{{` needs a matching `}}`.'
        : 'Invalid template syntax — check the token at this position.',
  }
}

const offsetIn =
  (lines: Array<string>) =>
  (position: AST.Position): number =>
    lines.slice(0, position.line - 1).reduce((total, line) => total + line.length + 1, 0) +
    position.column

const diagnosticAt = (
  loc: AST.SourceLocation | null | undefined,
  message: string,
  suggested?: string,
): TemplateDiagnostic => ({
  line: loc?.start.line ?? 1,
  column: loc?.start.column ?? 0,
  message,
  ...(suggested ? { suggestion: suggested } : {}),
})

/** A mustache as the parser builds it: `hash` is absent where the mustache has none. */
type ParsedMustache = Omit<AST.MustacheStatement, 'hash'> & { hash?: AST.Hash }

const isMustache = (statement: AST.Statement): statement is ParsedMustache =>
  statement.type === 'MustacheStatement'

const isBlock = (statement: AST.Statement): statement is AST.BlockStatement =>
  statement.type === 'BlockStatement'

const isContent = (statement: AST.Statement): statement is AST.ContentStatement =>
  statement.type === 'ContentStatement'

type MustacheReading =
  | { kind: 'name'; id: string }
  | { kind: 'invalid'; diagnostic: TemplateDiagnostic }

/**
 * Reads one non-text statement the way every template field does: a plain `{{name}}`, or the
 * reason it is not one. Whether the name means anything is each field's own question.
 */
const readMustache = (statement: AST.Statement, source: string): MustacheReading => {
  const loc = statement.loc
  if (isMustache(statement)) {
    const mustache = statement
    const path = mustache.path
    const parts: Array<unknown> = 'parts' in path && Array.isArray(path.parts) ? path.parts : []
    if (mustache.params.length > 0 || (mustache.hash?.pairs.length ?? 0) > 0) {
      return { kind: 'invalid', diagnostic: diagnosticAt(loc, unsupportedMessages.arguments) }
    }
    if (parts.length > 1) {
      return { kind: 'invalid', diagnostic: diagnosticAt(path.loc, unsupportedMessages.path) }
    }
    if (!mustache.escaped) {
      return { kind: 'invalid', diagnostic: diagnosticAt(loc, unsupportedMessages.triple) }
    }
    // Whitespace control, `this.` and `./` all parse as a plain name; only `{{name}}` is one.
    if (!/^\{\{\s*[a-zA-Z]+\s*\}\}$/.test(source) || typeof parts[0] !== 'string') {
      return { kind: 'invalid', diagnostic: diagnosticAt(loc, unsupportedMessages.plain) }
    }
    return { kind: 'name', id: parts[0] }
  }
  if (isBlock(statement)) {
    return {
      kind: 'invalid',
      diagnostic: diagnosticAt(loc, unsupportedMessages.block(statement.path.original)),
    }
  }
  if (statement.type === 'PartialStatement') {
    return { kind: 'invalid', diagnostic: diagnosticAt(loc, unsupportedMessages.partial) }
  }
  if (statement.type === 'CommentStatement') {
    return { kind: 'invalid', diagnostic: diagnosticAt(loc, unsupportedMessages.comment) }
  }
  return { kind: 'invalid', diagnostic: diagnosticAt(loc, unsupportedMessages.other) }
}

/** Each statement of a parsed field with its own source text and offset, for {@link readMustache}. */
const statementSources = (
  value: string,
  ast: AST.Program,
): Array<{ statement: AST.Statement; source: string; at: number }> => {
  const offset = offsetIn(value.split('\n'))
  return ast.body.map((statement) => {
    const at = offset(statement.loc.start)
    return { statement, source: value.slice(at, offset(statement.loc.end)), at }
  })
}

const charAtoms = (text: string, at: number): Array<InlineAtom> =>
  Array.from({ length: text.length }, (_, index) => ({
    kind: 'char',
    char: text[index]!,
    at: at + index,
  }))

/** Reports a formatting problem at its line and column in `value`. */
const reporter =
  (value: string, diagnostics: Array<TemplateDiagnostic>): ReportProblem =>
  (at, length, message) => {
    const before = value.slice(0, at)
    diagnostics.push({
      line: before.split('\n').length,
      column: at - (before.lastIndexOf('\n') + 1),
      message,
      length,
    })
  }

const byPosition = (a: TemplateDiagnostic, b: TemplateDiagnostic): number =>
  a.line !== b.line ? a.line - b.line : a.column - b.column

/** A body as text characters, tokens and table blocks; token problems become diagnostics. */
const bodyAtoms = (
  body: string,
  ast: AST.Program,
  diagnostics: Array<TemplateDiagnostic>,
): Array<Atom> => {
  const lines = body.split('\n')
  const atoms: Array<Atom> = []
  for (const { statement, source, at } of statementSources(body, ast)) {
    if (isContent(statement)) {
      atoms.push(...charAtoms(statement.value, at))
      continue
    }
    const reading = readMustache(statement, source)
    if (reading.kind === 'invalid') {
      diagnostics.push(reading.diagnostic)
      continue
    }
    const { id } = reading
    if (id === 'logo' || isTemplateToken(id)) {
      atoms.push({ kind: 'token', token: id, at, length: source.length })
      continue
    }
    if (isTemplateBlock(id) && blockTokenOnOwnLine(lines, id, statement.loc)) {
      atoms.push({ kind: 'block', block: id, at, length: source.length })
      continue
    }
    diagnostics.push(
      diagnosticAt(
        statement.loc,
        isTemplateBlock(id)
          ? `Table tokens like {{${id}}} must sit alone on their own line.`
          : `Unknown token {{${id}}}.`,
        suggestion(id),
      ),
    )
  }
  return atoms
}

const hasText = (parts: Array<TemplatePart>): boolean =>
  parts.some((part) => part.kind === 'token' || part.text.trim() !== '')

const hasContent = (segment: TemplateSegment): boolean =>
  segment.kind === 'block' ||
  (segment.kind === 'list' ? segment.items.some(hasText) : hasText(segment.parts))

/** Parses a document body into paragraphs, headings, lists and table-block references. */
export const parseTemplateBody = (body: string): ParsedTemplateBody => {
  const diagnostics: Array<TemplateDiagnostic> = []
  let ast: AST.Program
  try {
    ast = parseWithoutProcessing(body)
  } catch (error) {
    return { segments: [], diagnostics: [syntaxDiagnostic(body, error)] }
  }
  const atoms = bodyAtoms(body, ast, diagnostics)
  const segments = buildSegments(atoms, reporter(body, diagnostics))
  return { segments: segments.filter(hasContent), diagnostics: diagnostics.sort(byPosition) }
}

/** Diagnoses template prose (subject and footer) — inline tokens only, not formatting marks. */
export const diagnoseTemplateText = (value: string): Array<TemplateDiagnostic> => {
  const diagnostics: Array<TemplateDiagnostic> = []
  let ast: AST.Program
  try {
    ast = parseWithoutProcessing(value)
  } catch (error) {
    return [syntaxDiagnostic(value, error)]
  }
  for (const { statement, source } of statementSources(value, ast)) {
    if (statement.type === 'ContentStatement') {
      continue
    }
    const reading = readMustache(statement, source)
    if (reading.kind === 'invalid') {
      diagnostics.push(reading.diagnostic)
      continue
    }
    if (!isTemplateToken(reading.id)) {
      diagnostics.push(
        diagnosticAt(
          statement.loc,
          isTemplateBlock(reading.id)
            ? `Table tokens like {{${reading.id}}} can't be used here — only data tokens.`
            : `Unknown token {{${reading.id}}}.`,
          suggestion(reading.id),
        ),
      )
    }
  }
  return diagnostics
}

/** A footer as inline parts: data tokens and inline marks, without headings, lists or blocks. */
export const parseTemplateFooter = (
  value: string,
): { parts: Array<TemplatePart>; diagnostics: Array<TemplateDiagnostic> } => {
  let ast: AST.Program
  try {
    ast = parseWithoutProcessing(value)
  } catch (_error) {
    return { parts: [{ kind: 'text', text: value }], diagnostics: [] }
  }
  const atoms = statementSources(value, ast).flatMap(
    ({ statement, source, at }): Array<InlineAtom> => {
      if (isContent(statement)) {
        return charAtoms(statement.value, at)
      }
      const reading = readMustache(statement, source)
      // Anything but a data token stays as written, as `expandTemplateText` leaves it.
      return reading.kind === 'name' && isTemplateToken(reading.id)
        ? [{ kind: 'token', token: reading.id, at, length: source.length }]
        : charAtoms(source, at)
    },
  )
  const diagnostics: Array<TemplateDiagnostic> = []
  const parts = parseInlineAtoms(atoms, reporter(value, diagnostics))
  return { parts, diagnostics }
}

/** Diagnoses a footer: its tokens, as {@link diagnoseTemplateText}, and its inline marks. */
export const diagnoseTemplateFooter = (value: string): Array<TemplateDiagnostic> =>
  [...diagnoseTemplateText(value), ...parseTemplateFooter(value).diagnostics].sort(byPosition)

type TextPiece = { kind: 'text'; text: string } | { kind: 'token'; id: string; source: string }

/**
 * Template text as literal text and plain `{{name}}` tokens, read by the same parser that
 * validates it. Anything else stays as its source text. Null when the text does not parse.
 */
const textPieces = (value: string): Array<TextPiece> | null => {
  let ast: AST.Program
  try {
    ast = parseWithoutProcessing(value)
  } catch (_error) {
    return null
  }
  return statementSources(value, ast).map(({ statement, source }): TextPiece => {
    if (isContent(statement)) {
      return { kind: 'text', text: statement.value }
    }
    const reading = readMustache(statement, source)
    return reading.kind === 'name'
      ? { kind: 'token', id: reading.id, source }
      : { kind: 'text', text: source }
  })
}

/** Whether a template places the token anywhere — its subject, body or footer. */
export const templateUsesToken = (config: QuoteTemplateConfig, token: TemplateBodyToken): boolean =>
  [config.subject, config.body, config.footer].some(
    (value) =>
      textPieces(value)?.some((piece) => piece.kind === 'token' && piece.id === token) ?? false,
  )

/** Subject or footer text with each data token replaced; unknown tokens stay as written. */
export const expandTemplateText = (value: string, tokens: Record<TemplateToken, string>): string =>
  textPieces(value)
    ?.map((piece) =>
      piece.kind === 'text'
        ? piece.text
        : isTemplateToken(piece.id)
          ? tokens[piece.id]
          : piece.source,
    )
    .join('') ?? value
