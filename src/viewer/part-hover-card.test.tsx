// @vitest-environment jsdom
import { act, render, screen } from '@testing-library/react'
import type { ExplodePick, PartPick } from '@toolpath/viewer'
import type { ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { createHoverStore } from './hover-store'
import { PartHoverCard } from './part-hover-card'

const MODEL = {
  features: [
    { tag: 'Pocket1', featureType: 'closed_pocket', machiningDirection: { x: 0, y: 0, z: 1 } },
    { tag: 'Profile1', featureType: 'profile', machiningDirection: { x: 0, y: 1, z: 0 } },
  ],
}
// The features a page leaves out go from the model, as the package's do.
vi.mock('@toolpath/viewer/engine', () => ({
  normalizePartReport: (
    _report: unknown,
    options?: { withoutFeatures?: ReadonlyArray<string> },
  ) => ({
    features: MODEL.features.filter(
      (f) => !(options?.withoutFeatures ?? []).includes(f.tag.toLowerCase()),
    ),
  }),
}))
// The package's cursor-following shell, as a plain box around what the app puts in it.
vi.mock('@toolpath/viewer', () => ({
  HoverCard: ({
    pick,
    children,
  }: {
    pick: PartPick | null
    children: (p: PartPick) => ReactNode
  }) => (pick ? <div role="tooltip">{children(pick)}</div> : null),
}))

const note = (tag: string) =>
  tag === 'Pocket1' ? { title: 'Operations', lines: ['Setup 1 · Finish'] } : null

describe('PartHoverCard', () => {
  it('names the feature under the pointer, the way it is cut, and the page’s note on it', () => {
    const store = createHoverStore()
    render(<PartHoverCard store={store} report={{}} units="mm" noteOf={note} />)
    expect(screen.queryByRole('tooltip')).toBeNull()
    act(() => store.set({ best: 'pocket1', region: 1 } as unknown as PartPick))
    const card = screen.getByRole('tooltip')
    expect(card.textContent).toBe('Closed pocketCut from +ZOperationsSetup 1 · Finish')
    act(() => store.set({ best: null, region: 2 } as unknown as PartPick))
    expect(screen.getByRole('tooltip').textContent).toBe('Face')
    act(() => store.set(null))
    expect(screen.queryByRole('tooltip')).toBeNull()
  })

  it('names a feature as the page does where it says a name: a hole’s group', () => {
    const store = createHoverStore()
    const named = (tag: string) =>
      tag === 'Pocket1' ? { name: '2× Blind hole Ø5 mm', title: '', lines: [] } : null
    render(<PartHoverCard store={store} report={{}} units="mm" noteOf={named} />)
    act(() => store.set({ best: 'pocket1', region: 1 } as unknown as PartPick))
    expect(screen.getByRole('tooltip').textContent).toBe('2× Blind hole Ø5 mmCut from +Z')
  })

  it('says how an exploded piece is cut: its planned approach, or that it has none', () => {
    const store = createHoverStore()
    render(<PartHoverCard store={store} report={{}} units="mm" />)
    const piece = (explodeDirection: ExplodePick['explodeDirection']) =>
      ({ best: 'Pocket1', region: 1, explodeDirection }) as unknown as ExplodePick
    act(() => store.set(piece(null)))
    expect(screen.getByRole('tooltip').textContent).toBe(
      'Closed pocketNo machining direction assigned',
    )
    // The plan's approach, not the analysis's direction for the feature.
    act(() => store.set(piece({ x: 0, y: 1, z: 0 })))
    expect(screen.getByRole('tooltip').textContent).toBe('Closed pocketCut from +Y')
  })

  it('describes a sharp corner under the pointer, in the page’s units', () => {
    const store = createHoverStore()
    render(<PartHoverCard store={store} report={{}} units="in" noteOf={note} />)
    const sharpCorner = { feature: 'Pocket1', angle: 90.2, length: 25.4 }
    act(() => store.set({ best: 'Pocket1', region: 1, sharpCorner } as unknown as PartPick))
    expect(screen.getByRole('tooltip').textContent).toBe(
      'Sharp cornerClosed pocket90° · depth 1"Cut from +ZOperationsSetup 1 · Finish',
    )
  })

  it('names the feature the page chooses from those under the pointer, not merely the likeliest', () => {
    const store = createHoverStore()
    const choose = (ranked: ReadonlyArray<string>) =>
      ranked.find((tag) => note(tag) !== null) ?? null
    render(
      <PartHoverCard store={store} report={{}} units="mm" noteOf={note} chooseFeature={choose} />,
    )
    act(() =>
      store.set({
        best: 'Profile1',
        ranked: ['Profile1', 'Pocket1'],
        region: 1,
      } as unknown as PartPick),
    )
    expect(screen.getByRole('tooltip').textContent).toBe(
      'Closed pocketCut from +ZOperationsSetup 1 · Finish',
    )
    // Where the page chooses none, the likeliest.
    act(() =>
      store.set({ best: 'Profile1', ranked: ['Profile1'], region: 1 } as unknown as PartPick),
    )
    expect(screen.getByRole('tooltip').textContent).toBe('ProfileCut from +Y')
  })

  it('never names a feature the page leaves out of the part', () => {
    const store = createHoverStore()
    render(
      <PartHoverCard
        store={store}
        report={{}}
        withoutFeatures={['pocket1']}
        units="mm"
        noteOf={note}
      />,
    )
    act(() => store.set({ best: 'Pocket1', region: 1 } as unknown as PartPick))
    expect(screen.getByRole('tooltip').textContent).toBe('Face')
  })
})
