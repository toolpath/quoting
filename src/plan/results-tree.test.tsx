import { fireEvent, render, screen, within } from '@testing-library/react'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { MessageSlot } from '../common/message-slot'
import { REGION_PLAN_REFUSALS } from '@toolpath/quoting/inputs'
import { planRefusalClauses, refusalClauseText } from './plan-words'
import { refusalItem, resultsBanner, ResultsTree } from './results-tree'
import type { ResultsFeatureRow, ResultsTreeView } from '@toolpath/plan'
import { threeAxisSetup } from './draft-test-support'
import '../../test/helpers/ui-matchers'

const up = { x: 0, y: 0, z: 1 }
const side = { x: 1, y: 0, z: 0 }

const row = (tag: string, overrides: Partial<ResultsFeatureRow> = {}): ResultsFeatureRow => ({
  tag,
  label: `Pocket ${tag}`,
  type: 'pocket',
  tool: 'End mill',
  mark: false,
  ...overrides,
})

const setup = (idx: number, overrides: Partial<ResultsTreeView> = {}): ResultsTreeView => ({
  id: `setup-${idx}`,
  idx,
  name: `Setup ${idx + 1}`,
  process: '3axis',
  orientations: [
    { id: `setup-${idx}-0`, direction: idx === 0 ? up : side, directionIndex: idx, features: [] },
  ],
  depth: 0,
  setupId: `setup-${idx}`,
  parentId: null,
  isFrame: true,
  frames: [],
  rows: [row('a')],
  ...overrides,
})

const RESULTS = {
  tree: [
    setup(0, {
      name: 'Top',
      rows: [
        row('a'),
        row('b', { mark: 'notFinished' }),
        row('c', { mark: 'notMachined', tool: null }),
      ],
    }),
    setup(1, { rows: [row('d')] }),
    setup(2, { id: 'f2', name: 'Under', idx: null, rows: [] }),
  ],
}

type TreeProps = Parameters<typeof ResultsTree>[0]

/** The tree, its planned setups' workholding and machine none unless given. */
const renderTree = ({
  results = RESULTS,
  ...overrides
}: Partial<Omit<TreeProps, 'results'>> & {
  results?: Pick<TreeProps['results'], 'tree'> & Partial<TreeProps['results']>
} = {}) => {
  const onOpenSetup = vi.fn()
  render(
    <ResultsTree
      partName="Bracket"
      results={{ setups: [], ...results }}
      openSetup={null}
      onOpenSetup={onOpenSetup}
      colorOf={(view) => (view.orientations[0] ? view.orientations[0].directionIndex + 1 : null)}
      {...overrides}
    />,
  )
  return { onOpenSetup }
}

const setupRow = (name: string) => screen.getByRole('button', { name }).closest('li')!

