import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Toast } from '@toolpath/ui'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import '../../test/helpers/ui-matchers'
import type { QuoteDetail } from '../api'
import { download } from '../common/download'
import { PackingSlipButton } from './packing-slip-button'
import type * as ApiModule from '../api'
import type * as DownloadModule from '../common/download'

const api = vi.hoisted(() => ({ exportPackingSlip: vi.fn() }))
vi.mock('../api', async (original) => ({ ...(await original<typeof ApiModule>()), ...api }))
vi.mock('../common/download', async (original) => ({
  ...(await original<typeof DownloadModule>()),
  download: vi.fn(),
}))

const quoteOf = (status: QuoteDetail['status']) =>
  ({ id: 'q1', reference: 'Q-7 / A', status, revision: { id: 'r1' } }) as unknown as QuoteDetail

const show = (status: QuoteDetail['status']) =>
  render(
    <Toast.Provider>
      <Toast.List />
      <PackingSlipButton quote={quoteOf(status)} />
    </Toast.Provider>,
  )

/** Opens the button's menu and picks one of its layouts. */
const choose = async (layout: string) => {
  await userEvent.click(screen.getByRole('button', { name: /Packing slip/ }))
  await userEvent.click(await screen.findByRole('menuitem', { name: new RegExp(layout) }))
}

beforeEach(() => {
  vi.resetAllMocks()
})

describe('PackingSlipButton', () => {
  it.each([
    ['By shipment', 'shipments'],
    ['All together', 'together'],
  ] as const)(
    'downloads the won revision’s slip %s, under the name the server gave it',
    async (choice, layout) => {
      const blob = new Blob(['%PDF'])
      api.exportPackingSlip.mockResolvedValue({ blob, filename: 'Q-7-A-packing-slip.pdf' })
      show('won')

      await choose(choice)

      await waitFor(() => expect(download).toHaveBeenCalledWith(blob, 'Q-7-A-packing-slip.pdf'))
      expect(api.exportPackingSlip).toHaveBeenCalledWith('q1', 'r1', layout)
    },
  )

  it.each(['new', 'estimated', 'sent', 'lost'] as const)(
    'is not there while the quote is %s',
    (status) => {
      show(status)

      expect(screen.queryByRole('button', { name: /Packing slip/ })).toBeNull()
    },
  )

  it('says why where the slip cannot be drawn, and downloads nothing', async () => {
    api.exportPackingSlip.mockRejectedValue(new Error('No choice was recorded.'))
    show('won')

    await choose('By shipment')

    expect(await screen.findByText('No choice was recorded.')).toBeInTheDocument()
    expect(download).not.toHaveBeenCalled()
  })
})
