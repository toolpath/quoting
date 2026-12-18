import { inflateSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { DEFAULT_TEMPLATE_CONFIG } from './model'
import type { QuotePresentationModel } from './presentation'
import { renderQuoteEmail } from './quote-email'
import { renderQuotePdf } from './quote-pdf'
import { sampleQuotePresentationFor } from './sample'

const winAnsi = new TextDecoder('windows-1252')

/**
 * The text a PDF draws, one drawn run per entry in page order. A run ending in a space joins the
 * next one, since the renderer breaks runs between words.
 */
const pdfLines = (pdf: Buffer): Array<string> => {
  const runs: Array<string> = []
  for (const stream of pdf.toString('latin1').matchAll(/stream\n([\s\S]*?)\nendstream/g)) {
    let content: string
    try {
      content = inflateSync(Buffer.from(stream[1]!, 'latin1')).toString('latin1')
    } catch (_error) {
      continue
    }
    for (const show of content.matchAll(/\[([^\]]*)\]\s*TJ|<([0-9a-fA-F]*)>\s*Tj/g)) {
      const hexes =
        show[1] === undefined
          ? [show[2]!]
          : [...show[1].matchAll(/<([0-9a-fA-F]*)>/g)].map((match) => match[1]!)
      runs.push(hexes.map((hex) => winAnsi.decode(Buffer.from(hex, 'hex'))).join(''))
    }
  }
  return runs.reduce<Array<string>>((lines, run) => {
    const last = lines.at(-1)
    if (last?.endsWith(' ') === true) {
      lines[lines.length - 1] = last + run
    } else {
      lines.push(run)
    }
    return lines
  }, [])
}

/** Every page drawing command a PDF holds, its compressed streams opened. */
const pdfContent = (pdf: Buffer): string =>
  [...pdf.toString('latin1').matchAll(/stream\n([\s\S]*?)\nendstream/g)]
    .map((stream) => {
      try {
        return inflateSync(Buffer.from(stream[1]!, 'latin1')).toString('latin1')
      } catch (_error) {
        return ''
      }
    })
    .join('\n')

const pdfImages = (pdf: Buffer): number =>
  pdf.toString('latin1').split('/Subtype /Image').length - 1

const model: QuotePresentationModel = {
  reference: 'Q-42',
  revisionNumber: 1,
  createdAt: '2026-09-22T00:00:00.000Z',
  expiresAt: null,
  sender: { name: 'Tool Shop', address: '1 Main St', email: 'quotes@example.com' },
  recipient: {
    name: '<Acme & Sons>',
    contact: 'Ada',
    email: 'ada@example.com',
    phone: null,
    address: null,
  },
  currency: 'USD',
  options: [
    {
      id: 'part',
      name: '<Widget>',
      kind: 'part',
      options: [
        { id: 'q1:d1', quantity: 2, delivery: '15 business days', total: 25, notes: [], parts: [] },
      ],
      rows: [],
    },
  ],
  additionalCharges: [],
  grandTotal: 25,
  customerNote: null,
}

/** The same part in two options: a line the customer chooses on, so the quote has no total. */
const withChoice: QuotePresentationModel = {
  ...model,
  options: [
    {
      ...model.options[0]!,
      name: 'Widget',
      options: [
        ...model.options[0]!.options,
        {
          id: 'q2:d1',
          quantity: 25,
          delivery: '15 business days',
          total: 275,
          notes: [],
          parts: [],
        },
      ],
    },
  ],
  grandTotal: null,
}