describe('ResultsTree', () => {
  describe('identical holes', () => {
    const shape = {
      kind: 'blind' as const,
      diameter: 5,
      depth: 8,
      thread: null,
      direction: up,
    }
    const hole = (tag: string, overrides: Partial<ResultsFeatureRow> = {}) =>
      row(tag, {
        label: 'Blind hole Ø5 mm ↧8 mm',
        type: 'blind_hole',
        tool: 'Drill',
        bore: { diameter: 5, label: 'Blind hole Ø5 mm ↧8 mm', hole: shape },
        ...overrides,
      })
    const holes = (selectedTag: string | null = null) =>
      renderTree({
        openSetup: 0,
        selectedTag,
        results: {
          tree: [
            setup(0, {
              name: 'Top',
              rows: [hole('h1'), row('a'), hole('h2'), hole('h3', { tool: 'End mill' })],
            }),
          ],
        },
      })

    it('lists identical holes cut alike as one row named for the group, where the first is', () => {
      holes()
      expect(
        within(setupRow('Top'))
          .getAllByRole('listitem')
          .map((each) => each.textContent),
      ).toEqual([
        '2× Blind hole Ø5 mm ↧8 mmDrill',
        'Pocket aEnd mill',
        'Blind hole Ø5 mm ↧8 mmEnd mill',
      ])
    })

    it('presses a group’s row while any hole of it is selected', () => {
      holes('h2')
      expect(screen.getByRole('button', { name: '2× Blind hole Ø5 mm ↧8 mm' })).toHaveAttribute(
        'aria-pressed',
        'true',
      )
      expect(screen.getByRole('button', { name: 'Blind hole Ø5 mm ↧8 mm' })).toHaveAttribute(
        'aria-pressed',
        'false',
      )
    })
  })

  it('lists each setup with its name and rows, and the frames left out — no time or way', () => {
    renderTree({ openSetup: 0 })
    expect(screen.queryByText('+Z')).toBeNull()
    // Times are the Estimate's: no setup says one, pending or not.
    expect(within(setupRow('Top')).queryByText(/\d+[smh]\b|—|pending/)).toBeNull()
    const top = within(setupRow('Top'))
    expect(top.getAllByRole('listitem').map((each) => each.textContent)).toEqual([
      'Pocket aEnd mill',
      'Pocket bEnd mill',
      'Pocket c',
    ])
    expect(top.getByLabelText('Not finished')).toBeInTheDocument()
    expect(top.getByLabelText('Not machined')).toBeInTheDocument()
    // The setup's mark counts the two apart.
    expect(top.getByLabelText('1 not machined, 1 not finished')).toBeInTheDocument()
    expect(screen.getByText('Under')).toBeInTheDocument()
    expect(screen.getByText('left out')).toBeInTheDocument()
  })

  it('opens a setup by its name, or the part by its row; the open one is pressed and unfolded', () => {
    const { onOpenSetup } = renderTree({ openSetup: 1 })
    expect(screen.getByRole('button', { name: 'Setup 2' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'Bracket' })).toHaveAttribute('aria-pressed', 'false')
    // Folded until opened: Top's rows are not listed.
    expect(screen.queryByText('Pocket a')).toBeNull()
    expect(screen.getByText('Pocket d')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Top' }))
    expect(onOpenSetup).toHaveBeenCalledWith(0)
    fireEvent.click(screen.getByRole('button', { name: 'Bracket' }))
    expect(onOpenSetup).toHaveBeenCalledWith(null)
  })

  it('offers no pin on a row: Review Plan reads', () => {
    renderTree({ openSetup: 0 })
    expect(screen.queryByRole('button', { name: /^Pin/ })).toBeNull()
  })

  it('selects a feature from its row, which reads pressed while it is selected', () => {
    const onFeature = vi.fn()
    renderTree({ openSetup: 0, onFeature, selectedTag: 'A' })
    const top = within(setupRow('Top'))
    expect(top.getByRole('button', { name: 'Pocket a' })).toHaveAttribute('aria-pressed', 'true')
    expect(top.getByRole('button', { name: 'Pocket b' })).toHaveAttribute('aria-pressed', 'false')
    fireEvent.click(top.getByRole('button', { name: 'Pocket b' }))
    expect(onFeature).toHaveBeenCalledWith(0, 'b')
  })

  it('keeps the keys on a row its click presses, but not on a click of its caret', () => {
    renderTree({ openSetup: 0, onFeature: vi.fn() })
    const pocket = screen.getByRole('button', { name: 'Pocket b' })
    // A browser that focuses no button it clicks (Safari) still leaves the row with the keys.
    fireEvent.click(pocket)
    expect(document.activeElement).toBe(pocket)
    const caret = screen.getByRole('button', { name: 'Expand Setup 2' })
    caret.focus()
    fireEvent.click(caret)
    expect(document.activeElement).toBe(caret)
  })

  it('walks the rows with ↑ and ↓, opening each setup arrived at', () => {
    const { onOpenSetup } = renderTree()
    const part = screen.getByRole('button', { name: 'Bracket' })
    part.focus()
    fireEvent.keyDown(part, { key: 'ArrowDown' })
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Top' }))
    expect(onOpenSetup).toHaveBeenLastCalledWith(0)
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' })
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Setup 2' }))
    expect(onOpenSetup).toHaveBeenLastCalledWith(1)
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' })
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Setup 2' }))
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowUp' })
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Top' }))
    expect(onOpenSetup).toHaveBeenLastCalledWith(0)
    fireEvent.keyDown(document.activeElement!, { key: 'Home' })
    expect(document.activeElement).toBe(part)
    expect(onOpenSetup).toHaveBeenLastCalledWith(null)
  })

  it('selects each feature row ↑ and ↓ arrive at, Home and End the ends', () => {
    const onFeature = vi.fn()
    const { onOpenSetup } = renderTree({ openSetup: 0, onFeature })
    const top = within(setupRow('Top'))
    top.getByRole('button', { name: 'Pocket a' }).focus()
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' })
    expect(document.activeElement).toBe(top.getByRole('button', { name: 'Pocket b' }))
    expect(onFeature).toHaveBeenLastCalledWith(0, 'b')
    fireEvent.keyDown(document.activeElement!, { key: 'End' })
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Setup 2' }))
    expect(onOpenSetup).toHaveBeenLastCalledWith(1)
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowUp' })
    expect(document.activeElement).toBe(top.getByRole('button', { name: 'Pocket c' }))
    expect(onFeature).toHaveBeenLastCalledWith(0, 'c')
    fireEvent.keyDown(document.activeElement!, { key: 'Home' })
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Bracket' }))
    expect(onOpenSetup).toHaveBeenLastCalledWith(null)
  })

  it('walks on through a setup row into its features, the row with the keys kept as it redraws', () => {
    const onFeature = vi.fn()
    /** The page's part: a setup opened, and a feature selected in its setup. */
    const Walk = () => {
      const [open, setOpen] = useState<number | null>(0)
      const [tag, setTag] = useState<string | null>(null)
      return (
        <ResultsTree
          partName="Bracket"
          results={{ setups: [], ...RESULTS }}
          openSetup={open}
          onOpenSetup={setOpen}
          colorOf={() => null}
          selectedTag={tag}
          onFeature={(idx, picked) => {
            onFeature(idx, picked)
            setOpen(idx)
            setTag(picked)
          }}
        />
      )
    }
    render(<Walk />)
    const pressed = (name: string) => {
      const button = screen.getByRole('button', { name })
      expect(document.activeElement).toBe(button)
      expect(button).toHaveAttribute('aria-pressed', 'true')
    }
    screen.getByRole('button', { name: 'Pocket a' }).focus()
    for (const name of ['Pocket b', 'Pocket c', 'Setup 2', 'Pocket d']) {
      fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' })
      pressed(name)
    }
    expect(onFeature.mock.calls).toEqual([
      [0, 'b'],
      [0, 'c'],
      [1, 'd'],
    ])
  })

  it('nests a 3+2 setup’s frames, lists a 3 axis setup’s features under it, then the setups Toolpath added', () => {
    const tree = [
      setup(0, {
        id: 'end',
        name: 'On end',
        process: '3+2',
        orientations: [],
        isFrame: false,
        rows: [],
        frames: [
          setup(0, { id: 'front', name: 'Front', depth: 1, parentId: 'end' }),
          setup(0, {
            id: 'angled',
            name: 'Angled',
            idx: null,
            rows: [],
            depth: 1,
            parentId: 'end',
          }),
        ],
      }),
      setup(1, { id: 'top', name: 'Top', isFrame: false }),
      setup(2),
    ]
    renderTree({ results: { tree }, openSetup: 1 })
    const rows = '[data-setup-row], [data-left-out]'
    const idOf = (each: Element) =>
      each.getAttribute('data-setup-row') ?? each.getAttribute('data-left-out')
    const shown = [...document.querySelectorAll(rows)].map((each) => {
      const parent = each.parentElement!.closest(rows)
      return [idOf(each), parent ? idOf(parent) : null]
    })
    expect(shown).toEqual([
      ['end', null],
      ['front', 'end'],
      ['angled', 'end'],
      ['top', null],
      ['setup-2', null],
    ])
    // A frame says how many features it holds, and no direction.
    expect(within(setupRow('Front')).getByText('1 feature')).toBeInTheDocument()
    // A 3 axis setup has no frames: it is open and pressed itself.
    expect(screen.getByRole('button', { name: 'Top' })).toHaveAttribute('aria-pressed', 'true')
    expect(within(setupRow('Top')).getByRole('button', { name: 'Pocket a' })).toBeInTheDocument()
  })

  it('lists a 3+2 setup’s features in its frames only, though it holds them all', () => {
    renderTree({
      results: {
        tree: [
          setup(0, {
            id: 'end',
            name: 'On end',
            process: '3+2',
            orientations: [],
            isFrame: false,
            rows: [row('a'), row('b', { mark: 'notMachined', tool: null })],
            frames: [
              setup(0, { id: 'front', name: 'Front', depth: 1, parentId: 'end' }),
              setup(0, {
                id: 'back',
                name: 'Back',
                depth: 1,
                parentId: 'end',
                rows: [row('b', { mark: 'notMachined', tool: null })],
              }),
            ],
          }),
        ],
      },
      openSetup: 0,
    })
    for (const [name, frame] of [
      ['Pocket a', 'Front'],
      ['Pocket b', 'Back'],
    ] as const) {
      const [only, ...more] = screen.getAllByRole('button', { name })
      expect(more).toEqual([])
      expect(only!.closest('[data-setup-row]')).toBe(setupRow(frame))
    }
    // The setup's mark still counts every feature of it.
    expect(
      within(setupRow('On end')).getAllByLabelText('1 not machined, 0 not finished'),
    ).toHaveLength(2)
  })

  it('reads only the pressed one of the frames sharing a setup active', () => {
    renderTree({
      results: {
        tree: [
          setup(0, {
            id: 'end',
            name: 'On end',
            process: '3+2',
            orientations: [],
            isFrame: false,
            rows: [],
            frames: [
              setup(0, { id: 'front', name: 'Front', depth: 1, parentId: 'end' }),
              setup(0, { id: 'back', name: 'Back', depth: 1, parentId: 'end' }),
            ],
          }),
        ],
      },
      openSetup: 0,
    })
    // Opened from elsewhere: its frames.
    expect(screen.getByRole('button', { name: 'Front' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'Back' })).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(screen.getByRole('button', { name: 'Back' }))
    expect(screen.getByRole('button', { name: 'Front' })).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getByRole('button', { name: 'Back' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('says nothing of its own with nothing planned: the page’s messages say where the plan is', () => {
    renderTree({ results: { tree: [] } })
    expect(screen.queryByText(/not planned/)).toBeNull()
  })

  it('folds the part’s own lists with its setups, and brings them back as it unfolds', () => {
    renderTree({
      groups: [
        { kind: 'notMachined', rows: [], active: false },
        { kind: 'ignored', rows: [], active: false },
      ],
    })
    const shown = () =>
      ['Not machined by Toolpath, 0', 'Ignore, 0', 'Top'].map(
        (name) => screen.queryByRole('button', { name }) !== null,
      )
    expect(shown()).toEqual([true, true, true])
    fireEvent.click(screen.getByRole('button', { name: 'Collapse Bracket' }))
    expect(shown()).toEqual([false, false, false])
    fireEvent.click(screen.getByRole('button', { name: 'Expand Bracket' }))
    expect(shown()).toEqual([true, true, true])
  })
})

describe('resultsBanner', () => {
  const banner = (props: Partial<Parameters<typeof resultsBanner>[0]>) =>
    render(
      <MessageSlot
        items={resultsBanner({
          plan: 'available',
          changed: false,
          refusal: null,
          waiting: false,
          onRetry: vi.fn(),
          onRequest: vi.fn(),
          ...props,
        })}
      />,
    )

  it('says nothing while the plan is there and current', () => {
    const { container } = banner({})
    expect(container.innerHTML).toBe('')
  })

  it('says nothing while Toolpath is planning: the tree’s loader is the wait', () => {
    const { container } = banner({ plan: 'pending' })
    expect(container.innerHTML).toBe('')
  })

  it('lists a refusal with Try again, or a plain failure', () => {
    const onRetry = vi.fn()
    const { unmount } = banner({ plan: 'failed', refusal: ['Top: Pocket a is excluded'], onRetry })
    const alert = screen.getByRole('alert')
    expect(
      within(alert).getByText('Toolpath could not plan the part this way:'),
    ).toBeInTheDocument()
    expect(within(alert).getByText('Top: Pocket a is excluded')).toBeInTheDocument()
    fireEvent.click(within(alert).getByRole('button', { name: 'Try again' }))
    expect(onRetry).toHaveBeenCalledTimes(1)
    unmount()
    banner({ plan: 'failed', onRetry: undefined })
    expect(screen.getByText('Toolpath could not plan the part.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
  })

  it('offers Request plan for constraints not planned yet, and notes results of an earlier version', () => {
    const onRequest = vi.fn()
    banner({ plan: 'not-requested', changed: true, onRequest })
    expect(screen.getByText('Not planned for these constraints yet.')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Request plan' }))
    expect(onRequest).toHaveBeenCalledTimes(1)
    expect(screen.getByText('From an earlier version of your constraints.')).toBeInTheDocument()
  })

  it('says nothing of constraints applied while Toolpath works: they are planned once it finishes', () => {
    const { container } = banner({ plan: 'not-requested', waiting: true, onRequest: undefined })
    expect(container.innerHTML).toBe('')
    expect(screen.queryByText(/Planned once/)).toBeNull()
  })
})

describe('refusalItem', () => {
  it('lists why Toolpath refused, with Try again where the plan can be asked for', () => {
    const onRetry = vi.fn()
    const { unmount } = render(
      <MessageSlot items={[refusalItem(['Top: Pocket a is excluded'], onRetry)]} />,
    )
    const alert = screen.getByRole('alert')
    expect(within(alert).getByText('Top: Pocket a is excluded')).toBeInTheDocument()
    fireEvent.click(within(alert).getByRole('button', { name: 'Try again' }))
    expect(onRetry).toHaveBeenCalledTimes(1)
    unmount()
    render(<MessageSlot items={[refusalItem(null)]} />)
    expect(screen.getByText('Toolpath could not plan the part.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
  })

  it.each(['setupMachineGone', 'setupLibraryGone'] as const)(
    'says a plan refused for good in its words: %s',
    (kind) => {
      const words = REGION_PLAN_REFUSALS[kind]
      const clauses = planRefusalClauses(words)!.map(refusalClauseText)
      render(<MessageSlot items={[refusalItem(clauses)]} />)
      expect(within(screen.getByRole('alert')).getByText(words)).toBeInTheDocument()
    },
  )
})

describe('ResultsTree, setups on several machines', () => {
  const saved = [
    { ...threeAxisSetup('setup-0', up), machineProfileId: 'haas' },
    { ...threeAxisSetup('setup-1', side), machineProfileId: 'dmu' },
  ]
  const machineName = (id: string) => ({ haas: 'Haas VF-2', dmu: 'DMU 50' })[id] ?? null
  const names = () =>
    [...document.querySelectorAll('[data-setup-row]')].map((each) =>
      each.getAttribute('data-setup-row'),
    )

  it('lists the setups with no group rows, each led by its machine', () => {
    renderTree({
      results: {
        tree: [setup(0, { name: 'Top' }), setup(1, { name: 'Side' })],
        setups: [{ workholding: 'syntheticVise' }, { workholding: 'vacuumTable' }],
      },
      setups: saved,
      machineName,
    })
    expect(document.querySelector('[data-job-row]')).toBeNull()
    expect(within(setupRow('Top')).getByText('Haas VF-2 · Vise')).toBeInTheDocument()
    expect(within(setupRow('Side')).getByText('DMU 50 · Vacuum table')).toBeInTheDocument()
  })

  it('places a setup Toolpath added after the setups, on the machine it was planned on', () => {
    const added = setup(2, { id: 'added', name: 'Setup 3', added: true })
    renderTree({
      results: {
        tree: [setup(0, { name: 'Top' }), setup(1, { name: 'Side' }), added],
        setups: [{}, {}, { machineName: 'DMU 50 (planned)' }],
      },
      setups: saved,
      machineName,
    })
    expect(names()).toEqual(['setup-0', 'setup-1', 'added'])
    expect(within(setupRow('Setup 3')).getByText(/^DMU 50 \(planned\)/)).toBeInTheDocument()
  })

  it('leads a never-set-up part’s setups with the machine the plan says, none as No machine', () => {
    renderTree({
      results: {
        tree: [setup(0, { name: 'Setup 1' }), setup(1, { name: 'Setup 2' })],
        setups: [{ machineName: 'Haas VF-2' }, { machineName: null }],
      },
      machineName,
    })
    expect(within(setupRow('Setup 1')).getByText(/^Haas VF-2/)).toBeInTheDocument()
    expect(within(setupRow('Setup 2')).getByText(/^No machine/)).toBeInTheDocument()
  })

  it('names no machine for a setup no saved setup is, where the plan says none', () => {
    renderTree({
      results: { tree: [setup(0, { id: 'other', name: 'Setup 1' })], setups: [{}] },
      setups: saved,
      machineName,
    })
    expect(within(setupRow('Setup 1')).queryByText(/Haas VF-2|DMU 50|No machine/)).toBeNull()
  })
})
