import { describe, expect, it } from 'vitest'
import { DEFAULT_TEMPLATE_CONFIG, type QuoteTemplateConfig } from './model'
import type { QuoteOptionLine, QuotePresentationModel } from './presentation'
import { renderQuoteEmail } from './quote-email'
import { acceptanceFooter, CHOICE_INTRO, quoteOutputSegments, type QuoteSection } from './sections'

/*
  What every customer document says of a quote's options (quote-options spec, E-1 to E-9 but E-8):
  the sections a template resolves to, and the email drawn from them. The PDF draws the same
  sections (`renderers.test.tsx` holds the two to the same words).
*/

const option = (
  id: string,
  quantity: number,
  delivery: string,
  total: number,
  notes: Array<string> = [],
): QuoteOptionLine['options'][number] => ({ id, quantity, delivery, total, notes, parts: [] })

/** A part offered at Standard and Rush: a line the customer chooses on. */
const bracket: QuoteOptionLine = {
  id: 'bracket',
  name: 'Bracket',
  kind: 'part',
  options: [
    option('q1:d1', 10, 'Standard · 15 business days', 400),
    option('q1:d2', 10, 'Rush · 10 business days', 500, ['Rush needs approval by Friday.']),
  ],
  rows: [],
}

/** A part whose only real delivery is Standard: its days, without the name (D-20). */
const plate: QuoteOptionLine = {
  id: 'plate',
  name: 'Plate',
  kind: 'part',
  options: [option('q1:d1', 5, '15 business days', 100)],
  rows: [],
}

/** A part at Unspecified lead time: no delivery words at all. */
const shaft: QuoteOptionLine = {
  id: 'shaft',
  name: 'Shaft',
  kind: 'part',
  options: [option('q1:d0', 3, '', 60)],
  rows: [],
}

/** An assembly in one combined option, with a part priced on its own under it. */
const fixture: QuoteOptionLine = {
  id: 'fixture',
  name: 'Fixture',
  kind: 'assembly',
  options: [
    {
      ...option('2-standard', 2, '15 business days', 300),
      parts: [
        { id: 'base', name: 'Base', pieces: 2, amount: 200 },
        { id: 'pin', name: 'Pin', pieces: 8, amount: 100 },
      ],
    },
  ],
  rows: [
    {
      id: 'handle',
      name: 'Handle',
      kind: 'part',
      options: [option('q1:d1', 2, '15 business days', 44)],
      rows: [],
    },
  ],
}

const shipping = {
  id: 'shipping',
  name: 'Shipping',
  material: null,
  size: null,
  priceEach: 7.5,
  quantity: 2,
  total: 15,
}

const quote = (
  options: Array<QuoteOptionLine>,
  grandTotal: number | null,
  additionalCharges = [shipping],
): QuotePresentationModel => ({
  reference: 'Q-7',
  revisionNumber: 1,
  createdAt: '2026-11-17T00:00:00.000Z',
  expiresAt: null,
  sender: { name: 'Tool Shop', address: null, email: null },
  recipient: { name: 'Acme', contact: null, email: null, phone: null, address: null },
  currency: 'USD',
  options,
  additionalCharges,
  grandTotal,
  customerNote: null,
  paymentUrl: 'https://quotes.example.com/pay/abc',
})

const oneOptionEach = quote([plate, shaft, fixture], 519)
const withChoice = quote([bracket, plate], null)

const template = (body: string, footer = ''): QuoteTemplateConfig => ({
  ...DEFAULT_TEMPLATE_CONFIG,
  body,
  footer,
})

const sectionsOf = (config: QuoteTemplateConfig, model: QuotePresentationModel) =>
  quoteOutputSegments(config, model).filter(
    (segment): segment is QuoteSection => segment.kind === 'options' || segment.kind === 'charges',
  )

const optionsOf = (config: QuoteTemplateConfig, model: QuotePresentationModel) => {
  const [section] = sectionsOf(config, model)
  if (section?.kind !== 'options') {
    throw new Error('The template drew no options table.')
  }
  return section
}

