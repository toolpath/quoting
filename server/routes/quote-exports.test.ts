import { Hono } from 'hono'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_TEMPLATE_CONFIG } from '../../src/quote-templates/model'
import { EmailError, type Mailer } from '../lib/email/mailer'
import { registerQuoteExports } from './quote-exports'
import { log } from '../log'
import type * as QuoteThumbnailsModule from '../lib/quote-thumbnails'
import type * as QuotePdfModule from '../../src/quote-templates/quote-pdf'
import type * as EmailModule from '../lib/email'
import type * as ConfigModule from '../config'
import type * as PackingSlipModule from '../templates/packing-slip'
import type { renderQuoteEmail } from '../../src/quote-templates/quote-email'
import type { renderQuotePdf } from '../../src/quote-templates/quote-pdf'

const mocks = vi.hoisted(() => ({
  workspaceForRequest: vi.fn(),
  findWorkspaceTemplate: vi.fn(),
  buildQuotePresentation: vi.fn(),
  renderQuoteEmail: vi.fn<typeof renderQuoteEmail>(),
  renderQuotePdf: vi.fn<typeof renderQuotePdf>(),
  mailerSend: vi.fn<Mailer['send']>(),
  getMailer: vi.fn(),
  getDb: vi.fn(),
  isRevisionOrdered: vi.fn(),
  setQuoteStage: vi.fn(),
  loadQuoteThumbnails: vi.fn(),
  createPaymentLink: vi.fn(),
  buildPackingSlip: vi.fn(),
  renderPackingSlipPdf: vi.fn(),
  server: { appUrl: null as string | null },
}))

vi.mock('../lib/authorize', () => ({ workspaceForRequest: mocks.workspaceForRequest }))
vi.mock('../lib/templates', () => ({ findWorkspaceTemplate: mocks.findWorkspaceTemplate }))
vi.mock('../lib/quote-presentation', () => ({
  buildQuotePresentation: mocks.buildQuotePresentation,
}))
vi.mock('../lib/quote-thumbnails', async (importOriginal) => ({
  ...(await importOriginal<typeof QuoteThumbnailsModule>()),
  loadQuoteThumbnails: mocks.loadQuoteThumbnails,
}))
vi.mock('../../src/quote-templates/quote-email', () => ({
  renderQuoteEmail: mocks.renderQuoteEmail,
}))
vi.mock('../../src/quote-templates/quote-pdf', async (importOriginal) => ({
  ...(await importOriginal<typeof QuotePdfModule>()),
  renderQuotePdf: mocks.renderQuotePdf,
}))
vi.mock('../lib/email', async (importOriginal) => ({
  ...(await importOriginal<typeof EmailModule>()),
  getMailer: mocks.getMailer,
}))
vi.mock('../data/db', () => ({ getDb: mocks.getDb }))
vi.mock('../config', async (importOriginal) => {
  const { config } = await importOriginal<typeof ConfigModule>()
  return { config: { ...config, server: mocks.server } }
})
vi.mock('../lib/payments', () => ({
  createPaymentLink: mocks.createPaymentLink,
  paymentUrl: (token: string) => `${String(mocks.server.appUrl)}/pay/${token}`,
}))
vi.mock('../lib/packing-slip', () => ({ buildPackingSlip: mocks.buildPackingSlip }))
vi.mock('../templates/packing-slip', async (importOriginal) => ({
  ...(await importOriginal<typeof PackingSlipModule>()),
  renderPackingSlipPdf: mocks.renderPackingSlipPdf,
}))
vi.mock('../lib/quote-writes', () => ({ setQuoteStage: mocks.setQuoteStage }))
vi.mock('../lib/revision-holds', () => ({ isRevisionOrdered: mocks.isRevisionOrdered }))

const WORKSPACE_ID = '00000000-0000-4000-8000-000000000001'
const QUOTE_ID = '00000000-0000-4000-8000-000000000002'
const REVISION_ID = '00000000-0000-4000-8000-000000000003'
const TEMPLATE_ID = '00000000-0000-4000-8000-000000000004'

const app = () => {
  const api = new Hono()
  registerQuoteExports(api)
  return api
}

