// @vitest-environment jsdom
import { StrictMode, act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { fireEvent, render as renderUi, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import '../../test/helpers/ui-matchers'
import { UnitsProvider } from '../common/units-context'
import { dragTo, waitOutClickBlock } from '../plan/drag-test-support'
import { resolveEstimate } from './domain'
import { EstimateTable } from './estimate-table'
import { EMPTY_ESTIMATE_STATE, type BaselineLine } from './types'

const line = (
  sourceKey: string,
  type: BaselineLine['type'],
  parentSourceKey: string | null,
): BaselineLine => ({
  sourceKey,
  type,
  parentSourceKey,
  name: sourceKey,
  enabled: true,
  durationSeconds: 1,
  quantity: 1,
  ratePerHour: null,
  unitPrice: null,
  valueMode: 'duration',
  totalScope: 'perPart',
  sortOrder: 0,
})
const estimate = resolveEstimate(
  [
    line('machining', 'group', null),
    line('hold', 'setup', 'machining'),
    line('setup', 'setup', 'hold'),
    line('action', 'action', 'setup'),
    line('other-setup', 'setup', 'machining'),
    line('other-action', 'action', 'other-setup'),
  ],
  EMPTY_ESTIMATE_STATE,
)
let root: Root
let container: HTMLDivElement
const scroll = vi.fn()
const originalScroll = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollIntoView')
const render = async (reveal: { sourceKey: string } | null = null) =>
  act(async () =>
    root.render(
      <StrictMode>
        <UnitsProvider>
          <EstimateTable
            estimate={estimate}
            readOnly
            selected={new Set(reveal ? [reveal.sourceKey] : [])}
            onSelect={vi.fn()}
            reveal={reveal}
            onPatchLine={vi.fn()}
            onPatchLines={vi.fn()}
            onAddLine={vi.fn()}
            onRemoveUserLine={vi.fn()}
            onDuplicateLine={vi.fn()}
            onConvertLine={vi.fn()}
            onMoveLine={vi.fn()}
          />
        </UnitsProvider>
      </StrictMode>,
    ),
  )
const row = (key: string) => container.querySelector(`[data-source-key="${key}"]`)
const click = async (label: string) =>
  act(async () => (container.querySelector(`[aria-label="${label}"]`) as HTMLButtonElement).click())
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('CSS', { escape: (key: string) => key })
  Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, value: scroll })
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})
afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  scroll.mockClear()
  if (originalScroll) {
    Object.defineProperty(Element.prototype, 'scrollIntoView', originalScroll)
  } else {
    Reflect.deleteProperty(Element.prototype, 'scrollIntoView')
  }
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})
describe('playback row reveal with initially collapsed machining folders', () => {
  it('opens all ancestors for autoplay, leaves other folders closed, and reuses the reveal', async () => {
    await render()
    expect(row('hold')).not.toBeNull()
    expect(row('setup')).toBeNull()
    expect(row('action')).toBeNull()
    const reveal = { sourceKey: 'action' }
    await render(reveal)
    expect(row('setup')).not.toBeNull()
    expect(row('action')).not.toBeNull()
    expect(row('other-action')).toBeNull()
    expect(scroll).toHaveBeenCalledExactlyOnceWith({ block: 'nearest' })
    await render(reveal)
    expect(scroll).toHaveBeenCalledOnce()
    await click('Collapse setup')
    expect(row('action')).toBeNull()
    await render({ sourceKey: 'action' })
    expect(row('action')).not.toBeNull()
    expect(scroll).toHaveBeenCalledTimes(2)
  })
  it('also reveals a child of a manually closed top-level group', async () => {
    await render()
    await click('Collapse machining')
    expect(row('hold')).toBeNull()
    await render({ sourceKey: 'action' })
    expect(row('hold')).not.toBeNull()
    expect(row('setup')).not.toBeNull()
    expect(row('action')).not.toBeNull()
    expect(row('other-action')).toBeNull()
  })
})