/** A row as it reads: its kind, its name with what follows it, quantity, delivery, total. */
const rowsOf = (config: QuoteTemplateConfig, model: QuotePresentationModel) =>
  optionsOf(config, model).table.rows.map((row) => [
    row.kind,
    `${row.name}${row.assembly ? ' [Assembly]' : ''}${row.chooseOne ? ' · choose one' : ''}`,
    row.quantity,
    row.delivery,
    row.total,
  ])

describe('the options table', () => {
  it('heads a line with a choice "· choose one", then lists an option a row (E-1, E-6)', () => {
    expect(rowsOf(DEFAULT_TEMPLATE_CONFIG, withChoice)).toEqual([
      ['heading', 'Bracket · choose one', '', '', ''],
      ['option', '', '10', 'Standard · 15 business days', '$400.00'],
      ['option', '', '10', 'Rush · 10 business days', '$500.00'],
      ['option', 'Plate', '5', '15 business days', '$100.00'],
      ['charge', 'Shipping', '2', '', '$15.00'],
    ])
  })

  it('prints no delivery name for a Standard-only line and no words for Unspecified (E-2)', () => {
    const rows = rowsOf(DEFAULT_TEMPLATE_CONFIG, oneOptionEach)
    expect(rows[0]).toEqual(['option', 'Plate', '5', '15 business days', '$100.00'])
    expect(rows[1]).toEqual(['option', 'Shaft', '3', '', '$60.00'])
  })

  it('tags an assembly, lists its parts beside it, and sets in the part priced on its own', () => {
    const { table } = optionsOf(DEFAULT_TEMPLATE_CONFIG, oneOptionEach)
    const assembly = table.rows[2]
    expect(assembly).toMatchObject({ name: 'Fixture', assembly: true, chooseOne: false })
    expect(assembly!.parts).toEqual([
      { id: 'base', label: 'Base ×2', amount: '$200.00' },
      { id: 'pin', label: 'Pin ×8', amount: '$100.00' },
    ])
    expect(table.withParts).toBe(true)
    expect(table.rows[3]).toMatchObject({ name: 'Handle', indented: true, total: '$44.00' })
    expect(optionsOf(DEFAULT_TEMPLATE_CONFIG, withChoice).table.withParts).toBe(false)
  })

  it('heads the columns Part, Quantity, Delivery, Parts, Total: no price per piece (E-3, D-19)', () => {
    const { table } = optionsOf(DEFAULT_TEMPLATE_CONFIG, oneOptionEach)
    expect(table.headings).toEqual({
      part: 'Part',
      quantity: 'Quantity',
      delivery: 'Delivery',
      parts: 'Parts',
      total: 'Total',
    })
    expect(JSON.stringify(table)).not.toMatch(/each/i)
  })

  it('keeps a note under its option (E-3a)', () => {
    const { rows } = optionsOf(DEFAULT_TEMPLATE_CONFIG, withChoice).table
    expect(rows.map((row) => row.notes)).toEqual([
      [],
      [],
      ['Rush needs approval by Friday.'],
      [],
      [],
    ])
  })
})

