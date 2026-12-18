import { describe, expect, it } from 'vitest'
import {
  activeFormats,
  applyColor,
  colorAround,
  customColorsIn,
  insertToken,
  linkAddressProblem,
  linkDraftAt,
  placeLink,
  setAlignment,
  setTextStyle,
  toggleBlock,
  toggleInline,
  type TextSelection,
} from './format-text'
import { parseTemplateBody } from './parser'

/** A selection written as text with `[` `]` around the selected part, or `|` for a caret. */
const at = (marked: string): TextSelection => {
  const caret = marked.indexOf('|')
  if (caret >= 0) {
    return { value: marked.replace('|', ''), start: caret, end: caret }
  }
  const start = marked.indexOf('«')
  const end = marked.indexOf('»') - 1
  return { value: marked.replace('«', '').replace('»', ''), start, end }
}

/** The inverse of {@link at}, so expectations read like the text the author sees. */
const shown = ({ value, start, end }: TextSelection): string =>
  start === end
    ? `${value.slice(0, start)}|${value.slice(start)}`
    : `${value.slice(0, start)}«${value.slice(start, end)}»${value.slice(end)}`

const parsesCleanly = ({ value }: TextSelection) =>
  expect(parseTemplateBody(value).diagnostics).toEqual([])

describe('toggleInline', () => {
  it('wraps and unwraps the selection', () => {
    const bold = toggleInline(at('Hi «there» you'), 'bold')
    expect(shown(bold)).toBe('Hi **«there»** you')
    expect(shown(toggleInline(bold, 'bold'))).toBe('Hi «there» you')
    expect(shown(toggleInline(at('Hi «there» you'), 'underline'))).toBe('Hi ++«there»++ you')
  })

  it('leaves spaces at the ends of the selection outside the marks', () => {
    expect(shown(toggleInline(at('Hi« there »you'), 'italic'))).toBe('Hi *«there»* you')
  })

  it('combines bold and italic without confusing their stars', () => {
    const both = toggleInline(toggleInline(at('«x»'), 'bold'), 'italic')
    expect(shown(both)).toBe('***«x»***')
    expect(parseTemplateBody(both.value).segments).toEqual([
      {
        kind: 'paragraph',
        parts: [{ kind: 'text', text: 'x', marks: { bold: true, italic: true } }],
      },
    ])
    expect(shown(toggleInline(both, 'italic'))).toBe('**«x»**')
    expect(shown(toggleInline(both, 'bold'))).toBe('*«x»*')
  })

  it('reads a selection that includes its own marks as the text inside', () => {
    expect(shown(toggleInline(at('«**x**»'), 'bold'))).toBe('«x»')
  })

  it('puts the caret between new marks when nothing is selected', () => {
    expect(shown(toggleInline(at('Hi |'), 'bold'))).toBe('Hi **|**')
  })
})

describe('toggleBlock', () => {
  it('makes a line a heading and back, keeping the caret in its text', () => {
    const heading = toggleBlock(at('Intro\nQuo|te\nMore'), 'heading1')
    expect(shown(heading)).toBe('Intro\n# Quo|te\nMore')
    expect(shown(toggleBlock(heading, 'heading2'))).toBe('Intro\n## Quo|te\nMore')
    expect(shown(toggleBlock(heading, 'heading1'))).toBe('Intro\nQuo|te\nMore')
  })

  it('numbers each selected line in order', () => {
    const list = toggleBlock(at('«one\n- two\nthree»'), 'numbered')
    expect(shown(list)).toBe('«1. one\n2. two\n3. three»')
    parsesCleanly(list)
    expect(shown(toggleBlock(list, 'numbered'))).toBe('«one\ntwo\nthree»')
  })

  it('leaves out a line the selection only reaches the start of', () => {
    expect(toggleBlock(at('«a\n»b'), 'bullet').value).toBe('- a\nb')
  })
})

