import { describe, expect, it } from 'vitest'
import {
  DEFAULT_TEMPLATE_CONFIG,
  diagnoseTemplateText,
  expandTemplateText,
  templateUsesToken,
  parseTemplateBody,
  type TemplateToken,
} from './model'

describe('parseTemplateBody', () => {
  it('accepts the default body without diagnostics', () => {
    const parsed = parseTemplateBody(DEFAULT_TEMPLATE_CONFIG.body)
    expect(parsed.diagnostics).toEqual([])
    expect(parsed.segments).toEqual([
      { kind: 'paragraph', parts: [{ kind: 'token', token: 'logo' }] },
      {
        kind: 'paragraph',
        parts: [{ kind: 'text', text: 'Thank you for the opportunity to quote your project.' }],
      },
      {
        kind: 'paragraph',
        parts: [
          { kind: 'text', text: 'Quote ' },
          { kind: 'token', token: 'quoteReference' },
          { kind: 'text', text: '\nValid through ' },
          { kind: 'token', token: 'expirationDate' },
          { kind: 'text', text: '\n' },
          { kind: 'token', token: 'senderName' },
          { kind: 'text', text: '\n' },
          { kind: 'token', token: 'senderAddress' },
          { kind: 'text', text: '\n' },
          { kind: 'token', token: 'senderEmail' },
        ],
      },
      {
        kind: 'paragraph',
        parts: [
          { kind: 'text', text: 'Bill to:\n' },
          { kind: 'token', token: 'customerName' },
          { kind: 'text', text: '\n' },
          { kind: 'token', token: 'customerAddress' },
        ],
      },
      { kind: 'block', block: 'quotePricing' },
    ])
  })

  it('flags unknown tokens with the nearest suggestion', () => {
    const parsed = parseTemplateBody('Hi {{customerNam}}!')
    expect(parsed.diagnostics).toHaveLength(1)
    expect(parsed.diagnostics[0]!.suggestion).toBe('{{customerName}}')
  })

  it('never suggests a retired block for a typo, though it still reads one', () => {
    const typo = parseTemplateBody('{{costBreakdow}}')
    expect(typo.diagnostics).toHaveLength(1)
    expect(typo.diagnostics[0]!.suggestion).not.toBe('{{costBreakdown}}')
    expect(parseTemplateBody('{{pricingSummar}}').diagnostics[0]!.suggestion).not.toBe(
      '{{pricingSummary}}',
    )
    expect(parseTemplateBody('{{costBreakdown}}').diagnostics).toEqual([])
  })

  it('requires table tokens to sit alone on their line', () => {
    const parsed = parseTemplateBody('See the {{items}} below.')
    expect(parsed.segments.every((segment) => segment.kind !== 'block')).toBe(true)
    expect(parsed.diagnostics[0]!.message).toContain('must sit alone on their own line')
  })

  it('reports unclosed braces with a line number', () => {
    const parsed = parseTemplateBody('Fine line.\nBroken {{here')
    expect(parsed.diagnostics[0]!.line).toBe(2)
    expect(parsed.diagnostics[0]!.message).toContain('unclosed')
  })

  it('points to the malformed token after earlier valid tokens', () => {
    const parsed = parseTemplateBody(
      DEFAULT_TEMPLATE_CONFIG.body.replace('{{quotePricing}}', '{{items}'),
    )
    expect(parsed.diagnostics).toEqual([
      {
        line: 15,
        column: 0,
        message: 'There is unclosed template syntax — every `{{` needs a matching `}}`.',
      },
    ])
  })

  it('does not label every parser error as an unclosed token', () => {
    const parsed = parseTemplateBody('Quote {{quoteReference}}\n{{unknown!}}')
    expect(parsed.diagnostics[0]).toMatchObject({ line: 2, column: 0 })
    expect(parsed.diagnostics[0]!.message).toContain('Invalid template syntax')
  })

  it('rejects logic helpers, dotted paths, and triple braces', () => {
    expect(parseTemplateBody('{{#each x}}{{/each}}').diagnostics[0]!.message).toContain(
      'Logic helpers',
    )
    expect(parseTemplateBody('{{customer.name}}').diagnostics[0]!.message).toContain('Dotted paths')
    expect(parseTemplateBody('{{{note}}}').diagnostics[0]!.message).toContain('Triple braces')
  })

  it('accepts only the plain {{name}} spelling, as subject and footer do', () => {
    for (const spelling of ['{{~customerName~}}', '{{this.customerName}}', '{{./customerName}}']) {
      const body = `Hello ${spelling}`
      expect(parseTemplateBody(body).diagnostics).toEqual([
        { line: 1, column: 6, message: 'Use a plain token such as {{customerName}}.' },
      ])
      expect(diagnoseTemplateText(body)).toEqual(parseTemplateBody(body).diagnostics)
      expect(templateUsesToken({ ...DEFAULT_TEMPLATE_CONFIG, body }, 'customerName')).toBe(false)
      expect(
        expandTemplateText(body, { customerName: 'Acme' } as Record<TemplateToken, string>),
      ).toBe(body)
    }
  })

  it('rejects partials, comments and token arguments rather than dropping them', () => {
    for (const [body, message] of [
      ['Intro\n{{> header}}', "Partials like {{> name}} aren't supported — use plain tokens."],
      ['Intro\n{{! internal note }}', "Handlebars comments {{! }} aren't supported — remove them."],
      [
        'Intro\n{{customerName upper}}',
        "Tokens can't take arguments — write a single name inside {{ }}.",
      ],
    ]) {
      const parsed = parseTemplateBody(body!)
      expect(parsed.diagnostics).toEqual([{ line: 2, column: 0, message }])
      expect(parsed.segments).toEqual([
        { kind: 'paragraph', parts: [{ kind: 'text', text: 'Intro' }] },
      ])
    }
  })

  it('repeats blocks and interleaves prose freely', () => {
    const parsed = parseTemplateBody('{{items}}\n\nPS. Thanks {{customerName}}!\n\n{{charges}}')
    expect(parsed.segments.filter((segment) => segment.kind === 'block')).toEqual([
      { kind: 'block', block: 'items' },
      { kind: 'block', block: 'charges' },
    ])
  })
})

