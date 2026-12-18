import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { dfmFeatures, featureProfile } from '@toolpath/dfm/model'
import type { ComponentProps } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { UnitsProvider } from '../common/units-context'
import type { PickerView } from './feature-picker'
import { FeatureSection, type FeatureSectionDetails, type FeatureWhere } from './feature-section'
import type { SelectedFeature } from './selection'
import '../../test/helpers/ui-matchers'

const up = { x: 0, y: 0, z: 1 }
const folder = { id: 'f1', name: 'Folder 1' }
const features = dfmFeatures([
  { featureTag: 'pocket', featureType: 'pocket', machiningDirection: up, regionIdxs: [2, 3] },
  { featureTag: 'floor', featureType: 'face', machiningDirection: up, regionIdxs: [3] },
])
const selected = (overrides: Partial<SelectedFeature> = {}): SelectedFeature => ({
  tag: 'pocket',
  region: 2,
  readings: ['pocket'],
  chosen: true,
  isolated: false,
  ...overrides,
})
const picker: PickerView = {
  label: 'Features on this face',
  options: [
    { tag: 'pocket', label: 'Pocket', on: true },
    { tag: 'floor', label: 'Floor', on: false },
  ],
}
/** Where the pocket is: open, unless said. */
const whereOf = (overrides: Partial<FeatureWhere> = {}): FeatureWhere => ({
  kind: 'open',
  home: null,
  ...overrides,
})
const detailsOf = (overrides: Partial<FeatureSectionDetails> = {}): FeatureSectionDetails => ({
  feature: features[0]!,
  features,
  sheets: { status: 'ready', value: {} },
  record: { status: 'loading' },
  rules: [],
  look: {
    label: 'Pocket',
    color: '#123456',
    profile: featureProfile(undefined, 'pocket'),
  },
  where: whereOf(),
  onOpenHome: vi.fn(),
  onZoomTo: vi.fn(),
  isolated: false,
  onIsolate: vi.fn(),
  ...overrides,
})
const section = (props: Partial<ComponentProps<typeof FeatureSection>>) =>
  render(
    <UnitsProvider>
      <FeatureSection
        selected={null}
        onClear={() => undefined}
        onPick={() => undefined}
        onHover={() => undefined}
        {...props}
      />
    </UnitsProvider>,
  )
const region = () => screen.getByRole('region', { name: 'Feature' })
/** Where the section says the feature is: its status's tooltip, as the pointer comes to it. */
const whereSaid = async (text: string) => {
  const trigger = region().querySelector('[data-where]')!.closest('[data-trigger]')!
  fireEvent.mouseEnter(trigger)
  expect(await screen.findByText(text)).toBeInTheDocument()
  fireEvent.mouseLeave(trigger)
}

