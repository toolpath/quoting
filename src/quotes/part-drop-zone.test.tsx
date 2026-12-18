import { createEvent, fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { PartDropZone } from './part-drop-zone'

const zone = () => screen.getByTestId('part-drop-zone')

/** Drops files on the zone, as the browser does: a drop event carrying them. */
const drop = (...files: Array<File>) => {
  const event = createEvent.drop(zone())
  Object.defineProperty(event, 'dataTransfer', { value: { types: ['Files'], files } })
  // jsdom has no DragEvent, so the plain event is given the pointer's place by hand.
  Object.defineProperties(event, { clientX: { value: 30 }, clientY: { value: 40 } })
  fireEvent(zone(), event)
}

const renderZone = (disabled = false) => {
  const props = { onFiles: vi.fn(), onRejected: vi.fn() }
  render(
    <PartDropZone disabled={disabled} {...props}>
      <p>No Parts</p>
    </PartDropZone>,
  )
  return props
}

describe('PartDropZone', () => {
  it('hands on the CAD files dropped, leaving out anything else', () => {
    const props = renderZone()
    const step = new File(['solid'], 'bracket.STEP')
    drop(step, new File(['%PDF'], 'drawing.pdf'))
    expect(props.onFiles).toHaveBeenCalledWith([step])
  })

  it('says so, with where it landed, when nothing dropped is a CAD file', () => {
    const props = renderZone()
    drop(new File(['%PDF'], 'drawing.pdf'))
    expect(props.onFiles).not.toHaveBeenCalled()
    expect(props.onRejected).toHaveBeenCalledWith({ x: 30, y: 40 })
  })

  it('takes nothing when disabled', () => {
    const props = renderZone(true)
    drop(new File(['solid'], 'bracket.step'))
    expect(props.onFiles).not.toHaveBeenCalled()
    expect(props.onRejected).not.toHaveBeenCalled()
  })
})
