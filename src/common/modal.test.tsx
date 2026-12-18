import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Checkbox, Combobox } from '@toolpath/ui'
import { describe, expect, it, vi } from 'vitest'
import '../../test/helpers/ui-matchers'
import { Modal } from './modal'

const FINISHES = ['Anodized', 'Bead blasted']

/** A searchable dropdown, as the upload table's cells and the part fields draw one. */
const Finish = () => (
  <Combobox<string> items={FINISHES} autoHighlight>
    <Combobox.Input aria-label="Finish" placeholder="Search…" />
    <Combobox.Popover>
      <Combobox.List>
        {(finish: string) => (
          <Combobox.Item key={finish} value={finish}>
            {finish}
          </Combobox.Item>
        )}
      </Combobox.List>
    </Combobox.Popover>
  </Combobox>
)

/**
 * Opens the dialog and waits for it to focus its first field, as a person starts once it is up: a
 * dropdown used before then loses what was typed when that focus lands.
 */
const open = async (props: { busy?: boolean; pane?: boolean; dismissible?: boolean } = {}) => {
  const handlers = { onSubmit: vi.fn(), onClose: vi.fn() }
  render(
    <div>
      <button type="button">Elsewhere on the page</button>
      <div className="relative">
        <Modal title="Upload part" submitLabel="Upload" {...props} {...handlers}>
          <input aria-label="Name" />
          <Finish />
        </Modal>
      </div>
    </div>,
  )
  const name = screen.getByRole('textbox', { name: 'Name' })
  await waitFor(() => expect(document.activeElement).toBe(name))
  return handlers
}

/** The scrim: the dialog's viewport, outside the panel. */
const scrim = () => screen.getByRole('dialog').parentElement!

describe('Modal', () => {
  it('closes only an open dropdown on a press on the scrim, and itself on the next', async () => {
    const { onClose } = await open()
    await userEvent.click(screen.getByRole('combobox', { name: 'Finish' }))
    expect(await screen.findByRole('listbox')).toBeInTheDocument()

    await userEvent.click(scrim())
    expect(screen.queryByRole('listbox')).toBeNull()
    expect(onClose).not.toHaveBeenCalled()

    await userEvent.click(scrim())
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('leaves Enter in an open dropdown to the dropdown, and submits on Enter in a field', async () => {
    const { onSubmit } = await open()
    const finish = screen.getByRole('combobox', { name: 'Finish' })
    await userEvent.type(finish, 'Bead')
    expect(await screen.findByRole('listbox')).toBeInTheDocument()

    await userEvent.keyboard('{Enter}')
    expect(finish).toHaveValue('Bead blasted')
    expect(onSubmit).not.toHaveBeenCalled()

    // Open with nothing to pick: the dropdown would let Enter through to the form.
    await userEvent.clear(finish)
    await userEvent.type(finish, 'Powder')
    expect(finish).toHaveAttribute('aria-expanded', 'true')
    await userEvent.keyboard('{Enter}')
    expect(onSubmit).not.toHaveBeenCalled()

    await userEvent.click(screen.getByRole('textbox', { name: 'Name' }))
    await userEvent.keyboard('{Enter}')
    expect(onSubmit).toHaveBeenCalledOnce()
  })

  it('with `enterSubmits`, submits on Enter at a checkbox, but not at Cancel or in an open dropdown', async () => {
    const handlers = { onSubmit: vi.fn(), onClose: vi.fn(), onChange: vi.fn() }
    render(
      <Modal title="Import" submitLabel="Import" enterSubmits {...handlers}>
        <Checkbox name="include" aria-label="Include" checked onChange={handlers.onChange} />
        <Finish />
      </Modal>,
    )
    const include = screen.getByRole('checkbox', { name: 'Include' })
    await waitFor(() => expect(document.activeElement).toBe(include))

    await userEvent.keyboard('{Enter}')
    expect(handlers.onSubmit).toHaveBeenCalledTimes(1)
    expect(handlers.onChange).not.toHaveBeenCalled()

    await userEvent.click(screen.getByRole('combobox', { name: 'Finish' }))
    expect(await screen.findByRole('listbox')).toBeInTheDocument()
    await userEvent.keyboard('{Enter}')
    expect(handlers.onSubmit).toHaveBeenCalledTimes(1)

    screen.getByRole('button', { name: 'Cancel' }).focus()
    await userEvent.keyboard('{Enter}')
    expect(handlers.onSubmit).toHaveBeenCalledTimes(1)
    expect(handlers.onClose).toHaveBeenCalled()
  })

  it('does not submit while busy', async () => {
    const { onSubmit } = await open({ busy: true })
    await userEvent.click(screen.getByRole('textbox', { name: 'Name' }))
    await userEvent.keyboard('{Enter}')
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('when not dismissible, stays open on a press on the scrim and on Escape', async () => {
    const { onClose } = await open({ dismissible: false })

    await userEvent.click(scrim())
    await userEvent.keyboard('{Escape}')
    expect(onClose).not.toHaveBeenCalled()

    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('closes a pane on its own scrim only, leaving the rest of the page usable', async () => {
    const { onClose } = await open({ pane: true })

    // Working in the pane, then using the page beside it: focus leaves the pane, which stays.
    await userEvent.click(screen.getByRole('textbox', { name: 'Name' }))
    await userEvent.click(screen.getByRole('button', { name: 'Elsewhere on the page' }))
    expect(onClose).not.toHaveBeenCalled()

    await userEvent.click(scrim())
    expect(onClose).toHaveBeenCalledOnce()
  })
})
