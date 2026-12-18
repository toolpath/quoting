import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ProgramTool } from './catalog'
import { ProgramTools } from './program-tools'

afterEach(cleanup)

const tool = (key: string, library: string): ProgramTool => ({
  key,
  name: `T${key} · ${library} cutter`,
  number: `T${key}`,
  library,
  spec: null,
  outside: false,
  operations: [],
  seconds: 60,
})

const TOOLS = [tool('1', 'Shop'), tool('2', 'Shop'), tool('3', 'Vendor')]

const shown = (props: Partial<Parameters<typeof ProgramTools>[0]> = {}) => {
  const add = vi.fn()
  const pageEscape = vi.fn()
  document.addEventListener('keydown', pageEscape)
  const view = render(
    <ProgramTools
      tools={TOOLS}
      charged={new Map()}
      selected={undefined}
      lit={new Set()}
      currency="USD"
      readOnly={false}
      saving={false}
      pick={() => undefined}
      add={add}
      reveal={() => undefined}
      {...props}
    />,
  )
  return { add, pageEscape, view }
}

describe('adding tool charges', () => {
  it('cancels add mode on Escape before the page handles it, even after the button went away', async () => {
    const user = userEvent.setup()
    const { pageEscape } = shown()
    await user.click(screen.getByRole('button', { name: /Add tools to estimate/ }))
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeTruthy()
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull()
    const escape = pageEscape.mock.calls.map(([event]) => event as KeyboardEvent)
    expect(escape.every((event) => event.defaultPrevented)).toBe(true)
  })

  it('adds the visible ticked tools at the shared price in one batch, and 0 is a price', async () => {
    const user = userEvent.setup()
    const { add } = shown()
    await user.click(screen.getByRole('button', { name: /Add tools to estimate/ }))
    await user.click(screen.getByRole('checkbox', { name: 'Charge for T1 · Shop cutter' }))
    await user.click(screen.getByRole('checkbox', { name: 'Charge for T3 · Vendor cutter' }))
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Add 2' }).disabled).toBe(true)
    await user.type(screen.getByLabelText('Shared tool price'), '0')
    await user.click(screen.getByRole('button', { name: 'Add 2' }))
    expect(add).toHaveBeenCalledExactlyOnceWith([
      { key: '1', name: 'T1 · Shop cutter', price: 0 },
      { key: '3', name: 'T3 · Vendor cutter', price: 0 },
    ])
  })

  it('keeps charged tools fixed and offers no charging when read-only', async () => {
    const user = userEvent.setup()
    const charged = new Map([
      ['1', { id: 'c1', fromTool: '1', patch: { unitPrice: 12.5 } }],
    ]) as unknown as Parameters<typeof ProgramTools>[0]['charged']
    const view = shown({ charged })
    await user.click(screen.getByRole('button', { name: /Add tools to estimate/ }))
    const fixed = screen.getByRole('checkbox', { name: 'Charge for T1 · Shop cutter' })
    expect(fixed.getAttribute('aria-checked') ?? (fixed as HTMLInputElement).checked).toBeTruthy()
    view.view.unmount()
    shown({ readOnly: true })
    expect(screen.queryByRole('button', { name: /Add tools to estimate/ })).toBeNull()
  })
})

describe('the tool list’s fields', () => {
  it('shows only the libraries ticked, by the box or its words', async () => {
    const user = userEvent.setup()
    shown()
    await user.click(screen.getByRole('button', { name: 'Filter by library' }))
    await user.click(screen.getByRole('checkbox', { name: 'Vendor (1)' }))
    expect(screen.queryByRole('button', { name: 'T1 · Shop cutter' })).toBeNull()
    expect(screen.getByRole('button', { name: 'T3 · Vendor cutter' })).toBeTruthy()
    await user.click(screen.getByText('Vendor (1)'))
    expect(screen.getByRole('button', { name: 'T1 · Shop cutter' })).toBeTruthy()
  })

  it('takes a tool’s own price over the shared one, and Enter adds', async () => {
    const user = userEvent.setup()
    const { add } = shown()
    await user.click(screen.getByRole('button', { name: /Add tools to estimate/ }))
    await user.click(screen.getByRole('checkbox', { name: 'Charge for T1 · Shop cutter' }))
    await user.type(screen.getByRole('textbox', { name: 'Shared tool price' }), '5')
    const own = screen.getByRole('textbox', { name: 'Price for T1 · Shop cutter' })
    await user.clear(own)
    await user.type(own, '12.5')
    await user.type(screen.getByRole('textbox', { name: 'Shared tool price' }), '{Enter}')
    // Typing the shared price again would put every tool back on it; Enter alone does not.
    expect(add).toHaveBeenCalledExactlyOnceWith([
      { key: '1', name: 'T1 · Shop cutter', price: 12.5 },
    ])
  })
})
