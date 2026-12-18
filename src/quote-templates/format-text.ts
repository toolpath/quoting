import {
  readTemplateColor,
  TEMPLATE_BLOCKS,
  type TemplateHexColor,
  type TemplateTextColor,
} from './catalog'
import {
  isTemplateLinkAddress,
  TEMPLATE_PARAGRAPH_PREFIX_PATTERN,
  TEMPLATE_PARAGRAPH_PREFIXES,
  TEMPLATE_STYLE_OF_PREFIX,
  type TemplateParagraphStyle,
} from './marks'
import { parseTemplateBody } from './parser'

// ---------------------------------------------------------------------------
// Toolbar edits — each takes the template text and its selection and returns
// the new text and selection, writing the marks that `marks.ts` reads. Every
// edit is a list of small changes, so the selection moves with the text.
// ---------------------------------------------------------------------------

export interface TextSelection {
  value: string
  start: number
  end: number
}

export type InlineFormat = 'bold' | 'italic' | 'underline'
export type BlockFormat = TemplateParagraphStyle | 'bullet' | 'numbered'
export type TextStyle = 'normal' | TemplateParagraphStyle
export type AlignFormat = 'left' | 'center' | 'right'

export interface ActiveFormats {
  bold: boolean
  italic: boolean
  underline: boolean
  block: BlockFormat | null
  align: AlignFormat
}

interface Change {
  at: number
  remove: number
  insert: string
}

/**
 * Applies changes that do not overlap. A position moves with the text around it; one exactly where
 * text is inserted moves past it when `after`, so a selection's start follows an opening mark and
 * its end stays before a closing one.
 */
const applyChanges = (selection: TextSelection, changes: Array<Change>): TextSelection => {
  const sorted = [...changes].sort((a, b) => a.at - b.at)
  let value = ''
  let cursor = 0
  for (const change of sorted) {
    value += selection.value.slice(cursor, change.at) + change.insert
    cursor = change.at + change.remove
  }
  value += selection.value.slice(cursor)
  const move = (position: number, after: boolean): number =>
    sorted.reduce((moved, { at, remove, insert }) => {
      const end = at + remove
      if (position > end || (position === end && (remove > 0 || after))) {
        return moved + insert.length - remove
      }
      return position > at ? moved - (position - at) : moved
    }, position)
  const start = move(selection.start, true)
  return {
    value,
    start,
    end: selection.start === selection.end ? start : Math.max(start, move(selection.end, false)),
  }
}

// ---------------------------------------------------------------------------
// Lines
// ---------------------------------------------------------------------------

interface Line {
  text: string
  /** Offset of the line's first character. */
  start: number
  /** Offset just past its last character, before any newline. */
  end: number
}

const linesOf = (value: string): Array<Line> => {
  let start = 0
  return value.split('\n').map((text) => {
    const line = { text, start, end: start + text.length }
    start = line.end + 1
    return line
  })
}

const lineIndexAt = (lines: Array<Line>, at: number): number => {
  const index = lines.findIndex((line) => at <= line.end)
  return index < 0 ? lines.length - 1 : index
}

/** The lines a selection touches; one it only reaches the start of is left out. */
const touchedLines = (lines: Array<Line>, { value, start, end }: TextSelection) => {
  const last = end > start && value[end - 1] === '\n' ? end - 1 : end
  return { first: lineIndexAt(lines, start), last: lineIndexAt(lines, last) }
}

const BLOCK_PREFIX = new RegExp(`^(${TEMPLATE_PARAGRAPH_PREFIX_PATTERN}|- |\\d{1,3}\\. )`)
const FENCE_LINE = /^:::(?:\s*(\S+))?\s*$/
const TABLE_LINE = new RegExp(`^\\s*\\{\\{\\s*(?:${TEMPLATE_BLOCKS.join('|')})\\s*\\}\\}\\s*$`)

/** A line of words: not blank, not a `:::` line and not a table block. */
const isTextLine = (text: string): boolean =>
  text.trim() !== '' && !FENCE_LINE.test(text) && !TABLE_LINE.test(text)

const prefixLength = (text: string): number => BLOCK_PREFIX.exec(text)?.[1]?.length ?? 0