describe('quote renderers', () => {
  it('escapes customer data in email HTML', async () => {
    const email = await renderQuoteEmail({ config: DEFAULT_TEMPLATE_CONFIG, model })
    expect(email.html).toContain('&lt;Acme &amp; Sons&gt;')
    expect(email.html).not.toContain('<Widget>')
    expect(email.html).not.toContain('Quote prepared for')
    expect(email.text).toContain('Q-42')
  })

  it('says how long the quote stands, under its reference, in the default template', async () => {
    const email = await renderQuoteEmail({
      config: DEFAULT_TEMPLATE_CONFIG,
      model: { ...model, expiresAt: '2026-10-13T00:00:00.000Z' },
    })
    expect(email.text).toContain('Valid through Oct 13, 2026')
  })

  it('generates a PDF document', async () => {
    const pdf = await renderQuotePdf({ config: DEFAULT_TEMPLATE_CONFIG, model })
    const repeated = await renderQuotePdf({ config: DEFAULT_TEMPLATE_CONFIG, model })
    expect(pdf.subarray(0, 4).toString()).toBe('%PDF')
    expect(pdf.length).toBeGreaterThan(500)
    expect(repeated).toEqual(pdf)
  })

  it('shows part thumbnails beside names, once for a part offered in several options', async () => {
    const dataUrl =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC'
    const thumbnailUrls = { part: dataUrl }
    const itemEmail = await renderQuoteEmail({
      config: DEFAULT_TEMPLATE_CONFIG,
      model,
      thumbnailUrls,
    })
    const optionEmail = await renderQuoteEmail({
      config: DEFAULT_TEMPLATE_CONFIG,
      model: withChoice,
      thumbnailUrls,
    })
    expect(itemEmail.html).toContain(dataUrl)
    expect(optionEmail.html).toContain(dataUrl)
    expect(itemEmail.html).toContain('alt="&lt;Widget&gt; thumbnail"')
    expect(optionEmail.html).toContain('alt="Widget thumbnail"')

    const withoutImage = await renderQuotePdf({ config: DEFAULT_TEMPLATE_CONFIG, model })
    const withImage = await renderQuotePdf({
      config: DEFAULT_TEMPLATE_CONFIG,
      model,
      thumbnailUrls,
    })
    const optionWithImage = await renderQuotePdf({
      config: DEFAULT_TEMPLATE_CONFIG,
      model: withChoice,
      thumbnailUrls,
    })
    expect(pdfImages(withoutImage)).toBe(0)
    expect(pdfImages(withImage)).toBe(1)
    expect(pdfImages(optionWithImage)).toBe(1)
  })

  it('expands prose tokens in both outputs', async () => {
    const body = [
      'Prepared {{createdDate}}.',
      'Quote {{quoteReference}} rev {{revision}} for {{customerName}}.',
      'Total due: {{grandTotal}}.',
      'Valid through {{expirationDate}}',
    ].join('\n')
    const config = { ...DEFAULT_TEMPLATE_CONFIG, body }
    const email = await renderQuoteEmail({ config, model })
    expect(email.html).toContain('Prepared Sep 22, 2026.')
    expect(email.html).toContain('rev 1 for &lt;Acme &amp; Sons&gt;.')
    expect(email.html).toContain('Total due: $25.00')
    // An unset {{expirationDate}} expands to empty text.
    expect(email.html).toContain('.\nValid through</p>')
    const pdf = pdfLines(await renderQuotePdf({ config, model }))
    expect(pdf).toContain('Prepared Sep 22, 2026.')
    expect(pdf).toContain('Quote Q-42 rev 1 for <Acme & Sons>.')
    expect(pdf).toContain('Total due: $25.00.')
    expect(pdf).toContain('Valid through')
  })

  it('draws the payment link as a link inside its sentence', async () => {
    const config = { ...DEFAULT_TEMPLATE_CONFIG, body: 'Pay online at {{paymentLink}} today.' }
    const paymentUrl = 'https://quotes.example.com/pay/abc'
    const email = await renderQuoteEmail({ config, model: { ...model, paymentUrl } })
    expect(email.html).toMatch(
      /Pay online at (<!-- -->)?<a href="https:\/\/quotes\.example\.com\/pay\/abc"[^>]*>https:\/\/quotes\.example\.com\/pay\/abc<\/a>(<!-- -->)? today\./,
    )
    expect(email.text).toContain(paymentUrl)
    const [withLink, withoutLink] = await Promise.all([
      renderQuotePdf({ config, model: { ...model, paymentUrl } }),
      renderQuotePdf({ config, model }),
    ])
    expect(withLink.toString('latin1')).toContain('/URI (https://quotes.example.com/pay/abc)')
    expect(withoutLink.toString('latin1')).not.toContain('/URI')
  })

  it('draws a payment link in the footer as a link too', async () => {
    const config = { ...DEFAULT_TEMPLATE_CONFIG, footer: 'Pay at {{paymentLink}}' }
    const paymentUrl = 'https://quotes.example.com/pay/abc'
    const email = await renderQuoteEmail({ config, model: { ...model, paymentUrl } })
    expect(email.html).toContain(`<a href="${paymentUrl}"`)
    const pdf = await renderQuotePdf({ config, model: { ...model, paymentUrl } })
    expect(pdf.toString('latin1')).toContain(`/URI (${paymentUrl})`)
  })

  it('reads the payment link as nothing when there is no link to give', async () => {
    const config = { ...DEFAULT_TEMPLATE_CONFIG, body: 'Pay online at {{paymentLink}}' }
    const email = await renderQuoteEmail({ config, model: { ...model, paymentUrl: null } })
    expect(email.html).toContain('Pay online at')
    expect(email.html).not.toContain('<a ')
    expect(email.html).not.toContain('{{paymentLink}}')
  })

  it('renders the footer separately at the bottom of both outputs', async () => {
    const config = { ...DEFAULT_TEMPLATE_CONFIG, footer: 'Thank you for your business.' }
    const email = await renderQuoteEmail({ config, model })
    expect(email.html.indexOf('Thank you for the opportunity')).toBeLessThan(
      email.html.indexOf('Thank you for your business'),
    )
    expect(email.html).toContain('$25.00') // body total comes before the footer
    const pdf = pdfLines(await renderQuotePdf({ config, model }))
    expect(pdf.at(-1)).toBe('Thank you for your business.')
    expect(pdf.indexOf('$25.00')).toBeLessThan(pdf.length - 1)
  })

  it('renders email logos wherever body tokens appear', async () => {
    const logoUrl = 'cid:logo@quote'
    const hidden = await renderQuoteEmail({
      config: { ...DEFAULT_TEMPLATE_CONFIG, body: 'No logo here.' },
      model,
      logoUrl,
    })
    expect(hidden.html).not.toContain('alt="Organization logo"')

    const inline = await renderQuoteEmail({
      config: {
        ...DEFAULT_TEMPLATE_CONFIG,
        body: 'Before {{logo}} after\n\n{{quotePricing}}\n\n{{logo}}',
      },
      model,
      logoUrl,
    })
    const logos = [...inline.html.matchAll(/alt="Organization logo"/g)].map((match) => match.index)
    expect(logos).toHaveLength(2)
    expect(inline.html).toContain('src="cid:logo@quote"')
    expect(inline.html.indexOf('Before')).toBeLessThan(logos[0]!)
    expect(inline.html.indexOf('after')).toBeGreaterThan(logos[0]!)
    expect(inline.html.indexOf('Quantity')).toBeLessThan(logos[1]!)
    expect((await renderQuoteEmail({ config: DEFAULT_TEMPLATE_CONFIG, model })).html).not.toContain(
      'alt="Organization logo"',
    )
  })

  it('renders PDF logos in body order', async () => {
    const logoDataUrl =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC'
    const body = 'Before\n\n{{logo}}\n\n{{quotePricing}}'
    const [hidden, placed, repeated] = await Promise.all([
      renderQuotePdf({
        config: { ...DEFAULT_TEMPLATE_CONFIG, body: body.replace('{{logo}}', '') },
        model,
        logoDataUrl,
      }),
      renderQuotePdf({ config: { ...DEFAULT_TEMPLATE_CONFIG, body }, model, logoDataUrl }),
      renderQuotePdf({
        config: { ...DEFAULT_TEMPLATE_CONFIG, body: `${body}\n\n{{logo}}` },
        model,
        logoDataUrl,
      }),
    ])
    expect(pdfImages(hidden)).toBe(0)
    expect(pdfImages(placed)).toBe(1)
    expect(pdfLines(placed).indexOf('Before')).toBe(0)
    expect(repeated).not.toEqual(placed)
  })

  it('prices everything in the quote currency', async () => {
    const config = { ...DEFAULT_TEMPLATE_CONFIG, footer: 'Total due {{grandTotal}}' }
    const euros = { ...sampleQuotePresentationFor('single'), currency: 'EUR' }
    const email = await renderQuoteEmail({ config, model: euros })
    const pdf = pdfLines(await renderQuotePdf({ config, model: euros }))
    for (const price of ['€1,250.00', '€1,300.00', '€500.00', '€800.00', '€45.00', '€2,595.00']) {
      expect(email.html).toContain(price)
      expect(pdf).toContain(price)
    }
    expect(email.html).toContain('Total due €2,595.00')
    expect(pdf.at(-1)).toBe('Total due €2,595.00')
    expect(email.html).not.toMatch(/\$\d/)
    expect(pdf.filter((line) => line.includes('$'))).toEqual([])
  })
})

