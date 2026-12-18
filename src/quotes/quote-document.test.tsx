import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BodyStock } from '@toolpath/quoting/inputs'
import type { EstimateStatePayload, PartSummary, QuoteDetail } from '../api'
import '../../test/helpers/ui-matchers'
import { AccountCurrencyProvider } from '../account/currency-context'
import { money } from '../common/currencies'
import { HelpButton } from '../common/top-bar'
import { TourProvider } from '../common/tours'
import { downloadCsv } from '../estimate/csv'
import { buildQuotePresentation } from '../../server/lib/quote-presentation'
import { partFingerprint } from '../../server/lib/plan-hash'
import {
  DEFAULT_PROFILE_DELIVERIES,
  edited,
  offerOf,
  setQuantities,
  type DeliveryMode,
  type PartOffer,
} from './offer'
import { sumMoney } from './quote-pricing'
import { toQuoteCsv } from './quote-csv'
import { QuoteDocument } from './quote-document'
import type * as ApiModule from '../api'
import type * as CsvModule from '../estimate/csv'

/*
  The quote page against the server's documents: one quote, read by `buildQuotePresentation` from
  its stored rows and priced by the page from the estimates it fetches, must come to the same
  options and CSV. The rows are one fixture, so neither side can be fed a figure the other is not.
*/

const CURRENT = partFingerprint(
  {
    machiningStock: null,
    materialId: null,
    machineProfileId: null,
    toolCrib: null,
  },
  null,
)
const APPROVED = new Date('2026-09-22T00:00:00Z')

interface FixtureAssembly {
  id: string
  name: string
  quantity: number
  noQuote: boolean
  approved: boolean
}

interface FixturePart {
  id: string
  name: string
  assembly: FixtureAssembly
  shapeCount: number
  countOverride: number | null
  seconds: number
  /** Its plan changed since it was priced: not signed off, though its assembly is approved. */
  edited: boolean
  /** Which of its file's shapes it is; none unless set. */
  shapeIndex?: number
  /**
   * The shape of the body it is cut from, whose part (unmeasured: no part here has a size) its
   * material waits on (`stockSizePending`); cut from its stock policy unless set.
   */
  cutFromShape?: number
}

/** The body index a part cut from a body of its file is cut from: any will do, none is read. */
const STOCK_BODY = 9

const mocks = vi.hoisted(() => ({
  parts: [] as Array<FixturePart>,
  pricing: {} as Record<string, unknown>,
  offers: {} as Record<string, PartOffer>,
  deliveryModes: {} as Record<string, DeliveryMode>,
}))

const assembly = (
  id: string,
  name: string,
  quantity: number,
  { noQuote = false, approved = true } = {},
): FixtureAssembly => ({ id, name, quantity, noQuote, approved })

const part = (
  id: string,
  name: string,
  owner: FixtureAssembly,
  seconds: number,
  shapeCount = 1,
  countOverride: number | null = null,
  edited = false,
): FixturePart => ({ id, name, assembly: owner, shapeCount, countOverride, seconds, edited })

const countOf = (row: FixturePart): number => row.countOverride ?? row.shapeCount

/** The part as the server stores it, its assembly joined. */
const partRow = (row: FixturePart) => ({
  id: row.id,
  name: row.name,
  assemblyId: row.assembly.id,
  assembly: {
    id: row.assembly.id,
    name: row.assembly.name,
    stage: row.assembly.approved ? 'quote' : 'estimate',
    completedAt: row.assembly.approved ? APPROVED : null,
    quantity: row.assembly.quantity,
    noQuote: row.assembly.noQuote,
  },
  revisionId: 'revision',
  shapeIndex: row.shapeIndex ?? null,
  shapeCount: row.shapeCount,
  stockBodiesTaken: 0,
  countOverride: row.countOverride,
  materialId: null,
  machineProfileId: null,
  toolCrib: [],
  material: null,
  length: null,
  width: null,
  height: null,
  machiningStock: stockOf(row),
  stockProfileId: null,
  stockVersion: 0,
  runFingerprint: CURRENT,
  pipeline: 'ready',
  pipelineError: null,
})

