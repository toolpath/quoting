import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ComponentProps } from 'react'
import { describe, expect, it, vi } from 'vitest'
import type { AssemblyBody } from '../api'
import {
  StockBodyPicker,
  stockBodyChoices,
  stockBodyLabel,
  takesStockBody,
  withHeldStock,
} from './stock-body-picker'
import '../../test/helpers/ui-matchers'

/*
  A part of a split assembly cut from another body of its file: the choices, whose counts they come
  off, the part's own body and another part's stock never offered, and a choice handed back as the
  stock to hold — nothing written.
*/

const PARTS = [
  { id: 'bracket', name: 'Bracket' },
  { id: 'blank', name: 'Blank' },
  { id: 'bolt', name: 'Bolt' },
]
const body = (index: number, partId: string, extra: Partial<AssemblyBody> = {}): AssemblyBody => ({
  index,
  name: `Body ${index + 1}`,
  shapeIndex: index,
  partId,
  marked: true,
  made: true,
  ownPartId: null,
  stockFor: [],
  placements: [],
  meshStatus: null,
  meshJobId: null,
  ...extra,
})
/** Bracket's own body 0, the blank's body 1, and a copy of the bolt already the blank's stock. */
const BODIES: Array<AssemblyBody> = [
  body(0, 'bracket', { name: 'Bracket', ownPartId: 'bracket' }),
  body(1, 'blank', { name: 'Blank', ownPartId: 'blank' }),
  body(2, 'bolt', { stockFor: ['blank'] }),
]

const show = (props: Partial<ComponentProps<typeof StockBodyPicker>> = {}) => {
  const all: ComponentProps<typeof StockBodyPicker> = {
    stockBodies: { partId: 'bracket', parts: PARTS, bodies: BODIES, error: null, offered: true },
    value: null,
    disabled: false,
    onChoose: vi.fn(),
    ...props,
  }
  render(<StockBodyPicker {...all} />)
  return all
}

const picker = () => screen.getByRole('combobox', { name: 'Body' })
const pick = async (option: RegExp) => {
  await userEvent.click(picker())
  await userEvent.click(await screen.findByRole('option', { name: option }))
}

describe('stockBodyChoices', () => {
  it('offers each body, its own and another part’s stock disabled, each saying why or whose count it comes off', () => {
    expect(stockBodyChoices(BODIES, 'bracket', PARTS)).toEqual([
      { index: 0, label: 'Bracket', note: 'This part’s own body', disabled: true },
      { index: 1, label: 'Blank', note: 'Comes off Blank’s count', disabled: false },
      { index: 2, label: 'Body 3', note: 'Stock for Blank', disabled: true },
    ])
  })

  it('never offers another copy of the part’s own shape', () => {
    const copies = [body(0, 'bolt', { ownPartId: 'bolt' }), body(1, 'bolt'), body(2, 'blank')]
    expect(stockBodyChoices(copies, 'bolt', PARTS)).toEqual([
      { index: 0, label: 'Body 1', note: 'This part’s own body', disabled: true },
      { index: 1, label: 'Body 2', note: 'Same shape as this part', disabled: true },
      { index: 2, label: 'Body 3', note: 'Comes off Blank’s count', disabled: false },
    ])
  })

  it('offers the body the part is cut from already, saying whose count it comes off', () => {
    const chosen = [body(1, 'blank', { stockFor: ['bracket'] })]
    expect(stockBodyChoices(chosen, 'bracket', PARTS)[0]).toEqual({
      index: 1,
      label: 'Body 2',
      note: 'Comes off Blank’s count',
      disabled: false,
    })
  })
})