/** The quote every test starts from, as `buildQuotePresentation` answers it. */
const presentationFixture = () => ({
  workspace: { logoBytes: null, logoMime: null },
  revision: { id: REVISION_ID, lockedAt: null },
  model: {
    reference: 'Q-42',
    revisionNumber: 1,
    recipient: { name: 'Acme', email: 'buyer@example.com' },
    sender: { name: 'Tool Shop' },
    currency: 'USD',
    createdAt: '2026-09-22T00:00:00.000Z',
    dueAt: null,
    options: [],
    additionalCharges: [],
    grandTotal: 0,
  },
})

const post = (api: ReturnType<typeof app>, kind: 'pdf' | 'email-export' | 'email-send') =>
  api.request(`/api/quotes/${QUOTE_ID}/${kind}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ revisionId: REVISION_ID, templateId: TEMPLATE_ID }),
  })

beforeEach(() => {
  vi.resetAllMocks()
  mocks.workspaceForRequest.mockResolvedValue({ workspace: { id: WORKSPACE_ID }, apiKey: 'key' })
  mocks.findWorkspaceTemplate.mockResolvedValue({
    id: TEMPLATE_ID,
    config: DEFAULT_TEMPLATE_CONFIG,
  })
  mocks.getMailer.mockReturnValue({ send: mocks.mailerSend, delivers: true })
  mocks.getDb.mockResolvedValue({ manager: {} })
  mocks.isRevisionOrdered.mockResolvedValue(false)
  mocks.setQuoteStage.mockResolvedValue('saved')
  mocks.loadQuoteThumbnails.mockResolvedValue({})
  mocks.server.appUrl = 'https://quotes.example.com'
  mocks.renderQuoteEmail.mockResolvedValue({ html: '<html>Quote</html>', text: 'Quote' })
  mocks.renderQuotePdf.mockResolvedValue(Buffer.from('%PDF-example'))
  mocks.buildQuotePresentation.mockResolvedValue(presentationFixture())
})

describe('quote exports', () => {
  it('renders an email without submitting or recording a delivery', async () => {
    mocks.renderQuoteEmail.mockResolvedValue({ html: '<html>Quote</html>', text: 'Quote' })
    const api = app()

    const response = await post(api, 'email-export')

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      subject: 'Quote Q-42 from Tool Shop',
      html: '<html>Quote</html>',
      text: 'Quote',
      delivers: true,
    })
    expect(response.headers.get('Cache-Control')).toBe('no-store')
    expect(mocks.findWorkspaceTemplate).toHaveBeenCalledWith(WORKSPACE_ID, TEMPLATE_ID)
    expect(mocks.buildQuotePresentation).toHaveBeenCalledWith(
      WORKSPACE_ID,
      QUOTE_ID,
      REVISION_ID,
      true,
    )
    expect(mocks.mailerSend).not.toHaveBeenCalled()
    expect(mocks.setQuoteStage).not.toHaveBeenCalled()
  })

  it('collapses whitespace from subject tokens in the preview and sent email', async () => {
    const presentation = presentationFixture()
    mocks.findWorkspaceTemplate.mockResolvedValue({
      id: TEMPLATE_ID,
      config: {
        ...DEFAULT_TEMPLATE_CONFIG,
        subject: 'From {{senderAddress}} to {{customerAddress}}: {{note}}',
      },
    })
    mocks.buildQuotePresentation.mockResolvedValue({
      ...presentation,
      model: {
        ...presentation.model,
        sender: { ...presentation.model.sender, address: '1 Main St\n Suite 2' },
        recipient: { ...presentation.model.recipient, address: '2 Oak Rd\r\nNew York' },
        customerNote: ' Rush\tjob\n',
      },
    })

    const preview = await post(app(), 'email-export')
    const sent = await post(app(), 'email-send')
    const subject = 'From 1 Main St Suite 2 to 2 Oak Rd New York: Rush job'

    const previewed: { subject: string } = await preview.json()
    expect(preview.status).toBe(200)
    expect(previewed.subject).toBe(subject)
    expect(sent.status).toBe(200)
    expect(mocks.mailerSend.mock.calls[0]![0].subject).toBe(subject)
  })

  it('streams a PDF using an organization-scoped template', async () => {
    const response = await post(app(), 'pdf')

    expect(response.status).toBe(200)
    expect(await response.text()).toBe('%PDF-example')
    expect(response.headers.get('Content-Type')).toBe('application/pdf')
    expect(mocks.findWorkspaceTemplate).toHaveBeenCalledWith(WORKSPACE_ID, TEMPLATE_ID)
  })

  it('refuses unpriceable quotes and templates outside the organization', async () => {
    mocks.buildQuotePresentation.mockResolvedValueOnce('not_ready')
    expect((await post(app(), 'email-export')).status).toBe(409)

    mocks.findWorkspaceTemplate.mockResolvedValueOnce(null)
    expect((await post(app(), 'pdf')).status).toBe(404)
    expect(mocks.renderQuotePdf).not.toHaveBeenCalled()
  })

  it('previews available parts but refuses to send an incomplete quote', async () => {
    const presentation = presentationFixture()
    mocks.buildQuotePresentation.mockImplementation(
      async (
        _workspaceId: string,
        _quoteId: string,
        _revisionId: string,
        allowIncomplete: boolean,
      ) => (allowIncomplete ? presentation : 'not_ready'),
    )

    expect((await post(app(), 'pdf')).status).toBe(200)
    expect((await post(app(), 'email-export')).status).toBe(200)
    const send = await post(app(), 'email-send')

    expect(send.status).toBe(409)
    expect(await send.json()).toMatchObject({ error: 'not_ready' })
    expect(mocks.mailerSend).not.toHaveBeenCalled()
  })

  it('sends the selected template email and PDF through the mailer before marking this revision sent', async () => {
    const response = await post(app(), 'email-send')

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ sent: true, markedSent: true })
    expect(mocks.mailerSend).toHaveBeenCalledWith({
      to: 'buyer@example.com',
      subject: 'Quote Q-42 from Tool Shop',
      html: '<html>Quote</html>',
      text: 'Quote',
      tag: 'quote',
      attachments: [
        {
          filename: 'Q-42.pdf',
          contentType: 'application/pdf',
          content: Buffer.from('%PDF-example').toString('base64'),
        },
      ],
    })
    expect(mocks.setQuoteStage).toHaveBeenCalledWith(
      WORKSPACE_ID,
      QUOTE_ID,
      'sent',
      REVISION_ID,
      TEMPLATE_ID,
    )
    expect(mocks.createPaymentLink).not.toHaveBeenCalled()
    expect(mocks.mailerSend.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.setQuoteStage.mock.invocationCallOrder[0]!,
    )
  })

  it('embeds the same part thumbnail in email and PDF and attaches it inline when sending', async () => {
    const presentation = presentationFixture()
    mocks.buildQuotePresentation.mockResolvedValue({
      ...presentation,
      model: {
        ...presentation.model,
        options: [{ id: 'part-1', name: 'Bracket', kind: 'part', options: [], rows: [] }],
      },
    })
    mocks.loadQuoteThumbnails.mockResolvedValue({
      'part-1': { contentType: 'image/png', base64: 'PNG', dataUrl: 'data:image/png;base64,PNG' },
    })

    await post(app(), 'email-send')

    expect(mocks.renderQuoteEmail).toHaveBeenCalledWith(
      expect.objectContaining({ thumbnailUrls: { 'part-1': 'cid:part-part-1@quote' } }),
    )
    expect(mocks.renderQuotePdf).toHaveBeenCalledWith(
      expect.objectContaining({ thumbnailUrls: { 'part-1': 'data:image/png;base64,PNG' } }),
    )
    expect(mocks.mailerSend.mock.calls[0]![0].attachments?.[1]).toEqual({
      filename: 'part-part-1.png',
      contentType: 'image/png',
      content: 'PNG',
      contentId: 'cid:part-part-1@quote',
    })
  })

  it('sends the logo as a CID attachment while keeping the PDF logo as a data URL', async () => {
    const presentation = presentationFixture()
    const logoBytes = Buffer.from('logo bytes')
    mocks.buildQuotePresentation.mockResolvedValue({
      ...presentation,
      workspace: { logoMime: 'image/png', logoBytes },
    })
    mocks.renderQuoteEmail.mockResolvedValue({
      html: '<img src="cid:logo@quote" alt="Organization logo">',
      text: 'Quote',
    })

    await post(app(), 'email-send')

    expect(mocks.renderQuoteEmail).toHaveBeenCalledWith(
      expect.objectContaining({ logoUrl: 'cid:logo@quote' }),
    )
    expect(mocks.renderQuotePdf).toHaveBeenCalledWith(
      expect.objectContaining({
        logoDataUrl: `data:image/png;base64,${logoBytes.toString('base64')}`,
      }),
    )
    const message = mocks.mailerSend.mock.calls[0]![0]
    expect(message.html).not.toContain('data:')
    expect(message.attachments?.[1]).toEqual({
      filename: 'logo.png',
      contentType: 'image/png',
      content: logoBytes.toString('base64'),
      contentId: 'cid:logo@quote',
    })
  })

  it('does not attach a logo when the email body does not use it', async () => {
    const presentation = presentationFixture()
    mocks.buildQuotePresentation.mockResolvedValue({
      ...presentation,
      workspace: { logoMime: 'image/jpeg', logoBytes: Buffer.from('logo bytes') },
    })

    await post(app(), 'email-send')

    expect(mocks.mailerSend.mock.calls[0]![0].attachments).toHaveLength(1)
  })

  it('says in the preview when the mailer delivers nothing', async () => {
    mocks.getMailer.mockReturnValue({ send: mocks.mailerSend, delivers: false })

    const response = await post(app(), 'email-export')

    expect(await response.json()).toMatchObject({ delivers: false })
  })

  it('refuses before making a payment link or rendering anything when the mailer delivers nothing', async () => {
    mocks.getMailer.mockReturnValue({ send: mocks.mailerSend, delivers: false })
    mocks.findWorkspaceTemplate.mockResolvedValue({
      id: TEMPLATE_ID,
      config: { ...DEFAULT_TEMPLATE_CONFIG, body: 'Pay at {{paymentLink}}' },
    })

    const response = await post(app(), 'email-send')

    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({ error: 'email_not_set_up' })
    expect(mocks.createPaymentLink).not.toHaveBeenCalled()
    expect(mocks.renderQuoteEmail).not.toHaveBeenCalled()
    expect(mocks.renderQuotePdf).not.toHaveBeenCalled()
    expect(mocks.mailerSend).not.toHaveBeenCalled()
    expect(mocks.setQuoteStage).not.toHaveBeenCalled()
  })

  it('keeps the quote unsent when the mailer fails', async () => {
    mocks.mailerSend.mockRejectedValue(new EmailError('Recipient rejected.'))

    const response = await post(app(), 'email-send')

    expect(response.status).toBe(502)
    expect(await response.json()).toMatchObject({
      error: 'send_failed',
      message: 'Recipient rejected.',
    })
    expect(mocks.setQuoteStage).not.toHaveBeenCalled()
  })

  it('refuses locked revisions and missing recipients before rendering or sending', async () => {
    const presentation = presentationFixture()
    mocks.buildQuotePresentation.mockResolvedValueOnce({
      ...presentation,
      revision: { id: REVISION_ID, lockedAt: new Date() },
    })
    expect((await post(app(), 'email-send')).status).toBe(409)

    mocks.buildQuotePresentation.mockResolvedValueOnce({
      ...presentation,
      model: { ...presentation.model, recipient: { name: 'Acme', email: null } },
    })
    expect((await post(app(), 'email-send')).status).toBe(400)
    expect(mocks.mailerSend).not.toHaveBeenCalled()
    expect(mocks.renderQuoteEmail).not.toHaveBeenCalled()
  })

  it('refuses an ordered revision before rendering or sending the email', async () => {
    mocks.isRevisionOrdered.mockResolvedValue(true)

    const response = await post(app(), 'email-send')

    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({ error: 'revision_ordered' })
    expect(mocks.isRevisionOrdered).toHaveBeenCalledWith(expect.anything(), REVISION_ID)
    expect(mocks.renderQuoteEmail).not.toHaveBeenCalled()
    expect(mocks.renderQuotePdf).not.toHaveBeenCalled()
    expect(mocks.mailerSend).not.toHaveBeenCalled()
    expect(mocks.setQuoteStage).not.toHaveBeenCalled()
  })

  it('refuses sending a quote that is not ready', async () => {
    mocks.buildQuotePresentation.mockResolvedValueOnce('not_ready')
    expect((await post(app(), 'email-send')).status).toBe(409)
    expect(mocks.mailerSend).not.toHaveBeenCalled()
  })

  it('reports when an email went out but the named revision could not be stamped', async () => {
    mocks.setQuoteStage.mockResolvedValue('not_found')

    const response = await post(app(), 'email-send')

    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({ sent: true, markedSent: false })
    expect(mocks.mailerSend).toHaveBeenCalledOnce()
  })

  it('reports a sent email truthfully when recording its status fails', async () => {
    mocks.setQuoteStage.mockRejectedValue(new Error('database unavailable'))
    const logged = vi.spyOn(log, 'error').mockImplementation(() => undefined)

    try {
      const response = await post(app(), 'email-send')
      expect(response.status).toBe(500)
      expect(await response.json()).toMatchObject({ sent: true, markedSent: false })
      expect(mocks.mailerSend).toHaveBeenCalledOnce()
    } finally {
      logged.mockRestore()
    }
  })

  describe('the payment link', () => {
    const withPaymentLink = () =>
      mocks.findWorkspaceTemplate.mockResolvedValue({
        id: TEMPLATE_ID,
        config: { ...DEFAULT_TEMPLATE_CONFIG, body: 'Pay at {{paymentLink}}' },
      })

    it('makes the link for the revision being sent and puts it in the email and the PDF', async () => {
      withPaymentLink()
      mocks.createPaymentLink.mockResolvedValue({ token: 'tok' })

      const response = await post(app(), 'email-send')

      expect(response.status).toBe(200)
      expect(mocks.createPaymentLink).toHaveBeenCalledWith(
        WORKSPACE_ID,
        QUOTE_ID,
        'key',
        REVISION_ID,
      )
      const url = 'https://quotes.example.com/pay/tok'
      expect(mocks.renderQuoteEmail.mock.calls[0]![0].model.paymentUrl).toBe(url)
      expect(mocks.renderQuotePdf.mock.calls[0]![0].model.paymentUrl).toBe(url)
    })

    it('refuses to send a link-bearing template without APP_URL, rather than guess an address', async () => {
      withPaymentLink()
      mocks.server.appUrl = null

      const response = await post(app(), 'email-send')

      expect(response.status).toBe(409)
      expect(await response.json()).toMatchObject({ message: expect.stringContaining('APP_URL') })
      expect(mocks.mailerSend).not.toHaveBeenCalled()
    })

    it('passes on why a link could not be made', async () => {
      withPaymentLink()
      mocks.createPaymentLink.mockResolvedValue('not_ready')

      const response = await post(app(), 'email-send')

      expect(response.status).toBe(409)
      expect(await response.json()).toMatchObject({ error: 'quote_not_ready' })
      expect(mocks.mailerSend).not.toHaveBeenCalled()
      expect(mocks.setQuoteStage).not.toHaveBeenCalled()
    })

    it('treats a newer revision opening meanwhile as a locked revision', async () => {
      withPaymentLink()
      mocks.createPaymentLink.mockResolvedValue('not_found')

      const response = await post(app(), 'email-send')

      expect(response.status).toBe(409)
      expect(await response.json()).toMatchObject({ error: 'superseded_revision' })
    })

    it('shows an existing link in previews and PDFs but never makes one', async () => {
      withPaymentLink()
      const presentation = presentationFixture()
      mocks.buildQuotePresentation.mockResolvedValue({
        ...presentation,
        revision: { ...presentation.revision, payToken: 'tok' },
      })

      await post(app(), 'email-export')
      await post(app(), 'pdf')

      const url = 'https://quotes.example.com/pay/tok'
      expect(mocks.renderQuoteEmail.mock.calls[0]![0].model.paymentUrl).toBe(url)
      expect(mocks.renderQuotePdf.mock.calls[0]![0].model.paymentUrl).toBe(url)
      expect(mocks.createPaymentLink).not.toHaveBeenCalled()
    })

    describe('for a quote with a choice to make', () => {
      const withChoice = async () => {
        const presentation = presentationFixture()
        mocks.buildQuotePresentation.mockResolvedValue({
          ...presentation,
          model: { ...presentation.model, grandTotal: null },
        })
      }

      it('makes the link though the template names none, for "To accept…" to name', async () => {
        await withChoice()
        mocks.createPaymentLink.mockResolvedValue({ token: 'tok' })

        const response = await post(app(), 'email-send')

        expect(response.status).toBe(200)
        expect(mocks.createPaymentLink).toHaveBeenCalledWith(
          WORKSPACE_ID,
          QUOTE_ID,
          'key',
          REVISION_ID,
        )
        expect(mocks.renderQuotePdf.mock.calls[0]![0].model.paymentUrl).toBe(
          'https://quotes.example.com/pay/tok',
        )
      })

      it('still sends, saying to reply, where no link can be made', async () => {
        await withChoice()
        mocks.createPaymentLink.mockResolvedValue('not_ready')

        const response = await post(app(), 'email-send')

        expect(response.status).toBe(200)
        expect(mocks.renderQuotePdf.mock.calls[0]![0].model.paymentUrl).toBeNull()
      })

      it('makes no link for a quote with one total and a template that names none', async () => {
        const response = await post(app(), 'email-send')

        expect(response.status).toBe(200)
        expect(mocks.createPaymentLink).not.toHaveBeenCalled()
      })
    })

    it('leaves the link out of a preview of a revision that has none', async () => {
      withPaymentLink()

      await post(app(), 'email-export')

      expect(mocks.renderQuoteEmail.mock.calls[0]![0].model.paymentUrl).toBeNull()
      expect(mocks.createPaymentLink).not.toHaveBeenCalled()
    })
  })
})

describe('the packing slip export', () => {
  const SLIP = { reference: 'Q-42 / A', lines: [] }
  const WORKSPACE = { logoBytes: null, logoMime: null }

  const postSlip = (revisionId: unknown = REVISION_ID, layout?: unknown) =>
    app().request(`/api/quotes/${QUOTE_ID}/packing-slip`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ revisionId, layout }),
    })

  beforeEach(() => {
    mocks.buildPackingSlip.mockResolvedValue({ slip: SLIP, workspace: WORKSPACE })
    mocks.renderPackingSlipPdf.mockResolvedValue(Buffer.from('%PDF-slip'))
  })

  it('answers a won revision’s slip as a PDF, built for the asking organization', async () => {
    const response = await postSlip()

    expect(response.status).toBe(200)
    expect(response.headers.get('Content-Type')).toBe('application/pdf')
    expect(response.headers.get('Cache-Control')).toBe('no-store')
    expect(response.headers.get('Content-Disposition')).toBe(
      'attachment; filename="Q-42-A-packing-slip.pdf"',
    )
    expect(await response.text()).toBe('%PDF-slip')
    expect(mocks.buildPackingSlip).toHaveBeenCalledWith(WORKSPACE_ID, QUOTE_ID, REVISION_ID)
    expect(mocks.renderPackingSlipPdf).toHaveBeenCalledWith({
      slip: SLIP,
      layout: 'shipments',
      logoDataUrl: undefined,
    })
  })

  it('draws every item together where the shop asks', async () => {
    await postSlip(REVISION_ID, 'together')

    expect(mocks.renderPackingSlipPdf).toHaveBeenCalledWith(
      expect.objectContaining({ layout: 'together' }),
    )
  })

  it('refuses a layout it does not know', async () => {
    const response = await postSlip(REVISION_ID, 'sideways')

    expect(response.status).toBe(400)
    expect(mocks.buildPackingSlip).not.toHaveBeenCalled()
  })

  it('refuses a request that names no revision', async () => {
    const response = await postSlip('not-a-revision')

    expect(response.status).toBe(400)
    expect(mocks.buildPackingSlip).not.toHaveBeenCalled()
  })

  it.each([
    ['not_found', 404],
    ['not_won', 409],
    ['no_choice', 409],
  ] as const)('refuses %s with %i, and draws nothing', async (failure, status) => {
    mocks.buildPackingSlip.mockResolvedValue(failure)

    const response = await postSlip()

    expect(response.status).toBe(status)
    expect(await response.json()).toMatchObject({ error: failure })
    expect(mocks.renderPackingSlipPdf).not.toHaveBeenCalled()
  })
})
