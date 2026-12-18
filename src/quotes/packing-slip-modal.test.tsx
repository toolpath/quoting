import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import '../../test/helpers/ui-matchers'
import type { QuoteDetail } from '../api'
import { download } from '../common/download'
import { PackingSlipModal } from './quote-export-dialogs'
import type * as ApiModule from '../api'
import type * as DownloadModule from '../common/download'

const api = vi.hoisted(() => ({ exportPackingSlip: vi.fn() }))
vi.mock('../api', async (original) => ({ ...(await original<typeof ApiModule>()), ...api }))
vi.mock('../common/download', async (original) => ({
  ...(await original<typeof DownloadModule>()),
  download: vi.fn(),
}))

const QUOTE = {
  id: 'q1',
  reference: 'Q-7',
  status: 'won',
  revision: { id: 'r1' },
} as unknown as QuoteDetail

beforeEach(() => {
  vi.resetAllMocks()
  api.exportPackingSlip.mockResolvedValue({
    blob: new Blob(['%PDF']),
    filename: 'Q-7-packing-slip.pdf',
  })
  URL.createObjectURL = vi.fn(() => 'blob:slip')
  URL.revokeObjectURL = vi.fn()
})

describe('PackingSlipModal', () => {
  it('previews a page for each shipment, and every item together once asked', async () => {
    render(<PackingSlipModal quote={QUOTE} onClose={vi.fn()} />)

    await waitFor(() => expect(api.exportPackingSlip).toHaveBeenCalledWith('q1', 'r1', 'shipments'))
    await userEvent.click(screen.getByRole('button', { name: 'All together' }))

    await waitFor(() =>
      expect(api.exportPackingSlip).toHaveBeenLastCalledWith('q1', 'r1', 'together'),
    )
  })

  it('downloads the slip previewed under the server’s name, then closes', async () => {
    const blob = new Blob(['%PDF'])
    api.exportPackingSlip.mockResolvedValue({ blob, filename: 'Q-7-packing-slip.pdf' })
    const onClose = vi.fn()
    render(<PackingSlipModal quote={QUOTE} onClose={onClose} />)

    await screen.findByTitle('Packing slip preview')
    await userEvent.click(screen.getByRole('button', { name: 'Download packing slip' }))

    expect(download).toHaveBeenCalledWith(blob, 'Q-7-packing-slip.pdf')
    expect(onClose).toHaveBeenCalled()
  })

  it('says why where the slip cannot be drawn, and offers nothing to download', async () => {
    api.exportPackingSlip.mockRejectedValue(new Error('No choice was recorded.'))
    const onClose = vi.fn()
    render(<PackingSlipModal quote={QUOTE} onClose={onClose} />)

    const alerts = await screen.findAllByRole('alert')
    expect(alerts.some((alert) => alert.textContent.includes('No choice was recorded.'))).toBe(true)
    const submit = screen.getByRole('button', { name: 'Download packing slip' })
    expect(submit).toBeDisabled()
    await userEvent.click(submit)
    expect(download).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
  })
})
