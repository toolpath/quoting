import { fireEvent, render, screen, within } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { describe, expect, it, vi } from 'vitest'
import type { FaceGroup } from '@toolpath/plan'
import { UnitsProvider } from '../common/units-context'
import { NotMachinedList, type RowGroup } from './not-machined-list'
import '../../test/helpers/ui-matchers'

const row = (tag: string | null, regions: Array<number>, owners = tag ? [tag] : []): FaceGroup => ({
  tag,
  faces: regions.map((region) => ({ region, area: 1, owners })),
  area: regions.length,
})

const LABELS: Record<string, string> = {
  pocket: 'Pocket',
  floor: 'Floor',
  slot: 'Slot',
  h1: 'Blind hole Ø3 mm ↧9 mm',
  h2: 'Blind hole Ø3 mm ↧9 mm',
}
const lookOf = (tag: string) =>
  LABELS[tag] ? { label: LABELS[tag], color: 0, hole: tag.startsWith('h') } : undefined

// The pocket's floor is face 1 alone.
const POCKET: FaceGroup = {
  tag: 'pocket',
  faces: [
    { region: 1, area: 1, owners: ['pocket', 'floor'] },
    { region: 2, area: 1, owners: ['pocket'] },
  ],
  area: 2,
}
const ROWS = [POCKET, row('slot', [3]), row(null, [9]), row('h1', [11]), row('h2', [12])]

const GROUPS: Array<RowGroup> = [
  {
    reason: 'library',
    advice: 'Allow longer tools in the tool library.',
    count: 2,
    // Two holes alike, read as one line.
    lines: [{ items: [3, 4], detail: 'L/D over library', advice: null }],
  },
  {
    reason: 'leftOut',
    // Each fixed its own way: nothing said over them.
    advice: null,
    count: 2,
    lines: [
      {
        items: [0],
        detail: null,
        advice: 'Toolpath could machine it from +Z but left it out: pin it there to plan it.',
      },
      { items: [1], detail: null, advice: 'Folder 2 faces its way, but nothing pins it there.' },
    ],
  },
  {
    reason: 'noFeature',
    advice:
      'No feature covers this face: select it into a custom feature in a frame to machine it.',
    count: 1,
    lines: [{ items: [2], detail: null, advice: null }],
  },
]

const renderList = (props: Partial<ComponentProps<typeof NotMachinedList>> = {}) => {
  const handlers = {
    onOpen: vi.fn(),
    onHover: vi.fn(),
    onZoom: vi.fn(),
    onIsolate: vi.fn(),
  }
  const view = render(
    <UnitsProvider>
      <NotMachinedList
        rows={ROWS}
        groups={GROUPS}
        openIndex={null}
        lookOf={lookOf}
        isolated={null}
        {...handlers}
        {...props}
      />
    </UnitsProvider>,
  )
  return { ...handlers, rerender: view.rerender }
}

const item = (name: RegExp) => screen.getByRole('button', { name }).closest('li')!
const group = (name: string) => screen.getByRole('region', { name })

