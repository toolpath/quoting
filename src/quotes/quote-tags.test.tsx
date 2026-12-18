import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Toast } from '@toolpath/ui'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import '../../test/helpers/ui-matchers'
import type { TagListing, TagSummary } from '../common/tags'
import { QuoteRowTags, QuoteTagsField } from './quote-tags'
import type * as ApiModule from '../api'

const api = vi.hoisted(() => ({ fetchTags: vi.fn(), setQuoteTag: vi.fn(), createTag: vi.fn() }))

vi.mock('../api', async (original) => ({
  ...(await original<typeof ApiModule>()),
  ...api,
}))

const RUSH: TagListing = { id: 'rush', name: 'Rush', color: 'red', quoteCount: 1 }
const AERO: TagListing = { id: 'aero', name: 'Aero', color: 'blue', quoteCount: 0 }
const BULK: TagListing = { id: 'bulk', name: 'Bulk', color: 'green', quoteCount: 0 }

const renderTags = (tags: Array<TagSummary>) =>
  render(
    <Toast.Provider>
      <Toast.List />
      <QuoteTagsField quoteId="q1" name="Q-1" tags={tags} />
    </Toast.Provider>,
  )

const chips = () =>
  within(screen.getByRole('list', { name: 'Tags on Q-1' }))
    .getAllByRole('listitem')
    .map((item) => item.textContent)

const openApplier = async () => {
  await userEvent.click(screen.getByRole('combobox', { name: 'Add a tag to Q-1' }))
  return screen.findByRole('combobox', { name: 'Search or create a tag for Q-1' })
}

beforeEach(() => {
  vi.resetAllMocks()
  api.fetchTags.mockResolvedValue([RUSH, AERO, BULK])
})

describe('QuoteTagsField', () => {
  it('takes a tag off with its x', async () => {
    api.setQuoteTag.mockResolvedValue({ tags: [AERO] })
    renderTags([RUSH, AERO])
    expect(chips()).toEqual(['Rush', 'Aero'])
    await userEvent.click(screen.getByRole('button', { name: 'Remove tag Rush' }))
    expect(api.setQuoteTag).toHaveBeenCalledWith('q1', 'rush', false)
    await waitFor(() => expect(chips()).toEqual(['Aero']))
  })

  it('offers only the tags not on the quote, narrowed as you type, and Enter applies the first', async () => {
    api.setQuoteTag.mockResolvedValue({ tags: [RUSH, AERO] })
    renderTags([RUSH])
    await openApplier()
    expect((await screen.findAllByRole('option')).map((option) => option.textContent)).toEqual([
      'Aero',
      'Bulk',
    ])
    await userEvent.keyboard('ae')
    await waitFor(() =>
      expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual([
        'Aero',
        'Create tag:ae',
      ]),
    )
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(api.setQuoteTag).toHaveBeenCalledWith('q1', 'aero', true))
    await waitFor(() => expect(chips()).toEqual(['Rush', 'Aero']))
  })

  it.each([
    ['before the tags arrive', true],
    ['after they arrive, before any is highlighted', false],
  ] as const)('applies the first match on an Enter pressed %s', async (_, early) => {
    const arrivals: Array<() => void> = []
    api.fetchTags.mockReturnValue(
      new Promise((resolve) => arrivals.push(() => resolve([RUSH, AERO, BULK]))),
    )
    api.setQuoteTag.mockResolvedValue({ tags: [RUSH, AERO] })
    renderTags([RUSH])
    await openApplier()
    await userEvent.keyboard('ae')
    if (!early) {
      arrivals[0]!()
      await screen.findByRole('option', { name: 'Aero' })
    }
    await userEvent.keyboard('{Enter}')
    arrivals[0]!()
    await waitFor(() => expect(api.setQuoteTag).toHaveBeenCalledWith('q1', 'aero', true))
    await waitFor(() => expect(chips()).toEqual(['Rush', 'Aero']))
    expect(screen.queryByRole('listbox')).toBeNull()
  })

  it.each([
    [
      'the next unused colour, on Enter',
      'default',
      async () => {
        await screen.findByRole('option', { name: /Create tag:\s*Urgent/ })
        await userEvent.keyboard('{Enter}')
      },
    ],
    [
      'a colour picked from the swatches under the Create line',
      'pink',
      async () =>
        userEvent.click(await screen.findByRole('button', { name: 'Create “Urgent” in Pink' })),
    ],
  ] as const)('creates a tag no one has in %s, and applies it', async (_, color, create) => {
    api.createTag.mockResolvedValue({ id: 'urgent', name: 'Urgent', color })
    api.setQuoteTag.mockResolvedValue({ tags: [{ id: 'urgent', name: 'Urgent', color }] })
    renderTags([])
    await openApplier()
    await screen.findAllByRole('option')
    await userEvent.keyboard('Urgent')
    await create()
    await waitFor(() => expect(api.createTag).toHaveBeenCalledWith({ name: 'Urgent', color }))
    await waitFor(() => expect(api.setQuoteTag).toHaveBeenCalledWith('q1', 'urgent', true))
    await waitFor(() => expect(chips()).toEqual(['Urgent']))
    await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull())
  })

  it('offers to create nothing, colours included, until a name no tag has is typed', async () => {
    renderTags([RUSH])
    await openApplier()
    await screen.findAllByRole('option')
    expect(screen.queryByRole('button', { name: /^Create “/ })).toBeNull()
    await userEvent.keyboard('rush')
    await waitFor(() => expect(screen.queryByRole('option')).toBeNull())
    expect(screen.queryByRole('button', { name: /^Create “/ })).toBeNull()
  })

  it('says so when a tag could not be applied, and keeps the tags as they were', async () => {
    api.setQuoteTag.mockRejectedValue(new Error('No such tag.'))
    renderTags([RUSH])
    await openApplier()
    await userEvent.click(await screen.findByRole('option', { name: 'Aero' }))
    expect(await screen.findByText('Tag not added')).toBeInTheDocument()
    expect(chips()).toEqual(['Rush'])
  })
})

