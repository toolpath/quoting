import { act, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AnnouncerProvider } from './announcer'
import { FlashChip, type Flash } from './flash-chip'
import '../../test/helpers/ui-matchers'

/** The chip's box as a browser would lay it out: 200 by 24 px. */
const CHIP = { width: 200, height: 24 }

const flash = (at: Flash['at']): Flash => ({ text: 'Not a CAD file', at, key: 1 })

const chip = () => screen.getByText('Not a CAD file')

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
    () => new DOMRect(0, 0, CHIP.width, CHIP.height),
  )
  vi.stubGlobal('innerWidth', 1024)
  vi.stubGlobal('innerHeight', 768)
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('FlashChip', () => {
  it('sits centred just above the pointer, at most 18rem wide', () => {
    render(<FlashChip flash={flash({ x: 500, y: 300 })} />)
    expect(chip()).toHaveClass('max-w-[18rem]')
    expect(chip().style.left).toBe(`${500 - CHIP.width / 2}px`)
    expect(chip().style.top).toBe(`${300 - 10 - CHIP.height}px`)
  })

  it('stays inside the window near its left and right edges', () => {
    const { rerender } = render(<FlashChip flash={flash({ x: 1015, y: 300 })} />)
    expect(chip().style.left).toBe(`${1024 - 8 - CHIP.width}px`)
    rerender(<FlashChip flash={flash({ x: 4, y: 300 })} />)
    expect(chip().style.left).toBe('8px')
  })

  it('goes below the pointer near the top of the window', () => {
    render(<FlashChip flash={flash({ x: 500, y: 12 })} />)
    expect(Number.parseFloat(chip().style.top)).toBeGreaterThan(12)
  })

  it('is said through the app’s live region, as a chip mounted with its words is not', () => {
    vi.useFakeTimers()
    render(
      <AnnouncerProvider>
        <FlashChip flash={flash(null)} />
      </AnnouncerProvider>,
    )
    act(() => {
      vi.advanceTimersByTime(300)
    })
    const region = screen
      .getAllByRole('status')
      .find((each) => each.getAttribute('aria-live') === 'polite')
    expect(region).toHaveTextContent('Not a CAD file')
  })
})
