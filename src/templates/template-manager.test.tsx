import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Dialog, Toast } from '@toolpath/ui'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import '../../test/helpers/ui-matchers'
import type { QuoteTemplateSummary } from '../api'
import { TourProvider } from '../common/tours'
import { defaultTemplateConfig } from '../quote-templates/model'
import { TemplateListModal, TemplateManager } from './template-manager'
import type * as ApiModule from '../api'

const api = vi.hoisted(() => ({ templates: vi.fn(), brand: vi.fn(), email: vi.fn(), pdf: vi.fn() }))

vi.mock('../api', async (original) => ({
  ...(await original<typeof ApiModule>()),
  fetchTemplates: api.templates,
  fetchBrandSettings: api.brand,
  fetchBrandLogo: vi.fn(async () => null),
  previewEmailTemplate: api.email,
  previewPdfTemplate: api.pdf,
}))

const template = (name: string, isDefault: boolean, costCategories: Array<string>) =>
  ({
    id: name,
    name,
    isDefault,
    config: { ...defaultTemplateConfig(), costCategories },
  }) as QuoteTemplateSummary

beforeEach(() => {
  vi.resetAllMocks()
  api.brand.mockResolvedValue({ senderEmail: null, hasLogo: false, logoMime: null })
})

describe('TemplateManager', () => {
  it('marks the default template and says nothing else about a row, whatever cost categories it stores', async () => {
    api.templates.mockResolvedValue([
      template('Standard quote', true, ['machining']),
      template('Rush quote', false, []),
      template('Plain quote', false, ['machining', 'material']),
    ])
    render(
      <Toast.Provider>
        <Dialog.Provider>
          <TemplateManager />
        </Dialog.Provider>
      </Toast.Provider>,
    )

    const row = async (name: string) =>
      (await screen.findByRole('button', { name: new RegExp(`^${name}`) })).closest(
        'div',
      ) as HTMLElement
    expect(await row('Standard quote')).toHaveTextContent(/^Standard quoteDefault$/)
    expect(await row('Rush quote')).toHaveTextContent(/^Rush quote$/)
    expect(await row('Plain quote')).toHaveTextContent(/^Plain quote$/)
    expect(screen.queryByText(/shown individually|cost breakdown/i)).not.toBeInTheDocument()
  })
})

describe('TemplateListModal', () => {
  beforeEach(() => {
    // jsdom lays nothing out: every element is given a box, as in a browser.
    vi.spyOn(Element.prototype, 'getClientRects').mockImplementation(
      () => [new DOMRect(0, 0, 10, 10)] as unknown as DOMRectList,
    )
    Element.prototype.scrollIntoView = vi.fn()
    api.email.mockResolvedValue({ html: '<p>Hello</p>', subject: 'Your quote' })
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('stays open, with the template editor, while its tour is walked', async () => {
    api.templates.mockResolvedValue([template('Standard quote', true, [])])
    const onClose = vi.fn()
    render(
      <TourProvider enabled>
        <Toast.Provider>
          <Dialog.Provider>
            <TemplateListModal onClose={onClose} />
          </Dialog.Provider>
        </Toast.Provider>
      </TourProvider>,
    )

    await userEvent.click(await screen.findByRole('button', { name: /^Standard quote/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Help' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Tour this page' }))
    await screen.findByRole('dialog', { name: 'Subject' })
    await userEvent.click(screen.getByRole('button', { name: 'Next' }))

    expect(await screen.findByRole('dialog', { name: 'Body' })).toBeInTheDocument()
    expect(screen.getByRole('dialog', { name: 'Edit template' })).toBeInTheDocument()
    expect(onClose).not.toHaveBeenCalled()
  })
})
