import { cleanup, configure } from '@testing-library/react'
import { afterEach, vi } from 'vitest'

configure({ asyncUtilTimeout: 5_000 })

// Testing Library only unmounts between tests on its own when globals are on; they are off here.
afterEach(() => {
  cleanup()
  localStorage.clear()
})

// jsdom lacks the layout and observer APIs the UI kit and panels reach for. Inert stand-ins keep
// components rendering; tests that care about sizes set them explicitly.
class NoopObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
  takeRecords() {
    return []
  }
}
// Typed as possibly missing, as they are in jsdom: the DOM's own types say they are always there.
const observers: Partial<Pick<typeof globalThis, 'ResizeObserver' | 'IntersectionObserver'>> =
  globalThis
const media: Partial<Pick<Window, 'matchMedia'>> = window
const elements: Partial<
  Pick<
    Element,
    'scrollIntoView' | 'hasPointerCapture' | 'setPointerCapture' | 'releasePointerCapture'
  >
> = Element.prototype
observers.ResizeObserver ??= NoopObserver as unknown as typeof ResizeObserver
observers.IntersectionObserver ??= NoopObserver as unknown as typeof IntersectionObserver
// Older code still listens with addListener, so the stand-in keeps it.
const noMediaMatches = (query: string) => ({
  matches: false,
  media: query,
  onchange: null,
  addListener: () => {},
  removeListener: () => {},
  addEventListener: () => {},
  removeEventListener: () => {},
  dispatchEvent: () => false,
})
media.matchMedia ??= noMediaMatches
elements.scrollIntoView ??= vi.fn()
elements.hasPointerCapture ??= () => false
elements.setPointerCapture ??= () => {}
elements.releasePointerCapture ??= () => {}

// jsdom has no PointerEvent, so `fireEvent.pointer*` would lose button and coordinates, and
// Base UI's Switch throws on click. A MouseEvent carrying the pointer fields stands in.
if (typeof globalThis.PointerEvent === 'undefined') {
  class PointerEventPolyfill extends MouseEvent {
    readonly pointerId: number
    readonly pointerType: string
    readonly isPrimary: boolean
    readonly width: number
    readonly height: number
    readonly pressure: number
    constructor(type: string, init: PointerEventInit = {}) {
      super(type, init)
      this.pointerId = init.pointerId ?? 1
      this.pointerType = init.pointerType ?? 'mouse'
      this.isPrimary = init.isPrimary ?? true
      this.width = init.width ?? 1
      this.height = init.height ?? 1
      this.pressure = init.pressure ?? 0
    }
  }
  globalThis.PointerEvent = PointerEventPolyfill as unknown as typeof PointerEvent
}
