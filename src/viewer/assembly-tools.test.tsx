import { fireEvent, render, screen } from '@testing-library/react'
import { createRef } from 'react'
import { describe, expect, it, vi } from 'vitest'
import type { ViewerHandle } from '@toolpath/viewer'
import { DEFAULT_ASSEMBLY_TOOLS } from '../estimate/viewer-toolbar-controls'
import { AssemblyTools, type AssemblyExplodeButton } from './assembly-tools'
import '../../test/helpers/ui-matchers'

/*
  Assembly mode's bar, with the package's own toolbar buttons: what is on it, what each says, and
  what each click calls.
*/

const viewerRef = createRef<ViewerHandle>() as { current: ViewerHandle | null }

const bar = (
  explode: Partial<AssemblyExplodeButton> = {},
  { state = DEFAULT_ASSEMBLY_TOOLS, onChange = vi.fn() } = {},
) =>
  render(
    <AssemblyTools
      explode={{ pressed: false, disabled: false, onToggle: vi.fn(), ...explode }}
      state={state}
      onChange={onChange}
      viewerRef={viewerRef}
    />,
  )

const action = (name: string) =>
  document.querySelector<HTMLButtonElement>(`[data-viewer-toolbar-action="${name}"]`)!

describe('assembly mode’s bar', () => {
  it('has Explode, Grid, Axes, Fit, Reset and Top, and nothing done to a part', () => {
    bar()
    const actions = [...document.querySelectorAll('[data-viewer-toolbar-action]')].map((button) =>
      button.getAttribute('data-viewer-toolbar-action'),
    )
    expect(actions).toEqual(['explode', 'grid', 'axes', 'fit', 'reset', 'top'])
  })

  it('presses Explode while apart, says Collapse, and calls through', () => {
    const onToggle = vi.fn()
    bar({ onToggle })
    expect(action('explode')).toHaveAttribute('aria-pressed', 'false')
    expect(action('explode')).toHaveAttribute('aria-label', 'Explode')
    fireEvent.click(action('explode'))
    expect(onToggle).toHaveBeenCalledOnce()
    bar({ pressed: true })
    expect(screen.getByRole('button', { name: 'Collapse' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('disables Explode with fewer than two bodies drawn', () => {
    const onToggle = vi.fn()
    bar({ disabled: true, onToggle })
    expect(action('explode')).toBeDisabled()
    fireEvent.click(action('explode'))
    expect(onToggle).not.toHaveBeenCalled()
  })

  it('turns the grid and axes, each on its own', () => {
    const onChange = vi.fn()
    bar({}, { state: { grid: true, axes: false }, onChange })
    expect(action('grid')).toHaveAttribute('aria-pressed', 'true')
    expect(action('axes')).toHaveAttribute('aria-pressed', 'false')
    fireEvent.click(action('grid'))
    expect(onChange).toHaveBeenLastCalledWith({ grid: false, axes: false })
    fireEvent.click(action('axes'))
    expect(onChange).toHaveBeenLastCalledWith({ grid: true, axes: true })
  })

  it('moves the camera: Fit frames what is drawn, Reset and Top as a part’s bar', () => {
    const camera = { fit: vi.fn(), reset: vi.fn(), setView: vi.fn() }
    viewerRef.current = camera as unknown as ViewerHandle
    bar()
    fireEvent.click(action('fit'))
    fireEvent.click(action('reset'))
    fireEvent.click(action('top'))
    expect(camera.fit).toHaveBeenCalledOnce()
    expect(camera.reset).toHaveBeenCalledOnce()
    expect(camera.setView).toHaveBeenCalledWith('top')
    viewerRef.current = null
  })
})
