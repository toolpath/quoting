import { Hono } from 'hono'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_TEMPLATE_CONFIG } from '../../src/quote-templates/model'
import { sampleQuotePresentationFor } from '../../src/quote-templates/sample'
import type { Mailer } from '../lib/email/mailer'
import { registerQuoteExports } from './quote-exports'
import type * as QuoteThumbnailsModule from '../lib/quote-thumbnails'
import type * as EmailModule from '../lib/email'

// Unlike quote-exports.test.ts, the email and PDF renderers here are the real ones, so the test
// sees exactly what a customer would receive from the send route.
const mocks = vi.hoisted(() => ({
  workspaceForRequest: vi.fn(),
  findWorkspaceTemplate: vi.fn(),
  buildQuotePresentation: vi.fn(),
  mailerSend: vi.fn<Mailer['send']>(),
  getMailer: vi.fn(),
  getDb: vi.fn(),
  isRevisionOrdered: vi.fn(),
  setQuoteStage: vi.fn(),
  loadQuoteThumbnails: vi.fn(),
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
vi.mock('../lib/email', async (importOriginal) => ({
  ...(await importOriginal<typeof EmailModule>()),
  getMailer: mocks.getMailer,
}))
vi.mock('../data/db', () => ({ getDb: mocks.getDb }))
vi.mock('../lib/payments', () => ({ createPaymentLink: vi.fn(), paymentUrl: vi.fn() }))
vi.mock('../lib/quote-writes', () => ({ setQuoteStage: mocks.setQuoteStage }))
vi.mock('../lib/revision-holds', () => ({ isRevisionOrdered: mocks.isRevisionOrdered }))

const QUOTE_ID = '00000000-0000-4000-8000-000000000002'
const REVISION_ID = '00000000-0000-4000-8000-000000000003'
const TEMPLATE_ID = '00000000-0000-4000-8000-000000000004'

const body = [
  '# Quote for **{{customerName}}**',
  '',
  ':::center',
  'Thanks for the *opportunity*.',
  ':::',
  '',
  '- [Approve]{green} the ++prices++',
  '- Questions? [Email us](mailto:quotes@example.com)',
  '',
  '{{quotePricing}}',
].join('\n')

const send = () => {
  const api = new Hono()
  registerQuoteExports(api)
  return api.request(`/api/quotes/${QUOTE_ID}/email-send`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ revisionId: REVISION_ID, templateId: TEMPLATE_ID }),
  })
}

beforeEach(() => {
  vi.resetAllMocks()
  mocks.workspaceForRequest.mockResolvedValue({ workspace: { id: 'workspace' }, apiKey: 'key' })
  mocks.findWorkspaceTemplate.mockResolvedValue({
    id: TEMPLATE_ID,
    config: { ...DEFAULT_TEMPLATE_CONFIG, body, footer: '**Tool Shop** · Est. 1999' },
  })
  mocks.buildQuotePresentation.mockResolvedValue({
    workspace: { logoBytes: null, logoMime: null },
    revision: { id: REVISION_ID, lockedAt: null },
    model: sampleQuotePresentationFor('single'),
  })
  mocks.getMailer.mockReturnValue({ send: mocks.mailerSend, delivers: true })
  mocks.getDb.mockResolvedValue({ manager: {} })
  mocks.isRevisionOrdered.mockResolvedValue(false)
  mocks.setQuoteStage.mockResolvedValue('saved')
  mocks.loadQuoteThumbnails.mockResolvedValue({})
})

describe('sending a formatted template', () => {
  it('delivers the formatting in the email and its PDF', async () => {
    expect((await send()).status).toBe(200)

    const [message] = mocks.mailerSend.mock.calls[0]!
    expect(message.html).toMatch(/<h1[^>]*>Quote for (<!-- -->)?<span style="font-weight:700">/)
    expect(message.html).toMatch(/<p[^>]*text-align:center[^>]*>Thanks for the /)
    expect(message.html).toContain('<span style="font-style:italic">opportunity</span>')
    expect(message.html).toContain('<span style="color:#15803d">Approve</span>')
    expect(message.html).toContain('<span style="text-decoration:underline">prices</span>')
    expect(message.html).toMatch(/<a href="mailto:quotes@example.com"[^>]*>Email us<\/a>/)
    expect(message.html).toContain('<span style="font-weight:700">Tool Shop</span>')
    expect(message.text).toContain(' * Approve the prices')

    const attachments = message.attachments ?? []
    const pdf = Buffer.from(attachments[0]!.content, 'base64').toString('latin1')
    expect(pdf).toContain('/BaseFont /Helvetica-Bold')
    expect(pdf).toContain('/BaseFont /Helvetica-Oblique')
    expect(pdf).toContain('/URI (mailto:quotes@example.com)')
  })
})