/** Two setups of one roughing action each: a run's setups charged once, its machining per piece. */
const baselineOf = (row: FixturePart) => ({
  partId: row.id,
  planId: 'plan',
  fingerprint: row.edited ? 'before the plan changed' : CURRENT,
  setups: [0, 1].map((idx) => ({
    idx,
    actions: [
      {
        actionId: `${row.id}-${idx}`,
        idx: 0,
        planCase: 'Roughing',
        toolName: 'mill',
        machiningTime: row.seconds + idx * 101,
      },
    ],
  })),
})

const estimateRow = (row: FixturePart) => ({
  partId: row.id,
  baseline: baselineOf(row),
  baselineFetchedAt: APPROVED,
  feedOverride: null,
  patches: {},
  userLines: [],
  offer: mocks.offers[row.id] ?? null,
})

const LINE_ITEMS = [{ id: 'freight', name: 'Freight', quantity: 1, unitPrice: 40.5 }]

/** The part as the quote page's summary lists it. */
const summaryOf = (row: FixturePart): PartSummary =>
  ({
    id: row.id,
    name: row.name,
    material: null,
    size: null,
    stage: row.assembly.approved ? 'quote' : 'estimate',
    state: {
      kind: 'priced',
      review: row.assembly.approved ? 'approved' : 'new',
      edited: row.edited,
    },
    noQuote: row.assembly.noQuote,
    assemblyId: row.assembly.id,
    assemblyName: row.assembly.name,
    assemblyQuantity: row.assembly.quantity,
    shapeCount: row.shapeCount,
    stockBodiesTaken: 0,
    stockSizePending: row.cutFromShape !== undefined,
    countOverride: row.countOverride,
    count: countOf(row),
    dfm: null,
  }) as unknown as PartSummary

/** A row's stock: the body of the stock shape it is cut from, or no policy. */
const stockOf = (row: FixturePart): BodyStock | null =>
  row.cutFromShape === undefined
    ? null
    : { mode: 'body', bodyIndex: STOCK_BODY, shapeIndex: row.cutFromShape }

/** The part's estimate as its route answers it: priced at its pieces. */
const payloadOf = (row: FixturePart): EstimateStatePayload => ({
  revisionId: 'revision',
  stock: { policy: stockOf(row), profileId: null, version: 0 },
  stockBodySizeMm: null,
  assemblyQuantity: row.assembly.quantity,
  count: countOf(row),
  quantity: row.assembly.quantity * countOf(row),
  feedOverride: null,
  patches: {},
  userLines: [],
  baseline: baselineOf(row),
  baselineFetchedAt: APPROVED.toISOString(),
  completedAt: row.assembly.approved ? APPROVED.toISOString() : null,
  locked: false,
  sizeMm: null,
  estimateProfile: null,
  ownEstimateProfileId: null,
  material: null,
  machineProfile: null,
  toolCrib: [],
  currency: 'USD',
  toolUnits: null,
  state: {
    kind: 'priced',
    review: row.assembly.approved ? 'approved' : 'new',
    edited: row.edited,
  },
  dfm: null,
  offer: mocks.offers[row.id] ?? null,
  deliveryMode: mocks.deliveryModes[row.assembly.id] ?? null,
})

vi.mock('../api', async (original) => ({
  ...(await original<typeof ApiModule>()),
  fetchBusiness: async () => ({ currency: 'USD' }),
  fetchPartEstimate: async (partId: string) => {
    const row = mocks.parts.find((candidate) => candidate.id === partId)
    if (!row) {
      throw new Error(`No part ${partId}`)
    }
    return payloadOf(row)
  },
}))
vi.mock('../estimate/csv', async (original) => ({
  ...(await original<typeof CsvModule>()),
  downloadCsv: vi.fn(),
}))

