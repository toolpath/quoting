import { Hono } from 'hono'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_TEMPLATE_CONFIG } from '../../src/quote-templates/model'
import { registerTemplates } from './templates'
import type * as WorkspaceLogoModule from '../lib/workspace-logo'

const mocks = vi.hoisted(() => ({
  workspaceForRequest: vi.fn(),
  workspaceWithLogo: vi.fn(),
  renderQuoteEmail: vi.fn(),
  renderQuotePdf: vi.fn(),
}))

vi.mock('../lib/authorize', () => ({ workspaceForRequest: mocks.workspaceForRequest }))
vi.mock('../lib/workspace-logo', async (importOriginal) => ({
  ...(await importOriginal<typeof WorkspaceLogoModule>()),
  workspaceWithLogo: mocks.workspaceWithLogo,
}))
vi.mock('../../src/quote-templates/quote-email', () => ({
  renderQuoteEmail: mocks.renderQuoteEmail,
}))
vi.mock('../../src/quote-templates/quote-pdf', () => ({ renderQuotePdf: mocks.renderQuotePdf }))

const app = () => {
  const api = new Hono()
  registerTemplates(api)
  return api
}

const preview = (api: ReturnType<typeof app>, kind: string, config: unknown, scenario?: string) =>
  api.request(`/api/templates/preview/${kind}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ config, scenario }),
  })

beforeEach(() => {
  vi.resetAllMocks()
  mocks.workspaceForRequest.mockResolvedValue({
    workspace: {
      id: '00000000-0000-4000-8000-000000000001',
      fromName: 'Shop A',
      fromAddress: null,
      senderEmail: null,
      logoBytes: null,
      logoMime: null,
    },
    apiKey: 'key',
  })
  mocks.workspaceWithLogo.mockResolvedValue(null)
})

describe('template preview', () => {
  it('renders draft email settings with fictional quote data', async () => {
    mocks.renderQuoteEmail.mockResolvedValue({ html: '<html>Preview</html>', text: 'Preview' })
    const config = { ...DEFAULT_TEMPLATE_CONFIG, subject: '{{quoteReference}} from {{senderName}}' }

    const response = await preview(app(), 'email', config)

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      html: '<html>Preview</html>',
      subject: 'Q-1024 from Shop A',
    })
    expect(mocks.renderQuoteEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        config,
        model: expect.objectContaining({ reference: 'Q-1024' }),
        thumbnailUrls: { 'sample-part': expect.stringMatching(/^data:image\/png;base64,/) },
      }),
    )
  })

  it('shows a single-line subject when an address token spans lines', async () => {
    mocks.renderQuoteEmail.mockResolvedValue({ html: '<html>Preview</html>', text: 'Preview' })
    mocks.workspaceForRequest.mockResolvedValue({
      workspace: { fromName: 'Shop A', fromAddress: '1 Main St\nSuite 2' },
      apiKey: 'key',
    })

    const response = await preview(app(), 'email', {
      ...DEFAULT_TEMPLATE_CONFIG,
      subject: '  From {{senderAddress}}  ',
    })

    const previewed: { subject: string } = await response.json()
    expect(response.status).toBe(200)
    expect(previewed.subject).toBe('From 1 Main St Suite 2')
  })

  it('loads logo bytes only when the body places a logo', async () => {
    mocks.renderQuoteEmail.mockResolvedValue({ html: '<html>Preview</html>', text: 'Preview' })
    await preview(app(), 'email', {
      ...DEFAULT_TEMPLATE_CONFIG,
      body: 'Quote {{quoteReference}}',
    })
    expect(mocks.workspaceWithLogo).not.toHaveBeenCalled()

    await preview(app(), 'email', {
      ...DEFAULT_TEMPLATE_CONFIG,
      body: 'Quote {{quoteReference}}\n\n{{ logo }}',
    })
    expect(mocks.workspaceWithLogo).toHaveBeenCalledTimes(1)
  })

  it('rejects invalid draft settings before rendering', async () => {
    const response = await preview(app(), 'pdf', {
      ...DEFAULT_TEMPLATE_CONFIG,
      body: 'Broken {{here',
    })

    expect(response.status).toBe(400)
    expect(mocks.renderQuotePdf).not.toHaveBeenCalled()
  })

  it('rejects unknown preview scenarios', async () => {
    const response = await preview(app(), 'email', DEFAULT_TEMPLATE_CONFIG, 'not-a-mode')
    expect(response.status).toBe(400)
    expect(mocks.renderQuoteEmail).not.toHaveBeenCalled()
  })

  it('renders a PDF preview from the same renderer as exports', async () => {
    mocks.renderQuotePdf.mockResolvedValue(Buffer.from('%PDF-sample'))

    const response = await preview(app(), 'pdf', DEFAULT_TEMPLATE_CONFIG)

    expect(response.status).toBe(200)
    expect(response.headers.get('Content-Type')).toBe('application/pdf')
    expect(await response.text()).toBe('%PDF-sample')
  })

  it('shows coherent single and quantity-option samples', async () => {
    mocks.renderQuoteEmail.mockResolvedValue({ html: '<html>Preview</html>', text: 'Preview' })
    await preview(app(), 'email', DEFAULT_TEMPLATE_CONFIG)
    expect(mocks.renderQuoteEmail).toHaveBeenLastCalledWith(
      expect.objectContaining({
        model: expect.objectContaining({ grandTotal: 2595 }),
      }),
    )

    await preview(app(), 'email', DEFAULT_TEMPLATE_CONFIG, 'byQuantity')
    expect(mocks.renderQuoteEmail).toHaveBeenLastCalledWith(
      expect.objectContaining({
        model: expect.objectContaining({
          grandTotal: null,
          options: expect.arrayContaining([
            expect.objectContaining({
              options: expect.arrayContaining([expect.objectContaining({ quantity: 25 })]),
            }),
          ]),
        }),
      }),
    )
  })
})