describe('setTextStyle', () => {
  it('sets, changes and clears a heading without toggling', () => {
    const heading = setTextStyle(at('Hel|lo'), 'heading1')
    expect(shown(heading)).toBe('# Hel|lo')
    expect(shown(setTextStyle(heading, 'heading1'))).toBe('# Hel|lo')
    expect(shown(setTextStyle(heading, 'heading2'))).toBe('## Hel|lo')
    expect(shown(setTextStyle(heading, 'normal'))).toBe('Hel|lo')
  })

  it('writes the parser’s mark for every style', () => {
    expect(setTextStyle(at('A|'), 'title').value).toBe('= A')
    expect(setTextStyle(at('= A|'), 'subtitle').value).toBe('== A')
    expect(setTextStyle(at('== A|'), 'heading3').value).toBe('### A')
    expect(setTextStyle(at('### A|'), 'normal').value).toBe('A')
    expect(activeFormats(at('== A|')).block).toBe('subtitle')
    parsesCleanly(setTextStyle(at('A|'), 'title'))
  })

  it('keeps list items as lists for normal text, and turns them into headings', () => {
    expect(setTextStyle(at('«- a\n# b»'), 'normal').value).toBe('- a\nb')
    expect(setTextStyle(at('«- a\nb»'), 'heading2').value).toBe('## a\n## b')
    expect(shown(setTextStyle(at('«- a\n# b\n# c»'), 'normal'))).toBe('«- a\nb\nc»')
  })

  it('leaves table and fence lines alone', () => {
    expect(setTextStyle(at('«:::center\nHi\n:::\n{{quotePricing}}»'), 'heading1').value).toBe(
      ':::center\n# Hi\n:::\n{{quotePricing}}',
    )
  })
})

describe('setAlignment', () => {
  it('wraps the whole paragraph in ::: lines and changes or removes them', () => {
    const centered = setAlignment(at('Top\n\nLine one\nLi|ne two\n\nEnd'), 'center')
    expect(shown(centered)).toBe('Top\n\n:::center\nLine one\nLi|ne two\n:::\n\nEnd')
    parsesCleanly(centered)
    const right = setAlignment(centered, 'right')
    expect(shown(right)).toBe('Top\n\n:::right\nLine one\nLi|ne two\n:::\n\nEnd')
    expect(shown(setAlignment(right, 'left'))).toBe('Top\n\nLine one\nLi|ne two\n\nEnd')
  })

  it('aligns the logo on its own line', () => {
    const logo = setAlignment(at('{{logo}}|\n\nHello'), 'center')
    expect(logo.value).toBe(':::center\n{{logo}}\n:::\n\nHello')
    expect(parseTemplateBody(logo.value).segments[0]).toEqual({
      kind: 'paragraph',
      align: 'center',
      parts: [{ kind: 'token', token: 'logo' }],
    })
  })

  it('changes nothing when left-aligning plain text', () => {
    expect(setAlignment(at('Hi|'), 'left')).toEqual(at('Hi|'))
  })
})

describe('applyColor', () => {
  it('colors, recolors and uncolors the selection', () => {
    const red = applyColor(at('A «total» due'), 'red')
    expect(shown(red)).toBe('A [«total»]{red} due')
    expect(shown(applyColor(red, 'blue'))).toBe('A [«total»]{blue} due')
    expect(shown(applyColor(red, null))).toBe('A «total» due')
  })

  it('writes, reads and lists custom hex colors', () => {
    const warm = applyColor(at('A «total» due'), '#ff8000')
    expect(shown(warm)).toBe('A [«total»]{#ff8000} due')
    parsesCleanly(warm)
    expect(colorAround(warm)).toBe('#ff8000')
    expect(shown(applyColor(warm, 'red'))).toBe('A [«total»]{red} due')
    expect(colorAround(at('A «total» due'))).toBeNull()
    expect(customColorsIn('[a]{#FF8000} [b]{red}\n- [c]{#123456} [d]{#ff8000}')).toEqual([
      '#ff8000',
      '#123456',
    ])
    expect(customColorsIn('a\\]{#123456} and x]{#abcdef}')).toEqual([])
  })
})

