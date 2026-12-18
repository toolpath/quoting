import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import type { Coverage } from '@toolpath/plan'
import { UnitsProvider } from '../common/units-context'
import { CoverageBar, percentOf } from './coverage-bar'
import { NotMachinedPanel } from './plan-tools'
import '../../test/helpers/ui-matchers'

const face = (region: number, area: number) => ({ region, area, owners: [] })

/** The constraints, 100 mm² in all: 50 pinned, 30 open, 20 ignored. */
const COVERAGE: Coverage = {
  total: 100,
  faces: {
    assigned: [face(1, 50)],
    atShape: [],
    open: [face(2, 20), face(3, 10)],
    machined: [],
    done: [face(4, 20)],
    notMachined: [],
  },
}
/** The results, 100 mm² in all: 80 machined, 10 ignored, 10 not machined. */
const RESULTS: Coverage = {
  total: 100,
  faces: {
    assigned: [],
    atShape: [],
    open: [],
    machined: [face(1, 50), face(2, 30)],
    done: [face(4, 10)],
    notMachined: [face(5, 10)],
  },
}
const COUNTS = { assigned: 2, done: 1, open: 2, machined: 4, notMachined: 3 }
const stripe = () => document.querySelector<HTMLElement>('[data-coverage-stripe]')!

describe('CoverageBar', () => {
  it('says coverage is being checked before it is known', () => {
    render(<CoverageBar coverage={null} counts={COUNTS} open={false} onToggle={vi.fn()} />)
    expect(screen.getByText('Checking coverage…')).toBeInTheDocument()
  })

  it('keys the constraints in features, Ignored in regions, with no meter, and toggles the list', () => {
    const onToggle = vi.fn()
    render(<CoverageBar coverage={COVERAGE} counts={COUNTS} open={false} onToggle={onToggle} />)
    // Nothing is machined until Toolpath plans: the counts, and no measure of the surface machined.
    expect(screen.queryByRole('meter')).toBeNull()
    expect(stripe()).not.toHaveAttribute('aria-valuenow')
    expect(screen.queryByLabelText(/Surface machined/)).toBeNull()
    expect(screen.getByText('2 pinned')).toBeInTheDocument()
    expect(screen.getByText('1 region ignored')).toBeInTheDocument()
    expect(screen.getByText('2 left to Toolpath')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Show the Not machined list' }))
    expect(onToggle).toHaveBeenCalled()
  })

  it('meters the surface machined in the results', () => {
    render(<CoverageBar coverage={RESULTS} counts={COUNTS} open={false} onToggle={vi.fn()} />)
    const meter = screen.getByRole('meter', { name: 'Surface machined in the plan as it stands' })
    expect(meter).toHaveAttribute('aria-valuetext', '1 region ignored, 4 machined, 3 not machined')
    expect(meter).toHaveAttribute('aria-valuenow', '90')
  })

  it('keys what the stock body leaves at shape in regions, as covered', () => {
    const atShape = {
      ...RESULTS,
      faces: { ...RESULTS.faces, atShape: [face(5, 10)], notMachined: [] },
    }
    render(
      <CoverageBar
        coverage={atShape}
        counts={{ ...COUNTS, atShape: 1 }}
        open={false}
        onToggle={vi.fn()}
      />,
    )
    const meter = screen.getByRole('meter')
    expect(meter).toHaveAttribute(
      'aria-valuetext',
      '1 region at shape in stock, 1 region ignored, 4 machined',
    )
    expect(meter).toHaveAttribute('aria-valuenow', '100')
  })

  it('leaves a kind with no surface off the bar and the key', () => {
    const allPinned = {
      total: 10,
      faces: {
        ...COVERAGE.faces,
        assigned: [face(1, 10)],
        open: [],
        done: [],
        notMachined: [],
      },
    }
    render(<CoverageBar coverage={allPinned} counts={COUNTS} open={false} onToggle={vi.fn()} />)
    expect(screen.getByText('2 pinned')).toBeInTheDocument()
    expect(screen.queryByText(/ignored|open/)).toBeNull()
    expect(stripe().children).toHaveLength(1)
  })

  it('gives each share on hover', async () => {
    render(<CoverageBar coverage={COVERAGE} counts={COUNTS} open={false} onToggle={vi.fn()} />)
    const segments = stripe().children
    await userEvent.setup().hover(segments[0]!)
    expect(await screen.findByText('Pinned: 50%')).toBeInTheDocument()
  })
})

describe('percentOf', () => {
  it('never lets a sliver read as none, or as all', () => {
    expect(percentOf(0.1, 100)).toBe('<1%')
    expect(percentOf(99.9, 100)).toBe('>99%')
    expect(percentOf(50, 100)).toBe('50%')
    expect(percentOf(0, 100)).toBe('0%')
  })
})

describe('NotMachinedPanel', () => {
  it('counts the features, and nothing more, and closes', () => {
    const onClose = vi.fn()
    render(
      <UnitsProvider>
        <NotMachinedPanel features={2} onClose={onClose}>
          <p>rows</p>
        </NotMachinedPanel>
      </UnitsProvider>,
    )
    expect(screen.getByRole('heading', { name: 'Not machined · 2' })).toBeInTheDocument()
    expect(screen.queryByText(/nothing machines/)).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Close Not machined · 2' }))
    expect(onClose).toHaveBeenCalled()
  })
})
