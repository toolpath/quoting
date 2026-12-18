import { act, createEvent, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Dialog, Toast } from '@toolpath/ui'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PartSummary, QuoteDetail } from '../api'
import { UnitsProvider } from '../common/units-context'
import { docsUrl } from '../docs/docs-links'
import { PartsView } from './quote-detail'
import '../../test/helpers/ui-matchers'
import type * as ApiModule from '../api'
import type * as LoadEstimateModule from '../estimate/load-estimate'

/*
  The quote page's parts under a search or a filter: the server sends every part, and the page
  narrows the list, its chips and its summary itself, each assembly whole.
*/

const api = vi.hoisted(() => ({
  fetchPartThumbnail: vi.fn(),
}))
vi.mock('../api', async (original) => ({
  ...(await original<typeof ApiModule>()),
  ...api,
}))
// Figures stay loading: these tests count rows and items, not money.
vi.mock('../estimate/load-estimate', async (original) => ({
  ...(await original<typeof LoadEstimateModule>()),
  loadPartEstimate: () => new Promise(() => undefined),
}))

/** A part alone ×1, in Estimate and not approved. */
const PART = {
  id: 'p1',
  assemblyId: 'a1',
  assemblyName: 'bracket.step',
  assemblyQuantity: 1,
  name: 'Bracket',
  material: '6061-T6',
  finish: null,
  sourceFilename: 'bracket.step',
  machineProfileName: null,
  stage: 'estimate',
  state: { kind: 'priced', review: 'confirmed', edited: false },
  plan: 'available',
  estimate: 'available',
  planned: true,
  noQuote: false,
  flagged: false,
  dfm: null,
  size: null,
  sizeMm: null,
  shapeCount: 1,
  stockBodiesTaken: 0,
  countOverride: null,
  count: 1,
} as unknown as PartSummary

/** A split assembly: a plate ×1 and a bolt ×4. */
const SPLIT = { assemblyId: 'a2', assemblyName: 'Fixture', sourceFilename: 'fixture.step' }
const PLATE = { ...PART, ...SPLIT, id: 'p2', name: 'Plate' } as PartSummary
const BOLT = { ...PART, ...SPLIT, id: 'p3', name: 'Bolt', shapeCount: 4, count: 4 } as PartSummary

const QUOTE = {
  id: 'q1',
  status: 'open',
  parts: [PART, PLATE, BOLT],
  partCount: 3,
  revision: { id: 'r1', number: 1, locked: false, createdAt: '2026-01-01T00:00:00Z' },
  revisions: [],
  payment: null,
  purchaseOrder: null,
} as unknown as QuoteDetail

const renderView = async (
  search: string,
  { updatesStopped = false, onReloadPage = () => undefined } = {},
) => {
  const view = render(
    <MemoryRouter>
      <Toast.Provider>
        <Dialog.Provider>
          <UnitsProvider>
            <PartsView
              quote={QUOTE}
              locked={false}
              search={search}
              title="Quote Summary"
              hrefFor={() => '/part'}
              assemblyHref={() => '/assembly'}
              quoteDocumentHref="/document"
              onUpload={() => undefined}
              onDropFiles={() => undefined}
              onChanged={() => undefined}
              reload={0}
              updatesStopped={updatesStopped}
              onReloadPage={onReloadPage}
            />
          </UnitsProvider>
        </Dialog.Provider>
      </Toast.Provider>
    </MemoryRouter>,
  )
  // The flags are read as the list opens.
  await act(async () => undefined)
  return view
}

/** Every row of the list, top to bottom, by the name it shows first. */
const rowNames = (container: HTMLElement) =>
  [...container.querySelectorAll('.group\\/row')].map(
    (row) => row.querySelector('.truncate')?.textContent,
  )

/** The summary's part count, and what it is called. */
const partsStat = () => {
  const label = screen.getByText(/^(Parts|Parts shown)$/)
  return { label: label.textContent, count: label.nextElementSibling?.textContent ?? '' }
}

/** The count on a filter chip. */
const chipCount = (name: RegExp) => within(screen.getByRole('radio', { name })).getByText(/^\d+$/)

/** The revision's flags as the server answers them (`usePartFlags` reads them itself). */
const flagged = (partIds: Array<string>) =>
  vi.stubGlobal(
    'fetch',
    vi.fn(async () =>
      Response.json({
        flags: partIds.map((partId) => ({ partId, note: '', flaggedAt: '2026-12-01T00:00:00Z' })),
      }),
    ),
  )

afterEach(() => vi.unstubAllGlobals())

beforeEach(() => {
  localStorage.clear()
  flagged([])
  api.fetchPartThumbnail.mockReset().mockResolvedValue(null)
})