describe('links', () => {
  /** Opens the link bar on a selection and saves it with this text and address. */
  const saveLink = (selection: TextSelection, text: string, href: string | null) => {
    const draft = linkDraftAt(selection)
    if (!draft) {
      throw new Error('No link can go here')
    }
    return placeLink(selection.value, draft, text, href)
  }

  it('starts with the selected words, which can be changed', () => {
    expect(linkDraftAt(at('See «our site».'))).toMatchObject({ text: 'our site', href: '' })
    const linked = saveLink(at('See «our site».'), 'our shop', 'https://example.com/a_(b)')
    expect(shown(linked)).toBe('See [our shop](https://example.com/a_(b))|.')
    parsesCleanly(linked)
  })

  it('adds typed text at the caret, or the address when the text is empty', () => {
    expect(linkDraftAt(at('Mail us|'))).toMatchObject({ text: '' })
    expect(shown(saveLink(at('Mail |'), 'us', 'mailto:a@b.example'))).toBe(
      'Mail [us](mailto:a@b.example)|',
    )
    expect(shown(saveLink(at('Mail |'), ' ', 'mailto:a@b.example'))).toBe(
      'Mail [mailto:a@b.example](mailto:a@b.example)|',
    )
    expect(shown(saveLink(at('|'), 'Site', 'https://a.co'))).toBe('[Site](https://a.co)|')
  })

  it('edits or removes the link the selection is in', () => {
    const value = 'See [our **big** site](https://a.co) now'
    expect(linkDraftAt(at('See [our **b|ig** site](https://a.co) now'))).toEqual({
      start: 4,
      end: 36,
      text: 'our **big** site',
      href: 'https://a.co',
    })
    const draft = linkDraftAt({ value, start: 10, end: 10 })
    expect(draft && placeLink(value, draft, 'our site', 'https://b.co').value).toBe(
      'See [our site](https://b.co) now',
    )
    expect(draft && shown(placeLink(value, draft, '', null))).toBe('See our **big** site| now')
  })

  it('makes a new link with the caret just after one, so links can sit side by side', () => {
    const after = saveLink(at('See «site»'), 'site', 'https://a.co')
    expect(linkDraftAt(after)).toMatchObject({ text: '', href: '' })
    expect(shown(saveLink(after, ' and shop', 'https://b.co'))).toBe(
      'See [site](https://a.co)[and shop](https://b.co)|',
    )
  })

  it('escapes typed brackets and backslashes that would break the link', () => {
    for (const text of ['Q1]', 'see [1', 'C:\\']) {
      const linked = saveLink(at('|'), text, 'https://a.co')
      parsesCleanly(linked)
      expect(parseTemplateBody(linked.value).segments).toMatchObject([
        { parts: [{ text, marks: { href: 'https://a.co' } }] },
      ])
    }
    expect(saveLink(at('|'), 'Q[1]', 'https://a.co').value).toBe('[Q[1]](https://a.co)')
  })

  it('refuses addresses the parser would not read as one link', () => {
    expect(linkAddressProblem('https://a.co/a_(b)')).toBeNull()
    expect(linkAddressProblem('javascript:alert(1)')).toContain('https://')
    expect(linkAddressProblem('https://a.co/?q={{customerName}}')).toContain('variables')
    expect(linkAddressProblem('https://a.co/x)')).toContain('unmatched')
    expect(linkAddressProblem('https://a.co/(')).toContain('unmatched')
  })

  it('refuses a selection that cuts through a link', () => {
    expect(linkDraftAt(at('go [our «site](https://a.co) no»w'))).toBeNull()
  })

  it('takes the first line of words and refuses table and fence lines', () => {
    expect(linkDraftAt(at('# «Hello\n- there»'))).toMatchObject({ text: 'Hello' })
    expect(linkDraftAt(at('{{quotePricing}}|'))).toBeNull()
    expect(linkDraftAt(at(':::center|'))).toBeNull()
    expect(linkDraftAt(at('«\n\n»'))).toBeNull()
  })
})

describe('insertToken', () => {
  it('puts a value token at the caret and a table token on its own line', () => {
    expect(shown(insertToken(at('Hi |!'), 'customerName', false))).toBe('Hi {{customerName}}|!')
    const table = insertToken(at('Prices: |below'), 'items', true)
    expect(shown(table)).toBe('Prices: \n{{items}}|\nbelow')
    parsesCleanly(table)
  })
})