const blockOf = (text: string): BlockFormat | null => {
  const prefix = BLOCK_PREFIX.exec(text)?.[1]
  if (prefix === undefined) {
    return null
  }
  if (prefix === '- ') {
    return 'bullet'
  }
  return TEMPLATE_STYLE_OF_PREFIX.get(prefix) ?? 'numbered'
}

// ---------------------------------------------------------------------------
// Inline marks
// ---------------------------------------------------------------------------

const DELIMITERS: Record<InlineFormat, { char: '*' | '+'; size: number }> = {
  bold: { char: '*', size: 2 },
  italic: { char: '*', size: 1 },
  underline: { char: '+', size: 2 },
}

interface Range {
  start: number
  end: number
}

const isWordChar = (char: string | undefined): boolean =>
  char !== undefined && /[\p{L}\p{N}]/u.test(char)

const runBefore = (value: string, at: number, char: string): number => {
  let length = 0
  while (value[at - length - 1] === char) {
    length += 1
  }
  return length
}

const runAfter = (value: string, at: number, char: string): number => {
  let length = 0
  while (value[at + length] === char) {
    length += 1
  }
  return length
}

/** How many `char` marks wrap a range on both sides. */
const wrapping = (value: string, { start, end }: Range, char: string): number =>
  Math.min(runBefore(value, start, char), runAfter(value, end, char))

const hasInline = (format: InlineFormat, around: number): boolean =>
  format === 'italic' ? around % 2 === 1 : around >= 2

/** Whether a run of mark characters can be this format's mark. */
const runCounts = (format: InlineFormat, length: number): boolean =>
  format === 'italic' ? length % 2 === 1 : length >= 2

/** The text between the marks of `format` that enclose the caret on its line, if any. */
const enclosing = (line: Line, caret: number, format: InlineFormat): Range | null => {
  const pattern = DELIMITERS[format].char === '*' ? /\*+/g : /\++/g
  const runs = [...line.text.matchAll(pattern)]
    .filter((run) => runCounts(format, run[0].length))
    .map((run) => {
      const start = line.start + run.index
      return { start, end: start + run[0].length }
    })
  const before = runs.filter((run) => run.end <= caret)
  const after = runs.find((run) => run.start >= caret)
  return before.length % 2 === 1 && after
    ? { start: before[before.length - 1]!.end, end: after.start }
    : null
}

const trimRange = (value: string, range: Range): Range => {
  let { start, end } = range
  while (start < end && /\s/.test(value[start]!)) {
    start += 1
  }
  while (end > start && /\s/.test(value[end - 1]!)) {
    end -= 1
  }
  return { start, end }
}

const wordAround = (value: string, range: Range): Range => {
  let { start, end } = range
  while (isWordChar(value[start - 1])) {
    start -= 1
  }
  while (isWordChar(value[end])) {
    end += 1
  }
  return { start, end }
}

/** A range that includes its own marks, such as `**word**`, is read as the word inside. */
const insideMarks = (value: string, range: Range, char: string): Range => {
  const inside = Math.min(runAfter(value, range.start, char), runBefore(value, range.end, char))
  return inside > 0 && range.end - range.start > 2 * inside
    ? { start: range.start + inside, end: range.end - inside }
    : range
}

/** Where a caret's inline edit applies: the marked text around it, its word, or the caret. */
const caretRange = (
  value: string,
  line: Line,
  caret: number,
  format: InlineFormat | null,
): Range => {
  const marked = format ? enclosing(line, caret, format) : null
  if (marked) {
    return marked
  }
  const word = wordAround(value, { start: caret, end: caret })
  return word.start < caret && caret < word.end ? word : { start: caret, end: caret }
}

/**
 * The ranges an inline edit applies to: the selection's part of each line of words, after any
 * heading or list prefix, so marks never swallow a prefix or cross a paragraph. A caret inside
 * marks means the marked text, and one inside a word means the word. Underline, whose marks
 * cannot open or close inside a word, always covers whole words.
 */
const inlineRanges = (selection: TextSelection, format: InlineFormat | null): Array<Range> => {
  const { value, start, end } = selection
  const lines = linesOf(value)
  const { first, last } = touchedLines(lines, selection)
  const char = format ? DELIMITERS[format].char : '['
  const ranges: Array<Range> = []
  for (const line of lines.slice(first, last + 1)) {
    if (!isTextLine(line.text)) {
      continue
    }
    const textStart = line.start + prefixLength(line.text)
    if (start === end) {
      return [caretRange(value, line, Math.max(start, textStart), format)]
    }
    const part = trimRange(value, {
      start: Math.max(start, textStart),
      end: Math.min(end, line.end),
    })
    if (part.end > part.start) {
      const whole = format === 'underline' ? wordAround(value, part) : part
      ranges.push(insideMarks(value, whole, char))
    }
  }
  return ranges
}