vi.mock('../../server/data/db', () => ({ getDb: async () => undefined }))
vi.mock('../../server/data/entities/quote', () => ({
  Quote: {
    findOne: async () => ({
      customerId: 'customer',
      reference: 'Q-7',
      createdAt: APPROVED,
      expiresAt: null,
    }),
  },
}))
vi.mock('../../server/data/entities/quote-revision', () => ({
  QuoteRevision: {
    findOne: async () => ({
      id: 'revision',
      quoteId: 'quote',
      number: 1,
      pricing: mocks.pricing,
      customerNote: null,
      lockedAt: null,
      leadTime: null,
      estimateProfileId: null,
      lineItems: LINE_ITEMS,
    }),
  },
}))
vi.mock('../../server/data/entities/customer', () => ({
  Customer: {
    findOne: async () => ({
      id: 'customer',
      companyName: 'Acme',
      firstName: null,
      lastName: null,
      email: null,
      phone: null,
      address: null,
    }),
  },
}))
vi.mock('../../server/data/entities/part', () => ({
  Part: {
    // As the query asks: an assembly set to No quote is not read at all.
    find: async () => mocks.parts.filter((row) => !row.assembly.noQuote).map(partRow),
  },
}))
// The assemblies' shapes with no part: none, every shape here a part.
vi.mock('../../server/data/entities/assembly-shape', () => ({
  AssemblyShape: { find: async () => [] },
}))
vi.mock('../../server/data/entities/part-estimate', () => ({
  PartEstimate: {
    find: async (options: { where: { partId: { value: Array<string> } } }) =>
      mocks.parts.filter((row) => options.where.partId.value.includes(row.id)).map(estimateRow),
  },
}))
vi.mock('../../server/data/entities/part-plan-draft', () => ({
  PartPlanDraft: { find: async () => [] },
}))
vi.mock('../../server/lib/workspace-logo', () => ({
  workspaceWithLogo: async () => ({ currency: 'USD', fromName: 'Shop', fromAddress: null }),
}))

/** The quote the page is handed: the fixture's parts, its pricing and its charges. */
const quoteOf = (): QuoteDetail => ({
  id: 'quote',
  reference: 'Q-7',
  customer: {
    id: 'customer',
    firstName: null,
    lastName: null,
    companyName: 'Acme',
    name: 'Acme',
    contact: null,
    email: null,
    phone: null,
    address: null,
  },
  status: 'estimated',
  revisionId: 'revision',
  partCount: mocks.parts.length,
  parts: mocks.parts.map(summaryOf),
  createdAt: APPROVED.toISOString(),
  dueAt: null,
  expiresAt: null,
  fromName: 'Shop',
  fromAddress: null,
  customerNote: null,
  pricing: mocks.pricing,
  lineItems: LINE_ITEMS,
  leadTime: null,
  revisions: [],
  revision: { id: 'revision', number: 1, locked: false, createdAt: APPROVED.toISOString() },
  sentAt: null,
  paymentsEnabled: false,
  paymentsReady: false,
  payBy: { card: true, purchaseOrder: true },
  payToken: null,
  payment: null,
  purchaseOrder: null,
  estimateProfile: null,
  partsOnOtherProfile: 0,
  templateId: null,
  tags: [],
})

/** Open the Export menu, once the quote is priced and its button is the menu's. */
const openExport = async () => {
  await waitFor(() =>
    expect(screen.getByRole('button', { name: /Export/ })).not.toHaveAttribute('aria-disabled'),
  )
  await userEvent.click(screen.getByRole('button', { name: /Export/ }))
}

/** The CSV the quote page exports, through its Export menu. */
const pageCsv = async (quote: QuoteDetail): Promise<string> => {
  vi.mocked(downloadCsv).mockClear()
  render(
    <MemoryRouter>
      <AccountCurrencyProvider>
        <QuoteDocument quote={quote} locked={false} onChanged={() => undefined} />
      </AccountCurrencyProvider>
    </MemoryRouter>,
  )
  await openExport()
  await userEvent.click(await screen.findByRole('menuitem', { name: /Export CSV/ }))
  expect(downloadCsv).toHaveBeenCalledTimes(1)
  return vi.mocked(downloadCsv).mock.calls[0]![1]
}

/** The server's documents for the quote, and the CSV they come to. */
const serverPresentation = async (quote: QuoteDetail) => {
  const built = await buildQuotePresentation('workspace', 'quote', 'revision', true)
  if (typeof built === 'string') {
    throw new Error(built)
  }
  const { model } = built
  return {
    model,
    csv: toQuoteCsv(
      quote,
      model.options,
      model.additionalCharges,
      model.grandTotal,
      model.currency,
      model.incompletePartNames ?? [],
    ),
  }
}