describe('formatted templates', () => {
  /** The PDF's lines, rejoining a styled run with the text after it, which starts a new run. */
  const pdfText = (pdf: Buffer): Array<string> =>
    pdfLines(pdf)
      .join('\n')
      .replace(/\n(?= )/g, '')
      .split('\n')
  const body = [
    ':::center',
    '{{logo}}',
    '',
    '# Quote for **{{customerName}}**',
    ':::',
    '',
    '## Next steps',
    '- *Review* the ++prices++',
    '- Write to [us](mailto:shop@example.com)',
    '',
    '3. Approve ***now***',
    '4. [Pay]{green} below',
    '',
    ':::right',
    'Thank you',
    ':::',
  ].join('\n')
  const config = {
    ...DEFAULT_TEMPLATE_CONFIG,
    body,
    footer: '**{{senderName}}** · [site](https://example.com/shop)',
  }

  it('draws every mark in the email', async () => {
    const { html, text } = await renderQuoteEmail({ config, model, logoUrl: 'https://x/logo.png' })
    expect(html).toMatch(/<img[^>]*margin-left:auto;margin-right:auto/)
    expect(html).toMatch(
      /<h1[^>]*text-align:center[^>]*>Quote for (<!-- -->)?<span style="font-weight:700">&lt;Acme &amp; Sons&gt;<\/span>/,
    )
    expect(html).toMatch(/<h2[^>]*>Next steps<\/h2>/)
    expect(html).toMatch(/<ul[^>]*><li[^>]*><span style="font-style:italic">Review<\/span>/)
    expect(html).toContain('<span style="text-decoration:underline">prices</span>')
    expect(html).toMatch(/<a href="mailto:shop@example.com"[^>]*>us<\/a>/)
    expect(html).toMatch(/<ol start="3"/)
    expect(html).toContain('<span style="font-weight:700;font-style:italic">now</span>')
    expect(html).toContain('<span style="color:#15803d">Pay</span>')
    expect(html).toMatch(/<p[^>]*text-align:right[^>]*>Thank you<\/p>/)
    expect(html).toContain('<span style="font-weight:700">Tool Shop</span>')
    expect(html).toMatch(/<a href="https:\/\/example.com\/shop"[^>]*>site<\/a>/)
    expect(text).toContain(' * Review the prices')
    expect(text).toContain(' 3. Approve now')
  })

  it('draws every mark in the PDF', async () => {
    const pdf = await renderQuotePdf({ config, model })
    const raw = pdf.toString('latin1')
    for (const face of ['Helvetica-Bold', 'Helvetica-Oblique', 'Helvetica-BoldOblique']) {
      expect(raw).toContain(`/BaseFont /${face}`)
    }
    expect(raw).toContain('/URI (mailto:shop@example.com)')
    expect(raw).toContain('/URI (https://example.com/shop)')
    const drawn = pdfText(pdf)
    // The template has no options block, so the options table follows its last line.
    expect(drawn.slice(0, 11)).toEqual([
      'Quote for <Acme & Sons>',
      'Next steps',
      '•',
      'Review the prices',
      '•',
      'Write to us',
      '3.',
      'Approve now',
      '4.',
      'Pay below',
      'Thank you',
    ])
    expect(drawn.at(-1)).toBe('Tool Shop · site')
  })

  it('draws custom hex colors in email and PDF', async () => {
    const colored = { ...DEFAULT_TEMPLATE_CONFIG, body: 'A [warm]{#FF8000} word' }
    const { html } = await renderQuoteEmail({ config: colored, model })
    expect(html).toContain('<span style="color:#ff8000">warm</span>')
    const pdf = await renderQuotePdf({ config: colored, model })
    // #ff8000 is red 1, green 128/255 and blue 0 as a PDF fill color.
    expect(pdfContent(pdf)).toMatch(/\b1 0\.50\d* 0 scn/)
    expect(pdfText(pdf).join('')).toContain('A warm word')
  })

  it('draws titles, subtitles and third-level headings in email and PDF', async () => {
    const styled = { ...DEFAULT_TEMPLATE_CONFIG, body: '= Big\n\n== Quiet\n\n### Third' }
    const { html, text } = await renderQuoteEmail({ config: styled, model })
    expect(html).toMatch(/<h1[^>]*font-size:28px[^>]*>Big<\/h1>/)
    expect(html).toMatch(/<h2[^>]*color:#6b7280[^>]*font-weight:400[^>]*>Quiet<\/h2>/)
    expect(html).toMatch(/<h3[^>]*font-size:16px[^>]*>Third<\/h3>/)
    expect(text.toLowerCase()).toMatch(/big[\s\S]*quiet[\s\S]*third/)
    const pdf = await renderQuotePdf({ config: styled, model })
    expect(pdfText(pdf).slice(0, 3)).toEqual(['Big', 'Quiet', 'Third'])
  })

  it('prints token values as text even when they look like marks', async () => {
    const hostile = {
      ...model,
      recipient: { ...model.recipient, name: '**Bold** [x](https://evil.example) # {red}' },
    }
    const hostileConfig = { ...DEFAULT_TEMPLATE_CONFIG, body: '- {{customerName}}' }
    const email = await renderQuoteEmail({ config: hostileConfig, model: hostile })
    expect(email.html).toContain('**Bold** [x](https://evil.example) # {red}')
    expect(email.html).not.toContain('evil.example"')
    const pdf = await renderQuotePdf({ config: hostileConfig, model: hostile })
    expect(pdf.toString('latin1')).not.toContain('/URI')
    expect(pdfText(pdf).join('')).toContain('**Bold** [x](https://evil.example) # {red}')
  })

  it('shows the same words in the same order in email and PDF', async () => {
    const email = await renderQuoteEmail({ config, model })
    const pdf = pdfText(await renderQuotePdf({ config, model })).join(' ')
    const words = [
      'Quote for <Acme & Sons>',
      'Next steps',
      'Review the prices',
      'Write to us',
      'Approve now',
      'Pay below',
      'Thank you',
      'Tool Shop · site',
    ]
    // Plain text capitalizes headings and spells out each link's address after its text.
    const plain = (text: string) =>
      text
        .replace(/ (\S+@\S+|https:\/\/\S+)/g, '')
        .replace(/\s+/g, ' ')
        .toLowerCase()
    const inOrder = (text: string) => words.map((word) => plain(text).indexOf(plain(word)))
    const emailAt = inOrder(email.text)
    const pdfAt = inOrder(pdf)
    for (const positions of [emailAt, pdfAt]) {
      expect(positions.every((at) => at >= 0)).toBe(true)
      expect([...positions].sort((a, b) => a - b)).toEqual(positions)
    }
  })
})
