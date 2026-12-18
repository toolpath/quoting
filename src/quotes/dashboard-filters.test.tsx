import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Dialog, Toast } from '@toolpath/ui'
import { MemoryRouter, useLocation } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import '../../test/helpers/ui-matchers'
import type { Customer, QuoteListPage, QuoteSummary } from '../api'
import type { TagListing } from '../common/tags'
import { TopBar } from '../common/top-bar'
import { TourProvider } from '../common/tours'
import { Dashboard } from './dashboard'
import type * as ApiModule from '../api'

const api = vi.hoisted(() => ({
  fetchQuotes: vi.fn(),
  fetchTags: vi.fn(),
  fetchCustomers: vi.fn(),
  setQuoteTag: vi.fn(),
  saveTag: vi.fn(),
}))

vi.mock('../api', async (original) => ({
  ...(await original<typeof ApiModule>()),
  ...api,
}))
// The rows' figures and live updates are their own concern, and reach for the server.
vi.mock('./use-part-figures', () => ({ usePartFigures: () => ({ figures: new Map() }) }))
vi.mock('./use-quote-part-events', () => ({ usePartEvents: () => {} }))

const RUSH_ID = '00000000-0000-4000-8000-0000000000aa'
const AERO_ID = '00000000-0000-4000-8000-0000000000bb'
const ACME_ID = '00000000-0000-4000-8000-0000000000cc'

const RUSH: TagListing = { id: RUSH_ID, name: 'Rush', color: 'red', quoteCount: 1 }
const AERO: TagListing = { id: AERO_ID, name: 'Aero', color: 'blue', quoteCount: 0 }
const ACME: Customer = {
  id: ACME_ID,
  firstName: null,
  lastName: null,
  companyName: 'Acme',
  name: 'Acme',
  contact: null,
  email: null,
  phone: null,
  address: null,
}

const QUOTE = {
  id: 'quote-1',
  reference: 'Q-1',
  customer: ACME,
  status: 'new',
  revisionId: 'rev-1',
  partCount: 0,
  parts: [],
  createdAt: '2026-10-02T12:00:00.000Z',
  dueAt: null,
  expiresAt: null,
  tags: [{ id: RUSH_ID, name: 'Rush', color: 'red' }],
} satisfies QuoteSummary

const page = (quotes: Array<QuoteSummary>): QuoteListPage => ({
  quotes,
  total: quotes.length,
  page: 1,
  pageCount: 1,
  pageSize: 25,
})

/** The address the page is at, to read what the filters wrote. */
const Address = () => {
  const { search } = useLocation()
  return <output aria-label="Address">{search}</output>
}

const address = () => new URLSearchParams(screen.getByLabelText('Address').textContent)

const renderAt = (path: string) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <Toast.Provider>
        <Toast.List />
        <Dialog.Provider>
          <Dashboard />
          <Address />
        </Dialog.Provider>
      </Toast.Provider>
    </MemoryRouter>,
  )

afterEach(() => {
  vi.useRealTimers()
})

beforeEach(() => {
  vi.resetAllMocks()
  api.fetchQuotes.mockResolvedValue(page([QUOTE]))
  api.fetchTags.mockResolvedValue([RUSH, AERO])
  api.fetchCustomers.mockResolvedValue({ customers: [ACME] })
})

