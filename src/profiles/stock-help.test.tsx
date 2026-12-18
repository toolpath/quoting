import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import '../../test/helpers/ui-matchers'
import { defaultStock, type FixedStock } from '@toolpath/quoting/inputs'
import { UnitsProvider } from '../common/units-context'
import { StockFields } from './stock-fields'
import { StockInputFields } from './stock-input-fields'
import type * as ApiModule from '../api'

const api = vi.hoisted(() => ({ list: vi.fn() }))

vi.mock('../api', async (original) => {
  const actual = await original<typeof ApiModule>()
  return { ...actual, stockProfileApi: { ...actual.stockProfileApi, list: api.list } }
})
vi.mock('./stock-model', () => ({ StockModel: () => null }))

const FIXED: FixedStock = {
  mode: 'fixedBox',
  dimensions: { x: 50, y: 50, z: 25 },
  position: 'offsetFromTop',
}

beforeEach(() => {
  vi.resetAllMocks()
  api.list.mockResolvedValue([])
})

describe('stock help', () => {
  it('keeps the oversize explanation behind a help button on its heading', async () => {
    render(
      <UnitsProvider>
        <StockFields
          value={{ name: 'Bar', units: 'in', settings: defaultStock('automaticFlatBar', 'in') }}
          onChange={() => undefined}
        />
      </UnitsProvider>,
    )
    expect(screen.queryByText(/least extra material/)).not.toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'About oversize' }))
    expect(await screen.findByText(/least extra material on each side/)).toBeInTheDocument()
    expect(screen.getByText(/leaves existing plans alone/)).toBeInTheDocument()
  })

  it('explains top, bottom and placement of a fixed stock in one help button', async () => {
    render(
      <UnitsProvider>
        <StockInputFields value={{ stock: FIXED }} onChange={() => undefined} />
      </UnitsProvider>,
    )
    expect(await screen.findByText('Stock position')).toBeInTheDocument()
    expect(screen.queryByText(/Top is the part’s face/)).not.toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'About stock position' }))
    expect(await screen.findByText(/Top is the part’s face toward/)).toBeInTheDocument()
    expect(screen.getByText(/placed along the first setup’s cutting direction/)).toBeInTheDocument()
  })

  it('offers no help button on a centred stock in a compact cell, which has nothing to explain', async () => {
    render(
      <UnitsProvider>
        <StockInputFields
          value={{ stock: { ...FIXED, position: 'modelCentered' } }}
          onChange={() => undefined}
          compact
        />
      </UnitsProvider>,
    )
    expect(await screen.findByText('Position')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'About stock position' })).not.toBeInTheDocument()
  })
})
