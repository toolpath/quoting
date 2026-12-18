import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { ActionsBar } from './actions-bar'
import '../../test/helpers/ui-matchers'

/** How long the kit's `Button` leaves a reason opened by a tap. */
const REASON_MS = 4000

/** The tooltip showing these words: the kit's has no role, and the hidden description has them too. */
const tooltipSaying = (text: string) =>
  screen.findByText(text, { ignore: '.sr-only, script, style' })

describe('ActionsBar', () => {
  it('offers every action, the primary one drawn as such', () => {
    const apply = vi.fn()
    render(
      <ActionsBar
        actions={[
          { key: 'undo', label: 'Undo', onClick: () => undefined },
          { key: 'apply', label: 'Apply', primary: true, onClick: apply },
        ]}
      />,
    )
    const bar = screen.getByRole('toolbar', { name: 'Actions' })
    expect(bar).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }))
    expect(apply).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('button', { name: 'Undo' })).not.toBeDisabled()
  })

  it('sets an action apart from the ones after it with a divider, only where it asks for one', () => {
    render(
      <ActionsBar
        actions={[
          { key: 'program', label: 'View program', divided: true, onClick: () => undefined },
          { key: 'export', label: 'Export CSV', onClick: () => undefined },
          { key: 'back', label: 'Back', onClick: () => undefined },
        ]}
      />,
    )
    const bar = screen.getByRole('toolbar', { name: 'Actions' })
    const dividers = screen.getAllByRole('separator')
    expect(dividers).toHaveLength(1)
    expect(dividers[0]).toHaveAttribute('aria-orientation', 'vertical')
    const order = [...bar.children].map((child) => child.getAttribute('role') ?? child.textContent)
    expect(order).toEqual(['View program', 'separator', 'Export CSV', 'Back'])
  })

  it('never hides an action that does not apply: greyed but focusable, its reason on the tooltip', async () => {
    const undo = vi.fn()
    render(
      <ActionsBar
        actions={[{ key: 'undo', label: 'Undo', onClick: undo, disabled: 'Nothing to undo' }]}
      />,
    )
    const button = screen.getByRole('button', { name: 'Undo' })
    expect(button).toHaveAttribute('aria-disabled', 'true')
    // Not the native attribute, which would take it out of the tab order with its reason.
    expect(button).not.toHaveAttribute('disabled')
    // The reason is its description, for a screen reader that never sees the tooltip.
    expect(document.getElementById(button.getAttribute('aria-describedby')!)).toHaveTextContent(
      'Nothing to undo',
    )
    await userEvent.tab()
    expect(document.activeElement).toBe(button)
    expect(await tooltipSaying('Nothing to undo')).toBeInTheDocument()
  })

  it('points an action at what the page says about it, beside its own reason', () => {
    render(
      <>
        <p id="apply-error">Toolpath refused the plan</p>
        <ActionsBar
          actions={[
            {
              key: 'apply',
              label: 'Apply',
              onClick: () => {},
              disabled: 'Nothing to apply',
              describedBy: 'apply-error',
            },
          ]}
        />
      </>,
    )
    const ids = screen.getByRole('button', { name: 'Apply' }).getAttribute('aria-describedby')!
    expect(ids.split(' ')).toContain('apply-error')
    expect(ids.split(' ')).toHaveLength(2)
  })

  it('shows the reason, and does nothing else, when a disabled action is pressed', async () => {
    const undo = vi.fn()
    render(
      <ActionsBar
        actions={[{ key: 'undo', label: 'Undo', onClick: undo, disabled: 'Nothing to undo' }]}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    expect(undo).not.toHaveBeenCalled()
    expect(await tooltipSaying('Nothing to undo')).toBeInTheDocument()
  })

  it('takes Enter on a disabled action as a request for its reason', async () => {
    const undo = vi.fn()
    render(
      <ActionsBar
        actions={[{ key: 'undo', label: 'Undo', onClick: undo, disabled: 'Nothing to undo' }]}
      />,
    )
    screen.getByRole('button', { name: 'Undo' }).focus()
    await userEvent.keyboard('{Enter}')
    expect(undo).not.toHaveBeenCalled()
    expect(await tooltipSaying('Nothing to undo')).toBeInTheDocument()
  })

  it('says what an action does on its tooltip while it applies', async () => {
    render(
      <ActionsBar
        actions={[
          { key: 'edit', label: 'Edit Plan', onClick: () => undefined, tip: 'Back to Plan Part' },
        ]}
      />,
    )
    const button = screen.getByRole('button', { name: 'Edit Plan' })
    expect(button).not.toHaveAttribute('aria-disabled')
    fireEvent.mouseEnter(button.closest('[data-trigger]')!)
    expect(await screen.findByText('Back to Plan Part')).toBeInTheDocument()
  })

  it('marks a pending action busy and takes no second click', () => {
    const apply = vi.fn()
    render(
      <ActionsBar
        actions={[
          {
            key: 'apply',
            label: 'Applying…',
            primary: true,
            pending: true,
            onClick: apply,
            disabled: 'Apply is already running',
          },
        ]}
      />,
    )
    const button = screen.getByRole('button', { name: 'Applying…' })
    expect(button).toHaveAttribute('aria-disabled', 'true')
    expect(button).toHaveAttribute('aria-busy', 'true')
    fireEvent.click(button)
    expect(apply).not.toHaveBeenCalled()
  })

  it('takes no click on a pending action that gives no reason', () => {
    const apply = vi.fn()
    render(
      <ActionsBar
        actions={[
          { key: 'apply', label: 'Applying…', primary: true, pending: true, onClick: apply },
        ]}
      />,
    )
    const button = screen.getByRole('button', { name: 'Applying…' })
    expect(button).toBeDisabled()
    expect(button).toHaveAttribute('aria-busy', 'true')
    fireEvent.click(button)
    expect(apply).not.toHaveBeenCalled()
  })

  it('closes a tapped reason at a press elsewhere, which on touch nothing else does', async () => {
    render(
      <>
        <p>Elsewhere</p>
        <ActionsBar
          actions={[
            { key: 'undo', label: 'Undo', onClick: () => undefined, disabled: 'Nothing to undo' },
          ]}
        />
      </>,
    )
    const button = screen.getByRole('button', { name: 'Undo' })
    fireEvent.pointerDown(button, { pointerType: 'touch' })
    fireEvent.click(button)
    expect(await tooltipSaying('Nothing to undo')).toBeInTheDocument()
    fireEvent.pointerDown(screen.getByText('Elsewhere'), { pointerType: 'touch' })
    await waitFor(() =>
      expect(screen.queryByText('Nothing to undo', { ignore: '.sr-only' })).toBeNull(),
    )
  })

  it('closes a tapped reason by itself after a moment', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      render(
        <ActionsBar
          actions={[
            { key: 'undo', label: 'Undo', onClick: () => undefined, disabled: 'Nothing to undo' },
          ]}
        />,
      )
      const button = screen.getByRole('button', { name: 'Undo' })
      fireEvent.pointerDown(button, { pointerType: 'touch' })
      fireEvent.click(button)
      expect(await tooltipSaying('Nothing to undo')).toBeInTheDocument()
      act(() => {
        vi.advanceTimersByTime(REASON_MS)
      })
      await waitFor(() =>
        expect(screen.queryByText('Nothing to undo', { ignore: '.sr-only' })).toBeNull(),
      )
    } finally {
      vi.useRealTimers()
    }
  })

  it('keeps focus on an action as it stops applying, its tooltip appearing', async () => {
    const undo = (disabled: string | null) => (
      <ActionsBar actions={[{ key: 'undo', label: 'Undo', onClick: () => undefined, disabled }]} />
    )
    const { rerender } = render(undo(null))
    const button = screen.getByRole('button', { name: 'Undo' })
    button.focus()
    await userEvent.keyboard('{Enter}')
    // Undone: nothing left to undo.
    rerender(undo('Nothing to undo'))
    expect(screen.getByRole('button', { name: 'Undo' })).toBe(button)
    expect(document.activeElement).toBe(button)
    rerender(undo(null))
    expect(document.activeElement).toBe(button)
  })

  it('draws a custom item after the actions', () => {
    render(
      <ActionsBar actions={[]}>
        <button type="button">Export</button>
      </ActionsBar>,
    )
    expect(screen.getByRole('button', { name: 'Export' })).toBeInTheDocument()
  })
})
