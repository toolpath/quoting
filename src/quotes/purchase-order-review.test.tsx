import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Dialog, Toast } from '@toolpath/ui'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import '../../test/helpers/ui-matchers'
import type { PurchaseOrderSummary, QuoteDetail } from '../api'
import { PurchaseOrderReview } from './purchase-order-review'
import type * as ApiModule from '../api'

const api = vi.hoisted(() => ({
  confirmPurchaseOrder: vi.fn(),
  fetchPurchaseOrderFile: vi.fn(),
  removePurchaseOrder: vi.fn(),
}))
vi.mock('../api', async (original) => ({ ...(await original<typeof ApiModule>()), ...api }))

const QUOTE = {
  id: 'q1',
  reference: 'Q-7',
  customer: { id: 'c1', name: 'Acme', contact: null, address: null },
  fromName: 'Shop',
  fromAddress: null,
  revision: { id: 'r1', number: 1, locked: false },
  pricing: null,
} as unknown as QuoteDetail

const ORDER = {
  filename: 'po.pdf',
  sizeBytes: 10,
  uploadedAt: '2026-01-01T00:00:00Z',
  confirmedAt: null,
  currency: 'USD',
  total: 100,
  lines: [],
  charges: [],
  expedite: null,
} as unknown as PurchaseOrderSummary

const show = () => {
  const onChanged = vi.fn()
  render(
    <Toast.Provider>
      <Toast.List />
      <Dialog.Provider>
        <PurchaseOrderReview quote={QUOTE} purchaseOrder={ORDER} onChanged={onChanged} />
      </Dialog.Provider>
    </Toast.Provider>,
  )
  return onChanged
}

beforeEach(() => {
  vi.resetAllMocks()
  api.fetchPurchaseOrderFile.mockResolvedValue(new Blob(['%PDF']))
  URL.createObjectURL = vi.fn(() => 'blob:po')
  URL.revokeObjectURL = vi.fn()
})

describe('PurchaseOrderReview', () => {
  it('waits on the file with the mark alone', () => {
    api.fetchPurchaseOrderFile.mockReturnValue(new Promise(() => undefined))
    show()
    expect(screen.getByRole('status', { name: 'Loading' })).toBeInTheDocument()
    expect(screen.queryByText('Loading the purchase order…')).toBeNull()
  })

  it('confirms the order and reads it again, with no toast saying so', async () => {
    api.confirmPurchaseOrder.mockResolvedValue(undefined)
    const onChanged = show()
    await userEvent.click(screen.getByRole('button', { name: 'Confirm order' }))
    const asked = await screen.findByRole('alertdialog')
    await userEvent.click(within(asked).getByRole('button', { name: 'Confirm order' }))
    await waitFor(() => expect(onChanged).toHaveBeenCalled())
    expect(screen.queryByText('Order confirmed')).toBeNull()
  })

  it('removes the order and reads it again, with no toast saying so', async () => {
    api.removePurchaseOrder.mockResolvedValue(undefined)
    const onChanged = show()
    await userEvent.click(screen.getByRole('button', { name: 'Remove purchase order' }))
    const asked = await screen.findByRole('alertdialog')
    await userEvent.click(within(asked).getByRole('button', { name: /Remove/ }))
    await waitFor(() => expect(onChanged).toHaveBeenCalled())
    expect(screen.queryByText('Purchase order removed')).toBeNull()
  })

  it('still says a confirm the server refused', async () => {
    api.confirmPurchaseOrder.mockRejectedValue(new Error('The prices changed.'))
    show()
    await userEvent.click(screen.getByRole('button', { name: 'Confirm order' }))
    const asked = await screen.findByRole('alertdialog')
    await userEvent.click(within(asked).getByRole('button', { name: 'Confirm order' }))
    expect(await screen.findByText('Order not confirmed')).toBeInTheDocument()
    expect(screen.getByText('The prices changed.')).toBeInTheDocument()
  })
})
