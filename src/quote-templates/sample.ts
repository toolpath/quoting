import type { QuoteOptionLine, QuotePresentationModel } from './presentation'
import { PNG } from 'pngjs'

/** A small fictional machined plate, used only in template previews. */
const sampleThumbnail = (): string => {
  const png = new PNG({ width: 64, height: 64 })
  for (let y = 0; y < 64; y += 1) {
    for (let x = 0; x < 64; x += 1) {
      const at = (y * 64 + x) * 4
      const plate = x >= 7 && x <= 56 && y >= 10 && y <= 53
      const edge = plate && (x < 10 || x > 53 || y < 13 || y > 50)
      const hole =
        ((x - 20) ** 2 + (y - 31) ** 2 < 42 || (x - 44) ** 2 + (y - 31) ** 2 < 42) && plate
      const color = hole
        ? [245, 247, 250]
        : edge
          ? [61, 90, 124]
          : plate
            ? [134, 163, 190]
            : [255, 255, 255]
      png.data[at] = color[0]!
      png.data[at + 1] = color[1]!
      png.data[at + 2] = color[2]!
      png.data[at + 3] = 255
    }
  }
  return `data:image/png;base64,${PNG.sync.write(png).toString('base64')}`
}

export const sampleThumbnailUrls = { 'sample-part': sampleThumbnail() }

const STANDARD = '15 business days'
const RUSH = 'Rush · 10 business days'

/** The sample part as one option: ten, at the standard delivery. */
const samplePart: QuoteOptionLine = {
  id: 'sample-part',
  name: 'Machined bracket',
  kind: 'part',
  options: [
    { id: '10-standard', quantity: 10, delivery: STANDARD, total: 1250, notes: [], parts: [] },
  ],
  rows: [],
}

/** Ten of the sample assembly, its parts adding up to its total. */
const sampleAssembly: QuoteOptionLine = {
  id: 'sample-assembly',
  name: 'Welding fixture',
  kind: 'assembly',
  options: [
    {
      id: '10-standard',
      quantity: 10,
      delivery: STANDARD,
      total: 1300,
      notes: [],
      parts: [
        { id: 'sample-base', name: 'Base plate', pieces: 10, amount: 500 },
        { id: 'sample-clamp', name: 'Clamp', pieces: 40, amount: 800 },
      ],
    },
  ],
  rows: [],
}

/** The sample part in three options, so a preview shows a line the customer chooses on. */
const samplePartChoices: QuoteOptionLine = {
  ...samplePart,
  options: [
    {
      id: '10-standard',
      quantity: 10,
      delivery: 'Standard · 15 business days',
      total: 1250,
      notes: [],
      parts: [],
    },
    {
      id: '10-rush',
      quantity: 10,
      delivery: RUSH,
      total: 1562.5,
      notes: ['Rush needs approval by Friday.'],
      parts: [],
    },
    {
      id: '25-standard',
      quantity: 25,
      delivery: 'Standard · 15 business days',
      total: 2555,
      notes: [],
      parts: [],
    },
  ],
}

const sampleCharge = {
  id: 'sample-charge',
  name: 'Shipping',
  material: null,
  size: null,
  priceEach: 45,
  quantity: 1,
  total: 45,
}

const totalOf = (lines: Array<QuoteOptionLine>): number =>
  lines.reduce((sum, line) => sum + line.options[0]!.total, 0)

/**
 * Clearly fictional quote data for live template previews: a part, and ten of an assembly of a
 * base plate and four clamps, each in one option.
 */
export const sampleQuotePresentation: QuotePresentationModel = {
  reference: 'Q-1024',
  revisionNumber: 1,
  createdAt: '2026-09-22T00:00:00.000Z',
  expiresAt: '2026-09-29T00:00:00.000Z',
  sender: {
    name: 'Your shop',
    address: '123 Workshop Lane\nAnytown, NY 10001',
    email: 'quotes@example.com',
  },
  recipient: {
    name: 'Acme Manufacturing',
    contact: 'Alex Smith',
    email: 'alex@example.com',
    phone: '(555) 010-2048',
    address: '456 Industrial Way\nAnytown, NY 10002',
  },
  currency: 'USD',
  options: [samplePart, sampleAssembly],
  additionalCharges: [sampleCharge],
  grandTotal: totalOf([samplePart, sampleAssembly]) + sampleCharge.total,
  customerNote: 'Lead time: approximately three weeks after approval.',
  paymentUrl: 'https://quotes.example.com/pay/sample',
}

/** `single`: every line in one option. `byQuantity`: the part in several, so there is no total. */
export type SampleQuoteScenario = 'single' | 'byQuantity'

export const sampleQuotePresentationFor = (
  scenario: SampleQuoteScenario,
): QuotePresentationModel => {
  if (scenario === 'single') {
    return sampleQuotePresentation
  }
  return {
    ...sampleQuotePresentation,
    options: [samplePartChoices, sampleAssembly],
    grandTotal: null,
  }
}
