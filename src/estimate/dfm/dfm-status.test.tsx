import { fireEvent, render, screen } from '@testing-library/react'
import { Dialog } from '@toolpath/ui'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError, type PartDfmView } from '../../api'
import { DfmStatus } from './dfm-status'
import '../../../test/helpers/ui-matchers'
import type * as ApiModule from '../../api'

const api = vi.hoisted(() => ({ recheckPartDfm: vi.fn() }))
vi.mock('../../api', async (original) => ({
  ...(await original<typeof ApiModule>()),
  recheckPartDfm: api.recheckPartDfm,
}))

const STALE = { stale: true, geometry: true, flags: [] } as unknown as PartDfmView

const show = (dfm: PartDfmView | null, readOnly = false) =>
  render(
    <Dialog.Provider>
      <DfmStatus partId="p" dfm={dfm} hasTimes readOnly={readOnly} onChecked={() => {}} />
    </Dialog.Provider>,
  )

beforeEach(() => {
  api.recheckPartDfm.mockReset()
})

describe('a part’s DFM check, on its Estimate page', () => {
  it('says why its flags may be out of date, as content rather than a status', () => {
    show(STALE)
    expect(screen.getByText('The rules changed since this part was checked')).toBeInTheDocument()
    expect(screen.queryByRole('status')).toBeNull()
    expect(screen.getByRole('button', { name: 'Recheck' })).toBeInTheDocument()
  })

  it('offers Check on a part never checked, and nothing to press on a closed revision', () => {
    const open = show(null)
    expect(screen.getByText('Not checked against the rules yet')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Check' })).toBeInTheDocument()
    open.unmount()
    show(null, true)
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('keeps the reason when a recheck fails, and says why it failed beside it', async () => {
    api.recheckPartDfm.mockRejectedValue(new ApiError('The rules could not be read.', 500))
    show(STALE)
    fireEvent.click(screen.getByRole('button', { name: 'Recheck' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('The rules could not be read.')
    expect(screen.getByText('The rules changed since this part was checked')).toBeInTheDocument()
  })
})