describe('QuoteRowTags', () => {
  const onChanged = vi.fn()
  const onOpenChange = vi.fn()
  const renderRow = (tags: Array<TagSummary>) =>
    render(
      <Toast.Provider>
        <QuoteRowTags
          quoteId="q1"
          name="Q-1"
          tags={tags}
          onChanged={onChanged}
          open={false}
          onOpenChange={onOpenChange}
        >
          Q-1
        </QuoteRowTags>
      </Toast.Provider>,
    )

  /** jsdom lays nothing out: cards are 60px, the count and the + 20px each, 4px apart. */
  const layOut = (column: number) => {
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(column)
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (
      this: HTMLElement,
    ) {
      return this.hasAttribute('data-measure-card')
        ? 60
        : this.hasAttribute('data-measure-more') || this.hasAttribute('data-measure-add')
          ? 20
          : 0
    })
  }

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it.each([
    ['one card and the count', 140, [RUSH, AERO, BULK], /^Rush\+2$/],
    ['every card when all fit', 220, [RUSH, AERO, BULK], /^RushAeroBulk$/],
    ['the first card, shortened, when even it does not fit', 30, [RUSH, AERO], /^Rush\+1$/],
  ])('shows %s beside the +', (_, column, tags, face) => {
    layOut(column)
    renderRow(tags)
    expect(
      screen.getByRole('button', { name: tags.map((tag) => tag.name).join(', ') }),
    ).toHaveTextContent(face)
  })

  it('puts the + after the tags, or beside the ID when there are none', () => {
    const { unmount } = renderRow([RUSH])
    const add = screen.getByRole('combobox', { name: 'Add a tag to Q-1' })
    expect(screen.getByRole('button', { name: 'Rush' }).compareDocumentPosition(add)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    )
    unmount()
    renderRow([])
    expect(screen.getByRole('combobox', { name: 'Add a tag to Q-1' })).toBeInTheDocument()
    expect(screen.queryAllByRole('button')).toHaveLength(0)
  })

  it('unfolds into every tag with its x, staying open as one is taken off', async () => {
    api.setQuoteTag.mockResolvedValue({ tags: [RUSH, BULK] })
    renderRow([RUSH, AERO, BULK])
    await userEvent.click(screen.getByRole('button', { name: 'Rush, Aero, Bulk' }))
    const panel = await screen.findByRole('dialog', { name: 'Tags' })
    await userEvent.click(within(panel).getByRole('button', { name: 'Remove tag Aero' }))
    expect(api.setQuoteTag).toHaveBeenCalledWith('q1', 'aero', false)
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Rush, Bulk' })).toBeInTheDocument(),
    )
    expect(onChanged).toHaveBeenCalled()
    expect(
      within(panel)
        .getAllByRole('button', { name: /^Remove tag / })
        .map((button) => button.getAttribute('aria-label')),
    ).toEqual(['Remove tag Rush', 'Remove tag Bulk'])
    // The x took the focus with its tag: leaving the panel must still close it.
    await userEvent.unhover(panel)
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Tags' })).toBeNull())
  })

  it('opens the row’s search from the panel’s +, closing the panel', async () => {
    renderRow([RUSH])
    await userEvent.click(screen.getByRole('button', { name: 'Rush' }))
    const panel = await screen.findByRole('dialog', { name: 'Tags' })
    await userEvent.click(within(panel).getByRole('button', { name: 'Add a tag' }))
    expect(onOpenChange).toHaveBeenCalledWith(true)
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Tags' })).toBeNull())
  })
})
