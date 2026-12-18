import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import '../../test/helpers/ui-matchers'
import type { BusinessStatus } from '../api'
import { SlotsProvider, type BusinessPaymentsProps, type QuotingAppSlots } from '../slots'
import { BusinessProfile } from './business'
import { AccountCurrencyProvider } from './currency-context'
import type * as Api from '../api'

/*
  The business form: the letterhead in every app, and the payments section only where the app was
  started with one to fill its slot and the server reports payouts.
*/

const api = vi.hoisted(() => ({ fetchBusiness: vi.fn() }))
vi.mock('../api', async (original) => ({ ...(await original<typeof Api>()), ...api }))

const BUSINESS: BusinessStatus = {
  name: 'Acme Machining',
  address: null,
  email: null,
  country: 'US',
  currency: 'USD',
  countryFixed: false,
  payouts: null,
}

/** A payments section that shows what it was given, with a button that reports a change. */
const Payments = ({ status, onChanged }: BusinessPaymentsProps) => (
  <button type="button" onClick={onChanged}>
    Payments: {JSON.stringify(status)}
  </button>
)

const renderForm = (slots: QuotingAppSlots = {}) =>
  render(
    <SlotsProvider value={slots}>
      <AccountCurrencyProvider>
        <BusinessProfile />
      </AccountCurrencyProvider>
    </SlotsProvider>,
  )

beforeEach(() => {
  vi.resetAllMocks()
  api.fetchBusiness.mockResolvedValue(BUSINESS)
})

describe('BusinessProfile', () => {
  it('shows only the letterhead in the public app, whatever the server reports', async () => {
    api.fetchBusiness.mockResolvedValue({ ...BUSINESS, payouts: { ready: true } })

    renderForm()

    expect(await screen.findByDisplayValue('Acme Machining')).toBeInTheDocument()
    expect(screen.queryByText(/Payments/)).not.toBeInTheDocument()
  })

  it('shows no payments section where the server has no payouts', async () => {
    renderForm({ BusinessPayments: Payments })

    expect(await screen.findByDisplayValue('Acme Machining')).toBeInTheDocument()
    expect(screen.queryByText(/Payments/)).not.toBeInTheDocument()
  })

  it('fills the slot with what the payouts report, and reads the business again on a change', async () => {
    api.fetchBusiness.mockResolvedValue({ ...BUSINESS, payouts: { ready: true } })

    renderForm({ BusinessPayments: Payments })
    await userEvent.click(await screen.findByRole('button', { name: 'Payments: {"ready":true}' }))

    // Once for the account currency, once for the form, and once more after the change.
    await waitFor(() => expect(api.fetchBusiness).toHaveBeenCalledTimes(3))
  })

  it.each([true, false])(
    'locks the country only once the server says an account fixed it: %s',
    async (countryFixed) => {
      api.fetchBusiness.mockResolvedValue({ ...BUSINESS, countryFixed })

      renderForm()

      await screen.findByDisplayValue('Acme Machining')
      const country = screen.getByPlaceholderText('Search countries…')
      expect((country as HTMLInputElement).disabled).toBe(countryFixed)
    },
  )
})
