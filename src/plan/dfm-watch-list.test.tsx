import { fireEvent, render, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { PartDfmView } from '../api'
import type { DfmFlag, DfmHit } from '../common/dfm-flags'
import { makeRule, OUTSIDE_CRIB_RULE } from '../common/dfm-rule-sets'
import { UnitsProvider } from '../common/units-context'
import { DfmWatchList } from './dfm-watch-list'
import '../../test/helpers/ui-matchers'

// The recheck line asks the server; the list under it is what is tested here.
vi.mock('../estimate/dfm/dfm-status', () => ({ DfmStatus: () => null }))

const LD = { ...makeRule('feature', 'hole', 'ld', 'in', { id: 'ld', value: 8 }), setId: 's' }
const SMALL = {
  ...makeRule('feature', 'hole', 'diameter', 'in', {
    id: 'small',
    value: 0.0625,
  }),
  setId: 's',
}

const ld = (value: number): DfmHit => ({ rule: LD, metric: 'ld', value, over: value / 8 })
const small = (value: number): DfmHit => ({
  rule: SMALL,
  metric: 'diameter',
  value,
  over: 0.0625 / value,
})
const UNCUT: DfmHit = {
  rule: {
    ...makeRule('feature', 'any', 'ld', 'in', { id: 'unmachined', color: 'red' }),
    setId: 'builtin',
  },
  metric: 'unmachined',
  value: 0,
  over: 1e9,
}

const flag = (key: string, hits: Array<DfmHit>): DfmFlag => ({
  key,
  target: 'feature',
  label: key,
  tag: key,
  tags: [key],
  color: hits[0]!.rule.color,
  hits,
  ...(hits[0] === UNCUT ? { unmachined: true as const } : {}),
})

const dfm = (flags: Array<DfmFlag>): PartDfmView => ({
  rulesKey: 'k',
  checkedAt: '2026-10-09T00:00:00Z',
  geometry: true,
  flags,
  stale: false,
})

const FLAGS = [
  flag('Wall', [UNCUT]),
  flag('Hole1', [small(0.05), ld(9.5)]),
  flag('Pin', [small(0.04)]),
  flag('Hole2', [ld(12)]),
]

type ListProps = Parameters<typeof DfmWatchList>[0]

const list = (props: Partial<ListProps> = {}) => (
  <UnitsProvider>
    <DfmWatchList
      partId="p"
      dfm={dfm(FLAGS)}
      hasTimes
      planned
      readOnly={false}
      edited={false}
      pickedKey={null}
      onPick={vi.fn()}
      onChecked={vi.fn()}
      {...props}
    />
  </UnitsProvider>
)

const renderList = (props: Partial<ListProps> = {}) => render(list(props))

/** The rows under a rule's heading, once it is opened. */
const rowsUnder = (heading: RegExp | string, name: RegExp | string) => {
  fireEvent.click(screen.getByRole('button', { name: heading }))
  return within(screen.getByRole('list', { name })).getAllByRole('listitem')
}

const STICKOUT = {
  ...makeRule('tool', 'any', 'stickout', 'mm', { id: 'stickout', value: 50 }),
  setId: 's',
}

const tool = (key: string, tags: Array<string>): DfmFlag => ({
  key,
  target: 'tool',
  label: key,
  tags,
  color: 'yellow',
  hits: [{ rule: STICKOUT, metric: 'stickout', value: 60, over: 1.2 }],
  tool: { kind: 'FlatEndmill', diameter: 6 },
})

const LD_HEADING = '2 · Holes with L/D to top of part ≥ 8 · up to 12'

/** Each rule's heading as a screen reader hears it: its count and words, never a colour or rank. */
const headings = () =>
  screen
    .getAllByRole('heading', { level: 4 })
    .map((heading) => within(heading).getByRole('button').getAttribute('aria-label'))

describe('DfmWatchList', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.restoreAllMocks()
  })

  it('puts the flags under a folded heading per rule, worst first, with how far and how many', () => {
    renderList()
    expect(headings()).toEqual([
      '1 · Not machined',
      expect.stringMatching(/^2 · Holes with diameter ≤ .* · down to .*$/),
      LD_HEADING,
    ])
    expect(screen.queryByText(/Hole2/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: LD_HEADING }))
    const rows = within(
      screen.getByRole('list', { name: 'Holes with L/D to top of part ≥ 8' }),
    ).getAllByRole('listitem')
    // Furthest past the rule first, each with its figure for it.
    expect(rows.map((row) => within(row).getAllByRole('button')[0]!.textContent)).toEqual([
      'Hole2',
      'Hole1',
    ])
    expect(within(rows[0]!).getByText('L/D to top of part 12')).toBeInTheDocument()
  })

  it('lists a flag under each rule it breaks, counting the others on its row', () => {
    renderList()
    fireEvent.click(screen.getByRole('button', { name: LD_HEADING }))
    fireEvent.click(screen.getByRole('button', { name: /diameter/ }))
    expect(screen.getAllByRole('button', { name: 'Hole1' })).toHaveLength(2)
    const [smallRow] = screen
      .getAllByRole('listitem')
      .filter((row) => within(row).queryByRole('button', { name: 'Hole1' }))
    expect(within(smallRow!).getByText('Also breaks 1 more rule')).toBeInTheDocument()
    expect(within(smallRow!).queryByText(/L\/D/)).toBeNull()
  })

  it('starts every rule folded, whatever was stored or left open, and stores nothing', () => {
    localStorage.setItem('toolpath.fold.summary.dfm.rule.s:ld|ld|feature', 'open')
    const { unmount } = renderList()
    const heading = () => screen.getByRole('button', { name: LD_HEADING })
    expect(heading()).toHaveAttribute('aria-expanded', 'false')
    localStorage.clear()
    fireEvent.click(heading())
    expect(heading()).toHaveAttribute('aria-expanded', 'true')
    expect(localStorage.length).toBe(0)
    unmount()
    renderList()
    expect(heading()).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByText(/Hole2/)).toBeNull()
  })

  it('keeps a rule open through the section folded and opened again', () => {
    renderList()
    const heading = () => screen.getByRole('button', { name: LD_HEADING })
    fireEvent.click(heading())
    const section = () => screen.getByRole('button', { name: /^Rules/ })
    fireEvent.click(section())
    expect(screen.queryByRole('button', { name: LD_HEADING })).toBeNull()
    fireEvent.click(section())
    expect(heading()).toHaveAttribute('aria-expanded', 'true')
    fireEvent.click(heading())
    expect(heading()).toHaveAttribute('aria-expanded', 'false')
  })

  it('lists and counts a tool under its own rule, though its flag is folded into features', () => {
    // One endmill cuts both holes, each flagged already: its flag is folded into theirs.
    renderList({ dfm: dfm([...FLAGS, tool('tool:e6', ['Hole1', 'Hole2'])]) })
    const rows = rowsUnder(/^1 · Any tool with stickout/, 'Any tool with stickout ≥ 50 mm')
    expect(rows).toHaveLength(1)
    expect(within(rows[0]!).getAllByRole('button')[0]).toHaveTextContent('Flat endmill · Ø6 mm')
    expect(within(rows[0]!).getByText('stickout 60 mm')).toBeInTheDocument()
    // A tool has nothing to inspect.
    expect(within(rows[0]!).queryByRole('button', { name: /^Inspect/ })).toBeNull()
  })

  it('lists what nothing machines first, as the worst there is', () => {
    const { unmount } = renderList({ dfm: dfm([flag('Wall', [UNCUT]), flag('Hole2', [ld(12)])]) })
    expect(headings()).toEqual([
      '1 · Not machined',
      '1 · Holes with L/D to top of part ≥ 8 · up to 12',
    ])
    expect(rowsUnder('1 · Not machined', 'Not machined')).toHaveLength(1)
    unmount()
    // A feature not machined that breaks another rule is still listed under that rule.
    renderList({ dfm: dfm([flag('Wall', [UNCUT, ld(10)])]) })
    expect(
      rowsUnder(/^1 · Holes with L\/D to top of part ≥ 8/, 'Holes with L/D to top of part ≥ 8'),
    ).toHaveLength(1)
  })

  it('D-29: names each heading by its count and rule’s words, never a colour or rank', () => {
    renderList({ dfm: dfm([flag('Hole2', [{ ...ld(12), rule: { ...LD, color: 'red' } }])]) })
    expect(headings()).toEqual(['1 · Holes with L/D to top of part ≥ 8 · up to 12'])
    expect(headings().join(' ')).not.toMatch(/red|critical|warning|flagged/i)
  })

  it('B-1: marks each heading and chip in its rule’s colour', () => {
    renderList({ dfm: dfm([flag('Hole2', [{ ...ld(12), rule: { ...LD, color: 'orange' } }])]) })
    const heading = screen.getByRole('button', { name: /Holes with L\/D/ })
    expect((heading.querySelectorAll('svg')[1] as SVGElement).style.color).toBe('rgb(234, 88, 12)')
  })

  it('D-21: heads a rule with a note by its note, and keeps the figure on the chip', () => {
    const noted = { ...LD, note: 'Needs the long drill' }
    renderList({ dfm: dfm([flag('Hole2', [{ ...ld(12), rule: noted }])]) })
    const [row] = rowsUnder(/^1 · Needs the long drill · up to 12$/, 'Needs the long drill')
    expect(within(row!).getByText('L/D to top of part 12')).toBeInTheDocument()
  })

  it('D-35: lists a tool made outside the crib as a DFM row of its rule', () => {
    const crib = { ...OUTSIDE_CRIB_RULE, setId: 's' }
    const outside: DfmFlag = {
      ...tool('tool:t', ['Pocket']),
      color: 'red',
      hits: [{ rule: crib, metric: 'outsideCrib', value: 1, over: 2, reasons: [] }],
    }
    renderList({ dfm: dfm([outside]) })
    const rows = rowsUnder(/^1 · .*outside the tool crib$/, /outside the tool crib$/)
    expect(within(rows[0]!).getAllByRole('button')[0]).toHaveTextContent('Flat endmill · Ø6 mm')
  })

  it('picks a flag from its card, whose name is its one control', () => {
    const onPick = vi.fn()
    renderList({ onPick })
    const [row] = rowsUnder(LD_HEADING, 'Holes with L/D to top of part ≥ 8')
    // No folder to open, nor a mark of none: the page opens the feature's folder as it is picked.
    expect(within(row!).getAllByRole('button')).toEqual([
      within(row!).getByRole('button', { name: 'Hole2' }),
    ])
    expect(within(row!).queryByRole('img', { name: /folder/i })).toBeNull()
    fireEvent.click(within(row!).getByRole('button', { name: 'Hole2' }))
    expect(onPick).toHaveBeenCalledWith('Hole2')
  })

  it('picks a flag from a click on its chips, which stay out of the tab order', () => {
    const onPick = vi.fn()
    renderList({ onPick })
    const [row] = rowsUnder(LD_HEADING, 'Holes with L/D to top of part ≥ 8')
    const chip = within(row!).getByText('L/D to top of part 12')
    expect(chip.closest('button, [tabindex]')).toBeNull()
    fireEvent.click(chip)
    expect(onPick).toHaveBeenLastCalledWith('Hole2')
  })

  it('tells rows of one name apart to a screen reader', () => {
    renderList({
      dfm: dfm([flag('Through hole', [ld(12)]), { ...flag('Through hole', [ld(9)]), key: 'b' }]),
    })
    fireEvent.click(screen.getByRole('button', { name: /L\/D/ }))
    expect(screen.getByRole('button', { name: 'Through hole, 1 of 2' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Through hole, 2 of 2' })).toBeInTheDocument()
  })

  it('steps down the rows with the arrow keys, passing over headings and folded rules', () => {
    const onPick = vi.fn()
    // The list moves only between rows on screen, and jsdom lays nothing out.
    vi.spyOn(HTMLElement.prototype, 'getClientRects').mockReturnValue([
      {},
    ] as unknown as DOMRectList)
    HTMLElement.prototype.scrollIntoView = vi.fn()
    renderList({ onPick })
    fireEvent.click(screen.getByRole('button', { name: LD_HEADING }))
    const hole = screen.getByRole('button', { name: 'Hole2' })
    hole.focus()
    fireEvent.keyDown(hole, { key: 'ArrowDown' })
    // To the next row under L/D, past its heading, which is picked.
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Hole1' }))
    expect(onPick).toHaveBeenLastCalledWith('Hole1')
  })
})