describe('diagnoseTemplateText', () => {
  it('accepts prose with inline tokens and rejects blocks and unknowns', () => {
    expect(diagnoseTemplateText('Quote {{quoteReference}} from {{senderName}}')).toEqual([])
    expect(diagnoseTemplateText('{{items}}')[0]!.message).toContain("can't be used here")
    expect(diagnoseTemplateText('Hi {{customerNam}}')[0]!.suggestion).toBe('{{customerName}}')
  })

  it('points to an incomplete token after a valid one', () => {
    expect(diagnoseTemplateText('Quote {{quoteReference}} from {{senderName}')[0]).toMatchObject({
      line: 1,
      column: 30,
    })
  })

  it('rejects token syntax that prose expansion cannot render', () => {
    expect(diagnoseTemplateText('{{customerName foo}}')[0]!.message).toContain('arguments')
    expect(diagnoseTemplateText('{{customerName.foo}}')[0]!.message).toContain('Dotted paths')
    expect(diagnoseTemplateText('{{{customerName}}}')[0]!.message).toContain('Triple braces')
    expect(diagnoseTemplateText('{{~customerName~}}')).not.toEqual([])
    expect(diagnoseTemplateText('{{this.customerName}}')).not.toEqual([])
  })

  it('has no token for the due date, which is the shop’s own and never the customer’s', () => {
    expect(diagnoseTemplateText('{{dueDate}}')[0]!.message).toContain('Unknown token')
  })
})

describe('expandTemplateText', () => {
  it('expands only allowlisted tokens', () => {
    const tokens: Record<TemplateToken, string> = {
      quoteReference: 'Q-42',
      revision: '1',
      createdDate: 'Sep 22, 2026',
      expirationDate: 'Sep 29, 2026',
      senderName: 'Tool Shop',
      senderAddress: '1 Main St',
      senderEmail: 'quotes@example.com',
      customerName: '<Acme & Sons>',
      customerContact: 'Ada',
      customerEmail: 'ada@example.com',
      customerPhone: '',
      customerAddress: '2 Oak Ave',
      grandTotal: '$25.00',
      note: '',
      paymentLink: 'https://quotes.example.com/pay/abc',
    }
    expect(expandTemplateText('{{quoteReference}} for {{customerName}} {{script}}', tokens)).toBe(
      'Q-42 for <Acme & Sons> {{script}}',
    )
    expect(diagnoseTemplateText('Quote {{ quoteReference }}')).toEqual([])
    expect(expandTemplateText('Quote {{ quoteReference }}', tokens)).toBe('Quote Q-42')
    expect(diagnoseTemplateText('Pay at {{paymentLink}}')).toEqual([])
    expect(expandTemplateText('Pay at {{paymentLink}}', tokens)).toBe(
      'Pay at https://quotes.example.com/pay/abc',
    )
  })

  it('reads tokens the way validation does', () => {
    const tokens = { quoteReference: 'Q-42' } as Record<TemplateToken, string>
    expect(expandTemplateText('Quote {{quoteReference}}\nThanks', tokens)).toBe(
      'Quote Q-42\nThanks',
    )
    expect(diagnoseTemplateText('Write \\{{quoteReference}} literally')).toEqual([])
    expect(expandTemplateText('Write \\{{quoteReference}} literally', tokens)).toBe(
      'Write {{quoteReference}} literally',
    )
    expect(expandTemplateText('Broken {{quoteReference', tokens)).toBe('Broken {{quoteReference')
  })
})

describe('templateUsesToken', () => {
  const config = { ...DEFAULT_TEMPLATE_CONFIG, body: 'Hello', subject: 'Quote', footer: '' }

  it('finds a token in the subject, body or footer, however it is spaced', () => {
    expect(templateUsesToken({ ...config, body: 'Pay at {{ paymentLink }}' }, 'paymentLink')).toBe(
      true,
    )
    expect(templateUsesToken({ ...config, subject: 'Pay {{paymentLink}}' }, 'paymentLink')).toBe(
      true,
    )
    expect(templateUsesToken({ ...config, footer: '{{paymentLink}}' }, 'paymentLink')).toBe(true)
  })

  it('does not mistake a longer token or plain text for it', () => {
    expect(templateUsesToken(config, 'paymentLink')).toBe(false)
    expect(
      templateUsesToken({ ...config, body: 'paymentLink {{paymentLinks}}' }, 'paymentLink'),
    ).toBe(false)
    expect(templateUsesToken({ ...config, body: 'Use \\{{paymentLink}}' }, 'paymentLink')).toBe(
      false,
    )
  })
})
