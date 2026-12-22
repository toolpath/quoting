import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { QuoteExpiry } from './quote-expiry'
import type * as ApiModule from '../api'

const api = vi.hoisted(() => ({ setQuoteExpiry: vi.fn() }))

vi.mock('../api', async (original) => ({
  ...(await original<typeof ApiModule>()),
  ...api,
}))

const EXPIRES = '2099-10-13T00:00:00.000Z'

/** The line inside the heading's definition list, as the quote document renders it. */
const renderExpiry = (props: { expiresAt: string | null; readOnly?: boolean; sent?: boolean }) => {
  const onChanged = vi.fn()
  render(
    <dl>
      <QuoteExpiry
        quoteId="quote-1"
        expiresAt={props.expiresAt}
        readOnly={props.readOnly ?? false}
        {...(props.sent === undefined ? {} : { sent: props.sent })}
        onChanged={onChanged}
      />
    </dl>,
  )
  return { onChanged }
}

beforeEach(() => {
  api.setQuoteExpiry.mockResolvedValue({ expiresAt: null })
})

afterEach(() => {
  vi.resetAllMocks()
})

describe('QuoteExpiry', () => {
  it('shows the date, with a pencil to edit it', () => {
    renderExpiry({ expiresAt: EXPIRES })

    expect(screen.getByText('Expires')).toBeTruthy()
    expect(screen.getByText('October 13, 2099')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Edit expiry date' })).toBeTruthy()
  })

  it('saves the date typed when Enter is pressed', async () => {
    const user = userEvent.setup()
    const { onChanged } = renderExpiry({ expiresAt: EXPIRES })

    await user.click(screen.getByRole('button', { name: 'Edit expiry date' }))
    const input = screen.getByLabelText('Expires')
    await user.clear(input)
    await user.type(input, '2099-11-01{Enter}')

    await waitFor(() => expect(onChanged).toHaveBeenCalledOnce())
    expect(api.setQuoteExpiry).toHaveBeenCalledWith('quote-1', '2099-11-01')
    expect(screen.queryByLabelText('Expires')).toBeNull()
  })

  it('clears the expiry when saved blank', async () => {
    const user = userEvent.setup()
    renderExpiry({ expiresAt: EXPIRES })

    await user.click(screen.getByRole('button', { name: 'Edit expiry date' }))
    await user.clear(screen.getByLabelText('Expires'))
    await user.keyboard('{Enter}')

    await waitFor(() => expect(api.setQuoteExpiry).toHaveBeenCalledWith('quote-1', null))
  })

  it('abandons the edit on Escape', async () => {
    const user = userEvent.setup()
    const { onChanged } = renderExpiry({ expiresAt: EXPIRES })

    await user.click(screen.getByRole('button', { name: 'Edit expiry date' }))
    await user.keyboard('{Escape}')

    expect(screen.queryByLabelText('Expires')).toBeNull()
    expect(api.setQuoteExpiry).not.toHaveBeenCalled()
    expect(onChanged).not.toHaveBeenCalled()
  })

  it('says why when the save is refused, and stays open', async () => {
    const user = userEvent.setup()
    let rejectSave!: (error: Error) => void
    const pending = new Promise<never>((_resolve, reject) => {
      rejectSave = reject
    })
    api.setQuoteExpiry.mockReturnValueOnce(pending)
    const { onChanged } = renderExpiry({ expiresAt: EXPIRES })

    await user.click(screen.getByRole('button', { name: 'Edit expiry date' }))
    const input = screen.getByLabelText<HTMLInputElement>('Expires')
    await user.keyboard('{Enter}')

    expect(input.readOnly).toBe(true)
    expect(input.disabled).toBe(false)
    expect(document.activeElement).toBe(input)
    await user.keyboard('{Enter}')
    expect(api.setQuoteExpiry).toHaveBeenCalledOnce()

    rejectSave(new Error('No such quote.'))
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', 'No such quote.')
    expect(screen.getByLabelText('Expires')).toBe(input)
    expect(input.readOnly).toBe(false)
    expect(document.activeElement).toBe(input)

    await user.keyboard('{Enter}')
    expect(api.setQuoteExpiry).toHaveBeenCalledTimes(2)
    expect(onChanged).toHaveBeenCalledOnce()
    expect(screen.queryByLabelText('Expires')).toBeNull()
  })

  it('marks a date that has passed', () => {
    renderExpiry({ expiresAt: '2026-01-01T00:00:00.000Z' })

    expect(screen.getByRole('img', { name: 'Expired' })).toBeTruthy()
  })

  it('says what expiring did to the customer’s link only once the quote was sent', async () => {
    const user = userEvent.setup()
    renderExpiry({ expiresAt: '2026-01-01T00:00:00.000Z' })
    await user.hover(screen.getByRole('img', { name: 'Expired' }))
    expect(await screen.findByText('Expired')).toBeTruthy()
    expect(screen.queryByText(/customer’s link/)).toBeNull()
  })

  it('says the link no longer takes payment on a sent quote', async () => {
    const user = userEvent.setup()
    renderExpiry({ expiresAt: '2026-01-01T00:00:00.000Z', sent: true })
    await user.hover(screen.getByRole('img', { name: 'Expired' }))
    expect(await screen.findByText(/customer’s link no longer takes payment/)).toBeTruthy()
  })

  it('offers somewhere to set one when there is none', () => {
    renderExpiry({ expiresAt: null })

    expect(screen.getByText('Never')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Edit expiry date' })).toBeTruthy()
  })

  it('shows no pencil on a locked revision, and nothing at all with no date', () => {
    const { unmount } = render(
      <dl>
        <QuoteExpiry quoteId="quote-1" expiresAt={EXPIRES} readOnly onChanged={vi.fn()} />
      </dl>,
    )
    expect(screen.getByText('October 13, 2099')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Edit expiry date' })).toBeNull()
    unmount()

    renderExpiry({ expiresAt: null, readOnly: true })
    expect(screen.queryByText('Expires')).toBeNull()
  })
})
