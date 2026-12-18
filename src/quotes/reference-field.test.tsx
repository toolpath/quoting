import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import '../../test/helpers/ui-matchers'
import { ReferenceField } from './reference-field'

vi.mock('../api', () => ({ setQuoteReference: vi.fn() }))

const show = (reference: string | null) =>
  render(<ReferenceField quoteId="q1" reference={reference} onSaved={vi.fn()} />)

describe('ReferenceField', () => {
  it('offers Add quote ID on a quote with none, which opens the field', async () => {
    show(null)
    expect(screen.queryByText('NO QUOTE ID')).toBeNull()
    // The pencil would be a second control for the same thing.
    expect(screen.queryByRole('button', { name: 'Edit Quote ID' })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Add quote ID' }))
    expect(screen.getByRole('textbox', { name: 'Quote ID' })).toBeInTheDocument()
  })

  it('shows the ID it has, with the pencil to change it', () => {
    show('Q-100')
    expect(screen.getByText('Q-100')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Add quote ID' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Edit Quote ID' })).toBeInTheDocument()
  })
})
