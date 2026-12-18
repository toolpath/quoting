import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it } from 'vitest'
import { ResizablePanel } from './resizable-panel'
import '../../test/helpers/ui-matchers'

/** Give an element a laid-out height, which jsdom never measures. */
const laidOut = (element: Element, height: number) => {
  Object.defineProperty(element, 'clientHeight', { value: height, configurable: true })
  Object.defineProperty(element, 'getBoundingClientRect', {
    value: () => ({ height, width: 320, top: 0, left: 0, right: 320, bottom: height }),
    configurable: true,
  })
}

const panel = (props: Partial<Parameters<typeof ResizablePanel>[0]> = {}) => (
  <ResizablePanel id="t" side="right" defaultWidth={320} minWidth={260} maxWidth={640} {...props}>
    <div>panel</div>
  </ResizablePanel>
)
const frame = () => screen.getByText('panel').parentElement!

/** The size the panel left in storage. */
const storedSize = () => JSON.parse(localStorage.getItem('toolpath.panel.t')!) as { width: number }

beforeEach(() => {
  localStorage.clear()
  HTMLElement.prototype.setPointerCapture = () => undefined
  HTMLElement.prototype.releasePointerCapture = () => undefined
})

describe('ResizablePanel', () => {
  it('grows into the room its slot leaves beside its column siblings, not just its parent’s height', () => {
    render(
      <div data-panel-room style={{ display: 'flex' }}>
        <div style={{ display: 'flex', flexDirection: 'column', rowGap: '12px' }}>
          {panel()}
          <div>sibling</div>
        </div>
      </div>,
    )
    const slot = screen.getByText('panel').closest('[data-panel-room]')!
    laidOut(slot, 600)
    laidOut(screen.getByText('sibling'), 150)
    // The column is content-sized: as tall as the panel and its sibling, no taller.
    laidOut(frame().parentElement!, 350)
    laidOut(frame(), 200)
    const handle = screen.getByRole('separator', { name: 'Resize height' })
    fireEvent.pointerDown(handle, { button: 0, clientX: 0, clientY: 0, pointerId: 1 })
    fireEvent.pointerMove(handle, { clientX: 0, clientY: 150, pointerId: 1 })
    expect(frame().style.height).toBe('350px')
    // Past the room — the slot less the sibling and the gap — it stops.
    fireEvent.pointerMove(handle, { clientX: 0, clientY: 600, pointerId: 1 })
    expect(frame().style.height).toBe(`${600 - 150 - 12}px`)
    fireEvent.pointerUp(handle, { pointerId: 1 })
  })

  it('sized across only: the side handle alone, clicks through the frame, no height remembered', () => {
    render(panel({ widthOnly: true }))
    expect(screen.queryByRole('separator', { name: 'Resize height' })).toBeNull()
    expect(screen.queryByRole('separator', { name: 'Resize' })).toBeNull()
    expect(frame()).toHaveClass('pointer-events-none', 'h-full')
    const handle = screen.getByRole('separator', { name: 'Resize width' })
    expect(handle).toHaveClass('pointer-events-auto')
    laidOut(frame(), 500)
    fireEvent.pointerDown(handle, { button: 0, clientX: 0, clientY: 0, pointerId: 1 })
    fireEvent.pointerMove(handle, { clientX: -80, clientY: 300, pointerId: 1 })
    fireEvent.pointerUp(handle, { pointerId: 1 })
    expect(frame().style.height).toBe('')
    expect(JSON.parse(localStorage.getItem('toolpath.panel.t')!)).toEqual({
      width: 320 + 80,
      height: null,
    })
  })

  it('draws no narrower than a raised minimum, and goes back to the width left once it drops', () => {
    localStorage.setItem('toolpath.panel.t', JSON.stringify({ width: 320, height: null }))
    const { rerender } = render(panel({ widthOnly: true, minWidth: 400 }))
    expect(frame().style.width).toBe('400px')
    rerender(panel({ widthOnly: true, minWidth: 260 }))
    expect(frame().style.width).toBe('320px')
  })

  it('remembers the default on a reset under a raised minimum, not the minimum', () => {
    localStorage.setItem('toolpath.panel.t', JSON.stringify({ width: 500, height: null }))
    const { rerender } = render(panel({ widthOnly: true, minWidth: 400 }))
    fireEvent.doubleClick(screen.getByRole('separator', { name: 'Resize width' }))
    expect(frame().style.width).toBe('400px')
    expect(storedSize().width).toBe(320)
    rerender(panel({ widthOnly: true, minWidth: 260 }))
    expect(frame().style.width).toBe('320px')
  })

  it('keeps the width left when a drag ends against a raised minimum, and takes one off it', () => {
    localStorage.setItem('toolpath.panel.t', JSON.stringify({ width: 320, height: null }))
    const { rerender } = render(panel({ widthOnly: true, minWidth: 400 }))
    const handle = screen.getByRole('separator', { name: 'Resize width' })
    Object.defineProperty(frame(), 'getBoundingClientRect', {
      value: () => ({ height: 500, width: 400, top: 0, left: 0, right: 400, bottom: 500 }),
      configurable: true,
    })
    // Toward the edge, narrower: held at the minimum, so the width left stays.
    fireEvent.pointerDown(handle, { button: 0, clientX: 0, clientY: 0, pointerId: 1 })
    fireEvent.pointerMove(handle, { clientX: 60, clientY: 0, pointerId: 1 })
    fireEvent.pointerUp(handle, { pointerId: 1 })
    expect(frame().style.width).toBe('400px')
    expect(storedSize().width).toBe(320)
    rerender(panel({ widthOnly: true, minWidth: 260 }))
    expect(frame().style.width).toBe('320px')
    // Wider than the minimum: that is the width left.
    rerender(panel({ widthOnly: true, minWidth: 400 }))
    fireEvent.pointerDown(handle, { button: 0, clientX: 0, clientY: 0, pointerId: 1 })
    fireEvent.pointerMove(handle, { clientX: -50, clientY: 0, pointerId: 1 })
    fireEvent.pointerUp(handle, { pointerId: 1 })
    expect(storedSize().width).toBe(450)
  })

  it('sized across only, draws no height an older build left in storage', () => {
    localStorage.setItem('toolpath.panel.t', JSON.stringify({ width: 320, height: 240 }))
    render(panel({ widthOnly: true }))
    expect(frame().style.height).toBe('')
  })

  it('keeps the width left when a key steps against a raised minimum, and moves off it', () => {
    localStorage.setItem('toolpath.panel.t', JSON.stringify({ width: 320, height: null }))
    render(panel({ widthOnly: true, minWidth: 400 }))
    const handle = screen.getByRole('separator', { name: 'Resize width' })
    fireEvent.keyDown(handle, { key: 'ArrowRight' })
    expect(storedSize().width).toBe(320)
    fireEvent.keyDown(handle, { key: 'ArrowLeft' })
    expect(storedSize().width).toBeGreaterThan(400)
  })

  it('says on hover that a double-click resets, in a tooltip and not a native title', async () => {
    render(panel({ widthOnly: true }))
    const handle = screen.getByRole('separator', { name: 'Resize width' })
    expect(handle).not.toHaveAttribute('title')

    await userEvent.hover(handle.querySelector('[data-trigger]')!)
    expect(await screen.findByText('Resize width — double-click to reset')).toBeInTheDocument()
  })
})
