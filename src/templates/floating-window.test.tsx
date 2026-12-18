// @vitest-environment jsdom
import { act, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FloatingWindow, keepOnScreen } from './floating-window'

// The kit's package entry cannot be imported by Node's ESM resolver, so its buttons are stand-ins.
vi.mock('@toolpath/ui', () => ({
  Button: ({ variant: _variant, ...props }: { variant?: string; children: ReactNode }) => (
    <button {...props} />
  ),
  cn: (...names: Array<string | false | undefined>) => names.filter(Boolean).join(' '),
  IconButton: ({ variant: _variant, ...props }: { variant?: string; children: ReactNode }) => (
    <button {...props} />
  ),
}))

describe('keepOnScreen', () => {
  const viewport = { x: 1000, y: 800 }

  it('leaves a window anywhere its title bar can still be caught', () => {
    expect(keepOnScreen({ x: 300, y: 200 }, 350, viewport)).toEqual({ x: 300, y: 200 })
    expect(keepOnScreen({ x: -1000, y: -50 }, 350, viewport)).toEqual({ x: -302, y: 0 })
    expect(keepOnScreen({ x: 5000, y: 5000 }, 350, viewport)).toEqual({ x: 952, y: 752 })
  })
})

describe('FloatingWindow', () => {
  const { setPointerCapture, hasPointerCapture } = HTMLElement.prototype
  const { innerHeight } = window
  let container: HTMLDivElement
  let root: Root

  beforeEach(() => {
    container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
    // jsdom has no pointer capture; the window only needs to know the drag is its own.
    HTMLElement.prototype.setPointerCapture = vi.fn()
    HTMLElement.prototype.hasPointerCapture = vi.fn(() => true)
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
    HTMLElement.prototype.setPointerCapture = setPointerCapture
    HTMLElement.prototype.hasPointerCapture = hasPointerCapture
    window.innerHeight = innerHeight
  })

  const pointer = (target: Element, type: string, x: number, y: number, button = 0) =>
    act(() => {
      target.dispatchEvent(new MouseEvent(type, { bubbles: true, clientX: x, clientY: y, button }))
    })

  const show = () =>
    act(() =>
      root.render(
        <FloatingWindow title="Custom color" submitLabel="OK" onSubmit={vi.fn()} onClose={vi.fn()}>
          <p>Body</p>
        </FloatingWindow>,
      ),
    )

  const frame = () => {
    const element = document.querySelector('[role="dialog"]') as HTMLFormElement
    element.getBoundingClientRect = () => ({ left: 100, top: 50 }) as DOMRect
    return element
  }

  it('moves back into reach when the browser window gets smaller', async () => {
    show()
    const title = frame().querySelector('h2') as HTMLElement
    pointer(title, 'pointerdown', 110, 60)
    pointer(title, 'pointermove', 900, 700)
    expect(frame().style.top).toBe('690px')
    act(() => {
      window.innerHeight = 400
      window.dispatchEvent(new Event('resize'))
    })
    expect(frame().style.top).toBe('352px')
  })

  it('does not start a drag on a right-click', async () => {
    show()
    const title = frame().querySelector('h2') as HTMLElement
    pointer(title, 'pointerdown', 110, 60, 2)
    expect(frame().style.left).toBe('')
  })

  it('moves with its title bar, keeping the grip under the pointer', async () => {
    act(() =>
      root.render(
        <FloatingWindow title="Custom color" submitLabel="OK" onSubmit={vi.fn()} onClose={vi.fn()}>
          <p>Body</p>
        </FloatingWindow>,
      ),
    )
    const frame = document.querySelector('[role="dialog"]') as HTMLFormElement
    frame.getBoundingClientRect = () => ({ left: 100, top: 50 }) as DOMRect
    const title = frame.querySelector('h2') as HTMLElement
    pointer(title, 'pointerdown', 110, 60)
    pointer(title, 'pointermove', 210, 160)
    expect(frame.style.left).toBe('200px')
    expect(frame.style.top).toBe('150px')
    expect(frame.className).not.toContain('-translate-x-1/2')
  })

  it('does not start a drag from the close button, which closes it', async () => {
    const onClose = vi.fn()
    act(() =>
      root.render(
        <FloatingWindow title="Custom color" submitLabel="OK" onSubmit={vi.fn()} onClose={onClose}>
          <p>Body</p>
        </FloatingWindow>,
      ),
    )
    const close = document.querySelector('button[aria-label="Close"]') as HTMLButtonElement
    pointer(close, 'pointerdown', 10, 10)
    act(() => close.click())
    expect((document.querySelector('[role="dialog"]') as HTMLElement).style.left).toBe('')
    expect(onClose).toHaveBeenCalledOnce()
  })
})