/** The selection an edit of one range leaves: that range, so the text stays selected. */
const rangeSelection = (selection: TextSelection, ranges: Array<Range>): TextSelection =>
  ranges.length === 1 && selection.start !== selection.end
    ? { value: selection.value, ...ranges[0]! }
    : selection

/** Adds the format's marks around the selection, or takes them away when already there. */
export const toggleInline = (selection: TextSelection, format: InlineFormat): TextSelection => {
  const { value } = selection
  const { char, size } = DELIMITERS[format]
  const ranges = inlineRanges(selection, format)
  const marked = (range: Range) => hasInline(format, wrapping(value, range, char))
  const removing = ranges.length > 0 && ranges.every(marked)
  const marks = char.repeat(size)
  const [only] = ranges
  if (!removing && ranges.length === 1 && only !== undefined && only.start === only.end) {
    // Nothing to wrap: open and close the marks with the caret between them.
    return {
      value: value.slice(0, only.start) + marks + marks + value.slice(only.start),
      start: only.start + size,
      end: only.start + size,
    }
  }
  const changes = ranges.flatMap((range): Array<Change> => {
    if (removing) {
      return [
        { at: range.start - size, remove: size, insert: '' },
        { at: range.end, remove: size, insert: '' },
      ]
    }
    return marked(range)
      ? []
      : [
          { at: range.start, remove: 0, insert: marks },
          { at: range.end, remove: 0, insert: marks },
        ]
  })
  return applyChanges(rangeSelection(selection, ranges), changes)
}

// ---------------------------------------------------------------------------
// Colors
// ---------------------------------------------------------------------------