describe('activeFormats', () => {
  it('reports the marks, line style and alignment around the caret', () => {
    expect(activeFormats(at(':::center\n- **bo|ld** and ++u++\n:::'))).toEqual({
      bold: true,
      italic: false,
      underline: false,
      block: 'bullet',
      align: 'center',
    })
    expect(activeFormats(at('***x*** ++u|++'))).toMatchObject({
      bold: false,
      underline: true,
    })
    expect(activeFormats(at('***«x»***'))).toMatchObject({ bold: true, italic: true })
  })
})

describe('edits that respect line marks', () => {
  it('keeps heading and list prefixes outside inline marks', () => {
    expect(shown(toggleInline(at('«# Title»'), 'bold'))).toBe('# **«Title»**')
    const list = toggleInline(at('«- one\n- two»'), 'italic')
    expect(list.value).toBe('- *one*\n- *two*')
    expect(parseTemplateBody(list.value).segments).toEqual([
      {
        kind: 'list',
        ordered: false,
        items: [
          [{ kind: 'text', text: 'one', marks: { italic: true } }],
          [{ kind: 'text', text: 'two', marks: { italic: true } }],
        ],
      },
    ])
  })

  it('marks each paragraph on its own, skipping blank, ::: and table lines', () => {
    const edited = toggleInline(at('«Hello\n\n:::center\nThere\n:::\n{{items}}\nEnd»'), 'bold')
    expect(edited.value).toBe('**Hello**\n\n:::center\n**There**\n:::\n{{items}}\n**End**')
    parsesCleanly(edited)
    expect(applyColor(at('«a\n\nb»'), 'red').value).toBe('[a]{red}\n\n[b]{red}')
  })

  it('underlines whole words, since ++ cannot open inside a word', () => {
    expect(toggleInline(at('He«ll»o there'), 'underline').value).toBe('++Hello++ there')
  })

  it('takes marks away when the caret is inside them, as the pressed button shows', () => {
    const caret = at('A **bo|ld** word')
    expect(activeFormats(caret).bold).toBe(true)
    expect(shown(toggleInline(caret, 'bold'))).toBe('A bo|ld word')
  })

  it('formats the whole word around a caret', () => {
    expect(shown(toggleInline(at('A wo|rd here'), 'bold'))).toBe('A **wo|rd** here')
  })

  it('handles text that starts with a blank line', () => {
    expect(toggleBlock(at('\n|Hi'), 'heading1').value).toBe('\n# Hi')
    expect(shown(toggleBlock(at('|\nHi'), 'bullet'))).toBe('- |\nHi')
  })

  it('leaves blank, ::: and table lines out of headings and lists', () => {
    const edited = toggleBlock(at('«one\n\n{{items}}\n:::center\ntwo\n:::»'), 'numbered')
    expect(edited.value).toBe('1. one\n\n{{items}}\n:::center\n2. two\n:::')
    parsesCleanly(edited)
  })
})

describe('alignment edge cases', () => {
  it('never nests ::: lines when the selection reaches into aligned text', () => {
    const edited = setAlignment(at('«Intro\n:::center\nMid»\n:::'), 'right')
    expect(edited.value).toBe(':::right\nIntro\n:::\n:::center\nMid\n:::')
    parsesCleanly(edited)
  })

  it('changes aligned text from its opening or closing line', () => {
    expect(setAlignment(at(':::cen|ter\nHi\n:::'), 'right').value).toBe(':::right\nHi\n:::')
    expect(setAlignment(at(':::center\nHi\n:|::'), 'left').value).toBe('Hi')
  })

  it('does nothing on a blank line or a table block', () => {
    expect(setAlignment(at('A\n|\nB'), 'center').value).toBe('A\n\nB')
    expect(setAlignment(at('{{ite|ms}}'), 'center').value).toBe('{{items}}')
  })
})

describe('insertToken on a list line', () => {
  it('replaces an empty list marker with the table token', () => {
    const edited = insertToken(at('Intro\n- |'), 'items', true)
    expect(edited.value).toBe('Intro\n{{items}}')
    parsesCleanly(edited)
  })
})