describe('the bodies as the parts’ drafts hold them', () => {
  it('moves each part held to the body it holds, or off any for a policy', () => {
    const held = withHeldStock(
      BODIES,
      new Map([
        ['blank', null],
        ['bracket', 1],
      ]),
    )
    expect(held.map((each) => each.stockFor)).toEqual([[], ['bracket'], []])
    // Taken as held: the body the bracket holds is not taken again, and the bolt's copy is free.
    expect(takesStockBody(held, 'bracket', 1)).toBe(false)
    expect(takesStockBody(held, 'bracket', 2)).toBe(true)
  })

  it('leaves the bodies as read with nothing held', () => {
    expect(withHeldStock(BODIES, new Map())).toBe(BODIES)
  })

  it('names a body by its name, else its place in the file', () => {
    expect(stockBodyLabel(BODIES, 1)).toBe('Blank')
    expect(stockBodyLabel(null, 1)).toBe('Body 2')
  })
})

describe('the stock body picker', () => {
  it('hands back the body chosen as the stock to hold, with its shape', async () => {
    const shown = show()
    await pick(/^Blank/)
    expect(shown.onChoose).toHaveBeenCalledWith({ mode: 'body', bodyIndex: 1, shapeIndex: 1 })
  })

  it('shows the body held, whose count it comes off, and offers no None', async () => {
    show({ value: 1 })
    expect(picker()).toHaveTextContent('Blank')
    expect(screen.getByText('Comes off Blank’s count')).toBeInTheDocument()
    await userEvent.click(picker())
    expect(screen.queryByRole('option', { name: /^None/ })).not.toBeInTheDocument()
  })

  it('says on its tooltip that the stock is applied once a body is chosen, with none yet', async () => {
    show()
    expect(screen.queryByText(/^Choose a body:/)).toBeNull()
    fireEvent.mouseEnter(picker().closest('[data-trigger]')!)
    expect(
      await screen.findByText('Choose a body: it becomes the stock once the plan is applied'),
    ).toBeInTheDocument()
  })

  it('never offers the part’s own body', async () => {
    show()
    await userEvent.click(picker())
    expect(await screen.findByRole('option', { name: /^Bracket/ })).toHaveAttribute(
      'aria-disabled',
      'true',
    )
  })

  it('never offers another part’s stock, saying whose it is', async () => {
    show()
    await userEvent.click(picker())
    const held = await screen.findByRole('option', { name: /^Body 3/ })
    expect(held).toHaveAttribute('aria-disabled', 'true')
    expect(held).toHaveTextContent('Stock for Blank')
  })

  it('never offers a copy of the part’s own shape, saying so', async () => {
    show({
      stockBodies: { partId: 'bolt', parts: PARTS, bodies: BODIES, error: null, offered: true },
    })
    await userEvent.click(picker())
    const copy = await screen.findByRole('option', { name: /^Body 3/ })
    expect(copy).toHaveAttribute('aria-disabled', 'true')
    expect(copy).toHaveTextContent('Same shape as this part')
  })

  it('is read only where the part can’t be changed', () => {
    show({ disabled: true })
    expect(picker()).toBeDisabled()
  })

  it('says why the bodies could not be read', () => {
    show({
      stockBodies: {
        partId: 'bracket',
        parts: PARTS,
        bodies: [],
        error: 'Toolpath could not be reached.',
        offered: true,
      },
    })
    expect(screen.getByRole('alert')).toHaveTextContent('Toolpath could not be reached.')
  })

  it('reads the bodies again on Retry, as a note in gray words (D-74)', async () => {
    const reload = vi.fn()
    show({
      stockBodies: {
        partId: 'bracket',
        parts: PARTS,
        bodies: [],
        error: 'Toolpath could not be reached.',
        reload,
        offered: true,
      },
    })
    const said = screen.getByRole('alert').closest('[data-note]')
    expect(said?.getAttribute('data-note')).toBe('failed')
    expect(said?.className).not.toContain('text-danger')
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(reload).toHaveBeenCalledOnce()
  })

  it('offers no Retry where nothing can read the bodies again', () => {
    show({
      stockBodies: {
        partId: 'bracket',
        parts: PARTS,
        bodies: [],
        error: 'Toolpath could not be reached.',
        offered: true,
      },
    })
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull()
  })
})
