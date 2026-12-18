import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Toast } from '@toolpath/ui'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import '../../test/helpers/ui-matchers'
import type { QuoteTemplateSummary } from '../api'
import { TourProvider } from '../common/tours'
import { defaultTemplateConfig } from '../quote-templates/model'
import { TemplateEditModal } from './template-edit-modal'
import type * as ApiModule from '../api'

const api = vi.hoisted(() => ({ email: vi.fn(), pdf: vi.fn(), update: vi.fn(), create: vi.fn() }))

vi.mock('../api', async (original) => ({
  ...(await original<typeof ApiModule>()),
  previewEmailTemplate: api.email,
  previewPdfTemplate: api.pdf,
  updateTemplate: api.update,
  createTemplate: api.create,
}))

const TEMPLATE: QuoteTemplateSummary = {
  id: 'standard',
  name: 'Standard quote',
  isDefault: true,
  config: defaultTemplateConfig(),
}

const open = () =>
  render(
    <Toast.Provider>
      <TemplateEditModal template={TEMPLATE} onClose={() => undefined} onSaved={() => undefined} />
    </Toast.Provider>,
  )

beforeEach(() => {
  vi.resetAllMocks()
  api.email.mockResolvedValue({ html: '<p>Hello</p>', subject: 'Your quote' })
})

describe('TemplateEditModal', () => {
  it('keeps the body and preview explanations behind help buttons', async () => {
    open()
    await screen.findByTitle('Sample email preview')
    for (const text of [
      /draws the quoted options/,
      /Exports use the selected quote’s stored values/,
    ]) {
      expect(screen.queryByText(text)).not.toBeInTheDocument()
    }

    await userEvent.click(screen.getByRole('button', { name: 'About Body' }))
    expect(await screen.findByText(/draws the quoted options/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Learn more' })).toHaveAttribute(
      'href',
      'https://toolpath.github.io/quoting/settings/email-templates#body',
    )
    await userEvent.keyboard('{Escape}')

    await userEvent.click(screen.getByRole('button', { name: 'About the preview' }))
    expect(
      await screen.findByText(
        /Preview uses sample values. Exports use the selected quote’s stored/,
      ),
    ).toBeInTheDocument()
  })

  it('has no cost breakdown section, help or notice', async () => {
    open()
    await screen.findByTitle('Sample email preview')
    expect(screen.queryByText('Cost breakdown')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'About cost categories' })).not.toBeInTheDocument()
    for (const name of ['Machining', 'Setup charges', 'Material', 'Other charges']) {
      expect(screen.queryByRole('checkbox', { name })).not.toBeInTheDocument()
    }
    expect(screen.queryByText(/cost breakdown category/i)).not.toBeInTheDocument()
  })

  it('warns of no duplicate prices: the table and charges are drawn once however the blocks sit (E-4, E-9)', async () => {
    render(
      <Toast.Provider>
        <TemplateEditModal
          template={{
            ...TEMPLATE,
            config: { ...TEMPLATE.config, body: '{{quotePricing}}\n\n{{items}}\n\n{{charges}}' },
          }}
          onClose={() => undefined}
          onSaved={() => undefined}
        />
      </Toast.Provider>,
    )
    await screen.findByTitle('Sample email preview')
    expect(screen.queryByText(/duplicate prices/)).not.toBeInTheDocument()
  })

  it('saves the cost categories a template stores unchanged', async () => {
    api.update.mockResolvedValue(undefined)
    const stored: QuoteTemplateSummary = {
      ...TEMPLATE,
      config: { ...TEMPLATE.config, costCategories: ['machining', 'material'] },
    }
    render(
      <Toast.Provider>
        <TemplateEditModal template={stored} onClose={() => undefined} onSaved={() => undefined} />
      </Toast.Provider>,
    )
    await screen.findByTitle('Sample email preview')
    await userEvent.click(screen.getByRole('button', { name: 'Save template' }))

    await waitFor(() => expect(api.update).toHaveBeenCalledTimes(1))
    expect(api.update).toHaveBeenCalledWith(
      'standard',
      expect.objectContaining({
        config: expect.objectContaining({ costCategories: ['machining', 'material'] }),
      }),
    )
  })

  it('says what the pricing block draws once, in the body help', async () => {
    open()
    await screen.findByTitle('Sample email preview')
    expect(screen.queryByText(/to browse variables/)).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'About Body' }))
    expect(await screen.findAllByText(/draws the quoted options/)).toHaveLength(1)
  })

  it('shows one wait while the sample renders, with no status text of its own', async () => {
    api.email.mockReturnValue(new Promise(() => undefined))
    open()

    expect(await screen.findByRole('status', { name: 'Loading' })).toBeInTheDocument()
    expect(screen.queryByText('Rendering sample quote…')).not.toBeInTheDocument()
    expect(screen.queryByText(/Updating…/)).not.toBeInTheDocument()
  })

  it('says what Copy chat prompt does in a tooltip', async () => {
    open()
    await userEvent.hover(screen.getByRole('button', { name: 'Copy chat prompt' }))
    expect(
      await screen.findByText('Copies the draft and its fields as a prompt for an AI chat'),
    ).toBeInTheDocument()
  })

  it('lists the variables a {{ opens with their description in the list, not a native title', async () => {
    open()
    await screen.findByTitle('Sample email preview')
    await userEvent.type(screen.getByRole('combobox', { name: 'Subject' }), '{{{{')

    const options = await screen.findAllByRole('option')
    expect(options.length).toBeGreaterThan(0)
    for (const option of options) {
      expect(option).not.toHaveAttribute('title')
      expect(option.getAttribute('aria-label')).toMatch(/From .+\./)
    }
  })
})

