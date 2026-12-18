import { render, screen } from '@testing-library/react'
import { Dialog } from '@toolpath/ui'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import '../../test/helpers/ui-matchers'
import type { QuoteDetail } from '../api'
import { docsUrl } from '../docs/docs-links'
import { ExportEmailModal } from './quote-export-dialogs'
import type * as ApiModule from '../api'

const api = vi.hoisted(() => ({ fetchTemplates: vi.fn(), exportQuoteEmail: vi.fn() }))
vi.mock('../api', async (original) => ({ ...(await original<typeof ApiModule>()), ...api }))

const QUOTE = {
  id: 'q1',
  reference: 'Q-7',
  templateId: 't1',
  customer: { email: 'buyer@example.com' },
  parts: [],
  payment: null,
  revision: { id: 'r1', locked: false },
} as unknown as QuoteDetail

const open = () =>
  render(
    <Dialog.Provider>
      <ExportEmailModal
        quote={QUOTE}
        canSend
        beforeExport={() => Promise.resolve()}
        onPreviewPdf={vi.fn()}
        onSent={vi.fn()}
        onClose={vi.fn()}
      />
    </Dialog.Provider>,
  )

beforeEach(() => {
  vi.resetAllMocks()
  api.fetchTemplates.mockResolvedValue([{ id: 't1', name: 'Default', isDefault: true }])
})

describe('ExportEmailModal', () => {
  it('says before sending that email is not set up on this server, and links what to do', async () => {
    api.exportQuoteEmail.mockResolvedValue({
      subject: 'Quote',
      html: '',
      text: 'Hi',
      delivers: false,
    })
    open()

    const note = await screen.findByText(/Email isn’t set up on this server/)
    expect(note).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Learn more' })).toHaveAttribute(
      'href',
      docsUrl('troubleshooting#email-not-delivered'),
    )
  })

  it('says nothing of it where the server delivers', async () => {
    api.exportQuoteEmail.mockResolvedValue({
      subject: 'Quote',
      html: '',
      text: 'Hi',
      delivers: true,
    })
    open()

    await screen.findByDisplayValue('Quote')
    expect(screen.queryByText(/isn’t set up/)).not.toBeInTheDocument()
  })
})
