import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useParams } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import '../../test/helpers/ui-matchers'
import { HelpButton } from '../common/top-bar'
import { TourProvider } from '../common/tours'
import { SettingsNav, SettingsPage } from './settings-page'
import { SETTINGS_PAGES, settingsPageFor } from './settings-pages'

// The page's content, which the tour does not point at, and which reads the server.
vi.mock('../quotes/customer-table', () => ({ CustomerTable: () => <p>Customers</p> }))

const Nav = () => <SettingsNav current={settingsPageFor(useParams().kind)} />

const renderAt = (path: string) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/settings/:kind" element={<Nav />} />
      </Routes>
      <button type="button">After</button>
    </MemoryRouter>,
  )

describe('SettingsNav', () => {
  it('is one Tab stop, on the page shown', async () => {
    const user = userEvent.setup()
    renderAt('/settings/machines')

    await user.tab()
    expect(document.activeElement).toBe(screen.getByRole('link', { name: 'Machines' }))
    await user.tab()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'After' }))
  })

  it('opens the next and previous pages with the arrow keys, across groups', async () => {
    const user = userEvent.setup()
    renderAt('/settings/email-templates')

    await user.tab()
    await user.keyboard('{ArrowDown}')
    const materials = screen.getByRole('link', { name: 'Materials' })
    expect(document.activeElement).toBe(materials)
    expect(materials.getAttribute('aria-current')).toBe('page')

    await user.keyboard('{ArrowUp}{ArrowUp}')
    const estimates = screen.getByRole('link', { name: 'Estimates' })
    expect(document.activeElement).toBe(estimates)
    expect(estimates.getAttribute('aria-current')).toBe('page')
  })

  it('walks from Processes into the pages beneath it, and reaches every page', async () => {
    const user = userEvent.setup()
    renderAt('/settings/materials')

    await user.tab()
    await user.keyboard('{ArrowDown}')
    expect(document.activeElement).toBe(screen.getByRole('link', { name: 'Processes' }))
    await user.keyboard('{ArrowDown}')
    const machines = screen.getByRole('link', { name: 'Machines' })
    expect(document.activeElement).toBe(machines)
    expect(machines.getAttribute('aria-current')).toBe('page')

    await user.keyboard('{Home}')
    const reached = [document.activeElement?.textContent]
    for (let step = 1; step < SETTINGS_PAGES.length; step++) {
      await user.keyboard('{ArrowDown}')
      reached.push(document.activeElement?.textContent)
    }
    expect(reached).toEqual(screen.getAllByRole('link').map((link) => link.textContent))
    expect(reached).toHaveLength(SETTINGS_PAGES.length)
  })

  it('lists the Process pages beneath Processes', () => {
    renderAt('/settings/processes')
    const processes = screen.getByRole('link', { name: 'Processes' }).closest('li')!
    expect(
      within(processes)
        .getAllByRole('link')
        .map((link) => link.textContent),
    ).toEqual(['Processes', 'Machines', 'Tool Libraries', 'Stock', 'Rules'])
  })

  it('jumps to the first and last pages with Home and End', async () => {
    const user = userEvent.setup()
    renderAt('/settings/stock')

    await user.tab()
    await user.keyboard('{Home}')
    expect(document.activeElement).toBe(screen.getByRole('link', { name: 'Customers' }))
    await user.keyboard('{End}')
    expect(document.activeElement).toBe(screen.getByRole('link', { name: 'Rules' }))
  })
})

describe('the Settings page’s tour, from Help', () => {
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

  it('walks the pages that shape a quote, in the nav, ending on Done', async () => {
    render(
      <MemoryRouter initialEntries={['/settings/customers']}>
        <TourProvider enabled>
          <HelpButton />
          <Routes>
            <Route path="/settings/:kind" element={<SettingsPage />} />
          </Routes>
        </TourProvider>
      </MemoryRouter>,
    )
    const anchor = (name: string) => document.querySelector<HTMLElement>(`[data-tour="${name}"]`)
    const pages = [
      ['account', 'Account Settings'],
      ['estimates', 'Estimates'],
      ['email-templates', 'Email Templates'],
      ['processes', 'Processes'],
      ['tool-libraries', 'Tool Libraries'],
    ] as const
    for (const [page, name] of pages) {
      expect(anchor(`settings-${page}`)).toBe(screen.getByRole('link', { name }))
    }
    await userEvent.click(screen.getByRole('button', { name: 'Help' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Tour this page' }))
    for (const [index, [, title]] of pages.entries()) {
      const step = await screen.findByRole('dialog', { name: title })
      expect(within(step).getByText(`${index + 1} of ${pages.length}`)).toBeInTheDocument()
      await userEvent.click(
        within(step).getByRole('button', { name: index === pages.length - 1 ? 'Done' : 'Next' }),
      )
    }
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    // A tour opens no page: the one shown stays.
    expect(screen.getByRole('link', { name: 'Customers' })).toHaveAttribute('aria-current', 'page')
  })
})
