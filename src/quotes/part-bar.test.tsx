import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Toast } from '@toolpath/ui'
import { MemoryRouter } from 'react-router'
import { describe, expect, it } from 'vitest'
import type { PartSummary } from '../api'
import { PartBar } from './part-bar'
import '../../test/helpers/ui-matchers'

/*
  The bar across the top of a part: its stage, and the arrows through the revision's parts.
*/

const part = (id: string, extra: Partial<PartSummary> = {}) =>
  ({ id, name: id, assemblyId: 'a1', stage: 'setup', unmarked: false, ...extra }) as PartSummary

describe('PartBar', () => {
  it('steps through the parts marked only: a body not quoted has no page', () => {
    const [plate, body, bolt] = [part('plate'), part('body', { unmarked: true }), part('bolt')]
    render(
      <Toast.Provider>
        <MemoryRouter>
          <PartBar
            quoteId="q1"
            parts={[plate, body, bolt]}
            part={bolt}
            stage="setup"
            revision={null}
            files={[]}
          />
        </MemoryRouter>
      </Toast.Provider>,
    )
    expect(screen.getByText('Part 2 of 2')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Previous part' })).not.toBeDisabled()
    expect(screen.getByRole('button', { name: 'Next part' })).toBeDisabled()
  })

  it('says once that a closed revision is read-only, and why, on help beside it', async () => {
    render(
      <Toast.Provider>
        <MemoryRouter>
          <PartBar
            quoteId="q1"
            parts={[part('plate')]}
            part={part('plate')}
            stage="setup"
            revision={2}
            files={[]}
            lock={{ number: 2, reason: 'paid' }}
          />
        </MemoryRouter>
      </Toast.Provider>,
    )
    expect(screen.getByText('Read-only · Revision 2 paid')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'About Read-only' }))
    expect(await screen.findByText(/stays a record of the order/)).toBeInTheDocument()
  })

  it('says read-only once for a revision closed by a newer one', () => {
    render(
      <Toast.Provider>
        <MemoryRouter>
          <PartBar
            quoteId="q1"
            parts={[part('plate')]}
            part={part('plate')}
            stage="setup"
            revision={1}
            files={[]}
            lock={{ number: 1, reason: 'locked' }}
          />
        </MemoryRouter>
      </Toast.Provider>,
    )
    expect(screen.getByText('Read-only · Revision 1')).toBeInTheDocument()
  })

  it('says nothing about locking on an open revision, and no first part by tooltip', async () => {
    render(
      <Toast.Provider>
        <MemoryRouter>
          <PartBar
            quoteId="q1"
            parts={[part('plate')]}
            part={part('plate')}
            stage="setup"
            revision={null}
            files={[]}
          />
        </MemoryRouter>
      </Toast.Provider>,
    )
    expect(screen.queryByText(/Read-only/)).toBeNull()
    await userEvent.hover(screen.getByRole('button', { name: 'Previous part' }))
    expect(screen.queryByText('This is the first part')).toBeNull()
  })
})
