import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { parseToolPrice } from './catalog'
import { InlineNumber } from './inline-number'

afterEach(cleanup)

const shown = (commit = vi.fn()) => {
  render(
    <InlineNumber
      cell
      label="Shop rate"
      value="$150.00"
      unit="/hr"
      parsed="150"
      parse={parseToolPrice}
      commit={commit}
    />,
  )
  return commit
}

describe('InlineNumber in a table cell', () => {
  it('rests as text with its unit, not a field', () => {
    shown()
    expect(screen.queryByRole('textbox')).toBeNull()
    expect(screen.getByRole('button', { name: 'Shop rate' }).textContent).toBe('$150.00/hr')
  })

  it('opens on a press, on the figure without its unit or currency, and commits once on Enter', async () => {
    const user = userEvent.setup()
    const commit = shown()
    await user.click(screen.getByRole('button', { name: 'Shop rate' }))
    const field = screen.getByRole<HTMLInputElement>('textbox', { name: 'Shop rate' })
    expect(field.value).toBe('150')
    await user.clear(field)
    await user.type(field, '175.5{Enter}')
    expect(commit).toHaveBeenCalledExactlyOnceWith(175.5)
    expect(screen.queryByRole('textbox')).toBeNull()
  })

  it('discards on Escape, resets on blank, and takes 0 as a value', async () => {
    const user = userEvent.setup()
    const commit = shown()
    await user.click(screen.getByRole('button', { name: 'Shop rate' }))
    await user.type(screen.getByRole('textbox', { name: 'Shop rate' }), '9{Escape}')
    expect(commit).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Shop rate' }))
    await user.clear(screen.getByRole('textbox', { name: 'Shop rate' }))
    await user.keyboard('{Enter}')
    expect(commit).toHaveBeenLastCalledWith(undefined)
    await user.click(screen.getByRole('button', { name: 'Shop rate' }))
    const field = screen.getByRole('textbox', { name: 'Shop rate' })
    await user.clear(field)
    await user.type(field, '0{Enter}')
    expect(commit).toHaveBeenLastCalledWith(0)
  })
})

describe('InlineNumber as a field', () => {
  it('shows the figure with its unit, edits the bare figure, and commits once on Enter', async () => {
    const user = userEvent.setup()
    const commit = vi.fn()
    render(
      <InlineNumber
        label="Feed override"
        value="100"
        unit="%"
        parsed="100"
        parse={parseToolPrice}
        commit={commit}
      />,
    )
    const field = screen.getByRole<HTMLInputElement>('textbox', { name: 'Feed override' })
    expect(field.value).toBe('100%')
    await user.click(field)
    expect(field.value).toBe('100')
    await user.clear(field)
    await user.type(field, '80{Enter}')
    expect(commit).toHaveBeenCalledExactlyOnceWith(80)
  })

  it('discards on Escape', async () => {
    const user = userEvent.setup()
    const commit = vi.fn()
    render(<InlineNumber label="Duration" value="5" parse={parseToolPrice} commit={commit} />)
    await user.type(screen.getByRole('textbox', { name: 'Duration' }), '9{Escape}')
    expect(commit).not.toHaveBeenCalled()
  })
})
