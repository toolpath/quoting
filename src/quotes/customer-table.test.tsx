import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Dialog, Toast } from '@toolpath/ui'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import '../../test/helpers/ui-matchers'
import type { Customer } from '../api'
import { CustomerTable } from './customer-table'
import type * as ApiModule from '../api'

const api = vi.hoisted(() => ({
  fetchCustomers: vi.fn(),
  createCustomer: vi.fn(),
  saveCustomer: vi.fn(),
  deleteCustomer: vi.fn(),
}))

vi.mock('../api', async (original) => ({
  ...(await original<typeof ApiModule>()),
  ...api,
}))

const ACME: Customer = {
  id: 'acme',
  firstName: 'Ada',
  lastName: 'Lovelace',
  companyName: 'Acme',
  name: 'Acme',
  contact: 'Ada Lovelace',
  email: 'ada@acme.test',
  phone: null,
  address: '1 Mill Lane',
}

const renderTable = () =>
  render(
    <Toast.Provider>
      <Dialog.Provider>
        <CustomerTable />
      </Dialog.Provider>
    </Toast.Provider>,
  )

const cell = (column: string, name: string) =>
  screen.getByRole('button', { name: new RegExp(`^${column} for ${name}:`) })

beforeEach(() => {
  vi.resetAllMocks()
  api.fetchCustomers.mockResolvedValue({ customers: [ACME] })
  api.saveCustomer.mockResolvedValue({ saved: true })
  api.createCustomer.mockResolvedValue({ id: 'new' })
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('CustomerTable', () => {
  it('shows each customer’s company, contact and how to reach them', async () => {
    renderTable()
    expect(await screen.findByText('Acme')).toBeInTheDocument()
    expect(cell('Contact', 'Acme')).toHaveTextContent('Ada Lovelace')
    expect(cell('Email', 'Acme')).toHaveTextContent('ada@acme.test')
    expect(cell('Phone', 'Acme')).toHaveTextContent('—')
  })

  it('saves a contact as first and last name, keeping the fields not shown', async () => {
    renderTable()
    await screen.findByText('Acme')
    await userEvent.click(cell('Contact', 'Acme'))
    const input = screen.getByRole('textbox')
    await userEvent.clear(input)
    await userEvent.type(input, 'Grace Brewster Hopper{Enter}')
    await waitFor(() =>
      expect(api.saveCustomer).toHaveBeenCalledWith('acme', {
        firstName: 'Grace',
        lastName: 'Brewster Hopper',
        companyName: 'Acme',
        email: 'ada@acme.test',
        phone: null,
        address: '1 Mill Lane',
      }),
    )
  })

  it('adds a customer named New customer, with its company open to type over', async () => {
    renderTable()
    await screen.findByText('Acme')
    await userEvent.click(screen.getByRole('button', { name: 'New customer' }))
    await waitFor(() =>
      expect(api.createCustomer).toHaveBeenCalledWith(
        expect.objectContaining({ companyName: 'New customer', firstName: null }),
      ),
    )
    expect(await screen.findByRole('textbox')).toHaveValue('New customer')
  })

  it('asks before deleting, in the customer’s own words, and says why it was refused', async () => {
    api.deleteCustomer.mockRejectedValue(new Error('Acme has 2 quotes and cannot be deleted.'))
    renderTable()
    await screen.findByText('Acme')
    await userEvent.click(screen.getByRole('button', { name: 'More actions for Acme' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Delete' }))
    expect(
      await screen.findByText(/A customer with quotes addressed to them cannot be deleted/),
    ).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Delete customer' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Acme has 2 quotes and cannot be deleted.',
    )
    expect(cell('Company', 'Acme')).toBeInTheDocument()
  })

  it('opens the full customer dialog from the row’s Edit details button', async () => {
    renderTable()
    await screen.findByText('Acme')
    await userEvent.click(screen.getByRole('button', { name: 'Edit details for Acme' }))
    expect(await screen.findByDisplayValue('1 Mill Lane')).toBeInTheDocument()
  })

  it('moves between rows with the arrow keys', async () => {
    api.fetchCustomers.mockResolvedValue({
      customers: [ACME, { ...ACME, id: 'globex', name: 'Globex', companyName: 'Globex' }],
    })
    // The list moves only between rows on screen, and jsdom lays nothing out.
    vi.spyOn(HTMLElement.prototype, 'getClientRects').mockReturnValue([
      {},
    ] as unknown as DOMRectList)
    renderTable()
    await screen.findByText('Globex')
    cell('Company', 'Acme').focus()
    await userEvent.keyboard('{ArrowDown}')
    expect(document.activeElement).toBe(cell('Company', 'Globex'))
  })
})