describe('the dashboard’s filters', () => {
  it('lists by the filters in the address, beside the page and the search', async () => {
    renderAt(
      `/?page=2&q=acme&tag=${RUSH_ID}&tag=${AERO_ID}&status=sent&customer=${ACME_ID}&from=2026-10-01&to=2026-10-31`,
    )
    await waitFor(() =>
      expect(api.fetchQuotes.mock.calls.at(-1)).toEqual([
        2,
        'acme',
        {
          tagIds: [RUSH_ID, AERO_ID],
          status: 'sent',
          customerId: ACME_ID,
          created: null,
          from: '2026-10-01',
          to: '2026-10-31',
        },
      ]),
    )
    expect(await screen.findByRole('button', { name: 'Filter by tag: 2 tags' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Filter by status: Sent' })).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: /^Filter by created: Oct 1\s–\s31, 2026$/ }),
    ).toBeInTheDocument()
  })

  it('takes a created span from its dropdown, and clears days chosen before', async () => {
    renderAt('/?from=2026-10-01&to=2026-10-31&page=2')
    await userEvent.click(await screen.findByRole('button', { name: /^Filter by created: Oct 1/ }))
    await userEvent.click(await screen.findByRole('radio', { name: 'Last 30 days' }))
    await waitFor(() => expect(address().toString()).toBe('created=last_30_days'))
    await userEvent.click(screen.getByRole('button', { name: 'Filter by created: Last 30 days' }))
    await userEvent.click(await screen.findByRole('radio', { name: 'All time' }))
    await waitFor(() => expect(address().toString()).toBe(''))
  })

  it('keeps the calendar inside the Created dropdown, shown only for Custom range', async () => {
    // The calendar opens on this month: a fixed one, so the days below are on it.
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 10, 10, 12))
    renderAt('/?created=last_7_days')
    // One Created control in the header: no range picker beside it.
    expect(screen.queryByRole('button', { name: /^Created between/ })).toBeNull()
    await userEvent.click(
      await screen.findByRole('button', { name: 'Filter by created: Last 7 days' }),
    )
    const dropdown = await screen.findByRole('dialog', { name: 'Created' })
    expect(within(dropdown).queryByRole('button', { name: /^Created between/ })).toBeNull()
    await userEvent.click(within(dropdown).getByRole('radio', { name: 'Custom range' }))
    // Choosing Custom range changes nothing until the days are picked.
    expect(address().toString()).toBe('created=last_7_days')
    await userEvent.click(within(dropdown).getByRole('button', { name: /^Created between/ }))
    await userEvent.click(await screen.findByRole('button', { name: /^Monday, November 2, 2026/ }))
    await userEvent.click(screen.getByRole('button', { name: /^Friday, November 6, 2026/ }))
    await waitFor(() => expect(address().toString()).toBe('from=2026-11-02&to=2026-11-06'))
    expect(
      screen.getByRole('button', { name: /^Filter by created: Nov 2\s–\s6, 2026$/ }),
    ).toBeInTheDocument()
  })

  it('writes a status chosen into the address', async () => {
    renderAt('/')
    await userEvent.click(
      await screen.findByRole('button', { name: 'Filter by status: All statuses' }),
    )
    await userEvent.click(await screen.findByRole('menuitemradio', { name: 'Not sent' }))
    await waitFor(() => expect(address().toString()).toBe('status=not-sent'))
  })

  it('drops a tag the workspace no longer has from the address, keeping the rest', async () => {
    renderAt(`/?tag=00000000-0000-4000-8000-0000000000dd&tag=${AERO_ID}`)
    await waitFor(() => expect(address().getAll('tag')).toEqual([AERO_ID]))
    expect(api.fetchQuotes.mock.calls.at(-1)?.[2]).toMatchObject({ tagIds: [AERO_ID] })
    expect(screen.getByRole('button', { name: 'Filter by tag: Aero' })).toBeInTheDocument()
  })

  it('ticks tags into the address, any of them, and unticks them out', async () => {
    renderAt('/')
    await userEvent.click(await screen.findByRole('button', { name: 'Filter by tag: Tags' }))
    await userEvent.click(await screen.findByRole('menuitemcheckbox', { name: 'Rush' }))
    await waitFor(() => expect(address().getAll('tag')).toEqual([RUSH_ID]))
    await userEvent.click(screen.getByRole('menuitemcheckbox', { name: 'Aero' }))
    await waitFor(() => expect(address().getAll('tag')).toEqual([RUSH_ID, AERO_ID]))
    expect(screen.getByRole('menuitemcheckbox', { name: 'Rush' })).toHaveAttribute(
      'aria-checked',
      'true',
    )
    await userEvent.click(screen.getByRole('menuitemcheckbox', { name: 'Rush' }))
    await waitFor(() => expect(address().getAll('tag')).toEqual([AERO_ID]))
  })

  it('says when the filters match nothing, and clears them', async () => {
    api.fetchQuotes.mockResolvedValue(page([]))
    renderAt(`/?q=acme&status=won&tag=${RUSH_ID}`)
    expect(await screen.findByText('No quotes found')).toBeInTheDocument()
    const empty = screen.getByText('No quotes found').closest('div')!.parentElement!
    await userEvent.click(within(empty).getByRole('button', { name: 'Clear filters' }))
    await waitFor(() => expect(address().toString()).toBe('q=acme'))
  })

  it('offers a new quote, not a clear, when nothing is filtered and nothing exists', async () => {
    api.fetchQuotes.mockResolvedValue(page([]))
    renderAt('/')
    expect(await screen.findByText('No quotes yet')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Clear filters' })).toBeNull()
  })
})

describe('a quote with no ID on the dashboard', () => {
  it('reads a dash, not a shouted sentence', async () => {
    api.fetchQuotes.mockResolvedValue(page([{ ...QUOTE, reference: null }]))
    renderAt('/')
    expect(await screen.findByText('No quote ID')).toHaveClass('sr-only')
    expect(screen.queryByText('NO QUOTE ID')).toBeNull()
  })
})

describe('tags on the dashboard’s rows', () => {
  it('applies a tag from the row’s +, then lists again', async () => {
    api.setQuoteTag.mockResolvedValue({
      tags: [
        { id: RUSH_ID, name: 'Rush', color: 'red' },
        { id: AERO_ID, name: 'Aero', color: 'blue' },
      ],
    })
    renderAt('/')
    await userEvent.click(await screen.findByRole('combobox', { name: 'Add a tag to Q-1' }))
    const loads = api.fetchQuotes.mock.calls.length
    await userEvent.click(await screen.findByRole('option', { name: 'Aero' }))
    expect(api.setQuoteTag).toHaveBeenCalledWith('quote-1', AERO_ID, true)
    await waitFor(() => expect(api.fetchQuotes.mock.calls.length).toBeGreaterThan(loads))
  })

  it('opens the row’s tag search from Tags… in its menu, focused, and applies from there', async () => {
    api.setQuoteTag.mockResolvedValue({
      tags: [
        { id: RUSH_ID, name: 'Rush', color: 'red' },
        { id: AERO_ID, name: 'Aero', color: 'blue' },
      ],
    })
    renderAt('/')
    await userEvent.click(await screen.findByRole('button', { name: 'Actions for Q-1' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Tags…' }))
    const search = await screen.findByRole('combobox', { name: 'Search or create a tag for Q-1' })
    await waitFor(() => expect(document.activeElement).toBe(search))
    expect(screen.queryByRole('menu')).toBeNull()
    await userEvent.click(await screen.findByRole('option', { name: 'Aero' }))
    expect(api.setQuoteTag).toHaveBeenCalledWith('quote-1', AERO_ID, true)
  })
})

describe('managing tags from the dashboard', () => {
  it('opens Manage Tags from the top of the Tags filter, and lists again when a tag changes', async () => {
    renderAt('/')
    await userEvent.click(await screen.findByRole('button', { name: 'Filter by tag: Tags' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Manage tags…' }))
    const manager = await screen.findByRole('dialog', { name: 'Manage tags' })
    await userEvent.click(
      await within(manager).findByRole('button', { name: 'Colour of Rush: Red. Change' }),
    )
    const loads = api.fetchQuotes.mock.calls.length
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Pink' }))
    await waitFor(() =>
      expect(api.saveTag).toHaveBeenCalledWith(RUSH_ID, { name: 'Rush', color: 'pink' }),
    )
    await waitFor(() => expect(api.fetchQuotes.mock.calls.length).toBeGreaterThan(loads))
  })
})

describe('the dashboard’s tour, from Help', () => {
  beforeEach(() => {
    // jsdom lays nothing out: every element is given a box, as in a browser.
    vi.spyOn(Element.prototype, 'getClientRects').mockImplementation(
      () => [new DOMRect(0, 0, 10, 10)] as unknown as DOMRectList,
    )
    Element.prototype.scrollIntoView = vi.fn()
  })
  afterEach(() => {
    vi.restoreAllMocks()
  })

  /** The dashboard under the top bar, as the app draws it, with the tours on. */
  const renderWithBar = () =>
    render(
      <MemoryRouter initialEntries={['/']}>
        <Toast.Provider>
          <Dialog.Provider>
            <TourProvider enabled>
              <TopBar />
              <Dashboard />
            </TourProvider>
          </Dialog.Provider>
        </Toast.Provider>
      </MemoryRouter>,
    )
  const anchor = (name: string) => document.querySelector<HTMLElement>(`[data-tour="${name}"]`)
  /** Start the tour from Help and walk it to Done, each step by its title, counted among them. */
  const walk = async (titles: ReadonlyArray<string>) => {
    await userEvent.click(screen.getByRole('button', { name: 'Help' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Tour this page' }))
    for (const [index, title] of titles.entries()) {
      const step = await screen.findByRole('dialog', { name: title })
      expect(within(step).getByText(`${index + 1} of ${titles.length}`)).toBeInTheDocument()
      await userEvent.click(
        within(step).getByRole('button', { name: index === titles.length - 1 ? 'Done' : 'Next' }),
      )
    }
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  }

  it('walks the filters, the first quote’s ID and its status', async () => {
    renderWithBar()
    await screen.findByText('Acme')
    expect(anchor('quote-filters')).toBe(screen.getByRole('group', { name: 'Filters' }))
    expect(anchor('quote-id')).toHaveTextContent('Q-1')
    expect(anchor('quote-status')).toBe(
      screen.getByRole('button', { name: 'Status: New. Change status' }),
    )
    await walk(['Filters', 'Quote ID', 'Status'])
    // A tour changes nothing.
    expect(api.setQuoteTag).not.toHaveBeenCalled()
  })

  it('is offered with no quotes too, leaving out the steps about a row', async () => {
    api.fetchQuotes.mockResolvedValue(page([]))
    renderWithBar()
    await screen.findByText('No quotes yet')
    expect(anchor('quote-id')).toBeNull()
    await walk(['Filters'])
  })
})
