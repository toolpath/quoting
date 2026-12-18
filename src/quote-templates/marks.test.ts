import { describe, expect, it } from 'vitest'
import {
  diagnoseTemplateFooter,
  isTemplateLinkAddress,
  parseTemplateBody,
  parseTemplateFooter,
  type TemplateSegment,
} from './model'

const segments = (body: string): Array<TemplateSegment> => {
  const parsed = parseTemplateBody(body)
  expect(parsed.diagnostics).toEqual([])
  return parsed.segments
}

const parts = (body: string) => {
  const [first] = segments(body)
  return first!.kind === 'paragraph' ? first!.parts : []
}

const messages = (body: string): Array<string> =>
  parseTemplateBody(body).diagnostics.map((diagnostic) => diagnostic.message)

describe('inline marks', () => {
  it('reads bold, italic and underline', () => {
    expect(parts('Hi **bold** *italic* ++under++ end')).toEqual([
      { kind: 'text', text: 'Hi ' },
      { kind: 'text', text: 'bold', marks: { bold: true } },
      { kind: 'text', text: ' ' },
      { kind: 'text', text: 'italic', marks: { italic: true } },
      { kind: 'text', text: ' ' },
      { kind: 'text', text: 'under', marks: { underline: true } },
      { kind: 'text', text: ' end' },
    ])
  })

  it('nests marks, including three stars for bold italic', () => {
    expect(parts('***both*** **a *b* c**')).toEqual([
      { kind: 'text', text: 'both', marks: { bold: true, italic: true } },
      { kind: 'text', text: ' ' },
      { kind: 'text', text: 'a ', marks: { bold: true } },
      { kind: 'text', text: 'b', marks: { bold: true, italic: true } },
      { kind: 'text', text: ' c', marks: { bold: true } },
    ])
  })

  it('marks a token inside a mark, never its value', () => {
    expect(parts('Dear **{{customerName}}**,')).toEqual([
      { kind: 'text', text: 'Dear ' },
      { kind: 'token', token: 'customerName', marks: { bold: true } },
      { kind: 'text', text: ',' },
    ])
  })

  it('leaves unclosed and spaced marks as text', () => {
    expect(parts('2 * 3 and **open and a+b')).toEqual([
      { kind: 'text', text: '2 * 3 and **open and a+b' },
    ])
  })

  it('reads escapes as the literal character', () => {
    expect(parts('\\*not italic\\* and C:\\files')).toEqual([
      { kind: 'text', text: '*not italic* and C:\\files' },
    ])
    expect(segments('\\- not a list\n\\# not a heading')).toEqual([
      { kind: 'paragraph', parts: [{ kind: 'text', text: '- not a list\n# not a heading' }] },
    ])
  })

  it('reads typed links and colors, with marks inside them', () => {
    expect(parts('See [our **site**](https://example.com/a) in [red]{red}.')).toEqual([
      { kind: 'text', text: 'See ' },
      { kind: 'text', text: 'our ', marks: { href: 'https://example.com/a' } },
      { kind: 'text', text: 'site', marks: { bold: true, href: 'https://example.com/a' } },
      { kind: 'text', text: ' in ' },
      { kind: 'text', text: 'red', marks: { color: 'red' } },
      { kind: 'text', text: '.' },
    ])
    expect(parts('[Email us](mailto:shop@example.com)')).toEqual([
      { kind: 'text', text: 'Email us', marks: { href: 'mailto:shop@example.com' } },
    ])
  })

  it('keeps parentheses inside a link address', () => {
    expect(parts('[Foo](https://en.wikipedia.workspace/wiki/Foo_(bar)) and \\(x\\)')).toEqual([
      {
        kind: 'text',
        text: 'Foo',
        marks: { href: 'https://en.wikipedia.workspace/wiki/Foo_(bar)' },
      },
      { kind: 'text', text: ' and (x)' },
    ])
  })

  it('never underlines inside a word', () => {
    expect(parts('C++ and C++ beat A++B and C++D')).toEqual([
      { kind: 'text', text: 'C++ and C++ beat A++B and C++D' },
    ])
  })

  it('nests parentheses and skips escaped ones in a link address', () => {
    expect(parts('[a](https://example.com/(b_(c))_\\)d)')).toEqual([
      { kind: 'text', text: 'a', marks: { href: 'https://example.com/(b_(c))_)d' } },
    ])
  })

  it('leaves a span whose target is never closed as text', () => {
    expect(parts('[a](https://example.com and [b]{red')).toEqual([
      { kind: 'text', text: '[a](https://example.com and [b]{red' },
    ])
  })

  it('never ends a target on a later line', () => {
    expect(parts('[a](https://example.com\nmore)')).toEqual([
      { kind: 'text', text: '[a](https://example.com\nmore)' },
    ])
  })

  // Far past where a scan per unclosed span would take seconds, so the margin is not the hardware's.
  it('reads long runs of mark characters quickly', () => {
    for (const run of ['[', '*', '+', '[](', '[]{']) {
      const started = performance.now()
      parseTemplateBody(run.repeat(Math.floor(40_000 / run.length)))
      expect(performance.now() - started).toBeLessThan(1000)
    }
  })

  it('leaves brackets that are not a link or color as text', () => {
    expect(parts('Option [A] (see below) and [B]')).toEqual([
      { kind: 'text', text: 'Option [A] (see below) and [B]' },
    ])
  })
})

