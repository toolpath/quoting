import { act, fireEvent } from '@testing-library/react'
import { vi } from 'vitest'

/*
  Driving dnd-kit drags in jsdom, for the plan tree's tests, the plan page's and the quote's lanes.
*/

/**
 * jsdom lays nothing out, so each folder's row named in `bands` is given a band of the window to be
 * dropped on — 30px tall from its top — and everything else no size at all. The lifted copy under
 * the pointer (the overlay's ghost, the one thing grabbing) starts where the `carried` folder is, as
 * in a browser. Restore the spy it answers once the drag is done.
 */
export const layOutRows = (bands: Record<string, number>, carried: string) =>
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    // The tree itself: everywhere the bands are, and a little round them.
    if (this.hasAttribute('data-plan-tree')) {
      const bottom = Math.max(...Object.values(bands)) + 100
      return {
        x: 0,
        y: -20,
        top: -20,
        left: 0,
        right: 300,
        bottom,
        width: 300,
        height: bottom + 20,
        toJSON: () => ({}),
      }
    }
    const overlay = this.classList.contains('cursor-grabbing')
    const id = overlay
      ? carried
      : (this.getAttribute('data-setup-row') ?? this.getAttribute('data-folder-row') ?? '')
    const top = id in bands ? bands[id]! : -1000
    const [width, height] = id in bands ? [200, 30] : [0, 0]
    return {
      x: 0,
      y: top,
      top,
      left: 0,
      right: width,
      bottom: top + height,
      width,
      height,
      toJSON: () => ({}),
    }
  })

/** Fire an event in an asynchronous `act`, so what it starts settles before the next step. */
const fireSettled = (fire: () => unknown) =>
  act(() => {
    fire()
    return Promise.resolve()
  })

/**
 * Press on an element at a height, carry it past the few pixels that make a drag, on to a point,
 * and let go.
 */
export const dragTo = async (from: Element, startY: number, to: { x?: number; y: number }) => {
  const x = 10 + (to.x ?? 0)
  await fireSettled(() => fireEvent.mouseDown(from, { button: 0, clientX: 10, clientY: startY }))
  await fireSettled(() => fireEvent.mouseMove(document, { clientX: 10, clientY: startY + 8 }))
  await fireSettled(() => fireEvent.mouseMove(document, { clientX: x, clientY: to.y }))
  await fireSettled(() => fireEvent.mouseUp(document, { clientX: x, clientY: to.y }))
  await waitOutClickBlock()
}

/**
 * dnd-kit swallows the click that ends a drag for 50ms (a capture listener on document, removed by
 * a timer): wait it out, as a person's next click would, so it can't eat this test's or the next's.
 */
export const waitOutClickBlock = () => act(() => new Promise<void>((done) => setTimeout(done, 50)))
