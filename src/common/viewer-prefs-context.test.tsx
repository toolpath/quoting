import { act, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import '../../test/helpers/ui-matchers'
import { ViewerPrefsProvider, useViewerPrefs, type ViewerPrefs } from './viewer-prefs-context'

/** What the provider gives, written out, and its setter kept for the test to call. */
const seen: { update: ((change: Partial<ViewerPrefs>) => void) | null } = { update: null }
const Reader = () => {
  const { prefs, update } = useViewerPrefs()
  seen.update = update
  return <p>{`${prefs.controls} ${prefs.freeOrbit ? 'free' : 'constrained'}`}</p>
}
const load = () =>
  render(
    <ViewerPrefsProvider>
      <Reader />
    </ViewerPrefsProvider>,
  )
const store = (value: unknown) =>
  localStorage.setItem('viewerPrefs', typeof value === 'string' ? value : JSON.stringify(value))

beforeEach(() => localStorage.clear())
afterEach(() => vi.restoreAllMocks())

describe('ViewerPrefsProvider', () => {
  it('opens on the CAD Viewer’s defaults, Toolpath and free orbit, with nothing saved', () => {
    load()
    expect(screen.getByText('toolpath free')).toBeInTheDocument()
  })

  it('reads what this browser saved', () => {
    store({ controls: 'solidworks', freeOrbit: false })
    load()
    expect(screen.getByText('solidworks constrained')).toBeInTheDocument()
  })

  it('keeps each field it can read and defaults the rest', () => {
    store({ controls: 'catia', freeOrbit: false })
    const { unmount } = load()
    expect(screen.getByText('toolpath constrained')).toBeInTheDocument()
    unmount()

    store({ controls: 'onshape', freeOrbit: 'no' })
    load()
    expect(screen.getByText('onshape free')).toBeInTheDocument()
  })

  it('falls back to the defaults for something it cannot read at all', () => {
    store('{not json')
    const { unmount } = load()
    expect(screen.getByText('toolpath free')).toBeInTheDocument()
    unmount()

    store(['fusion'])
    load()
    expect(screen.getByText('toolpath free')).toBeInTheDocument()
  })

  it('applies a change at once and keeps it for the next visit', () => {
    const { unmount } = load()
    act(() => seen.update?.({ controls: 'fusion' }))
    act(() => seen.update?.({ freeOrbit: false }))
    expect(screen.getByText('fusion constrained')).toBeInTheDocument()
    unmount()

    load()
    expect(screen.getByText('fusion constrained')).toBeInTheDocument()
  })

  it('still works, for this visit, where the browser keeps nothing', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    load()
    expect(screen.getByText('toolpath free')).toBeInTheDocument()
    act(() => seen.update?.({ controls: 'inventor' }))
    expect(screen.getByText('inventor free')).toBeInTheDocument()
  })
})