describe('FeatureSection', () => {
  it('prompts with nothing selected, and has no ✕', () => {
    section({})
    expect(
      within(region()).getByText('Click the part or a row to see a feature'),
    ).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Close Feature' })).toBeNull()
  })

  it('offers the picker alone while which feature was meant is unknown; ✕ clears the selection', () => {
    const onClear = vi.fn()
    const onPick = vi.fn()
    section({
      selected: selected({ readings: ['pocket', 'floor'], chosen: false }),
      picker,
      onPick,
      onClear,
      details: detailsOf(),
    })
    const options = within(region()).getByRole('group', { name: 'Features on this face' })
    expect(within(options).getByRole('button', { name: 'Pocket' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    expect(within(region()).queryByRole('heading', { name: /^Pocket/ })).toBeNull()
    fireEvent.click(within(options).getByRole('button', { name: 'Floor' }))
    expect(onPick).toHaveBeenCalledExactlyOnceWith('floor')
    fireEvent.click(screen.getByRole('button', { name: 'Close Feature' }))
    expect(onClear).toHaveBeenCalledTimes(1)
  })

  it('shows the chosen feature’s details and where it is; the other readings as chips above', async () => {
    const details = detailsOf()
    section({ selected: selected({ readings: ['pocket', 'floor'] }), picker, details })
    expect(within(region()).getByRole('heading', { name: /^Pocket/ })).toBeInTheDocument()
    expect(within(region()).getByText(/Machined from/)).toHaveTextContent('Machined from +Z')
    expect(within(region()).getByRole('group', { name: 'Features on this face' })).toHaveClass(
      'flex-row',
    )
    expect(within(region()).getByRole('img', { name: 'No setup or frame' })).toBeInTheDocument()
    // Where it is, on its status, rather than under it.
    expect(within(region()).queryByText(/in no setup or frame, not ignored/)).toBeNull()
    await whereSaid('Toolpath Decides: in no setup or frame, not ignored')
    fireEvent.click(within(region()).getByRole('button', { name: 'Zoom to Pocket' }))
    expect(details.onZoomTo).toHaveBeenCalledTimes(1)
    fireEvent.click(within(region()).getByRole('button', { name: 'Isolate Pocket' }))
    expect(details.onIsolate).toHaveBeenCalledTimes(1)
  })

  it('shows the details alone with one reading', () => {
    section({ selected: selected(), details: detailsOf() })
    expect(within(region()).queryByRole('group')).toBeNull()
    expect(within(region()).getByRole('heading', { name: /^Pocket/ })).toBeInTheDocument()
  })

  it('reads your pin as Pinned, with its folder to open', async () => {
    const details = detailsOf({
      where: whereOf({ kind: 'assigned', home: { ...folder, tag: 'Pocket' } }),
    })
    section({ selected: selected(), details })
    await whereSaid('Pinned to Folder 1: open it')
    fireEvent.click(within(region()).getByRole('button', { name: /Folder 1.*pinned/ }))
    expect(details.onOpenHome).toHaveBeenCalledWith({ ...folder, tag: 'Pocket' })
  })

  it('in Results, reads a machined feature with its setup to open; Not machined in red', async () => {
    const setup = { id: 'setup-1', name: 'Setup 2', tag: 'Pocket' }
    const details = detailsOf({ where: whereOf({ kind: 'machined', home: setup }) })
    const { unmount } = section({ selected: selected(), details })
    await whereSaid('Machined in Setup 2: open it')
    fireEvent.click(within(region()).getByRole('button', { name: /Setup 2.*machined here/ }))
    expect(details.onOpenHome).toHaveBeenCalledWith(setup)
    unmount()
    section({
      selected: selected(),
      details: detailsOf({ where: whereOf({ kind: 'notMachined' }) }),
    })
    expect(within(region()).getByText('Not machined')).toBeInTheDocument()
    await whereSaid('Not machined: nothing in Toolpath’s plan cuts it')
  })

  it('in Results, reads a feature its stock body leaves at shape as at shape, not Not machined', async () => {
    section({
      selected: selected(),
      details: detailsOf({ where: whereOf({ kind: 'atShape' }) }),
    })
    expect(within(region()).getByText('At shape in stock')).toBeInTheDocument()
    expect(within(region()).queryByText(/Not machined/)).toBeNull()
    await whereSaid('At shape in stock: its stock body leaves it at its final surface')
  })

  it('says of a face with no feature what the page notes, and nothing else', () => {
    section({
      selected: selected({ tag: null, readings: [] }),
      note: 'No feature includes this face.',
      details: detailsOf(),
    })
    expect(within(region()).getByText('No feature includes this face.')).toBeInTheDocument()
    expect(within(region()).queryByRole('heading', { name: /^Pocket/ })).toBeNull()
  })

  it('names the feature’s pinch point marked in the open setup, zoomed to as the feature is', () => {
    const details = detailsOf()
    section({ selected: selected(), details })
    expect(within(region()).queryByText('Pinch point')).toBeNull()
    cleanup()
    section({ selected: selected(), details, pinchSetup: 'Setup 2' })
    expect(within(region()).getByText('Pinch point')).toBeInTheDocument()
    fireEvent.click(within(region()).getByRole('button', { name: 'Zoom to pinch point' }))
    expect(details.onZoomTo).toHaveBeenCalledOnce()
  })
})