describe('line marks', () => {
  it('reads titles, subtitles and three heading levels', () => {
    const styles = segments('= A\n\n== B\n\n### C\n\n\\= not a title\n\n=== not one either')
    expect(styles.map((segment) => ('style' in segment ? segment.style : undefined))).toEqual([
      'title',
      'subtitle',
      'heading3',
      undefined,
      undefined,
    ])
    expect(styles[3]).toEqual({
      kind: 'paragraph',
      parts: [{ kind: 'text', text: '= not a title' }],
    })
  })

  it('reads headings', () => {
    expect(segments('# Quote\n## For **{{customerName}}**')).toEqual([
      { kind: 'paragraph', style: 'heading1', parts: [{ kind: 'text', text: 'Quote' }] },
      {
        kind: 'paragraph',
        style: 'heading2',
        parts: [
          { kind: 'text', text: 'For ' },
          { kind: 'token', token: 'customerName', marks: { bold: true } },
        ],
      },
    ])
  })

  it('groups bullet and numbered items into lists', () => {
    expect(segments('Intro\n- one\n- **two**\n3. three\n4. four\nAfter')).toEqual([
      { kind: 'paragraph', parts: [{ kind: 'text', text: 'Intro' }] },
      {
        kind: 'list',
        ordered: false,
        items: [
          [{ kind: 'text', text: 'one' }],
          [{ kind: 'text', text: 'two', marks: { bold: true } }],
        ],
      },
      {
        kind: 'list',
        ordered: true,
        start: 3,
        items: [[{ kind: 'text', text: 'three' }], [{ kind: 'text', text: 'four' }]],
      },
      { kind: 'paragraph', parts: [{ kind: 'text', text: 'After' }] },
    ])
  })

  it('never reads a token value as a line mark', () => {
    expect(segments('{{customerAddress}}')).toEqual([
      { kind: 'paragraph', parts: [{ kind: 'token', token: 'customerAddress' }] },
    ])
  })

  it('aligns everything between ::: lines, including the logo', () => {
    expect(segments(':::center\n{{logo}}\n\n# Quote\n- item\n:::\n\nLeft')).toEqual([
      { kind: 'paragraph', align: 'center', parts: [{ kind: 'token', token: 'logo' }] },
      {
        kind: 'paragraph',
        align: 'center',
        style: 'heading1',
        parts: [{ kind: 'text', text: 'Quote' }],
      },
      { kind: 'list', align: 'center', ordered: false, items: [[{ kind: 'text', text: 'item' }]] },
      { kind: 'paragraph', parts: [{ kind: 'text', text: 'Left' }] },
    ])
  })

  it('keeps table blocks between paragraphs and lists', () => {
    expect(segments('- one\n{{items}}\nThanks')).toEqual([
      { kind: 'list', ordered: false, items: [[{ kind: 'text', text: 'one' }]] },
      { kind: 'block', block: 'items' },
      { kind: 'paragraph', parts: [{ kind: 'text', text: 'Thanks' }] },
    ])
  })
})

