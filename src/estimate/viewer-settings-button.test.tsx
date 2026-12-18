import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { CONTROL_SCHEME_OPTIONS } from '@toolpath/viewer'
import { describe, expect, it, vi } from 'vitest'
import '../../test/helpers/ui-matchers'
import { DEFAULT_VIEWER_PREFS, type ViewerPrefs } from '../common/viewer-prefs-context'
import { ViewerSettingsButton } from './viewer-settings-button'

const open = async (prefs: ViewerPrefs = DEFAULT_VIEWER_PREFS) => {
  const onChange = vi.fn()
  render(<ViewerSettingsButton prefs={prefs} onChange={onChange} />)
  await userEvent.click(screen.getByRole('button', { name: '3D Viewer Settings' }))
  // The menu's heading: the popover opens a frame after the click.
  await screen.findByText('3D Viewer Settings', { selector: 'div' })
  return onChange
}

/** A setting's choice button, found by the row's label. */
const setting = (label: string) =>
  within(screen.getByText(label).parentElement!).getByRole('combobox')

describe('ViewerSettingsButton', () => {
  it('is one button, the menu’s own, with nothing interactive inside it', () => {
    render(<ViewerSettingsButton prefs={DEFAULT_VIEWER_PREFS} onChange={() => {}} />)
    expect(screen.getAllByRole('button')).toHaveLength(1)
    expect(screen.getByRole('button', { name: '3D Viewer Settings' })).toHaveAttribute(
      'aria-haspopup',
      'menu',
    )
  })

  it('offers the CAD Viewer’s two settings, on its defaults', async () => {
    await open()
    expect(setting('3D Controls')).toHaveTextContent('Toolpath')
    expect(setting('3D Orbit Mode')).toHaveTextContent('Free')
  })

  it('lists every preset the viewer package has, in its order', async () => {
    await open()
    await userEvent.click(setting('3D Controls'))
    const offered = (await screen.findAllByRole('option')).map((option) => option.textContent)
    expect(offered).toEqual(CONTROL_SCHEME_OPTIONS.map((option) => option.label))
  })

  it('shows the choice already made', async () => {
    await open({ controls: 'onshape', freeOrbit: false })
    expect(setting('3D Controls')).toHaveTextContent('Onshape')
    expect(setting('3D Orbit Mode')).toHaveTextContent('Constrained')
  })

  it('hands back a scheme and an orbit mode as they are chosen', async () => {
    const onChange = await open()
    await userEvent.click(setting('3D Controls'))
    await userEvent.click(await screen.findByRole('option', { name: 'SolidWorks' }))
    expect(onChange).toHaveBeenLastCalledWith({ controls: 'solidworks' })

    await userEvent.click(setting('3D Orbit Mode'))
    await userEvent.click(await screen.findByRole('option', { name: 'Constrained' }))
    expect(onChange).toHaveBeenLastCalledWith({ freeOrbit: false })
  })
})
