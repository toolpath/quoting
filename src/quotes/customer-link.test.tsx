import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import '../../test/helpers/ui-matchers'
import { docsUrl } from '../docs/docs-links'
import { CustomerLink } from './customer-link'
import type * as ApiModule from '../api'

const api = vi.hoisted(() => ({ createPaymentLink: vi.fn(), saveQuotePayBy: vi.fn() }))
vi.mock('../api', async (original) => ({ ...(await original<typeof ApiModule>()), ...api }))

const open = async () => {
  render(
    <CustomerLink
      quoteId="q1"
      revisionId="r1"
      paymentsReady={false}
      payBy={{ card: false, purchaseOrder: true }}
      customerName="Acme"
      itemWord="part"
      notReady={null}
    />,
  )
  await userEvent.click(screen.getByRole('button', { name: /Customer link/ }))
}

beforeEach(() => {
  vi.resetAllMocks()
})

describe('CustomerLink', () => {
  it('hands out the address the server built, not the one this browser is at', async () => {
    api.createPaymentLink.mockResolvedValue({
      token: 'tok',
      url: 'https://quotes.example.com/pay/tok',
    })
    await open()

    expect(await screen.findByLabelText('Customer link address')).toHaveValue(
      'https://quotes.example.com/pay/tok',
    )
    expect(screen.queryByText(/APP_URL/)).not.toBeInTheDocument()
  })

  it('says customers cannot open the link until APP_URL is set, and gives no address to copy', async () => {
    api.createPaymentLink.mockResolvedValue({ token: 'tok', url: null })
    await open()

    expect(await screen.findByText(/until APP_URL is set/)).toBeInTheDocument()
    expect(screen.queryByLabelText('Customer link address')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Copy' })).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Learn more' })).toHaveAttribute(
      'href',
      docsUrl('troubleshooting#customer-link'),
    )
  })

  it('still opens the page as the customer in this browser, whatever APP_URL is', async () => {
    api.createPaymentLink.mockResolvedValue({ token: 'tok', url: null })
    await open()

    expect(await screen.findByRole('link', { name: /Open as the customer/ })).toHaveAttribute(
      'href',
      '/pay/tok',
    )
  })
})
