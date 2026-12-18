import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import { FoldSection, foldStore } from './fold-section'
import '../../test/helpers/ui-matchers'

beforeEach(() => localStorage.clear())

describe('foldStore', () => {
  it('keeps folds as every FoldSection does: one storage, keys and values', () => {
    const folds = foldStore('inspect.')
    expect(folds.read('reach')).toBeUndefined()
    folds.write('reach', false)
    expect(localStorage.getItem('toolpath.fold.inspect.reach')).toBe('closed')
    expect(folds.read('reach')).toBe(false)
    // A FoldSection under the same key opens as the store left it.
    folds.write('reach', true)
    render(
      <FoldSection id="inspect.reach" title="Reach" defaultOpen={false}>
        <p>Inside</p>
      </FoldSection>,
    )
    expect(screen.getByText('Inside')).toBeInTheDocument()
  })
})

describe('FoldSection', () => {
  const section = (openOn: boolean) => (
    <FoldSection id="test.fold" title="Stock" defaultOpen={false} remember={false} openOn={openOn}>
      <p>Inside</p>
    </FoldSection>
  )

  it('opens once as `openOn` turns true, and folds again when asked', () => {
    const { rerender } = render(section(false))
    expect(screen.queryByText('Inside')).toBeNull()
    rerender(section(true))
    expect(screen.getByText('Inside')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Stock/ }))
    rerender(section(true))
    expect(screen.queryByText('Inside')).toBeNull()
  })
})
