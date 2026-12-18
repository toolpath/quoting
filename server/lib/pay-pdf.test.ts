import { beforeEach, describe, expect, it, vi } from 'vitest'
import { payQuotePdf } from './pay-pdf'
import type * as QuoteThumbnails from './quote-thumbnails'
import type * as QuotePdf from '../../src/quote-templates/quote-pdf'

const mocks = vi.hoisted(() => ({
  findRevisionByToken: vi.fn(),
  paymentUrl: vi.fn(),
  templateForRevision: vi.fn(),
  buildQuotePresentation: vi.fn(),
  loadQuoteThumbnails: vi.fn(),
  renderQuotePdf: vi.fn(),
}))

vi.mock('./payments', () => ({
  findRevisionByToken: mocks.findRevisionByToken,
  paymentUrl: mocks.paymentUrl,
}))
vi.mock('./templates', () => ({ templateForRevision: mocks.templateForRevision }))
vi.mock('./quote-presentation', () => ({
  buildQuotePresentation: mocks.buildQuotePresentation,
}))
vi.mock('./quote-thumbnails', async (importOriginal) => ({
  ...(await importOriginal<typeof QuoteThumbnails>()),
  loadQuoteThumbnails: mocks.loadQuoteThumbnails,
}))
vi.mock('./workspace-logo', () => ({ logoDataUrl: () => 'data:image/png;base64,logo' }))
vi.mock('../../src/quote-templates/quote-pdf', async (importOriginal) => ({
  ...(await importOriginal<typeof QuotePdf>()),
  renderQuotePdf: mocks.renderQuotePdf,
}))

const TOKEN = 'a'.repeat(32)
const TEMPLATE = { body: '{{quotePricing}}' }
const REVISION = { id: 'revision-1', quoteId: 'quote-1', quote: { workspaceId: 'workspace-1' } }
const MODEL = {
  reference: 'Q-1042 / A',
  options: [{ id: 'part-1', name: 'Bracket', kind: 'part', options: [], rows: [] }],
  paymentUrl: null,
}

beforeEach(() => {
  vi.resetAllMocks()
  mocks.findRevisionByToken.mockResolvedValue(REVISION)
  mocks.paymentUrl.mockReturnValue(`https://quotes.example.com/pay/${TOKEN}`)
  mocks.templateForRevision.mockResolvedValue(TEMPLATE)
  mocks.buildQuotePresentation.mockResolvedValue({
    model: MODEL,
    workspace: {},
    revision: REVISION,
  })
  mocks.loadQuoteThumbnails.mockResolvedValue({})
  mocks.renderQuotePdf.mockResolvedValue(Buffer.from('%PDF-1.7 a quote'))
})

describe('payQuotePdf', () => {
  it('draws the revision the link names, with its own template and the link itself', async () => {
    const pdf = await payQuotePdf(TOKEN)

    expect(pdf).toEqual({ filename: 'Q-1042-A.pdf', bytes: expect.any(Uint8Array) })
    expect(mocks.findRevisionByToken).toHaveBeenCalledWith(TOKEN)
    expect(mocks.templateForRevision).toHaveBeenCalledWith('workspace-1', REVISION)
    // A sent quote, not a draft: every part signed off.
    expect(mocks.buildQuotePresentation).toHaveBeenCalledWith(
      'workspace-1',
      'quote-1',
      'revision-1',
    )
    expect(mocks.renderQuotePdf).toHaveBeenCalledWith(
      expect.objectContaining({
        config: TEMPLATE,
        model: { ...MODEL, paymentUrl: `https://quotes.example.com/pay/${TOKEN}` },
      }),
    )
  })

  it('fetches no part picture from Toolpath, having no key to fetch with', async () => {
    await payQuotePdf(TOKEN)

    expect(mocks.loadQuoteThumbnails).toHaveBeenCalledWith('workspace-1', null, ['part-1'])
  })

  it('names nothing for a token that names no revision', async () => {
    mocks.findRevisionByToken.mockResolvedValue(null)

    expect(await payQuotePdf(TOKEN)).toBe('not_found')
    expect(mocks.renderQuotePdf).not.toHaveBeenCalled()
  })

  it('draws nothing while a part is not signed off', async () => {
    mocks.buildQuotePresentation.mockResolvedValue('not_ready')

    expect(await payQuotePdf(TOKEN)).toBe('not_ready')
    expect(mocks.renderQuotePdf).not.toHaveBeenCalled()
  })
})
