import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { UnitsProvider } from '../common/units-context'
import { StockInputFields } from './stock-input-fields'
import type * as ApiModule from '../api'

const api = vi.hoisted(() => ({ list: vi.fn() }))

vi.mock('../api', async (original) => {
  const actual = await original<typeof ApiModule>()
  return { ...actual, stockProfileApi: { ...actual.stockProfileApi, list: api.list } }
})

beforeEach(() => {
  vi.resetAllMocks()
})

describe('StockInputFields', () => {
  it('says the stock profiles failed to load as a note with Retry, which reads them again (D-74)', async () => {
    api.list.mockRejectedValueOnce(new Error('Could not load stock profiles')).mockResolvedValue([])
    render(
      <UnitsProvider>
        <StockInputFields value={{}} onChange={vi.fn()} />
      </UnitsProvider>,
    )
    const said = (await screen.findByText('Could not load stock profiles')).closest('[data-note]')
    expect(said?.getAttribute('data-note')).toBe('failed')
    expect(said?.className).not.toContain('text-danger')
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }))
    await waitFor(() => expect(screen.queryByText('Could not load stock profiles')).toBeNull())
    expect(api.list).toHaveBeenCalledTimes(2)
  })
})
