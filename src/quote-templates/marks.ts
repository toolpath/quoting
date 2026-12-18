import {
  TEMPLATE_COLORS,
  type TemplateBlock,
  type TemplateBodyToken,
  readTemplateColor,
  type TemplateTextColor,
} from './catalog'

// ---------------------------------------------------------------------------
// Formatting marks — a small Markdown-like layer over the template's own text:
// `**bold**`, `*italic*`, `++underline++`, `[text](https://…)`, `[text]{red}` or `{#ff0000}`,
// `= ` title, `== ` subtitle, `# `/`## `/`### ` headings, `- ` and `1. ` list items, and `:::center` /
// `:::right` … `:::` alignment. Token values are never read here: a token is one
// opaque atom, so a customer address that starts with "- " stays plain text.
// ---------------------------------------------------------------------------

export interface TemplateMarks {
  bold?: true
  italic?: true
  underline?: true
  color?: TemplateTextColor
  /** An address the author typed, accepted by {@link isTemplateLinkAddress}. */
  href?: string
}

export type TemplateAlign = 'center' | 'right'
export type TemplateParagraphStyle = 'title' | 'subtitle' | 'heading1' | 'heading2' | 'heading3'

/** The mark that starts a line in each paragraph style, as the editor's style menu writes it. */
const PARAGRAPH_STYLES: ReadonlyArray<TemplateParagraphStyle> = [
  'title',
  'subtitle',
  'heading1',
  'heading2',
  'heading3',
]

export const TEMPLATE_PARAGRAPH_PREFIXES: Record<TemplateParagraphStyle, string> = {
  title: '= ',
  subtitle: '== ',
  heading1: '# ',
  heading2: '## ',
  heading3: '### ',
}

/** The paragraph style each line prefix starts. */
export const TEMPLATE_STYLE_OF_PREFIX: ReadonlyMap<string, TemplateParagraphStyle> = new Map(
  PARAGRAPH_STYLES.map((style) => [TEMPLATE_PARAGRAPH_PREFIXES[style], style] as const),
)

