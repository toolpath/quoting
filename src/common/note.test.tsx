import { ArrowClockwiseIcon, InfoIcon, WarningIcon } from '@phosphor-icons/react'
import { fireEvent, render, screen } from '@testing-library/react'
import type { ReactElement } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { Note, type NoteKind } from './note'
import '../../test/helpers/ui-matchers'

/** The class of a note's mark: where its colour is. */
const markOf = (kind: NoteKind) => {
  const { container } = render(<Note kind={kind}>Said</Note>)
  return container.querySelector('svg')?.getAttribute('class') ?? ''
}

/** An icon's drawing, whatever its classes: what tells one mark from another. */
const shapeOf = (icon: ReactElement) =>
  render(icon).container.querySelector('svg')?.innerHTML ?? 'none'
const markShapeOf = (kind: NoteKind) => shapeOf(<Note kind={kind}>Said</Note>)

describe('Note', () => {
  it('says its words in gray, never in colour, in either theme', () => {
    render(<Note kind="attention">Wall (Folder 3) loses 1 region</Note>)
    const note = screen.getByText('Wall (Folder 3) loses 1 region').parentElement!
    expect(note.className).toContain('text-gray-600')
    expect(note.className).toContain('dark:text-zinc-300')
    expect(note.className).not.toMatch(/text-(danger|attention|warning)/)
  })

  it('colours the mark only: amber for the workflow, gray else, never red', () => {
    expect(markOf('attention')).toContain('text-attention')
    expect(markOf('hint')).toContain('text-gray-400')
    expect(markOf('failed')).toContain('text-gray-400')
    for (const kind of ['hint', 'attention', 'failed'] as const) {
      expect(markOf(kind)).not.toContain('text-danger')
    }
  })

  it('marks each kind with its own icon: info, warning, retry', () => {
    expect(markShapeOf('hint')).toBe(shapeOf(<InfoIcon />))
    expect(markShapeOf('attention')).toBe(shapeOf(<WarningIcon weight="bold" />))
    expect(markShapeOf('failed')).toBe(shapeOf(<ArrowClockwiseIcon weight="bold" />))
  })

  it('offers its one action, and none without', () => {
    const retry = vi.fn()
    render(
      <Note kind="failed" role="alert" action={{ label: 'Retry', onClick: retry }}>
        Could not read the file’s bodies.
      </Note>,
    )
    expect(screen.getByRole('alert')).toHaveTextContent('Could not read the file’s bodies.')
    // The live region announces the words only: the action is beside it, never inside.
    expect(screen.getByRole('alert').contains(screen.getByRole('button', { name: 'Retry' }))).toBe(
      false,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(retry).toHaveBeenCalledOnce()
  })

  it('has no button when the app has no way out', () => {
    render(<Note kind="hint">Choose the machine.</Note>)
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('links its documentation after the words, outside what is announced', () => {
    render(
      <Note kind="failed" role="alert" docs="troubleshooting#part-failed">
        Toolpath could not calculate the part.
      </Note>,
    )
    const link = screen.getByRole('link', { name: 'Learn more' })
    expect(link).toHaveAttribute(
      'href',
      'https://toolpath.github.io/quoting/troubleshooting#part-failed',
    )
    expect(screen.getByRole('alert')).toHaveTextContent('Toolpath could not calculate the part.')
    expect(screen.getByRole('alert').contains(link)).toBe(false)
  })
})
