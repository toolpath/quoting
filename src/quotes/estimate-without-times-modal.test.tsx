import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import '../../test/helpers/ui-matchers'
import { EstimateWithoutTimesModal } from './estimate-without-times-modal'

describe('EstimateWithoutTimesModal', () => {
  it('offers the previous estimate or a blank one', async () => {
    const onChoose = vi.fn()
    render(
      <EstimateWithoutTimesModal busy={false} error={null} onChoose={onChoose} onClose={vi.fn()} />,
    )
    await userEvent.click(screen.getByRole('button', { name: 'Use previous estimate' }))
    await userEvent.click(screen.getByRole('button', { name: 'Start blank' }))
    expect(onChoose.mock.calls).toEqual([['previous'], ['blank']])
  })

  it('holds the choices while one is on its way, and says why it failed', () => {
    render(
      <EstimateWithoutTimesModal
        busy
        error="This part is no longer waiting on its machining times."
        onChoose={vi.fn()}
        onClose={vi.fn()}
      />,
    )
    expect(screen.getByRole('button', { name: 'Use previous estimate' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Start blank' })).toBeDisabled()
    expect(
      screen.getByText('This part is no longer waiting on its machining times.'),
    ).toBeInTheDocument()
  })
})