describe('mark diagnostics', () => {
  it('refuses links that are not https or mailto, or that use a token', () => {
    expect(messages('[x](javascript:alert(1))')).toEqual([
      'Links must start with https:// or mailto:.',
    ])
    expect(messages('[x](http://example.com)')).toEqual([
      'Links must start with https:// or mailto:.',
    ])
    expect(messages('[x]({{senderEmail}})')).toEqual([
      'Type the link address out — tokens can’t go inside ( ).',
    ])
    expect(messages('[Pay {{paymentLink}}](https://example.com)')).toEqual([
      '{{paymentLink}} is already a link — put it outside [ ].',
    ])
  })

  it('refuses unknown colors, with the place and length of the mark', () => {
    const parsed = parseTemplateBody('Hi\nThe [total]{pink} is due.')
    expect(parsed.diagnostics).toEqual([
      {
        line: 2,
        column: 4,
        length: 13,
        message:
          'Unknown color — use one of gray, red, orange, green, blue, purple, or six hex digits such as #ff0000.',
      },
    ])
  })

  it('reads six-digit hex colors, lowercased, and refuses other color text', () => {
    expect(parts('[Pay]{#FF8000} now')).toEqual([
      { kind: 'text', text: 'Pay', marks: { color: '#ff8000' } },
      { kind: 'text', text: ' now' },
    ])
    for (const bad of ['[a]{#f80}', '[a]{#ff800g}', '[a]{ff8000}', '[a]{#ff8000;x:y}']) {
      expect(parseTemplateBody(bad).diagnostics).toHaveLength(1)
    }
  })

  it('refuses unbalanced or unknown alignment lines', () => {
    expect(messages(':::center\nHi')).toEqual(['Add a ::: line to end the :::center text.'])
    expect(messages('Hi\n:::')).toEqual(['This ::: has no :::center or :::right to end.'])
    for (const fence of [':::left', ':::Center', ':::center now']) {
      expect(messages(`${fence}\nHi`)).toEqual([
        'Use :::center or :::right to align text, and ::: to end it.',
      ])
    }
    expect(messages(':::center\n:::right\n:::')).toEqual([
      'End the aligned text with ::: before starting another.',
    ])
  })

  it('refuses aligned table blocks and a logo in a heading or list', () => {
    expect(messages(':::center\n{{items}}\n:::')).toEqual([
      'Quote sections can’t be aligned — move it outside ::: lines.',
    ])
    expect(messages('# {{logo}} Quote\n- {{logo}}')).toEqual([
      'Put {{logo}} on its own line, outside headings and lists.',
      'Put {{logo}} on its own line, outside headings and lists.',
    ])
  })
})

describe('footer marks', () => {
  it('reads inline marks but not line marks', () => {
    expect(parseTemplateFooter('# **{{senderName}}** · [site](https://example.com)').parts).toEqual(
      [
        { kind: 'text', text: '# ' },
        { kind: 'token', token: 'senderName', marks: { bold: true } },
        { kind: 'text', text: ' · ' },
        { kind: 'text', text: 'site', marks: { href: 'https://example.com' } },
      ],
    )
  })

  it('diagnoses tokens and marks together', () => {
    expect(
      diagnoseTemplateFooter('{{logo}} [x](ftp://example.com)').map((item) => item.message),
    ).toEqual(['Unknown token {{logo}}.', 'Links must start with https:// or mailto:.'])
  })
})

describe('isTemplateLinkAddress', () => {
  it('accepts only https pages and mailto addresses', () => {
    expect(isTemplateLinkAddress('https://example.com/pay?x=1')).toBe(true)
    expect(isTemplateLinkAddress('mailto:shop@example.com')).toBe(true)
    expect(isTemplateLinkAddress('http://example.com')).toBe(false)
    expect(isTemplateLinkAddress('javascript:alert(1)')).toBe(false)
    expect(isTemplateLinkAddress('https://exa mple.com')).toBe(false)
    expect(isTemplateLinkAddress('example.com')).toBe(false)
  })
})