describe('a quote with a choice', () => {
  const sentence = (model: QuotePresentationModel): string =>
    (optionsOf(DEFAULT_TEMPLATE_CONFIG, model).footer ?? []).map((run) => run.text).join('')

  it('says to choose, and how to accept, around the table (E-6)', () => {
    const section = optionsOf(DEFAULT_TEMPLATE_CONFIG, withChoice)
    expect(section.note).toBe(CHOICE_INTRO)
    expect(sentence(withChoice)).toBe(
      'To accept, choose your options and pay online at https://quotes.example.com/pay/abc, or reply with a purchase order.',
    )
    expect(section.footer?.filter((run) => run.strong).map((run) => run.text)).toEqual([
      'https://quotes.example.com/pay/abc',
    ])
  })

  it('names only the ways the shop takes an order', () => {
    expect(sentence({ ...withChoice, payBy: { card: true, purchaseOrder: false } })).toBe(
      'To accept, choose your options and pay online at https://quotes.example.com/pay/abc.',
    )
    expect(sentence({ ...withChoice, payBy: { card: false, purchaseOrder: true } })).toBe(
      'To accept, choose your options and send a purchase order at https://quotes.example.com/pay/abc, or reply with one.',
    )
  })

  it('says to reply where there is no payment page to name', () => {
    expect(acceptanceFooter({ paymentUrl: null })).toEqual([
      { text: 'To accept, reply with the options you choose and a purchase order.' },
    ])
  })

  it('says neither where every line has one option', () => {
    const section = optionsOf(DEFAULT_TEMPLATE_CONFIG, oneOptionEach)
    expect(section.note).toBeUndefined()
    expect(section.footer).toBeUndefined()
  })

  it('counts a choice on a part priced under an assembly', () => {
    const nested = quote(
      [{ ...fixture, rows: [{ ...fixture.rows[0]!, options: bracket.options }] }],
      null,
    )
    expect(optionsOf(DEFAULT_TEMPLATE_CONFIG, nested).note).toBe(CHOICE_INTRO)
  })

  it('has no grand total, and its label goes with it (E-5)', async () => {
    const config = template(
      'Dear {{customerName}},\nTotal due: {{grandTotal}}\nThank you.\n\n- Total {{grandTotal}}\n- Net 30\n\n{{quotePricing}}',
      'Quote total {{grandTotal}}',
    )
    expect(optionsOf(config, withChoice).total).toBeNull()
    const { text } = await renderQuoteEmail({ config, model: withChoice })
    expect(text).toContain('Dear Acme,')
    expect(text).toContain('Thank you.')
    expect(text).toContain('Net 30')
    expect(text.toLowerCase()).not.toContain('total due')
    expect(text.toLowerCase()).not.toContain('quote total')
    expect(text).not.toContain('{{grandTotal}}')
  })

  it('totals a quote whose lines each have one option', async () => {
    const config = template('Total due: {{grandTotal}}\n\n{{quotePricing}}')
    expect(optionsOf(config, oneOptionEach).total).toBe('$519.00')
    const { text } = await renderQuoteEmail({ config, model: oneOptionEach })
    expect(text).toContain('Total due: $519.00')
  })
})

describe('additional charges', () => {
  const chargeRows = (config: QuoteTemplateConfig, model: QuotePresentationModel) =>
    optionsOf(config, model)
      .table.rows.filter((row) => row.kind === 'charge')
      .map((row) => [row.name, row.quantity, row.total])

  it('prints once under the default template, after the lines (E-4)', async () => {
    for (const model of [oneOptionEach, withChoice]) {
      expect(sectionsOf(DEFAULT_TEMPLATE_CONFIG, model)).toHaveLength(1)
      const { rows } = optionsOf(DEFAULT_TEMPLATE_CONFIG, model).table
      expect(chargeRows(DEFAULT_TEMPLATE_CONFIG, model)).toEqual([['Shipping', '2', '$15.00']])
      expect(rows.at(-1)?.kind).toBe('charge')
      const { html } = await renderQuoteEmail({ config: DEFAULT_TEMPLATE_CONFIG, model })
      expect(html.match(/Shipping/g)).toHaveLength(1)
      expect(html.indexOf('Shipping')).toBeGreaterThan(html.indexOf('Plate'))
    }
  })

  it('prints once where a template places {{charges}} itself', () => {
    const config = template('{{items}}\n\n{{charges}}')
    const sections = sectionsOf(config, withChoice)
    expect(sections.map((section) => section.kind)).toEqual(['options', 'charges'])
    expect(chargeRows(config, withChoice)).toEqual([])
    expect(sections[1]).toMatchObject({
      table: { rows: [{ id: 'shipping', cells: ['Shipping', '2', '$15.00'] }] },
    })
  })

  it('still prints for a quote with charges and no line', () => {
    expect(chargeRows(DEFAULT_TEMPLATE_CONFIG, quote([], 15))).toEqual([
      ['Shipping', '2', '$15.00'],
    ])
  })
})