describe('PartsView under a search', () => {
  it('shows the whole assembly a part of it matched, and totals it whole', async () => {
    const { container } = await renderView('bolt')
    expect(rowNames(container)).toEqual(['Fixture', 'Plate', 'Bolt'])
    // The summary counts both parts of the assembly shown, not the one part matched.
    expect(partsStat()).toEqual({ label: 'Parts shown', count: expect.stringMatching(/^2/) })
    // The chips count what the search matched.
    expect(chipCount(/^All/)).toHaveTextContent('1')
  })

  it('counts Generate Quote’s sign-off over the whole quote, whatever the search', async () => {
    const whole = await renderView('')
    const badge = within(screen.getByRole('button', { name: /Generate Quote/ })).getByText(
      /^\d+\/\d+$/,
    ).textContent
    whole.unmount()
    await renderView('bolt')
    expect(
      within(screen.getByRole('button', { name: /Generate Quote/ })).getByText(/^\d+\/\d+$/),
    ).toHaveTextContent(badge)
    expect(badge).toBe('0/2')
  })

  it('says nothing matches when nothing does, with no upload of its own', async () => {
    await renderView('washer')
    expect(screen.getByText('No parts found')).toBeInTheDocument()
    expect(screen.getByText('Nothing matches “washer”.')).toBeInTheDocument()
    // The page's own Upload Part, above; the empty list offers none, since the fix is the search.
    expect(screen.getAllByRole('button', { name: /Upload Part/ })).toHaveLength(1)
  })

  it('takes a search of spaces as no search', async () => {
    const { container } = await renderView('   ')
    expect(rowNames(container)).toEqual(['Bracket', 'Fixture', 'Plate', 'Bolt'])
    expect(partsStat().label).toBe('Parts')
    expect(screen.getByRole('button', { name: 'Collapse Fixture' })).not.toHaveAttribute(
      'aria-disabled',
    )
  })

  it('holds the assembly open, its caret saying the search is why', async () => {
    await renderView('bolt')
    const toggle = screen.getByRole('button', { name: 'Collapse Fixture' })
    expect(toggle).toHaveAttribute('aria-disabled', 'true')
    expect(
      document.getElementById(toggle.getAttribute('aria-describedby') ?? ''),
    ).toHaveTextContent('Clear the search to fold')
  })
})

describe('PartsView drops', () => {
  it('says a drop with no CAD file in it at the pointer, and not as a toast', async () => {
    await renderView('')
    const zone = screen.getByTestId('part-drop-zone')
    const event = createEvent.drop(zone)
    Object.defineProperty(event, 'dataTransfer', {
      value: { types: ['Files'], files: [new File(['%PDF'], 'drawing.pdf')] },
    })
    Object.defineProperties(event, { clientX: { value: 120 }, clientY: { value: 80 } })
    fireEvent(zone, event)
    const chip = (await screen.findByText('Only CAD files can be added')).closest('span')!
    expect(chip).toHaveAttribute('role', 'status')
    expect(chip.style.left).toBe('120px')
    expect(screen.queryByText('Not uploaded')).toBeNull()
  })
})

describe('PartsView under a filter', () => {
  it('opens a folded assembly the Flagged chip keeps a part of, and folds it again after', async () => {
    flagged([BOLT.id])
    const { container } = await renderView('')
    await userEvent.click(screen.getByRole('button', { name: 'Collapse Fixture' }))
    expect(rowNames(container)).toEqual(['Bracket', 'Fixture'])

    await userEvent.click(screen.getByRole('radio', { name: /^Flagged/ }))
    expect(rowNames(container)).toEqual(['Fixture', 'Plate', 'Bolt'])
    const toggle = screen.getByRole('button', { name: 'Collapse Fixture' })
    expect(toggle).toHaveAttribute('aria-disabled', 'true')
    expect(
      document.getElementById(toggle.getAttribute('aria-describedby') ?? ''),
    ).toHaveTextContent('Clear the filter to fold')
    // The summary is the assembly shown, whole.
    expect(partsStat()).toEqual({ label: 'Parts shown', count: expect.stringMatching(/^2/) })

    await userEvent.click(screen.getByRole('radio', { name: /^All/ }))
    expect(rowNames(container)).toEqual(['Bracket', 'Fixture'])
  })
})

describe('PartsView when live updates have stopped', () => {
  it('says so once, with Reload and the way to fix it, and nothing while they run', async () => {
    const whole = await renderView('')
    expect(screen.queryByText(/Live updates stopped/)).toBeNull()
    whole.unmount()

    const onReloadPage = vi.fn()
    await renderView('', { updatesStopped: true, onReloadPage })
    expect(screen.getAllByText(/Live updates stopped/)).toHaveLength(1)
    const status = screen.getByRole('status')
    expect(within(status).getByRole('link', { name: 'Learn more' })).toHaveAttribute(
      'href',
      docsUrl('troubleshooting#part-stuck'),
    )
    await userEvent.click(within(status).getByRole('button', { name: 'Reload' }))
    expect(onReloadPage).toHaveBeenCalledOnce()
  })
})