/*
  An editable estimate: a setup of two passes at different rates and a second setup of one (closed,
  as a setup starts), the stock, and a group of charges with a line added by hand last. Last of all,
  a line added by hand under a row a re-plan removed, so at the top level.
*/
const EDITABLE = resolveEstimate(
  [
    line('machining', 'group', null),
    line('setup', 'setup', 'machining'),
    { ...line('rough', 'action', 'setup'), durationSeconds: 3600, ratePerHour: 150 },
    { ...line('finish', 'action', 'setup'), durationSeconds: 1800, ratePerHour: 90 },
    line('setup2', 'setup', 'machining'),
    { ...line('drill', 'action', 'setup2'), durationSeconds: 600, ratePerHour: 150 },
    { ...line('materials', 'material', null), valueMode: 'price' as const },
    { ...line('stock', 'material', 'materials'), valueMode: 'weight' as const, unitPrice: 10 },
    { ...line('other', 'group', null), valueMode: 'price' as const },
    { ...line('fee', 'generic', 'other'), valueMode: 'price' as const, unitPrice: 20 },
    { ...line('fee2', 'generic', 'other'), valueMode: 'price' as const, unitPrice: 30 },
  ].map((baseline, sortOrder) => ({ ...baseline, sortOrder })),
  {
    ...EMPTY_ESTIMATE_STATE,
    userLines: [
      {
        id: 'u',
        sortOrder: 9000,
        patch: { name: 'Deburr', quantity: 1, unitPrice: 5, parentSourceKey: 'other' },
      },
      {
        id: 'loose',
        sortOrder: 9001,
        patch: { name: 'Loose', quantity: 1, unitPrice: 5, parentSourceKey: 'gone' },
      },
    ],
  },
)
const renderEditable = (readOnly = false) => {
  const handlers = {
    onSelect: vi.fn(),
    onAddLine: vi.fn(),
    onRemoveUserLine: vi.fn(),
    onDuplicateLine: vi.fn(),
    onConvertLine: vi.fn(),
    onMoveLine: vi.fn(),
  }
  renderUi(
    <UnitsProvider>
      <EstimateTable
        estimate={EDITABLE}
        readOnly={readOnly}
        selected={new Set()}
        onPatchLine={vi.fn()}
        onPatchLines={vi.fn()}
        {...handlers}
      />
    </UnitsProvider>,
  )
  return handlers
}
const rowOf = (key: string) => document.querySelector<HTMLElement>(`[data-source-key="${key}"]`)
const openMenu = async (name: string) => {
  await userEvent.click(screen.getByRole('button', { name: `Actions for ${name}` }))
  return screen.findByRole('menu')
}
const itemsOf = (menu: HTMLElement) =>
  within(menu)
    .getAllByRole('menuitem')
    .map((item) => item.textContent)
const choose = async (name: string, item: string) =>
  userEvent.click(within(await openMenu(name)).getByRole('menuitem', { name: item }))

