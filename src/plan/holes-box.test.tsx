import { fireEvent, render, screen, within } from '@testing-library/react'
import { catalogThread, statedThreadOf } from '@toolpath/plan'
import { describe, expect, it, vi } from 'vitest'
import { HolesBox, type HolesBoxActions, type HolesRowView } from './holes-box'
import '../../test/helpers/ui-matchers'

const row: HolesRowView = {
  key: 'h1',
  name: '2× Through hole Ø6.35 mm ↧10 mm',
  count: 2,
  diameter: '6.35',
  depth: '10',
  sortKeys: { count: 2, diameter: 6.35, depth: 10, folder: 'Folder 1', thread: '' },
  folder: { id: 'f1', name: 'Folder 1', number: '1', color: 'rgb(37, 99, 235)' },
  folders: [
    { id: 'f1', name: 'Folder 1', color: 'rgb(37, 99, 235)' },
    { id: 'f2', name: 'Folder 2 › Underside', color: 'rgb(220, 38, 38)' },
    { id: null, name: 'Toolpath decides', color: null },
  ],
  thread: { holeDiameter: 6.35, stated: undefined, modeled: null, locked: null, stale: false },
  split: null,
}

const actions: HolesBoxActions = {
  onHover: vi.fn(),
  onToggle: vi.fn(),
  onIsolate: vi.fn(),
  onFolder: vi.fn(),
  onThread: vi.fn(),
  onClose: vi.fn(),
}

const view = {
  heading: '2 holes in 1 group',
  rows: [row],
  unit: 'mm' as const,
  note: null,
  hover: null,
  open: new Set<string>(),
  isolated: null,
}

describe('HolesBox', () => {
  it('lists the folders a group can go in by their whole names, each with its colour’s dot', async () => {
    render(<HolesBox view={view} actions={actions} />)
    fireEvent.click(screen.getByLabelText(/^Setup or frame of /))
    const options = await screen.findAllByRole('option')
    expect(options.map((each) => each.textContent)).toEqual([
      'Folder 1',
      'Folder 2 › Underside',
      'Toolpath decides',
    ])
    const dot = (option: HTMLElement) => option.querySelector<HTMLElement>('[aria-hidden]')
    expect(dot(options[1]!)?.style.backgroundColor).toBe('rgb(220, 38, 38)')
    // Toolpath's dot is empty.
    expect(dot(options[2]!)?.style.backgroundColor).toBe('')
    fireEvent.click(options[1]!)
    expect(actions.onFolder).toHaveBeenCalledWith('h1', 'f2')
    expect(
      within(screen.getByRole('region', { name: 'Holes' })).getByText('2×'),
    ).toBeInTheDocument()
  })

  it('states a thread picked in a row on that row’s group, by its key', async () => {
    render(<HolesBox view={view} actions={actions} />)
    fireEvent.click(screen.getByLabelText(`Thread of ${row.name}`))
    fireEvent.click((await screen.findAllByRole('option', { name: /^1\/4-20 UNC/ }))[0]!)
    expect(actions.onThread).toHaveBeenCalledWith(
      'h1',
      expect.objectContaining({ name: 'ANSI 1/4-20 (UNC 2B)', percentage: 75 }),
    )
  })

  it('tells the page a row is under the pointer, and lights it when told', () => {
    const { rerender } = render(<HolesBox view={view} actions={actions} />)
    const tr = screen.getByLabelText(row.name).closest('tr')!
    fireEvent.mouseEnter(tr)
    expect(actions.onHover).toHaveBeenCalledWith('h1')
    expect(tr).not.toHaveClass('bg-warning/10')
    rerender(<HolesBox view={{ ...view, hover: 'h1' }} actions={actions} />)
    expect(screen.getByLabelText(row.name).closest('tr')).toHaveClass('bg-warning/10')
  })

  it('warns on a row whose thread the hole is drawn too wide or too small for, as the Engine refuses', () => {
    const stated = (name: string): HolesRowView => ({
      ...row,
      thread: { ...row.thread, stated: statedThreadOf(catalogThread(name)!) },
    })
    const { rerender } = render(
      <HolesBox view={{ ...view, rows: [stated('ANSI 9/16-20 (UNS 2B)')] }} actions={actions} />,
    )
    expect(screen.getByLabelText('Hole is too small for 9/16-20 UNS')).toBeInTheDocument()
    rerender(
      <HolesBox view={{ ...view, rows: [stated('ISO M6x1 6H Coarse')] }} actions={actions} />,
    )
    expect(screen.getByLabelText('Hole is wider than M6×1')).toBeInTheDocument()
    rerender(
      <HolesBox view={{ ...view, rows: [stated('ANSI 1/4-20 (UNC 2B)')] }} actions={actions} />,
    )
    expect(screen.queryByLabelText(/^Hole is/)).not.toBeInTheDocument()
  })

  it('gives no fit warning for a thread only the model draws, which the Engine does not refuse', () => {
    // 9/16-20 drawn in a 6.35 mm hole, as the model states it: nothing is stated, nothing is sent.
    const modeled: HolesRowView = {
      ...row,
      thread: {
        ...row.thread,
        modeled: { basicDiameter: 14.2875, threadPitch: 1.27, leftHand: false },
      },
    }
    render(<HolesBox view={{ ...view, rows: [modeled] }} actions={actions} />)
    expect(screen.queryByLabelText(/^Hole is/)).not.toBeInTheDocument()
  })

  it('greys out the threads the hole can’t take, saying why, and picks none of them', async () => {
    // A 6.35 mm hole: 1/4-20 fits; M6×1's major is narrower, 9/16-20's sharp crest wider.
    vi.mocked(actions.onThread).mockClear()
    render(<HolesBox view={view} actions={actions} />)
    fireEvent.click(screen.getByLabelText(`Thread of ${row.name}`))
    const option = async (name: RegExp) => (await screen.findAllByRole('option', { name })).at(-1)!
    expect(await option(/^9\/16-20 UNS/)).toHaveAttribute('aria-disabled', 'true')
    expect(await option(/^9\/16-20 UNS/)).toHaveTextContent('hole too small')
    expect(await option(/^M6×1(?![.\d])/)).toHaveAttribute('aria-disabled', 'true')
    expect(await option(/^M6×1(?![.\d])/)).toHaveTextContent('hole too wide')
    expect(await option(/^1\/4-20 UNC/)).not.toHaveAttribute('aria-disabled', 'true')
    fireEvent.click(await option(/^9\/16-20 UNS/))
    expect(actions.onThread).not.toHaveBeenCalled()
  })

  it('lists every thread the hole takes before the greyed ones', async () => {
    render(<HolesBox view={view} actions={actions} />)
    fireEvent.click(screen.getByLabelText(`Thread of ${row.name}`))
    const disabled = (await screen.findAllByRole('option')).map(
      (option) => option.getAttribute('aria-disabled') === 'true',
    )
    const firstGreyed = disabled.indexOf(true)
    expect(firstGreyed).toBeGreaterThan(0)
    expect(disabled.slice(firstGreyed)).not.toContain(false)
  })
})