const COLOR_CLOSING = /^\]\{([a-z]+|#[0-9a-fA-F]{6})\}/

/** The `]{color}` that closes a color span directly around a range, if any. */
const colorClosingAround = (value: string, range: Range) => {
  if (value[range.start - 1] !== '[') {
    return null
  }
  const match = COLOR_CLOSING.exec(value.slice(range.end))
  return match ? { length: match[0].length, color: readTemplateColor(match[1]!) } : null
}

const colorChanges = (
  value: string,
  range: Range,
  color: TemplateTextColor | null,
): Array<Change> => {
  const closing = colorClosingAround(value, range)?.length ?? null
  if (closing !== null) {
    return color === null
      ? [
          { at: range.start - 1, remove: 1, insert: '' },
          { at: range.end, remove: closing, insert: '' },
        ]
      : [{ at: range.end, remove: closing, insert: `]{${color}}` }]
  }
  return color === null
    ? []
    : [
        { at: range.start, remove: 0, insert: '[' },
        { at: range.end, remove: 0, insert: `]{${color}}` },
      ]
}

/** Colors the selection, changes its color, or with null takes the color away. */
export const applyColor = (
  selection: TextSelection,
  color: TemplateTextColor | null,
): TextSelection => {
  const { value } = selection
  const ranges = inlineRanges(selection, null)
  const [only] = ranges
  if (ranges.length === 1 && only !== undefined && only.start === only.end && color !== null) {
    const at = only.start
    return {
      value: value.slice(0, at) + `[]{${color}}` + value.slice(at),
      start: at + 1,
      end: at + 1,
    }
  }
  const changes = ranges.flatMap((range) => colorChanges(value, range, color))
  return applyChanges(rangeSelection(selection, ranges), changes)
}

/** The color of the span directly around the selection, for starting the color picker there. */
export const colorAround = (selection: TextSelection): TemplateTextColor | null => {
  const [range] = inlineRanges(selection, null)
  return range ? (colorClosingAround(selection.value, range)?.color ?? null) : null
}

/** The custom hex colors a template's own color marks use, first use first, to pick again. */
export const customColorsIn = (value: string): Array<TemplateHexColor> => {
  const parts = parseTemplateBody(value).segments.flatMap((segment) =>
    segment.kind === 'paragraph'
      ? segment.parts
      : segment.kind === 'list'
        ? segment.items.flat()
        : [],
  )
  const colors = parts.map((part) => part.marks?.color)
  return [
    ...new Set(
      colors.filter((color): color is TemplateHexColor => color?.startsWith('#') ?? false),
    ),
  ]
}

// ---------------------------------------------------------------------------
// Links
// ---------------------------------------------------------------------------

/** The part of the template a link edit replaces, with the text and address it starts with. */
export interface LinkDraft {
  start: number
  end: number
  text: string
  /** Empty for a new link. */
  href: string
}

/** An address as the parser reads it: no spaces, and only matched ( ) one level deep. */
const LINK_ADDRESS = String.raw`[^\s()]*(?:\([^\s()]*\)[^\s()]*)*`
const LINK_CLOSING = new RegExp(String.raw`^\]\((${LINK_ADDRESS})\)`)
const WHOLE_ADDRESS = new RegExp(`^${LINK_ADDRESS}$`)

/** Why an address cannot be a template link, or null when it can. */
export const linkAddressProblem = (href: string): string | null => {
  if (!isTemplateLinkAddress(href)) {
    return 'Use an address that starts with https:// or mailto:.'
  }
  if (href.includes('{{')) {
    return 'Type the address out — variables can’t go in a link address.'
  }
  return WHOLE_ADDRESS.test(href) ? null : 'Remove the unmatched ( or ) from the address.'
}

/** Every `[text](address)` on a line, matching brackets and skipping escaped characters. */
const linksOn = (value: string, line: Line): Array<LinkDraft> => {
  const links: Array<LinkDraft> = []
  const opens: Array<number> = []
  for (let at = line.start; at < line.end; at += 1) {
    const char = value[at]
    if (char === '\\') {
      at += 1
    } else if (char === '[') {
      opens.push(at)
    } else if (char === ']') {
      const open = opens.pop()
      const closing = open === undefined ? null : LINK_CLOSING.exec(value.slice(at, line.end))
      if (open !== undefined && closing) {
        const end = at + closing[0].length
        links.push({ start: open, end, text: value.slice(open + 1, at), href: closing[1]! })
      }
    }
  }
  return links
}

/** Whether the selection sits in a link; a caret just before or after one is outside it. */
const isInside = ({ start, end }: TextSelection, link: LinkDraft): boolean =>
  link.start <= start && end <= link.end && link.start < end && start < link.end

const overlaps = ({ start, end }: TextSelection, link: LinkDraft): boolean =>
  link.start < end && start < link.end

/**
 * What the link bar edits: the link the selection is in, else the selected words on the first
 * line of words, else the caret. Null where a link cannot go, such as a table or `:::` line.
 */
export const linkDraftAt = (selection: TextSelection): LinkDraft | null => {
  const { value, start, end } = selection
  const lines = linesOf(value)
  const line = lines[lineIndexAt(lines, start)]!
  const links = linksOn(value, line)
  const existing = links.find((link) => isInside(selection, link))
  if (existing) {
    return existing
  }
  if (links.some((link) => overlaps(selection, link))) {
    return null
  }
  if (start === end) {
    if (line.text.trim() !== '' && !isTextLine(line.text)) {
      return null
    }
    const caret = Math.max(start, line.start + prefixLength(line.text))
    return { start: caret, end: caret, text: '', href: '' }
  }
  const [words] = inlineRanges(selection, null)
  return words ? { ...words, text: value.slice(words.start, words.end), href: '' } : null
}

/** `[text](href)` as one link; typed brackets or backslashes that would break it are escaped. */
const linkMarkup = (text: string, href: string): string => {
  const markup = `[${text}](${href})`
  const whole = linksOn(markup, { text: markup, start: 0, end: markup.length }).some(
    (link) => link.start === 0 && link.end === markup.length,
  )
  return whole ? markup : `[${text.replace(/[\\[\]]/g, '\\$&')}](${href})`
}

/**
 * Puts `[text](href)` where the draft was, with the address as its text when the text is empty,
 * or with a null address leaves only the text. The caret goes after it, ready to keep typing.
 */
export const placeLink = (
  value: string,
  draft: LinkDraft,
  text: string,
  href: string | null,
): TextSelection => {
  const replacement =
    href === null ? text.trim() || draft.text : linkMarkup(text.trim() || href, href)
  const caret = draft.start + replacement.length
  return {
    value: value.slice(0, draft.start) + replacement + value.slice(draft.end),
    start: caret,
    end: caret,
  }
}

// ---------------------------------------------------------------------------
// Headings and lists
// ---------------------------------------------------------------------------

const prefixFor = (format: BlockFormat, index: number): string => {
  if (format === 'bullet') {
    return '- '
  }
  return format === 'numbered' ? `${index + 1}. ` : TEMPLATE_PARAGRAPH_PREFIXES[format]
}

/** The lines a block edit changes: the touched lines of words, or one empty line to start. */
const blockTargets = (selection: TextSelection): Array<Line> => {
  const lines = linesOf(selection.value)
  const { first, last } = touchedLines(lines, selection)
  const touched = lines.slice(first, last + 1)
  const emptyLine = touched.length === 1 && touched[0]!.text.trim() === ''
  return emptyLine ? touched : touched.filter((line) => isTextLine(line.text))
}

/** Applies prefix changes; several lines stay selected whole, their new prefixes included. */
const applyPrefixes = (
  selection: TextSelection,
  targets: Array<Line>,
  changes: Array<Change>,
): TextSelection => {
  const edited = applyChanges(selection, changes)
  return targets.length > 1
    ? { ...edited, start: Math.min(edited.start, targets[0]!.start) }
    : edited
}

/**
 * Makes each touched line of words a heading or list item, or plain text again if all already
 * are. A caret on an empty line starts one there; blank, `:::` and table lines are left alone.
 */
export const toggleBlock = (selection: TextSelection, format: BlockFormat): TextSelection => {
  const targets = blockTargets(selection)
  const removing = targets.length > 0 && targets.every((line) => blockOf(line.text) === format)
  const changes = targets.map((line, index) => ({
    at: line.start,
    remove: prefixLength(line.text),
    insert: removing ? '' : prefixFor(format, index),
  }))
  return applyPrefixes(selection, targets, changes)
}

/** The paragraph style of a line's block: a title or heading, or normal for plain and list lines. */
export const textStyleOf = (block: BlockFormat | null): TextStyle =>
  block === null || block === 'bullet' || block === 'numbered' ? 'normal' : block

const stylePrefix = (style: TextStyle): string =>
  style === 'normal' ? '' : TEMPLATE_PARAGRAPH_PREFIXES[style]

/**
 * Gives each touched line of words a paragraph style, as a word processor's style menu does.
 * A heading replaces a list marker, since a line is one or the other; normal text takes only
 * headings away, so list items stay lists.
 */
export const setTextStyle = (selection: TextSelection, style: TextStyle): TextSelection => {
  const targets = blockTargets(selection).filter(
    (line) => style !== 'normal' || textStyleOf(blockOf(line.text)) !== 'normal',
  )
  const changes = targets.map((line) => ({
    at: line.start,
    remove: prefixLength(line.text),
    insert: stylePrefix(style),
  }))
  return applyPrefixes(selection, targets, changes)
}

// ---------------------------------------------------------------------------
// Alignment
// ---------------------------------------------------------------------------

/** The name after a `:::` line's colons (`''` for none), or null where the line is not one. */
const fenceName = (text: string): string | null => {
  const fence = FENCE_LINE.exec(text)
  return fence === null ? null : (fence[1] ?? '')
}

const isOpener = (text: string): boolean => {
  const name = fenceName(text)
  return name === 'center' || name === 'right'
}

/**
 * The `:::center`/`:::right` line whose aligned text includes line `index`, or -1. The opener and
 * closing lines themselves count as inside.
 */
const openerFor = (lines: Array<Line>, index: number): number => {
  for (let at = index; at >= 0; at -= 1) {
    const name = fenceName(lines[at]!.text)
    if (name === null || (name === '' && at === index)) {
      continue
    }
    return isOpener(lines[at]!.text) ? at : -1
  }
  return -1
}

const closerFor = (lines: Array<Line>, opener: number): number =>
  lines.findIndex((line, at) => at > opener && fenceName(line.text) !== null)

/** The first and last lines of words in a range, stopping at any `:::` line. */
const textLinesIn = (lines: Array<Line>, first: number, last: number) => {
  const found: Array<number> = []
  for (let at = first; at <= last && fenceName(lines[at]!.text) === null; at += 1) {
    if (isTextLine(lines[at]!.text)) {
      found.push(at)
    }
  }
  return found.length > 0 ? { first: found[0]!, last: found[found.length - 1]! } : null
}

/** The paragraph around a line of words: the lines of words next to it. */
const paragraphAround = (lines: Array<Line>, index: number) => {
  let first = index
  let last = index
  while (first > 0 && isTextLine(lines[first - 1]!.text)) {
    first -= 1
  }
  while (last + 1 < lines.length && isTextLine(lines[last + 1]!.text)) {
    last += 1
  }
  return { first, last }
}

const realign = (lines: Array<Line>, opener: number, align: AlignFormat): Array<Change> => {
  const open = lines[opener]!
  if (align !== 'left') {
    return [{ at: open.start, remove: open.text.length, insert: `:::${align}` }]
  }
  const closer = closerFor(lines, opener)
  const close = closer < 0 ? null : lines[closer]
  return [
    { at: open.start, remove: open.text.length + 1, insert: '' },
    ...(close ? [{ at: close.start - 1, remove: close.text.length + 1, insert: '' }] : []),
  ]
}

/**
 * Aligns the paragraphs the selection touches by adding, changing or removing `:::` lines. Inside
 * aligned text it changes that whole aligned block; table blocks and blank lines are never wrapped.
 */
export const setAlignment = (selection: TextSelection, align: AlignFormat): TextSelection => {
  const lines = linesOf(selection.value)
  const { first, last } = touchedLines(lines, selection)
  const opener = openerFor(lines, first)
  if (opener >= 0) {
    return applyChanges(selection, realign(lines, opener, align))
  }
  const text = align === 'left' ? null : textLinesIn(lines, first, last)
  if (!text) {
    return selection
  }
  const from = paragraphAround(lines, text.first).first
  const to = paragraphAround(lines, text.last).last
  return applyChanges(selection, [
    { at: lines[from]!.start, remove: 0, insert: `:::${align}\n` },
    { at: lines[to]!.end, remove: 0, insert: '\n:::' },
  ])
}

// ---------------------------------------------------------------------------
// Tokens and toolbar state
// ---------------------------------------------------------------------------

/**
 * Puts a token in place of the selection. A table token gets a line of its own, taking the place
 * of a heading or list prefix with nothing after it.
 */
export const insertToken = (
  selection: TextSelection,
  key: string,
  ownLine: boolean,
): TextSelection => {
  const { value, start, end } = selection
  const lines = linesOf(value)
  const line = lines[lineIndexAt(lines, start)]!
  const before = value.slice(line.start, start)
  const after = value.slice(end, lines[lineIndexAt(lines, end)]!.end)
  const bareMarker =
    ownLine && BLOCK_PREFIX.test(before) && before.slice(prefixLength(before)).trim() === ''
  const from = bareMarker ? line.start : start
  const lead = ownLine && !bareMarker && before.trim() !== '' ? '\n' : ''
  const trail = ownLine && after.trim() !== '' ? '\n' : ''
  const token = `${lead}{{${key}}}`
  const caret = from + token.length
  return {
    value: value.slice(0, from) + token + trail + value.slice(end),
    start: caret,
    end: caret,
  }
}

const alignmentAt = (lines: Array<Line>, index: number): AlignFormat => {
  const opener = openerFor(lines, index)
  if (opener < 0) {
    return 'left'
  }
  // `openerFor` finds only a `:::center` or `:::right` line.
  return fenceName(lines[opener]!.text) === 'right' ? 'right' : 'center'
}

const inlineActive = (selection: TextSelection, format: InlineFormat): boolean => {
  const ranges = inlineRanges(selection, format)
  const { char } = DELIMITERS[format]
  return (
    ranges.length > 0 &&
    ranges.every((range) => hasInline(format, wrapping(selection.value, range, char)))
  )
}

/** Which toolbar buttons show as on: exactly the ones that would take their format away. */
export const activeFormats = (selection: TextSelection): ActiveFormats => {
  const lines = linesOf(selection.value)
  const index = lineIndexAt(lines, selection.start)
  return {
    bold: inlineActive(selection, 'bold'),
    italic: inlineActive(selection, 'italic'),
    underline: inlineActive(selection, 'underline'),
    block: blockOf(lines[index]!.text),
    align: alignmentAt(lines, index),
  }
}
