import { fireEvent, render, screen, within } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { MemoryRouter } from 'react-router'
import { describe, expect, it, vi } from 'vitest'
import type { NotMachinedFeature } from '@toolpath/plan'
import { UnitsProvider } from '../../common/units-context'
import { NotMachinedPanel } from './not-machined-panel'
import type { NotMachinedLine, NotMachinedSection } from './not-machined'
import '../../../test/helpers/ui-matchers'

const line = (key: string, overrides: Partial<NotMachinedLine> = {}): NotMachinedLine => ({
  key,
  features: [{ tag: key, regions: [1, 2] } as NotMachinedFeature],
  name: 'Open pocket',
  hole: false,
  detail: null,
  advice: 'Toolpath could machine it from Bottom but left it out: pin it there to plan it.',
  regions: [1, 2],
  area: 100,
  tags: [key],
  ...overrides,
})

const section = (
  reason: NotMachinedSection['reason'],
  lines: Array<NotMachinedLine>,
  overrides: Partial<NotMachinedSection> = {},
): NotMachinedSection => ({
  reason,
  advice: null,
  count: lines.reduce((sum, each) => sum + each.features.length, 0),
  lines,
  ...overrides,
})

const renderPanel = (props: Partial<ComponentProps<typeof NotMachinedPanel>> = {}) => {
  const handlers = { onSelect: vi.fn(), onZoom: vi.fn(), onIsolate: vi.fn() }
  const view = render(
    <MemoryRouter>
      <UnitsProvider>
        <NotMachinedPanel sections={[]} selected={null} isolated={false} {...handlers} {...props} />
      </UnitsProvider>
    </MemoryRouter>,
  )
  return { ...handlers, ...view }
}

describe('NotMachinedPanel', () => {
  it('says how to fix the line picked, with the way to the plan', () => {
    const sections = [
      section('leftOut', [
        line('p1'),
        line('p2', { advice: 'Allow smaller tools in the tool library.' }),
      ]),
    ]
    renderPanel({ sections, selected: 'p1', planHref: '/quotes/q/assemblies/a/plan' })
    expect(screen.getByText(/pin it there to plan it/, { exact: false })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Open the plan' })).toHaveAttribute(
      'href',
      '/quotes/q/assemblies/a/plan',
    )
    // Only the line picked says its own.
    expect(screen.queryByText(/Allow smaller tools/)).toBeNull()
  })

  it('says a fix all its lines share once, over them', () => {
    renderPanel({
      sections: [
        section('library', [line('h1', { advice: null, detail: 'L/D over library' })], {
          advice: 'Allow longer tools in the tool library.',
        }),
      ],
      selected: 'h1',
    })
    const tools = screen.getByRole('region', { name: 'No tool in your libraries fits' })
    expect(within(tools).getAllByText('Allow longer tools in the tool library.')).toHaveLength(1)
    // One line: its name and the limit it met.
    expect(within(tools).getByRole('button', { name: /^Open pocket/ })).toHaveTextContent(
      /^Open pocketL\/D over library$/,
    )
  })

  it('is always open: no fold, and its reasons and lines are there to read', () => {
    const sections = [
      section('leftOut', [line('p1')]),
      section('notFinished', [line('u1', { name: 'Pocket' })]),
    ]
    renderPanel({ sections })
    expect(screen.queryByRole('button', { expanded: false })).toBeNull()
    expect(screen.queryByRole('button', { expanded: true })).toBeNull()
    expect(screen.getByRole('heading', { name: /^Left out of the plan/ })).toBeInTheDocument()
    expect(screen.getByText('Open pocket')).toBeInTheDocument()
    expect(screen.getByText('Pocket')).toBeInTheDocument()
  })

  it('says nothing when nothing is left uncut', () => {
    const { container } = renderPanel()
    expect(container.innerHTML).toBe('')
  })

  it('heads each reason with its count, and what is uncut with its faces and area', () => {
    renderPanel({
      sections: [
        section('leftOut', [
          line('p1'),
          line('h1', {
            name: 'Blind hole Ø3 mm ↧10 mm',
            hole: true,
            features: [{ tag: 'h1' } as NotMachinedFeature, { tag: 'h2' } as NotMachinedFeature],
            tags: ['h1', 'h2'],
            regions: [3, 4],
            area: 10,
          }),
        ]),
      ],
    })
    expect(screen.getByRole('heading', { name: 'Left out of the plan, 3' })).toBeInTheDocument()
    expect(screen.getByText(/^4 faces · .* left out of the time and price$/)).toBeInTheDocument()
    // Holes counted as a group of them is named.
    expect(screen.getByText('2× Blind hole Ø3 mm ↧10 mm')).toBeInTheDocument()
    // Fixed apart: nothing said over the group.
    expect(screen.queryByRole('group', { name: 'How to fix' })).toBeNull()
  })

  it('picks a line out on the part, and lets it go pressed again', () => {
    const sections = [section('leftOut', [line('p1')])]
    const { onSelect, rerender } = renderPanel({ sections })
    fireEvent.click(screen.getByRole('button', { name: /^Open pocket/ }))
    expect(onSelect).toHaveBeenLastCalledWith(expect.objectContaining({ key: 'p1' }))
    rerender(
      <MemoryRouter>
        <UnitsProvider>
          <NotMachinedPanel
            sections={sections}
            selected="p1"
            isolated={false}
            onSelect={onSelect}
            onZoom={vi.fn()}
            onIsolate={vi.fn()}
          />
        </UnitsProvider>
      </MemoryRouter>,
    )
    const picked = screen.getByRole('button', { name: /^Open pocket/ })
    expect(picked).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(picked)
    expect(onSelect).toHaveBeenLastCalledWith(null)
  })

  it('zooms to and isolates a feature, and only zooms to a face no feature includes', () => {
    const face = line('face:9', { name: 'Face', tags: [], regions: [9], area: 1 })
    const { onZoom, onIsolate } = renderPanel({
      sections: [section('leftOut', [line('p1')]), section('noFeature', [face])],
      selected: 'p1',
      isolated: true,
    })
    fireEvent.click(screen.getByRole('button', { name: 'Zoom to Open pocket' }))
    expect(onZoom).toHaveBeenCalledWith(expect.objectContaining({ key: 'p1' }))
    const isolate = screen.getByRole('button', { name: 'Isolate Open pocket' })
    expect(isolate).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(isolate)
    expect(onIsolate).toHaveBeenCalledWith(expect.objectContaining({ key: 'p1' }))
    expect(screen.queryByRole('button', { name: 'Isolate Face' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Zoom to Face' }))
    expect(onZoom).toHaveBeenLastCalledWith(face)
  })

  it('lists what is roughed but not finished under its own reason, not counted as not machined', () => {
    renderPanel({
      sections: [
        section('notFinished', [line('notFinished:p2')], {
          advice: 'It is roughed, but no tool finishes it.',
        }),
      ],
    })
    expect(screen.getByRole('heading', { name: 'Roughed, not finished, 1' })).toBeInTheDocument()
    expect(screen.queryByText(/nothing machines/)).toBeNull()
    expect(screen.getByText('It is roughed, but no tool finishes it.')).toBeInTheDocument()
  })
})
