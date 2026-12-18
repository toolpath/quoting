import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Dialog, Toast } from '@toolpath/ui'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { QuoteStatus } from '@toolpath/quoting'
import '../../test/helpers/ui-matchers'
import { ApiError } from '../api'
import { BRACKET, linesOf } from '../pay/pay-fixtures'
import { QuoteStatusSelect } from './quote-status-select'
import type * as QuoteStatusModule from './quote-status'

const status = vi.hoisted(() => ({ changeQuoteStatus: vi.fn() }))
vi.mock('./quote-status', async (original) => ({
  ...(await original<typeof QuoteStatusModule>()),
  changeQuoteStatus: status.changeQuoteStatus,
}))

const open = async (from: QuoteStatus, unapproved = 2, partCount = 2) => {
  const onChanged = vi.fn()
  render(
    <MemoryRouter>
      <Toast.Provider>
        <Dialog.Provider>
          <QuoteStatusSelect
            quoteId="q1"
            status={from}
            partCount={partCount}
            unapproved={{ count: unapproved, word: 'part' }}
            revision={null}
            onChanged={onChanged}
          />
        </Dialog.Provider>
        <Toast.List />
      </Toast.Provider>
    </MemoryRouter>,
  )
  await userEvent.click(screen.getByRole('button', { name: /Change status/ }))
  return { onChanged }
}

const choiceNeeded = () =>
  new ApiError('Choose the option the customer ordered.', 409, {
    error: 'choice_needed',
    currency: 'USD',
    lines: linesOf(BRACKET),
  })

beforeEach(() => {
  status.changeQuoteStatus.mockReset().mockResolvedValue(undefined)
})

describe('QuoteStatusSelect', () => {
  it('says in the menu that a move approves every part, and asks before approving some', async () => {
    await open('new')
    const won = await screen.findByRole('menuitem', { name: /Mark Won/ })
    expect(won).toHaveTextContent('Approves every part')
    await userEvent.click(won)
    const asked = await screen.findByRole('alertdialog')
    expect(within(asked).getByText('Approve 2 unapproved parts?')).toBeInTheDocument()
    expect(asked).toHaveTextContent('Moving the quote to Won approves their plans and estimates.')
    expect(status.changeQuoteStatus).not.toHaveBeenCalled()
    await userEvent.click(within(asked).getByRole('button', { name: 'Move to Won' }))
    await waitFor(() =>
      expect(status.changeQuoteStatus).toHaveBeenCalledWith('q1', 'won', null, undefined),
    )
  })

  it('says in the menu why a move waits while no part is on the quote', async () => {
    await open('new', 0, 0)
    const sent = await screen.findByRole('menuitem', { name: /Mark Sent/ })
    expect(sent).toHaveAttribute('aria-disabled', 'true')
    expect(sent).toHaveTextContent('Needs a part on the quote')
  })

  it('changes nothing when the approval is cancelled', async () => {
    await open('new')
    await userEvent.click(await screen.findByRole('menuitem', { name: /Mark Lost/ }))
    const asked = await screen.findByRole('alertdialog')
    await userEvent.click(within(asked).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(status.changeQuoteStatus).not.toHaveBeenCalled()
  })

  it('moves without asking when every part is approved already', async () => {
    await open('new', 0)
    await userEvent.click(await screen.findByRole('menuitem', { name: /Mark Won/ }))
    await waitFor(() =>
      expect(status.changeQuoteStatus).toHaveBeenCalledWith('q1', 'won', null, undefined),
    )
    expect(screen.queryByRole('alertdialog')).toBeNull()
  })

  it('asks which option the customer ordered where Won is refused for a choice, then keeps it', async () => {
    status.changeQuoteStatus.mockRejectedValueOnce(choiceNeeded())
    await open('sent', 0)
    await userEvent.click(await screen.findByRole('menuitem', { name: /Mark Won/ }))

    const asked = await screen.findByRole('dialog', { name: 'What did the customer order?' })
    const markWon = within(asked).getByRole('button', { name: 'Mark Won' })
    expect(markWon).toBeDisabled()
    // 50 · Rush: the last of the bracket's four options.
    await userEvent.click(within(asked).getAllByRole('radio').at(-1)!)
    await userEvent.click(markWon)

    await waitFor(() =>
      expect(status.changeQuoteStatus).toHaveBeenLastCalledWith('q1', 'won', null, {
        bracket: { quantityId: 'q4', deliveryId: 'd3' },
      }),
    )
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('neither reports a failure nor reads the quote again where Won asks for a choice', async () => {
    status.changeQuoteStatus.mockRejectedValueOnce(choiceNeeded())
    const { onChanged } = await open('sent', 0)
    await userEvent.click(await screen.findByRole('menuitem', { name: /Mark Won/ }))

    await screen.findByRole('dialog', { name: 'What did the customer order?' })
    expect(screen.queryByText('Status not changed')).toBeNull()
    expect(onChanged).not.toHaveBeenCalled()

    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(status.changeQuoteStatus).toHaveBeenCalledTimes(1)
    expect(screen.queryByText('Status not changed')).toBeNull()
    expect(onChanged).not.toHaveBeenCalled()
  })

  it('reports any other refusal of Won, asks for no choice, and reads the quote again', async () => {
    status.changeQuoteStatus.mockRejectedValueOnce(
      new ApiError('Price every part first.', 409, {
        error: 'not_priced',
        currency: 'USD',
        lines: linesOf(BRACKET),
      }),
    )
    const { onChanged } = await open('sent', 0)
    await userEvent.click(await screen.findByRole('menuitem', { name: /Mark Won/ }))

    expect(await screen.findByText('Status not changed')).toBeInTheDocument()
    expect(screen.queryByRole('dialog', { name: 'What did the customer order?' })).toBeNull()
    expect(onChanged).toHaveBeenCalledTimes(1)
  })

  it('still asks before taking every approval back', async () => {
    await open('estimated')
    await userEvent.click(await screen.findByRole('menuitem', { name: /Back to New/ }))
    const asked = await screen.findByRole('alertdialog')
    expect(within(asked).getByText('Take every approval back?')).toBeInTheDocument()
    expect(status.changeQuoteStatus).not.toHaveBeenCalled()
  })

  it('says marking a quote sent emails nothing, and offers the quote to send from', async () => {
    await open('new')
    await userEvent.click(await screen.findByRole('menuitem', { name: /Mark Sent/ }))
    const asked = await screen.findByRole('alertdialog')
    expect(within(asked).getByText('Quote not sent yet')).toBeInTheDocument()
    expect(asked).toHaveTextContent('Marking it sent emails nothing: open the quote to send it.')
    expect(within(asked).getByRole('button', { name: 'Open quote' })).toBeInTheDocument()
  })
})