describe('the quote page and the server’s documents', () => {
  /*
    A part alone ×1; a fixture of a bracket ×1, a bolt ×4 and a washer counted 0, three of it; and a
    spare in an assembly set to No quote. The washer's plan changed since it was priced: counted 0,
    it holds nothing back.
  */
  const SOLO = assembly('solo', 'solo.step', 2)
  const FIXTURE = assembly('fixture', 'Fixture', 3)
  const SPARES = assembly('spares', 'Spares', 1, { noQuote: true })
  const PARTS = [
    part('solo', 'Solo part', SOLO, 1234),
    part('bracket', 'Bracket', FIXTURE, 2345),
    part('bolt', 'Bolt', FIXTURE, 377, 4),
    part('washer', 'Washer', FIXTURE, 99, 2, 0, true),
    part('spare', 'Spare', SPARES, 555),
  ]

  beforeEach(() => {
    mocks.parts = PARTS
    mocks.offers = {}
  })

  it('exports, with one option a line, the CSV the server’s presentation comes to', async () => {
    const quote = quoteOf()
    const [csv, server] = [await pageCsv(quote), await serverPresentation(quote)]
    expect(csv).toBe(server.csv)
    const [solo, fixture] = server.model.options
    const [combined] = fixture!.options
    expect(combined!.parts.map(({ name, pieces }) => ({ name, pieces }))).toEqual([
      { name: 'Bracket', pieces: 3 },
      { name: 'Bolt', pieces: 12 },
    ])
    expect(combined!.total).toBe(sumMoney(combined!.parts.map((row) => row.amount)))
    expect(csv).toContain(
      `Fixture (assembly),3,${combined!.delivery},,${combined!.total.toFixed(2)}`,
    )
    // Every line has one option, so the quote has a total: its options and its charge.
    expect(server.model.grandTotal).toBe(sumMoney([solo!.options[0]!.total, combined!.total, 40.5]))
    expect(csv.split('\n').at(-1)).toBe(`Total,,,,${String(server.model.grandTotal?.toFixed(2))}`)
    expect(csv).not.toContain('Washer')
    expect(csv).not.toContain('Spare')
    expect(csv).not.toContain('Draft')
    // On screen too: the fixture's line at its total, and each part's bar beneath it at its own.
    expect(screen.getAllByText(money(combined!.total, 'USD')).length).toBeGreaterThan(0)
    for (const row of combined!.parts) {
      expect(screen.getAllByText(money(row.amount, 'USD')).length).toBeGreaterThan(0)
    }
    expect(screen.getByText('×4 per assembly')).toBeInTheDocument()
    // Nothing waits: the washer counted 0 does not hold the link back.
    expect(screen.getByRole('button', { name: /Customer link/ })).not.toBeDisabled()
  })

  it('lists every option of a part offered at two quantities, as the server does, with no total', async () => {
    const starting = offerOf(null, {
      assemblyQuantity: 2,
      count: 1,
      inAssembly: false,
      profile: DEFAULT_PROFILE_DELIVERIES,
    })
    mocks.offers = {
      solo: edited(starting, (offer) => setQuantities(offer, [2, 10], DEFAULT_PROFILE_DELIVERIES)),
    }
    const quote = quoteOf()
    const [csv, server] = [await pageCsv(quote), await serverPresentation(quote)]
    expect(csv).toBe(server.csv)
    const [solo] = server.model.options
    expect(solo!.options.map((option) => option.quantity)).toEqual([2, 10])
    for (const option of solo!.options) {
      expect(csv).toContain(
        `Solo part,${option.quantity},${option.delivery},,${option.total.toFixed(2)}`,
      )
    }
    expect(server.model.grandTotal).toBeNull()
    expect(csv).not.toMatch(/^Total,/m)
    expect(csv).toContain('Freight,1,,,40.50')
  })

  it('leaves out a whole assembly while a part of it made is unsigned, as the server does', async () => {
    mocks.parts = PARTS.map((row) => (row.id === 'bolt' ? { ...row, edited: true } : row))
    const quote = quoteOf()
    const [csv, server] = [await pageCsv(quote), await serverPresentation(quote)]
    expect(csv).toBe(server.csv)
    expect(server.model.incompletePartNames).toEqual(['Fixture'])
    expect(server.model.options.map((line) => line.id)).toEqual(['solo'])
    expect(csv).toContain('Draft: parts not yet in Quote,Fixture')
    expect(csv).not.toContain('Bracket')
    expect(screen.getByRole('button', { name: /Customer link/ })).toBeDisabled()
  })

  it('leaves out, named, an assembly whose part waits on its stock body’s size, as the server does', async () => {
    // The bracket is cut from a body of the washer's shape, and the washer has no size yet.
    mocks.parts = PARTS.map((row) =>
      row.id === 'washer'
        ? { ...row, edited: false, shapeIndex: 2 }
        : row.id === 'bracket'
          ? { ...row, cutFromShape: 2 }
          : row,
    )
    const quote = quoteOf()
    const [csv, server] = [await pageCsv(quote), await serverPresentation(quote)]
    expect(csv).toBe(server.csv)
    expect(server.model.incompletePartNames).toEqual(['Fixture'])
    expect(server.model.options.map((line) => line.id)).toEqual(['solo'])
    expect(csv).not.toContain('Bracket')
    expect(screen.getByRole('button', { name: /Customer link/ })).toBeDisabled()
  })

  const renderLocked = (quote: QuoteDetail) =>
    render(
      <MemoryRouter>
        <AccountCurrencyProvider>
          <QuoteDocument quote={quote} locked onChanged={() => undefined} />
        </AccountCurrencyProvider>
      </MemoryRouter>,
    )

  it('says a superseded revision is locked once, and a paid one by its payment alone', async () => {
    const { unmount } = renderLocked({
      ...quoteOf(),
      revision: { ...quoteOf().revision, number: 2 },
    })
    expect(await screen.findByText('Revision 2 is locked')).toBeInTheDocument()
    unmount()
    renderLocked({
      ...quoteOf(),
      payment: {
        amount: 100,
        currency: 'USD',
        paidAt: APPROVED.toISOString(),
        refundedAt: null,
      } as QuoteDetail['payment'],
    })
    expect(await screen.findByText(/^Paid/)).toBeInTheDocument()
    expect(screen.queryByText(/Revision 1 is paid/)).toBeNull()
  })

  it('offers a packing slip from Export only once the quote is won', async () => {
    const packingSlipItem = async (quote: QuoteDetail) => {
      const { unmount } = render(
        <MemoryRouter>
          <AccountCurrencyProvider>
            <QuoteDocument quote={quote} locked={false} onChanged={() => undefined} />
          </AccountCurrencyProvider>
        </MemoryRouter>,
      )
      await openExport()
      const item = await screen.findByRole('menuitem', { name: /Packing slip/ })
      const found = { disabled: item.getAttribute('aria-disabled'), why: item.textContent }
      unmount()
      return found
    }

    // Until it is won, the item says why it is off.
    const waiting = await packingSlipItem(quoteOf())
    expect(waiting.disabled).toBe('true')
    expect(waiting.why).toContain('Only a Won quote has a packing slip')
    expect((await packingSlipItem({ ...quoteOf(), status: 'won' })).disabled).not.toBe('true')
  })

  it('waits on its prices with the mark alone, and says a quote with no ID by a dash', async () => {
    renderLocked({ ...quoteOf(), reference: null })
    expect(screen.getByRole('status', { name: 'Loading' })).toBeInTheDocument()
    // Said to a screen reader on the buttons that wait, never on the page.
    for (const said of screen.queryAllByText('Pricing the parts…')) {
      expect(said).toHaveClass('sr-only')
    }
    // Preview and Export wait for the prices, focusable, and say why.
    for (const name of ['Preview as customer', 'Export']) {
      const waiting = screen.getByRole('button', { name })
      expect(waiting).toHaveAttribute('aria-disabled', 'true')
      const described = waiting.getAttribute('aria-describedby')!.split(' ')
      expect(described.map((id) => document.getElementById(id)?.textContent)).toContain(
        'Pricing the parts…',
      )
    }
    expect(screen.queryByText('NO QUOTE ID')).toBeNull()
    expect(screen.getByText('No quote ID')).toHaveClass('sr-only')
    await waitFor(() => expect(screen.queryByRole('status', { name: 'Loading' })).toBeNull())
  })
})

