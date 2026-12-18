import { describe, expect, it } from 'vitest'
import type { QuotePresentationModel } from './presentation'
import { listItemRuns, paragraphContent, runStyle, textRuns } from './rendering'
import { sampleQuotePresentationFor } from './sample'

const url = 'https://quotes.example.com/pay/abc'
const withLink: QuotePresentationModel = {
  ...sampleQuotePresentationFor('single'),
  paymentUrl: url,
}
const withoutLink: QuotePresentationModel = { ...withLink, paymentUrl: null }
const link = { kind: 'token', token: 'paymentLink' } as const
const text = (value: string) => ({ kind: 'text', text: value }) as const

describe('paragraphContent', () => {
  it('prints the quote’s expiry date', () => {
    const expires = { kind: 'token', token: 'expirationDate' } as const
    expect(paragraphContent([text('Valid through '), expires], withLink)).toEqual([
      { kind: 'text', runs: [{ text: 'Valid through Sep 29, 2026' }] },
    ])
  })

  it('keeps a paragraph without a link as one run', () => {
    expect(paragraphContent([text('Hello '), text('there')], withLink)).toEqual([
      { kind: 'text', runs: [{ text: 'Hello there' }] },
    ])
  })

  it('draws the link inside its sentence', () => {
    expect(paragraphContent([text('Pay at '), link, text(' today.')], withLink)).toEqual([
      {
        kind: 'text',
        runs: [{ text: 'Pay at ' }, { text: url, href: url }, { text: ' today.' }],
      },
    ])
  })

  it('trims a link that stands alone between blank lines', () => {
    expect(paragraphContent([text('\n\n'), link, text('\n\n')], withLink)).toEqual([
      { kind: 'text', runs: [{ text: url, href: url }] },
    ])
  })

  it('reads the link as nothing when there is none, dropping an empty paragraph', () => {
    expect(paragraphContent([link], withoutLink)).toEqual([])
    expect(paragraphContent([text('Pay at '), link], withoutLink)).toEqual([
      { kind: 'text', runs: [{ text: 'Pay at' }] },
    ])
  })
})

describe('textRuns', () => {
  it('draws a footer link as a link', () => {
    expect(textRuns('Pay at {{ paymentLink }} or call us.', withLink)).toEqual([
      { text: 'Pay at ' },
      { text: url, href: url },
      { text: ' or call us.' },
    ])
  })

  it('expands the footer as plain text when there is no link', () => {
    expect(textRuns('Pay at {{paymentLink}}. Rev {{revision}}', withoutLink)).toEqual([
      { text: 'Pay at . Rev 1' },
    ])
  })
})

describe('formatted runs', () => {
  const bold = { bold: true } as const

  it('carries marks onto token values and joins text in the same style', () => {
    const name = { kind: 'token', token: 'customerName', marks: bold } as const
    expect(
      paragraphContent(
        [text('Dear '), { kind: 'text', text: 'dear ', marks: bold }, name],
        withLink,
      ),
    ).toEqual([
      {
        kind: 'text',
        runs: [{ text: 'Dear ' }, { text: 'dear Acme Manufacturing', bold: true }],
      },
    ])
  })

  it('keeps an author link and a payment link as separate runs', () => {
    const site = { kind: 'text', text: 'our site', marks: { href: 'https://example.com' } } as const
    expect(paragraphContent([site, text(' or '), link], withLink)).toEqual([
      {
        kind: 'text',
        runs: [
          { text: 'our site', href: 'https://example.com' },
          { text: ' or ' },
          { text: url, href: url },
        ],
      },
    ])
  })

  it('formats the footer', () => {
    expect(textRuns('**Thanks** to [us](mailto:a@example.com)', withoutLink)).toEqual([
      { text: 'Thanks', bold: true },
      { text: ' to ' },
      { text: 'us', href: 'mailto:a@example.com' },
    ])
  })

  it('drops list items that come out empty', () => {
    const note = { kind: 'token', token: 'note' } as const
    const model = { ...withLink, customerNote: null }
    expect(listItemRuns([[text('One')], [note], [text(' Two ')]], model)).toEqual([
      [{ text: 'One' }],
      [{ text: 'Two' }],
    ])
  })

  it('styles marks with palette colors', () => {
    expect(
      runStyle({ text: 'x', bold: true, italic: true, underline: true, color: 'green' }),
    ).toEqual({
      fontWeight: 700,
      fontStyle: 'italic',
      textDecoration: 'underline',
      color: '#15803d',
    })
  })
})