describe('the template editor tour', () => {
  const STEPS = ['Subject', 'Body', 'Quantity options', 'Copy chat prompt']

  beforeEach(() => {
    // jsdom lays nothing out: every element is given a box, as in a browser.
    vi.spyOn(Element.prototype, 'getClientRects').mockImplementation(
      () => [new DOMRect(0, 0, 10, 10)] as unknown as DOMRectList,
    )
    Element.prototype.scrollIntoView = vi.fn()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  const openWithTours = (
    template: QuoteTemplateSummary = TEMPLATE,
    { enabled = true, onClose = () => undefined }: { enabled?: boolean; onClose?: () => void } = {},
  ) =>
    render(
      <TourProvider enabled={enabled}>
        <Toast.Provider>
          <TemplateEditModal template={template} onClose={onClose} onSaved={() => undefined} />
        </Toast.Provider>
      </TourProvider>,
    )

  const tourButton = () => screen.getByRole('button', { name: 'Help' })
  /** Help's Tour item, with its menu opened first. */
  const startTour = async () => {
    await userEvent.click(tourButton())
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Tour this page' }))
  }
  const step = (title: string) => screen.findByRole('dialog', { name: title })

  it('starts from the editor’s own Help menu, walks its steps and changes nothing in the template', async () => {
    const onClose = vi.fn()
    openWithTours(TEMPLATE, { onClose })
    await screen.findByTitle('Sample email preview')
    const body = screen.getByRole('combobox', { name: 'Template body' })
    const before = (body as HTMLTextAreaElement).value

    await startTour()
    for (const [at, title] of STEPS.entries()) {
      const shown = await step(title)
      expect(shown).toHaveTextContent(`${at + 1} of ${STEPS.length}`)
      await userEvent.click(
        screen.getByRole('button', { name: at === STEPS.length - 1 ? 'Done' : 'Next' }),
      )
    }

    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: /Copy chat prompt/ })).toBeNull(),
    )
    await waitFor(() => expect(document.activeElement).toBe(tourButton()))
    expect(screen.getByRole('dialog', { name: 'Edit template' })).toBeInTheDocument()
    expect((body as HTMLTextAreaElement).value).toBe(before)
    expect(api.update).not.toHaveBeenCalled()
    expect(api.create).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('takes Escape for the tour alone and leaves the editor open', async () => {
    const onClose = vi.fn()
    openWithTours(TEMPLATE, { onClose })
    await startTour()
    await step('Subject')

    await userEvent.keyboard('{Escape}')

    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Subject' })).toBeNull())
    expect(screen.getByRole('dialog', { name: 'Edit template' })).toBeInTheDocument()
    expect(onClose).not.toHaveBeenCalled()
    await waitFor(() => expect(document.activeElement).toBe(tourButton()))
  })

  it('points at the problems only while the template has some', async () => {
    openWithTours({
      ...TEMPLATE,
      config: { ...TEMPLATE.config, body: `${TEMPLATE.config.body}\n{{custmerName}}` },
    })
    expect(await screen.findByText(/Did you mean/)).toBeInTheDocument()

    await startTour()
    await step('Subject')
    for (let next = 0; next < 2; next += 1) {
      await userEvent.click(screen.getByRole('button', { name: 'Next' }))
    }
    expect(await step('Problems')).toHaveTextContent(`3 of ${STEPS.length + 1}`)
  })

  it('has no Help menu while tours are off', async () => {
    openWithTours(TEMPLATE, { enabled: false })
    await screen.findByTitle('Sample email preview')
    expect(screen.queryByRole('button', { name: 'Help' })).toBeNull()
  })
})