/** A pattern for any paragraph style's prefix, longest first, for reading a line's start. */
export const TEMPLATE_PARAGRAPH_PREFIX_PATTERN = [...TEMPLATE_STYLE_OF_PREFIX.keys()]
  .sort((a, b) => b.length - a.length)
  .map((prefix) => prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  .join('|')

export type TemplatePart =
  | { kind: 'text'; text: string; marks?: TemplateMarks }
  | { kind: 'token'; token: TemplateBodyToken; marks?: TemplateMarks }

export interface TemplateParagraph {
  kind: 'paragraph'
  parts: Array<TemplatePart>
  /** Absent for body text. */
  style?: TemplateParagraphStyle
  /** Absent for left-aligned text. */
  align?: TemplateAlign
}

export interface TemplateList {
  kind: 'list'
  ordered: boolean
  /** The first number of an ordered list, when it is not 1. */
  start?: number
  align?: TemplateAlign
  items: Array<Array<TemplatePart>>
}

export interface TemplateBlockSegment {
  kind: 'block'
  block: TemplateBlock
}

export type TemplateSegment = TemplateParagraph | TemplateList | TemplateBlockSegment

/** One character of template text, a token, or a table block, at its offset in the source. */
export type Atom =
  | { kind: 'char'; char: string; at: number }
  | { kind: 'token'; token: TemplateBodyToken; at: number; length: number }
  | { kind: 'block'; block: TemplateBlock; at: number; length: number }

/** An atom of inline text: never a table block. */
export type InlineAtom = Exclude<Atom, { kind: 'block' }>

const isInline = (atom: Atom): atom is InlineAtom => atom.kind !== 'block'

/** Records a problem `length` characters long at an offset in the source. */
export type ReportProblem = (at: number, length: number, message: string) => void

/** Whether an author may link to the address: only `https:` web pages and `mailto:` addresses. */
export const isTemplateLinkAddress = (value: string): boolean => {
  if (/\s/.test(value)) {
    return false
  }
  try {
    const url = new URL(value)
    return url.protocol === 'https:'
      ? url.hostname !== ''
      : url.protocol === 'mailto:' && url.pathname !== ''
  } catch (_error) {
    return false
  }
}

const ESCAPABLE = new Set(['\\', '*', '+', '[', ']', '(', ')', '{', '}', '#', '=', '-', '.', ':'])

const isSpace = (atom: InlineAtom | undefined): boolean =>
  atom === undefined || (atom.kind === 'char' && /\s/.test(atom.char))

const isChar = (atom: InlineAtom | undefined, char: string): boolean =>
  atom?.kind === 'char' && atom.char === char

const isWordChar = (atom: InlineAtom | undefined): boolean =>
  atom?.kind === 'char' && /[\p{L}\p{N}]/u.test(atom.char)

/** The character a `\\` at `at` escapes, or null where there is no escape. */
const escapedChar = (atoms: Array<InlineAtom>, at: number): string | null => {
  const next = atoms[at + 1]
  return isChar(atoms[at], '\\') && next?.kind === 'char' && ESCAPABLE.has(next.char)
    ? next.char
    : null
}

const isEscape = (atoms: Array<InlineAtom>, at: number): boolean => escapedChar(atoms, at) !== null

// ---------------------------------------------------------------------------
// Inline marks
// ---------------------------------------------------------------------------

interface Delimiter {
  kind: 'delimiter'
  char: '*' | '+'
  length: number
  canOpen: boolean
  canClose: boolean
}

type Item =
  | { kind: 'text'; text: string }
  | { kind: 'token'; token: TemplateBodyToken }
  | { kind: 'marked'; marks: TemplateMarks; children: Array<Item> }
  | Delimiter

const literal = (delimiter: Delimiter): Item => ({
  kind: 'text',
  text: delimiter.char.repeat(delimiter.length),
})

/** Each `[` paired with the `]` that closes it, found in one pass so long bracket runs stay linear. */
const bracketPairs = (atoms: Array<InlineAtom>): Map<number, number> => {
  const pairs = new Map<number, number>()
  const open: Array<number> = []
  for (let at = 0; at < atoms.length; at += 1) {
    if (isEscape(atoms, at)) {
      at += 1
    } else if (isChar(atoms[at], '[')) {
      open.push(at)
    } else if (isChar(atoms[at], ']')) {
      const start = open.pop()
      if (start !== undefined) {
        pairs.set(start, at)
      }
    }
  }
  return pairs
}

/**
 * Each `(` or `{` paired with the `)` or `}` that ends a span's target on the same line, found in
 * one pass like {@link bracketPairs}. Parentheses nest, as in
 * `https://en.wikipedia.workspace/wiki/Foo_(bar)`, braces nest apart from them, and escaped ones
 * never pair.
 */
const targetPairs = (atoms: Array<InlineAtom>): Map<number, number> => {
  const pairs = new Map<number, number>()
  const close = (open: Array<number>, at: number) => {
    const start = open.pop()
    if (start !== undefined) {
      pairs.set(start, at)
    }
  }
  let parens: Array<number> = []
  let braces: Array<number> = []
  for (let at = 0; at < atoms.length; at += 1) {
    if (isChar(atoms[at], '\n')) {
      parens = []
      braces = []
    } else if (isEscape(atoms, at)) {
      at += 1
    } else if (isChar(atoms[at], '(')) {
      parens.push(at)
    } else if (isChar(atoms[at], '{')) {
      braces.push(at)
    } else if (isChar(atoms[at], ')')) {
      close(parens, at)
    } else if (isChar(atoms[at], '}')) {
      close(braces, at)
    }
  }
  return pairs
}

/** A span's target as the text typed, escapes read; null when it holds a token. */
const typedText = (atoms: Array<InlineAtom>): string | null => {
  let text = ''
  for (let at = 0; at < atoms.length; at += 1) {
    if (isEscape(atoms, at)) {
      at += 1
    }
    const atom = atoms[at]!
    if (atom.kind !== 'char') {
      return null
    }
    text += atom.char
  }
  return text.trim()
}

const containsToken = (items: Array<Item>, token: TemplateBodyToken): boolean =>
  items.some(
    (item) =>
      (item.kind === 'token' && item.token === token) ||
      (item.kind === 'marked' && containsToken(item.children, token)),
  )

interface SpanSource {
  at: number
  length: number
}

const linkMarks = (
  target: Array<InlineAtom>,
  children: Array<Item>,
  source: SpanSource,
  report: ReportProblem,
): TemplateMarks => {
  const address = typedText(target)
  if (address === null) {
    report(source.at, source.length, 'Type the link address out — tokens can’t go inside ( ).')
    return {}
  }
  if (!isTemplateLinkAddress(address)) {
    report(source.at, source.length, 'Links must start with https:// or mailto:.')
    return {}
  }
  if (containsToken(children, 'paymentLink')) {
    report(source.at, source.length, '{{paymentLink}} is already a link — put it outside [ ].')
    return {}
  }
  return { href: address }
}

const colorMarks = (
  target: Array<InlineAtom>,
  source: SpanSource,
  report: ReportProblem,
): TemplateMarks => {
  const typed = typedText(target)
  const color = typed === null ? null : readTemplateColor(typed)
  if (color) {
    return { color }
  }
  report(
    source.at,
    source.length,
    `Unknown color — use one of ${TEMPLATE_COLORS.join(', ')}, or six hex digits such as #ff0000.`,
  )
  return {}
}

/**
 * Reads `[text](address)` or `[text]{color}` starting at `open`, its `]` at `close` and its target
 * ended as `targets` pairs it; null when it is neither.
 */
const readSpan = (
  atoms: Array<InlineAtom>,
  open: number,
  close: number | undefined,
  targets: Map<number, number>,
  report: ReportProblem,
): { item: Item; end: number } | null => {
  if (close === undefined || !(isChar(atoms[close + 1], '(') || isChar(atoms[close + 1], '{'))) {
    return null
  }
  const isLink = isChar(atoms[close + 1], '(')
  const end = targets.get(close + 1)
  if (end === undefined) {
    return null
  }
  const children = resolveEmphasis(scanItems(atoms.slice(open + 1, close), report))
  const target = atoms.slice(close + 2, end)
  const source = { at: atoms[open]!.at, length: atoms[end]!.at - atoms[open]!.at + 1 }
  const marks = isLink
    ? linkMarks(target, children, source, report)
    : colorMarks(target, source, report)
  return { item: { kind: 'marked', marks, children }, end: end + 1 }
}

const delimiterAt = (
  atoms: Array<InlineAtom>,
  start: number,
  char: '*' | '+',
): { item: Item; end: number } => {
  let end = start
  while (isChar(atoms[end], char)) {
    end += 1
  }
  const length = end - start
  if (char === '+' && length < 2) {
    return { item: { kind: 'text', text: '+' }, end }
  }
  // `++` never opens or closes inside a word, so "C++ and C++" stays text.
  const inWord = char === '+'
  return {
    item: {
      kind: 'delimiter',
      char,
      length,
      canOpen: !isSpace(atoms[end]) && !(inWord && isWordChar(atoms[start - 1])),
      canClose: !isSpace(atoms[start - 1]) && !(inWord && isWordChar(atoms[end])),
    },
    end,
  }
}

/** Escapes, link and color spans, and runs of `*` / `+` that may open or close a mark. */
const scanItems = (atoms: Array<InlineAtom>, report: ReportProblem): Array<Item> => {
  const items: Array<Item> = []
  const brackets = bracketPairs(atoms)
  const targets = targetPairs(atoms)
  let at = 0
  while (at < atoms.length) {
    const atom = atoms[at]!
    if (atom.kind === 'token') {
      items.push({ kind: 'token', token: atom.token })
      at += 1
      continue
    }
    const escaped = escapedChar(atoms, at)
    if (escaped !== null) {
      items.push({ kind: 'text', text: escaped })
      at += 2
      continue
    }
    const span = atom.char === '[' ? readSpan(atoms, at, brackets.get(at), targets, report) : null
    const run = atom.char === '*' || atom.char === '+' ? delimiterAt(atoms, at, atom.char) : null
    const read: { item: Item; end: number } = span ??
      run ?? { item: { kind: 'text', text: atom.char }, end: at + 1 }
    items.push(read.item)
    at = read.end
  }
  return items
}

const marksFor = (char: '*' | '+', used: number): TemplateMarks =>
  char === '+' ? { underline: true } : used === 2 ? { bold: true } : { italic: true }

const fitsOpener = (opener: Item, closer: Delimiter): opener is Delimiter =>
  opener.kind === 'delimiter' &&
  opener.char === closer.char &&
  (closer.char === '*' || opener.length >= 2)

/**
 * Pairs `closer` with the nearest open run of the same character, wrapping what lies between in a
 * mark, until the closer is used up or nothing is left to pair with — a simplified CommonMark
 * emphasis pass.
 */
const closeEmphasis = (out: Array<Item>, openers: Array<number>, closer: Delimiter): void => {
  while (closer.length > 0 && (closer.char === '*' || closer.length >= 2)) {
    let stackAt = openers.length - 1
    let opener: Delimiter | undefined
    while (stackAt >= 0 && opener === undefined) {
      const candidate = out[openers[stackAt]!]!
      if (fitsOpener(candidate, closer)) {
        opener = candidate
      } else {
        stackAt -= 1
      }
    }
    if (opener === undefined) {
      return
    }
    const openerIndex = openers[stackAt]!
    const used = closer.char === '+' || (opener.length >= 2 && closer.length >= 2) ? 2 : 1
    const children = out
      .splice(openerIndex + 1)
      .map((item) => (item.kind === 'delimiter' ? literal(item) : item))
    openers.length = stackAt + 1
    opener.length -= used
    closer.length -= used
    if (opener.length === 0) {
      out.pop()
      openers.pop()
    }
    out.push({ kind: 'marked', marks: marksFor(closer.char, used), children })
  }
}

const resolveEmphasis = (items: Array<Item>): Array<Item> => {
  const out: Array<Item> = []
  const openers: Array<number> = []
  for (const item of items) {
    if (item.kind !== 'delimiter') {
      out.push(item)
      continue
    }
    const run = { ...item }
    if (run.canClose) {
      closeEmphasis(out, openers, run)
    }
    if (run.length > 0) {
      if (run.canOpen) {
        openers.push(out.length)
      }
      out.push(run)
    }
  }
  return out.map((item) => (item.kind === 'delimiter' ? literal(item) : item))
}

const MARK_KEYS = ['bold', 'italic', 'underline', 'color', 'href'] as const

const sameMarks = (a: TemplateMarks = {}, b: TemplateMarks = {}): boolean =>
  MARK_KEYS.every((key) => a[key] === b[key])

const withMarks = <T extends TemplatePart>(part: T, marks: TemplateMarks): T =>
  Object.keys(marks).length > 0 ? { ...part, marks } : part

const flatten = (items: Array<Item>, marks: TemplateMarks, parts: Array<TemplatePart>): void => {
  for (const item of items) {
    if (item.kind === 'marked') {
      flatten(item.children, { ...marks, ...item.marks }, parts)
    } else if (item.kind === 'token') {
      parts.push(withMarks({ kind: 'token', token: item.token }, marks))
    } else if (item.kind === 'text') {
      const last = parts[parts.length - 1]
      if (last?.kind === 'text' && sameMarks(last.marks, marks)) {
        parts[parts.length - 1] = { ...last, text: last.text + item.text }
      } else {
        parts.push(withMarks({ kind: 'text', text: item.text }, marks))
      }
    }
  }
}

/** Template text and tokens with their inline marks read and removed. */
export const parseInlineAtoms = (
  atoms: Array<InlineAtom>,
  report: ReportProblem,
): Array<TemplatePart> => {
  const parts: Array<TemplatePart> = []
  flatten(resolveEmphasis(scanItems(atoms, report)), {}, parts)
  return parts
}

// ---------------------------------------------------------------------------
// Line marks
// ---------------------------------------------------------------------------

interface Line {
  atoms: Array<Atom>
  at: number
}

const splitLines = (atoms: Array<Atom>): Array<Line> => {
  const lines: Array<Line> = [{ atoms: [], at: 0 }]
  for (const atom of atoms) {
    if (atom.kind === 'char' && atom.char === '\n') {
      lines.push({ atoms: [], at: atom.at + 1 })
    } else {
      lines[lines.length - 1]!.atoms.push(atom)
    }
  }
  return lines
}

type LineMark =
  | { kind: 'blank' }
  | { kind: 'block'; block: TemplateBlock; at: number; length: number }
  | { kind: 'fence'; align: TemplateAlign | null }
  | { kind: 'heading'; style: TemplateParagraphStyle; atoms: Array<InlineAtom> }
  | { kind: 'item'; ordered: boolean; number: number; atoms: Array<InlineAtom> }
  | { kind: 'text'; atoms: Array<InlineAtom> }

const leadingText = (atoms: Array<Atom>): string => {
  let text = ''
  for (const atom of atoms) {
    if (atom.kind !== 'char') {
      break
    }
    text += atom.char
  }
  return text
}

const FENCE = /^:::(.*)$/
const HEADING = new RegExp(`^(?:${TEMPLATE_PARAGRAPH_PREFIX_PATTERN})`)
const BULLET = /^- /
const NUMBERED = /^(\d{1,3})\. /

const markOf = (line: Line, report: ReportProblem): LineMark => {
  const block = line.atoms.find((atom) => atom.kind === 'block')
  if (block) {
    return { kind: 'block', block: block.block, at: block.at, length: block.length }
  }
  const atoms = line.atoms.filter(isInline)
  const text = leadingText(atoms)
  if (text.length === atoms.length && text.trim() === '') {
    return { kind: 'blank' }
  }
  const fence = text.length === atoms.length ? FENCE.exec(text) : null
  if (fence) {
    const name = fence[1]!.trim()
    if (name === '' || name === 'center' || name === 'right') {
      return { kind: 'fence', align: name === '' ? null : name }
    }
    report(line.at, text.length, 'Use :::center or :::right to align text, and ::: to end it.')
    return { kind: 'blank' }
  }
  const heading = HEADING.exec(text)
  const style = heading ? TEMPLATE_STYLE_OF_PREFIX.get(heading[0]) : undefined
  if (heading && style) {
    return { kind: 'heading', style, atoms: atoms.slice(heading[0].length) }
  }
  const bullet = BULLET.exec(text)
  if (bullet) {
    return { kind: 'item', ordered: false, number: 1, atoms: atoms.slice(bullet[0].length) }
  }
  const numbered = NUMBERED.exec(text)
  if (numbered) {
    const number = Number(numbered[1])
    return { kind: 'item', ordered: true, number, atoms: atoms.slice(numbered[0].length) }
  }
  return { kind: 'text', atoms }
}

const rejectLogo = (atoms: Array<InlineAtom>, report: ReportProblem): void => {
  for (const atom of atoms) {
    if (atom.kind === 'token' && atom.token === 'logo') {
      report(atom.at, atom.length, 'Put {{logo}} on its own line, outside headings and lists.')
    }
  }
}

type ItemMark = Extract<LineMark, { kind: 'item' }>

const emptyList = (mark: ItemMark): TemplateList => ({
  kind: 'list',
  ordered: mark.ordered,
  ...(mark.ordered && mark.number !== 1 ? { start: mark.number } : {}),
  items: [],
})

const fenceProblem = (opens: boolean, insideFence: boolean): string | null => {
  if (opens && insideFence) {
    return 'End the aligned text with ::: before starting another.'
  }
  if (!opens && !insideFence) {
    return 'This ::: has no :::center or :::right to end.'
  }
  return null
}

/** Groups a body's lines into paragraphs, headings, lists and table blocks, reading their marks. */
export const buildSegments = (
  atoms: Array<Atom>,
  report: ReportProblem,
): Array<TemplateSegment> => {
  const segments: Array<TemplateSegment> = []
  let align: TemplateAlign | undefined
  let fenceAt = 0
  let paragraph: Array<InlineAtom> = []
  let list: TemplateList | undefined

  const aligned = <T extends TemplateSegment>(segment: T): T =>
    align ? { ...segment, align } : segment
  const flush = () => {
    if (paragraph.length > 0) {
      segments.push(aligned({ kind: 'paragraph', parts: parseInlineAtoms(paragraph, report) }))
    }
    if (list) {
      segments.push(list)
    }
    paragraph = []
    list = undefined
  }
  const addLine = (mark: LineMark, line: Line) => {
    if (mark.kind === 'text') {
      const joint: Array<InlineAtom> =
        paragraph.length > 0 ? [{ kind: 'char', char: '\n', at: line.at - 1 }] : []
      paragraph = [...paragraph, ...joint, ...mark.atoms]
    } else if (mark.kind === 'item') {
      rejectLogo(mark.atoms, report)
      list ??= aligned(emptyList(mark))
      list.items.push(parseInlineAtoms(mark.atoms, report))
    } else if (mark.kind === 'heading') {
      rejectLogo(mark.atoms, report)
      const parts = parseInlineAtoms(mark.atoms, report)
      segments.push(aligned({ kind: 'paragraph', style: mark.style, parts }))
    } else if (mark.kind === 'block') {
      if (align) {
        report(mark.at, mark.length, 'Quote sections can’t be aligned — move it outside ::: lines.')
      }
      segments.push({ kind: 'block', block: mark.block })
    } else if (mark.kind === 'fence') {
      const problem = fenceProblem(mark.align !== null, align !== undefined)
      if (problem) {
        report(line.at, 3, problem)
      }
      align = mark.align ?? undefined
      fenceAt = line.at
    }
  }

  for (const line of splitLines(atoms)) {
    const mark = markOf(line, report)
    // A paragraph runs on over text lines and a list over items of its own kind.
    const continues =
      (mark.kind === 'text' && !list) ||
      (mark.kind === 'item' && paragraph.length === 0 && (!list || list.ordered === mark.ordered))
    if (!continues) {
      flush()
    }
    addLine(mark, line)
  }
  flush()
  if (align) {
    report(fenceAt, 3, `Add a ::: line to end the :::${align} text.`)
  }
  return segments
}