describe('NotMachinedList', () => {
  it('shows its empty state when every face that needs machining is machined', () => {
    renderList({ rows: [], groups: [] })
    expect(screen.getByRole('heading', { name: 'Nothing left uncut' })).toBeInTheDocument()
  })

  it('heads each reason once, with its count and its fix in words, no buttons', () => {
    renderList()
    expect(screen.getAllByRole('heading', { level: 4 }).map((each) => each.textContent)).toEqual([
      'No tool in your libraries fits2',
      'Left out of the plan2',
      'Not part of any feature1',
    ])
    const tools = within(group('No tool in your libraries fits'))
    const fix = tools.getByRole('group', { name: 'How to fix' })
    expect(fix).toHaveTextContent('Allow longer tools in the tool library.')
    expect(within(fix).queryByRole('button')).toBeNull()
    // Where each fix differs, nothing is said over the group: each line says its own, opened.
    expect(
      within(group('Left out of the plan')).queryByRole('group', { name: 'How to fix' }),
    ).toBeNull()
    expect(screen.queryByText(/could machine it from/)).toBeNull()
  })

  it('lists each line on one line: its name and the limit it met; alike holes as one, a loose face by its number', () => {
    renderList()
    expect(screen.getByRole('button', { name: /^Pocket/ })).toHaveTextContent(/^Pocket$/)
    // Alike holes counted as a group of them is named.
    expect(screen.getByRole('button', { name: /^2× Blind hole Ø3 mm ↧9 mm/ })).toHaveTextContent(
      /^2× Blind hole Ø3 mm ↧9 mmL\/D over library$/,
    )
    expect(screen.getByRole('button', { name: /^Face 9/ })).toBeInTheDocument()
    // Alike features read as one are only zoomed to: Isolate draws one alone.
    expect(within(item(/^2× Blind hole/)).queryByRole('button', { name: /^Isolate/ })).toBeNull()
    // A face no feature includes is only zoomed to.
    expect(within(item(/^Face 9/)).queryByRole('button', { name: /^Isolate/ })).toBeNull()
  })

  it('zooms to and isolates a line', () => {
    const handlers = renderList()
    const pocket = within(item(/^Pocket/))
    fireEvent.click(pocket.getByRole('button', { name: 'Zoom to Pocket' }))
    expect(handlers.onZoom).toHaveBeenCalledWith([1, 2], 'pocket')
    fireEvent.click(pocket.getByRole('button', { name: 'Isolate Pocket' }))
    expect(handlers.onIsolate).toHaveBeenCalledWith('pocket', 0)
    fireEvent.click(
      within(item(/^2× Blind hole/)).getByRole('button', { name: /^Zoom to 2× Blind hole/ }),
    )
    expect(handlers.onZoom).toHaveBeenLastCalledWith([11, 12], 'h1')
  })

  it('presses a line to select its rows, and again to put it down; open, it says its own fix', () => {
    const handlers = renderList({ openIndex: 0 })
    const pocket = screen.getByRole('button', { name: /^Pocket/ })
    expect(pocket).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: /^Slot/ })).toHaveAttribute('aria-pressed', 'false')
    const fix = within(item(/^Pocket/)).getByRole('group', { name: 'How to fix' })
    expect(fix).toHaveTextContent('could machine it from +Z')
    expect(within(fix).queryByRole('button')).toBeNull()
    expect(screen.queryByRole('button', { name: /^Floor/ })).toBeNull()
    fireEvent.click(pocket)
    expect(handlers.onOpen).toHaveBeenLastCalledWith(null)
    fireEvent.click(screen.getByRole('button', { name: /^2× Blind hole/ }))
    expect(handlers.onOpen).toHaveBeenLastCalledWith([3, 4])
  })

  it('folds a group by its heading, and opens it again for its feature selected or the tree’s ask', () => {
    const { rerender, ...handlers } = renderList()
    fireEvent.click(screen.getByRole('button', { name: 'Left out of the plan, 2' }))
    expect(screen.queryByRole('button', { name: /^Pocket/ })).toBeNull()
    const again = (props: Partial<ComponentProps<typeof NotMachinedList>>) =>
      rerender(
        <UnitsProvider>
          <NotMachinedList
            rows={ROWS}
            groups={GROUPS}
            openIndex={null}
            lookOf={lookOf}
            isolated={null}
            {...handlers}
            {...props}
          />
        </UnitsProvider>,
      )
    // A feature of it selected opens it, and it stays open as the selection goes.
    again({ openIndex: 1 })
    expect(screen.getByRole('button', { name: /^Slot/ })).toHaveAttribute('aria-pressed', 'true')
    again({ openIndex: null })
    expect(screen.getByRole('button', { name: /^Pocket/ })).toBeInTheDocument()
    // Folded by hand while it holds the selection, it folds.
    again({ openIndex: 1 })
    const heading = screen.getByRole('button', { name: 'Left out of the plan, 2' })
    fireEvent.click(heading)
    expect(heading).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByRole('button', { name: /^Slot/ })).toBeNull()
    // The tree's ask opens it again.
    again({ openIndex: 1, reveal: { reason: 'leftOut', at: 1 } })
    expect(screen.getByRole('button', { name: /^Pocket/ })).toBeInTheDocument()
  })

  it('moves between lines with the arrow keys, Home and End', () => {
    const handlers = renderList({ openIndex: 0 })
    const list = group('Left out of the plan').parentElement!
    fireEvent.keyDown(list, { key: 'ArrowDown' })
    expect(handlers.onOpen).toHaveBeenLastCalledWith([1])
    fireEvent.keyDown(list, { key: 'End' })
    expect(handlers.onOpen).toHaveBeenLastCalledWith([2])
    fireEvent.keyDown(list, { key: 'Home' })
    expect(handlers.onOpen).toHaveBeenLastCalledWith([3, 4])
  })
})