describe('the Quote page’s tour, from Help', () => {
  const SOLO = assembly('solo', 'solo.step', 2)
  const FIXTURE = assembly('fixture', 'Fixture', 3)

  let rects: { mockRestore: () => void }
  beforeEach(() => {
    mocks.parts = [
      part('solo', 'Solo part', SOLO, 1234),
      part('bracket', 'Bracket', FIXTURE, 2345),
      part('bolt', 'Bolt', FIXTURE, 377, 4),
    ]
    mocks.offers = {}
    // jsdom lays nothing out: every element is given a box, as in a browser.
    rects = vi
      .spyOn(Element.prototype, 'getClientRects')
      .mockImplementation(() => [new DOMRect(0, 0, 10, 10)] as unknown as DOMRectList)
    Element.prototype.scrollIntoView = vi.fn()
  })
  afterEach(() => {
    rects.mockRestore()
  })

  const anchor = (name: string) => document.querySelector<HTMLElement>(`[data-tour="${name}"]`)
  const help = () => screen.getByRole('button', { name: 'Help' })
  const renderWithHelp = async (locked = false) => {
    render(
      <MemoryRouter>
        <AccountCurrencyProvider>
          <TourProvider enabled>
            <HelpButton />
            <QuoteDocument quote={quoteOf()} locked={locked} onChanged={() => undefined} />
          </TourProvider>
        </AccountCurrencyProvider>
      </MemoryRouter>,
    )
    // Offered once the lines are priced.
    await waitFor(() => expect(anchor('quote-line')).not.toBeNull())
  }

  /**
   * The tour from Help, by the keyboard: each step's title and count in turn, Next to Done, and
   * focus back on Help once it is done.
   */
  const walk = async (titles: ReadonlyArray<string>) => {
    help().focus()
    await userEvent.keyboard('{Enter}')
    const item = await screen.findByRole('menuitem', { name: /Tour this page/ })
    await waitFor(() => expect(item).not.toHaveAttribute('aria-disabled'))
    item.focus()
    await userEvent.keyboard('{Enter}')
    for (const [index, title] of titles.entries()) {
      const step = await screen.findByRole('dialog', { name: title })
      expect(within(step).getByText(`${index + 1} of ${titles.length}`)).toBeInTheDocument()
      const last = index === titles.length - 1
      await waitFor(() =>
        expect(document.activeElement).toBe(
          within(step).getByRole('button', { name: last ? 'Done' : 'Next' }),
        ),
      )
      await userEvent.keyboard('{Enter}')
    }
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await waitFor(() => expect(document.activeElement).toBe(help()))
  }

  it('walks what each line offers, the order’s charges, the expiry and the customer link', async () => {
    await renderWithHelp()
    await userEvent.click(screen.getByRole('button', { name: 'Solo part' }))
    // The first line, and the first quantities that can be changed here.
    expect(anchor('quote-line')).toHaveTextContent('Solo part')
    expect(anchor('quote-qty')).toBe(
      screen.getByRole('button', { name: 'Quantities of Solo part' }),
    )
    // No part open: no option's figures to point at.
    expect(anchor('quote-options')).toBeNull()
    expect(anchor('quote-charges')).toHaveTextContent('Additional charges')
    expect(anchor('quote-heading')).toHaveTextContent('Expires')
    expect(
      within(anchor('quote-send')!).getByRole('button', { name: /Customer link/ }),
    ).toBeInTheDocument()
    await walk(['Parts', 'Qty', 'Additional charges', 'Expires', 'Customer link'])
    // The part remains folded throughout the tour.
    expect(screen.getByRole('button', { name: 'Solo part' })).toHaveAttribute(
      'aria-expanded',
      'false',
    )
    expect(screen.getByRole('button', { name: 'Preview as customer' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Mark as Sent/ })).toBeInTheDocument()
  })

  it('opens the first part once offers load and points at its options’ figures', async () => {
    await renderWithHelp()
    expect(anchor('quote-options')).toBe(screen.getByRole('group', { name: 'Solo part options' }))
    await walk(['Parts', 'Qty', 'Options', 'Additional charges', 'Expires', 'Customer link'])
  })

  it('on a locked revision, keeps to what can still be looked at', async () => {
    await renderWithHelp(true)
    for (const name of ['qty', 'charges', 'heading', 'send']) {
      expect(anchor(`quote-${name}`)).toBeNull()
    }
    await walk(['Parts'])
  })
})
