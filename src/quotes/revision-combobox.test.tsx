import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import type { RevisionSummary } from '../api'
import { RevisionCombobox } from './revision-combobox'
import '../../test/helpers/ui-matchers'

vi.mock('../api', () => ({ createRevision: vi.fn() }))

const revision = (number: number, locked: boolean): RevisionSummary => ({
  id: `r${number}`,
  number,
  locked,
  createdAt: '2026-11-19T00:00:00Z',
})

describe('RevisionCombobox', () => {
  it('says what a revision is on the switcher itself, with no help button beside it', async () => {
    const revisions = [revision(1, true), revision(2, false)]
    render(
      <RevisionCombobox
        revisions={revisions}
        current={revisions[1]!}
        quoteId="q1"
        onSelect={vi.fn()}
        onCreated={vi.fn()}
      />,
    )
    expect(screen.queryByRole('button', { name: 'About revisions' })).toBeNull()
    await userEvent.setup().hover(screen.getByText('Revision 2'))
    expect(
      await screen.findByText(
        'Each revision is a saved version of the quote. Older ones are read-only.',
        {},
        { timeout: 2000 },
      ),
    ).toBeInTheDocument()
  })
})
