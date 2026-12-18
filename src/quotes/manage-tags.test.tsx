import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Dialog, Toast } from '@toolpath/ui'
import { useRef, useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import '../../test/helpers/ui-matchers'
import { ApiError } from '../api'
import type { TagListing } from '../common/tags'
import { dragTo } from '../plan/drag-test-support'
import { ManageTags } from './manage-tags'
import type * as ApiModule from '../api'

const api = vi.hoisted(() => ({
  fetchTags: vi.fn(),
  createTag: vi.fn(),
  saveTag: vi.fn(),
  deleteTag: vi.fn(),
  reorderTags: vi.fn(),
}))

vi.mock('../api', async (original) => ({
  ...(await original<typeof ApiModule>()),
  ...api,
}))

const RUSH: TagListing = { id: 'rush', name: 'Rush', color: 'red', quoteCount: 3 }
const AERO: TagListing = { id: 'aero', name: 'Aero', color: 'blue', quoteCount: 0 }

const onChanged = vi.fn()

/** What opens it on the page: a button it is anchored to, standing in for the Tags filter's. */
const Opener = () => {
  const [open, setOpen] = useState(false)
  const anchor = useRef<HTMLButtonElement | null>(null)
  return (
    <>
      <button type="button" ref={anchor} onClick={() => setOpen(true)}>
        Tags
      </button>
      <ManageTags open={open} onOpenChange={setOpen} anchor={anchor} onChanged={onChanged} />
    </>
  )
}

const open = async () => {
  render(
    <Toast.Provider>
      <Toast.List />
      <Dialog.Provider>
        <Opener />
      </Dialog.Provider>
    </Toast.Provider>,
  )
  await userEvent.click(screen.getByRole('button', { name: 'Tags' }))
  return screen.findByRole('dialog', { name: 'Manage tags' })
}

const names = () =>
  within(screen.getByRole('list', { name: 'Tags' }))
    .getAllByRole('button', { name: /^Rename / })
    .map((button) => button.textContent)

beforeEach(() => {
  vi.resetAllMocks()
  api.fetchTags.mockResolvedValue([RUSH, AERO])
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('ManageTags', () => {
  it('gives focus back to what it is anchored to when it closes', async () => {
    await open()
    await screen.findByRole('button', { name: 'Rename Rush' })
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Manage tags' })).toBeNull())
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Tags' }))
  })

  it('adds a tag, starting in the next unused colour, recoloured before it is saved', async () => {
    await open()
    await waitFor(() => expect(names()).toHaveLength(2))
    await userEvent.click(screen.getByRole('button', { name: '+ Add Tag' }))
    await userEvent.click(
      screen.getByRole('button', { name: 'Colour of the new tag: Gray. Change' }),
    )
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Lavender' }))
    // Choosing a colour neither saves the tag nor closes the row: focus is back in its name.
    expect(api.createTag).not.toHaveBeenCalled()
    const name = screen.getByRole('textbox', { name: 'New tag name' })
    await waitFor(() => expect(document.activeElement).toBe(name))
    expect(
      screen.getByRole('button', { name: 'Colour of the new tag: Lavender. Change' }),
    ).toBeInTheDocument()
    await userEvent.type(name, 'Urgent{Enter}')
    await waitFor(() =>
      expect(api.createTag).toHaveBeenCalledWith({ name: 'Urgent', color: 'lavender' }),
    )
    expect(onChanged).toHaveBeenCalled()
    await waitFor(() => expect(api.fetchTags).toHaveBeenCalledTimes(2))
  })

  it.each([
    ['a new tag', '+ Add Tag', 'New tag name'],
    ['a new name', 'Rename Rush', 'Name of Rush'],
  ])('gives up %s on Escape, saving nothing and keeping the list open', async (_, start, field) => {
    await open()
    await waitFor(() => expect(names()).toHaveLength(2))
    await userEvent.click(screen.getByRole('button', { name: start }))
    await userEvent.type(screen.getByRole('textbox', { name: field }), 'Hot{Escape}')
    expect(screen.queryByRole('textbox', { name: field })).toBeNull()
    expect(screen.getByRole('dialog', { name: 'Manage tags' })).toBeInTheDocument()
    expect(api.createTag).not.toHaveBeenCalled()
    expect(api.saveTag).not.toHaveBeenCalled()
  })

  it.each([
    [
      'renames a tag in place',
      async () => {
        await userEvent.click(screen.getByRole('button', { name: 'Rename Rush' }))
        await userEvent.clear(screen.getByRole('textbox', { name: 'Name of Rush' }))
        await userEvent.type(screen.getByRole('textbox', { name: 'Name of Rush' }), 'Hot{Enter}')
      },
      { name: 'Hot', color: 'red' },
    ],
    [
      'recolours a tag from its swatch',
      async () => {
        await userEvent.click(screen.getByRole('button', { name: 'Colour of Rush: Red. Change' }))
        await userEvent.click(await screen.findByRole('menuitem', { name: 'Lavender' }))
      },
      { name: 'Rush', color: 'lavender' },
    ],
  ])('%s', async (_, edit, saved) => {
    await open()
    await waitFor(() => expect(names()).toHaveLength(2))
    await edit()
    await waitFor(() => expect(api.saveTag).toHaveBeenCalledWith('rush', saved))
    expect(onChanged).toHaveBeenCalled()
  })

  it('asks before deleting a tag quotes carry, saying how many', async () => {
    await open()
    await userEvent.click(await screen.findByRole('button', { name: 'Delete Rush' }))
    const confirm = await screen.findByRole('alertdialog')
    expect(confirm).toHaveTextContent('3 quotes')
    await userEvent.click(within(confirm).getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(api.deleteTag).toHaveBeenCalledWith('rush'))
    expect(onChanged).toHaveBeenCalled()
    // The row going is the confirmation: no toast says it again.
    expect(screen.queryByText('Tag deleted')).toBeNull()
    // Answering the dialog is not leaving the list: Manage Tags stays open.
    expect(screen.getByRole('dialog', { name: 'Manage tags' })).toBeInTheDocument()
  })

  it('deletes a tag no quote carries without asking', async () => {
    await open()
    await userEvent.click(await screen.findByRole('button', { name: 'Delete Aero' }))
    await waitFor(() => expect(api.deleteTag).toHaveBeenCalledWith('aero'))
    expect(screen.queryByRole('alertdialog')).toBeNull()
  })

  describe('dragging into order', () => {
    /** jsdom lays nothing out: each tag's row gets a band 30px tall, in list order. */
    const layOut = () =>
      vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
        this: Element,
      ) {
        const top = { rush: 0, aero: 30 }[this.getAttribute('data-tag-row') ?? ''] ?? -1000
        const [width, height] = top >= 0 ? [200, 28] : [0, 0]
        return {
          x: 0,
          y: top,
          top,
          left: 0,
          right: width,
          bottom: top + height,
          width,
          height,
          toJSON: () => ({}),
        }
      })

    it('saves the order a tag is dragged into', async () => {
      await open()
      await waitFor(() => expect(names()).toEqual(['Rush', 'Aero']))
      layOut()
      await dragTo(screen.getByRole('button', { name: 'Move Rush' }), 14, { y: 50 })
      await waitFor(() => expect(api.reorderTags).toHaveBeenCalledWith(['aero', 'rush']))
      expect(onChanged).toHaveBeenCalled()
    })

    it('puts the order back when the server refuses it', async () => {
      api.reorderTags.mockRejectedValue(new ApiError('Reload.', 409))
      await open()
      await waitFor(() => expect(names()).toEqual(['Rush', 'Aero']))
      layOut()
      await dragTo(screen.getByRole('button', { name: 'Move Rush' }), 14, { y: 50 })
      await waitFor(() => expect(api.fetchTags).toHaveBeenCalledTimes(2))
      await waitFor(() => expect(names()).toEqual(['Rush', 'Aero']))
    })
  })
})