describe('a row’s actions menu', () => {
  it('opens from the keyboard and does the action chosen', async () => {
    const handlers = renderEditable()
    screen.getByRole('button', { name: 'Actions for fee' }).focus()
    await userEvent.keyboard('{Enter}')
    await screen.findByRole('menu')
    await userEvent.keyboard('{ArrowDown}{Enter}')
    expect(handlers.onAddLine).toHaveBeenCalledExactlyOnceWith('fee')
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('offers what each kind of row can do', async () => {
    renderEditable()
    await userEvent.click(screen.getByRole('button', { name: 'Expand setup' }))
    const offered = async (name: string) => {
      const items = itemsOf(await openMenu(name))
      await userEvent.keyboard('{Escape}')
      return items
    }
    expect(await offered('rough')).toEqual([
      'Duplicate',
      'Add child',
      'Convert to $/qty',
      'Move up',
      'Move down',
    ])
    expect(await offered('fee')).toEqual([
      'Duplicate',
      'Add child',
      'Convert to $/hr',
      'Move up',
      'Move down',
    ])
    // Stock is weighed, and a setup is priced by what is under it.
    for (const name of ['stock', 'setup']) {
      expect(await offered(name)).toEqual(['Duplicate', 'Add child', 'Move up', 'Move down'])
    }
    // Only a line added by hand is deleted; the analysis's are switched off.
    for (const name of ['Deburr', 'Loose']) {
      expect(await offered(name)).toEqual([
        'Duplicate',
        'Add child',
        'Convert to $/hr',
        'Move up',
        'Move down',
        'Delete',
      ])
    }
  })

  it('is not on a top-level group, nor is a handle to drag it by', () => {
    renderEditable()
    for (const name of ['machining', 'materials', 'other']) {
      expect(screen.queryByRole('button', { name: `Actions for ${name}` })).toBeNull()
      expect(screen.queryByRole('button', { name: `Drag ${name}` })).toBeNull()
    }
    expect(screen.getByRole('button', { name: 'Drag setup' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Drag Loose' })).toBeInTheDocument()
  })

  it('hands each action the row, and none of them selects it', async () => {
    const handlers = renderEditable()
    await choose('fee', 'Duplicate')
    expect(handlers.onDuplicateLine).toHaveBeenCalledExactlyOnceWith('fee')
    await choose('fee', 'Convert to $/hr')
    expect(handlers.onConvertLine).toHaveBeenCalledExactlyOnceWith('fee')
    await choose('Deburr', 'Delete')
    expect(handlers.onRemoveUserLine).toHaveBeenCalledExactlyOnceWith('u')
    expect(handlers.onSelect).not.toHaveBeenCalled()
  })

  it('opens a closed row it adds a line under', async () => {
    const handlers = renderEditable()
    expect(rowOf('rough')).toBeNull()
    await choose('setup', 'Add child')
    expect(handlers.onAddLine).toHaveBeenCalledExactlyOnceWith('setup')
    expect(rowOf('rough')).not.toBeNull()
  })

  it('moves a row past the sibling before or after it, and no further than the ends', async () => {
    const handlers = renderEditable()
    await choose('fee', 'Move down')
    expect(handlers.onMoveLine).toHaveBeenLastCalledWith('fee', 'other', 'user:u')
    await choose('fee2', 'Move down')
    expect(handlers.onMoveLine).toHaveBeenLastCalledWith('fee2', 'other', null)
    await choose('fee2', 'Move up')
    expect(handlers.onMoveLine).toHaveBeenLastCalledWith('fee2', 'other', 'fee')
    await choose('Deburr', 'Move up')
    expect(handlers.onMoveLine).toHaveBeenLastCalledWith('user:u', 'other', 'fee2')

    const disabled = async (name: string, item: string) => {
      const menu = await openMenu(name)
      const entry = within(menu).getByRole('menuitem', { name: item })
      expect(entry, `${item} on ${name}`).toHaveAttribute('aria-disabled', 'true')
      await userEvent.click(entry)
      await userEvent.keyboard('{Escape}')
    }
    await disabled('fee', 'Move up')
    await disabled('Deburr', 'Move down')
    // A line added by hand never moves among the groups: it goes under a row by dragging.
    await disabled('Loose', 'Move up')
    expect(handlers.onMoveLine).toHaveBeenCalledTimes(4)
  })

  it('is not there, nor is a handle to drag by, on a locked revision', () => {
    renderEditable(true)
    expect(screen.queryByRole('button', { name: /^Actions for/ })).toBeNull()
    expect(screen.queryByRole('button', { name: /^Drag/ })).toBeNull()
  })
})

describe('the rate column', () => {
  it('shows a pass’s rate per hour, and a setup of passes at different rates as mixed', async () => {
    renderEditable(true)
    await userEvent.click(screen.getByRole('button', { name: 'Expand setup' }))
    expect(rowOf('rough')).toHaveTextContent('$150.00/hr')
    expect(rowOf('finish')).toHaveTextContent('$90.00/hr')
    expect(rowOf('setup')).toHaveTextContent('mixed rate')
    expect(rowOf('setup')).toHaveTextContent('—')
    expect(rowOf('setup')).not.toHaveTextContent('/hr')
  })
})

describe('dragging a row by its handle', () => {
  /* jsdom lays nothing out: each row shown is given a 30px band down the window, in order. */
  const layOut = () => {
    const shown = [...document.querySelectorAll('[data-source-key]')].map((row) =>
      row.getAttribute('data-source-key'),
    )
    return vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: Element,
    ) {
      const at = shown.indexOf(this.getAttribute('data-source-key'))
      const top = at === -1 ? -1000 : at * 30
      const [width, height] = at === -1 ? [0, 0] : [800, 30]
      return {
        x: 0,
        y: top,
        top,
        left: 0,
        right: width,
        bottom: top + height,
        width,
        height,
        toJSON: () => ({}),
      }
    })
  }
  /** Carries a row by its handle to the middle of another, `x` pixels right of where it began. */
  const drag = async (name: string, onto: string, x = 0) => {
    const spy = layOut()
    const handle = screen.getByRole('button', { name: `Drag ${name}` })
    const from = handle.closest('[data-source-key]')!.getBoundingClientRect().top + 15
    await dragTo(handle, from, { x, y: rowOf(onto)!.getBoundingClientRect().top + 15 })
    spy.mockRestore()
  }

  it('puts a row after the one it is let go on, among that one’s siblings', async () => {
    const handlers = renderEditable()
    await drag('Deburr', 'fee')
    expect(handlers.onMoveLine).toHaveBeenCalledExactlyOnceWith('user:u', 'other', 'fee2')
  })

  it('puts it inside the row, first, when dragged right, and opens that row', async () => {
    const handlers = renderEditable()
    await drag('Deburr', 'setup', 20)
    expect(handlers.onMoveLine).toHaveBeenCalledExactlyOnceWith('user:u', 'setup', 'rough')
    expect(rowOf('rough')).not.toBeNull()
  })

  it('does nothing let go on a row of its own, or where it already is', async () => {
    const handlers = renderEditable()
    await userEvent.click(screen.getByRole('button', { name: 'Expand setup' }))
    await drag('setup', 'rough')
    await drag('setup', 'rough', 20)
    await drag('fee2', 'fee')
    expect(handlers.onMoveLine).not.toHaveBeenCalled()
  })

  it('moves an operation only within its setup, and a line added by hand into another', async () => {
    const handlers = renderEditable()
    await userEvent.click(screen.getByRole('button', { name: 'Expand setup' }))
    await userEvent.click(screen.getByRole('button', { name: 'Expand setup2' }))
    await drag('rough', 'drill')
    await drag('rough', 'setup2', 20)
    await drag('fee', 'setup', 20)
    expect(handlers.onMoveLine).not.toHaveBeenCalled()

    await drag('rough', 'finish')
    expect(handlers.onMoveLine).toHaveBeenLastCalledWith('rough', 'setup', null)
    await drag('Deburr', 'drill')
    expect(handlers.onMoveLine).toHaveBeenLastCalledWith('user:u', 'setup2', null)
    await drag('Loose', 'other', 20)
    expect(handlers.onMoveLine).toHaveBeenLastCalledWith('user:loose', 'other', 'fee')
  })

  /*
    Carries a row one move at a time, rather than `dragTo`'s one jump: dnd-kit finds the row under
    the pointer after each move, so only a move into a new row shows whether the table follows.
  */
  const pickUp = async (name: string) => {
    const spy = layOut()
    const handle = screen.getByRole('button', { name: `Drag ${name}` })
    const from = handle.closest('[data-source-key]')!.getBoundingClientRect().top + 15
    await act(async () => {
      fireEvent.mouseDown(handle, { button: 0, clientX: 10, clientY: from })
    })
    await act(async () => {
      fireEvent.mouseMove(document, { clientX: 10, clientY: from + 8 })
    })
    return {
      onto: async (key: string, x = 0) => {
        const y = rowOf(key)!.getBoundingClientRect().top + 15
        await act(async () => {
          fireEvent.mouseMove(document, { clientX: 10 + x, clientY: y })
        })
      },
      release: async () => {
        await act(async () => {
          fireEvent.mouseUp(document)
        })
        await waitOutClickBlock()
        spy.mockRestore()
      },
    }
  }
  /** The rows a landing line is under, and the rows lit to take the carried row inside. */
  const shown = () => {
    const rows = [...document.querySelectorAll('[data-source-key]')]
    const keys = (which: (row: Element) => boolean) =>
      rows.filter(which).map((row) => row.getAttribute('data-source-key'))
    return {
      lines: keys((row) => row.querySelector(':scope > span.bg-info') !== null),
      lit: keys((row) => row.classList.contains('hover:bg-info/10')),
    }
  }

  it('shows where the row would land under the pointer, row by row, and nothing where it cannot', async () => {
    const handlers = renderEditable()
    await userEvent.click(screen.getByRole('button', { name: 'Expand setup' }))
    await userEvent.click(screen.getByRole('button', { name: 'Expand setup2' }))
    const rough = await pickUp('rough')
    // A second move within the row, as a hand makes, so the refused row is entered from a line.
    await rough.onto('finish', 20)
    await rough.onto('finish', 21)
    expect(shown()).toEqual({ lines: ['finish'], lit: [] })
    // An operation goes into no other setup.
    await rough.onto('setup2', 20)
    expect(shown()).toEqual({ lines: [], lit: [] })
    await rough.release()
    expect(handlers.onMoveLine).not.toHaveBeenCalled()

    const fee = await pickUp('fee')
    await fee.onto('fee2')
    await fee.onto('user:u')
    expect(shown()).toEqual({ lines: ['user:u'], lit: [] })
    await fee.release()
    expect(handlers.onMoveLine).toHaveBeenCalledExactlyOnceWith('fee', 'other', null)
  })
})

describe('a machining time typed over the plan’s', () => {
  const typedOver = resolveEstimate(
    [
      line('group:machining', 'group', null),
      line('setup', 'setup', 'group:machining'),
      line('action', 'action', 'setup'),
    ],
    { ...EMPTY_ESTIMATE_STATE, patches: { 'group:machining': { durationSeconds: 7200 } } },
  )
  const show = (plannedTimes: boolean) =>
    renderUi(
      <UnitsProvider>
        <EstimateTable
          estimate={typedOver}
          readOnly
          selected={new Set()}
          onSelect={vi.fn()}
          onPatchLine={vi.fn()}
          onPatchLines={vi.fn()}
          onAddLine={vi.fn()}
          onRemoveUserLine={vi.fn()}
          onDuplicateLine={vi.fn()}
          onConvertLine={vi.fn()}
          onMoveLine={vi.fn()}
          plannedTimes={plannedTimes}
        />
      </UnitsProvider>,
    )
  const typed = () =>
    document
      .querySelector('[data-source-key="group:machining"]')!
      .querySelector<HTMLElement>('.text-blue-500')!

  it('says on its cell that it replaces the plan’s times', async () => {
    show(true)
    await userEvent.setup().hover(typed())
    expect(await screen.findByText('Entered by hand: replaces the plan’s times')).toBeTruthy()
  })

  it('says nothing of a plan where the estimate has none', async () => {
    show(false)
    await userEvent.setup().hover(typed())
    expect(screen.queryByText(/Entered by hand/)).toBeNull()
  })
})

describe('an operation’s tool cell', () => {
  const full = '@st-01 · A tool with a name too long for its cell'
  const tooled = resolveEstimate(
    [
      line('group:machining', 'group', null),
      line('setup', 'setup', 'group:machining'),
      {
        ...line('action', 'action', 'setup'),
        metadata: { toolNumber: '@st-01', toolName: 'A tool with a name too long for its cell' },
      },
    ],
    EMPTY_ESTIMATE_STATE,
  )

  it('names the full label in a tooltip, not a native title', async () => {
    renderUi(
      <UnitsProvider>
        <EstimateTable
          estimate={tooled}
          readOnly
          selected={new Set()}
          onSelect={vi.fn()}
          onPatchLine={vi.fn()}
          onPatchLines={vi.fn()}
          onAddLine={vi.fn()}
          onRemoveUserLine={vi.fn()}
          onDuplicateLine={vi.fn()}
          onConvertLine={vi.fn()}
          onMoveLine={vi.fn()}
        />
      </UnitsProvider>,
    )
    await userEvent.setup().click(screen.getByRole('button', { name: 'Expand setup' }))
    const cell = screen.getByText(full)
    expect(document.querySelector('[title]')).toBeNull()
    await userEvent.setup().hover(cell)
    await waitFor(() => expect(screen.getAllByText(full)).toHaveLength(2))
  })
})

describe('an estimate with no lines', () => {
  it('says there is nothing to estimate, and asks nothing it offers no way to do', () => {
    renderUi(
      <UnitsProvider>
        <EstimateTable
          estimate={resolveEstimate([], EMPTY_ESTIMATE_STATE)}
          readOnly
          selected={new Set()}
          onSelect={vi.fn()}
          onPatchLine={vi.fn()}
          onPatchLines={vi.fn()}
          onAddLine={vi.fn()}
          onRemoveUserLine={vi.fn()}
          onDuplicateLine={vi.fn()}
          onConvertLine={vi.fn()}
          onMoveLine={vi.fn()}
        />
      </UnitsProvider>,
    )
    expect(screen.getByRole('heading', { name: 'Nothing to estimate yet' })).toBeTruthy()
    expect(screen.queryByText(/run the analysis/)).toBeNull()
  })
})