describe('stored templates (E-9)', () => {
  it('draws the options table once where both {{items}} and {{quotePricing}} appear', () => {
    const sections = sectionsOf(template('{{items}}\n\n{{quotePricing}}'), withChoice)
    expect(sections.map((section) => section.kind)).toEqual(['options'])
    expect(
      optionsOf(template('{{items}}\n\n{{quotePricing}}'), withChoice).table.rows.at(-1),
    ).toMatchObject({
      kind: 'charge',
      name: 'Shipping',
    })
  })

  it('draws nothing for {{priceBreaks}}, {{pricingSummary}} and {{costBreakdown}}, and ends a template with no options block with the options table', async () => {
    const config = template('Hello.\n\n{{priceBreaks}}\n\n{{pricingSummary}}\n\n{{costBreakdown}}')
    const segments = quoteOutputSegments(config, withChoice)

    expect(sectionsOf(config, withChoice).map((section) => section.kind)).toEqual(['options'])
    expect(segments.at(-1)?.kind).toBe('options')
    const { text } = await renderQuoteEmail({ config, model: oneOptionEach })
    expect(text.trim().startsWith('Hello.')).toBe(true)
    expect(text).not.toContain('{{')
  })

  it('draws the options table once where the template places it', () => {
    const config = template('{{items}}\n\nThank you.')

    expect(sectionsOf(config, withChoice)).toHaveLength(1)
    expect(quoteOutputSegments(config, withChoice)[0]!.kind).toBe('options')
  })

  it('reads {{grandTotal}} as nothing in a subject while there is a choice', async () => {
    const { renderedSubject } = await import('./rendering')
    expect(renderedSubject('Quote {{quoteReference}} {{grandTotal}}', withChoice)).toBe('Quote Q-7')
    expect(renderedSubject('Quote {{quoteReference}} {{grandTotal}}', oneOptionEach)).toBe(
      'Quote Q-7 $519.00',
    )
  })
})

describe('what the customer never sees (E-3)', () => {
  const everything = template(
    '{{quotePricing}}\n\n{{items}}\n\n{{priceBreaks}}\n\n{{pricingSummary}}\n\n{{costBreakdown}}\n\n{{charges}}',
  )

  it('shows no savings, cost lines, price per piece or Not machined', async () => {
    for (const model of [oneOptionEach, withChoice]) {
      const { html, text } = await renderQuoteEmail({
        config: { ...everything, costCategories: ['machining', 'setup', 'material', 'other'] },
        model,
      })
      for (const leak of [
        /save/i,
        /\beach\b(?! of those items)/i,
        /\bea\./i,
        /per piece/i,
        /machining/i,
        /setup/i,
        /not machined/i,
      ]) {
        expect(text).not.toMatch(leak)
      }
      // The charge's price each, and each option's total over its quantity.
      for (const priceEach of ['$7.50', '$40.00', '$50.00', '$20.00', '$150.00', '$22.00']) {
        expect(html).not.toContain(priceEach)
      }
    }
  })

  it('prints a note that contains HTML as text', async () => {
    const hostile = quote(
      [
        {
          ...plate,
          options: [
            option('q1:d1', 5, '15 business days', 100, [
              '<img src=x onerror=alert(1)> <b>bold</b> **stars** {{grandTotal}}',
            ]),
          ],
        },
      ],
      115,
    )
    const { html, text } = await renderQuoteEmail({
      config: DEFAULT_TEMPLATE_CONFIG,
      model: hostile,
    })
    expect(html).not.toContain('<img src=x')
    expect(html).not.toContain('<b>bold</b>')
    expect(html).toContain(
      '&lt;img src=x onerror=alert(1)&gt; &lt;b&gt;bold&lt;/b&gt; **stars** {{grandTotal}}',
    )
    expect(text).toContain('**stars** {{grandTotal}}')
  })
})
