import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Dialog, Toast } from '@toolpath/ui'
import { defaultStock } from '@toolpath/quoting/inputs'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import '../../test/helpers/ui-matchers'
import type { StockProfileSummary } from '../api'
import { UnitsProvider } from '../common/units-context'
import { STOCK_KIND } from './profile-kinds'
import { ProfileList } from './profile-list'
import type * as ApiModule from '../api'

const api = vi.hoisted(() => ({ list: vi.fn() }))

vi.mock('../api', async (original) => {
  const actual = await original<typeof ApiModule>()
  return { ...actual, stockProfileApi: { ...actual.stockProfileApi, list: api.list } }
})
vi.mock('../account/currency-context', () => ({
  useAccountCurrency: () => ({ currency: 'USD' }),
}))

const stock = (id: string, name: string): StockProfileSummary => ({
  id,
  name,
  units: 'in',
  settings: defaultStock('automaticFlatBar', 'in'),
})

const menuOf = async (name: string) => {
  render(
    <Toast.Provider>
      <Dialog.Provider>
        <UnitsProvider>
          <ProfileList kind={STOCK_KIND} />
        </UnitsProvider>
      </Dialog.Provider>
    </Toast.Provider>,
  )
  await userEvent.click(await screen.findByRole('button', { name: `More actions for ${name}` }))
  return within(await screen.findByRole('menu'))
}

beforeEach(() => {
  vi.resetAllMocks()
})

describe('Stock settings', () => {
  it('offers no Delete for the workspace’s last stock profile, as the server keeps it', async () => {
    api.list.mockResolvedValue([stock('flat', 'Flat Bar')])
    const menu = await menuOf('Flat Bar')
    expect(menu.getByRole('menuitem', { name: 'Duplicate' })).toBeInTheDocument()
    expect(menu.queryByRole('menuitem', { name: 'Delete' })).toBeNull()
  })

  it('offers Delete for each of two', async () => {
    api.list.mockResolvedValue([stock('flat', 'Flat Bar'), stock('round', 'Round Bar')])
    const menu = await menuOf('Round Bar')
    expect(menu.getByRole('menuitem', { name: 'Delete' })).toBeInTheDocument()
  })
})
