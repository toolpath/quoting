import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { docsUrl } from '../docs/docs-links'
import { MessageSlot, ORDER, type SlotItem } from './message-slot'
import '../../test/helpers/ui-matchers'

const item = (id: string, variant: SlotItem['variant'], order: number): SlotItem => ({
  id,
  variant,
  order,
  text: id,
})

const said = () =>
  screen.queryAllByText(/^(stale|without|failed|held|stock)$/).map((el) => el.textContent)

describe('MessageSlot', () => {
  it('says nothing when there is nothing to say', () => {
    const { container } = render(<MessageSlot items={[]} />)
    expect(container.innerHTML).toBe('')
  })

  it('puts the most severe first, then the shared order, and folds all but two away', async () => {
    render(
      <MessageSlot
        items={[
          item('stale', 'info', ORDER.stale),
          item('without', 'warning', ORDER.withoutTimes),
          item('failed', 'danger', ORDER.actionError),
          item('held', 'warning', ORDER.partialSuccess),
        ]}
      />,
    )
    expect(said()).toEqual(['failed', 'held'])
    expect(screen.getAllByRole('alert')).toHaveLength(2)
    const more = screen.getByRole('button', { name: '2 more' })
    expect(more).toHaveAttribute('aria-expanded', 'false')
    await userEvent.click(more)
    expect(said()).toEqual(['failed', 'held', 'without', 'stale'])
    const fewer = screen.getByRole('button', { name: 'Show fewer' })
    expect(fewer).toHaveAttribute('aria-expanded', 'true')
    await userEvent.click(fewer)
    expect(said()).toEqual(['failed', 'held'])
  })

  it('puts an action error first whatever its severity, so it never folds away', () => {
    render(
      <MessageSlot
        items={[
          item('stale', 'danger', ORDER.stale),
          item('stock', 'danger', ORDER.stockSize),
          item('failed', 'warning', ORDER.actionError),
        ]}
      />,
    )
    expect(said()).toEqual(['failed', 'stale'])
  })

  it('folds again, and keeps focus in the slot, once nothing is folded', async () => {
    const three = [
      item('failed', 'danger', ORDER.actionError),
      item('held', 'warning', ORDER.partialSuccess),
      item('stale', 'info', ORDER.stale),
    ]
    const { rerender } = render(<MessageSlot id="slot" items={three} />)
    await userEvent.click(screen.getByRole('button', { name: '1 more' }))
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Show fewer' }))
    // One goes: nothing is folded, and the toggle with focus on it goes too.
    rerender(<MessageSlot id="slot" items={three.slice(0, 2)} />)
    expect(screen.queryByRole('button', { name: 'Show fewer' })).toBeNull()
    expect(document.activeElement).toBe(document.getElementById('slot'))
    // It comes back folded.
    rerender(<MessageSlot id="slot" items={three} />)
    expect(said()).toEqual(['failed', 'held'])
    expect(screen.getByRole('button', { name: '1 more' })).toHaveAttribute('aria-expanded', 'false')
  })

  it('makes a page condition a status, so it is not shouted each time it shows', () => {
    const { rerender } = render(
      <MessageSlot
        items={[
          item('failed', 'warning', ORDER.actionError),
          item('stale', 'warning', ORDER.stale),
        ]}
      />,
    )
    expect(screen.getByRole('alert')).toHaveTextContent('failed')
    expect(screen.getByRole('status')).toHaveTextContent('stale')
    // Unless the page says otherwise.
    rerender(<MessageSlot items={[{ ...item('held', 'info', ORDER.other), role: 'alert' }]} />)
    expect(screen.getByRole('alert')).toHaveTextContent('held')
  })

  it('gives each message its action and title', () => {
    render(
      <MessageSlot
        items={[
          {
            ...item('stock', 'info', ORDER.stockSize),
            title: 'Stock size pending',
            action: <button type="button">Measure</button>,
          },
        ]}
      />,
    )
    const status = screen.getByRole('status')
    expect(status).toHaveTextContent('Stock size pending')
    expect(screen.getByRole('button', { name: 'Measure' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /more/ })).toBeNull()
  })

  it('links its documentation after the text, as a Note does', () => {
    render(
      <MessageSlot
        items={[{ ...item('stuck', 'warning', ORDER.other), docs: 'troubleshooting#part-stuck' }]}
      />,
    )
    expect(screen.getByRole('link', { name: 'Learn more' })).toHaveAttribute(
      'href',
      docsUrl('troubleshooting#part-stuck'),
    )
  })
})
