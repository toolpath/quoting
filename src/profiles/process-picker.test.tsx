import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import '../../test/helpers/ui-matchers'
import type { ProcessSummary } from '../api'
import { ProcessPicker } from './process-picker'
import { loaded } from './test-support'

const process = (id: string): ProcessSummary => ({
  id,
  name: id,
  isDefault: false,
  materialId: null,
  machineProfileId: null,
  toolCrib: [],
  stockProfileId: null,
  dfmRuleSetIds: [],
  names: {
    material: null,
    machine: null,
    implicitLibraries: [],
    explicitLibraries: 0,
    stock: null,
    dfmRuleSets: [],
  },
})
const PROCESSES = loaded([process('3-axis aluminium'), process('5-axis titanium')])

const renderPicker = (value: string | null) => {
  const onChoose = vi.fn()
  render(<ProcessPicker value={value} processes={PROCESSES} onChoose={onChoose} />)
  return onChoose
}

describe('ProcessPicker', () => {
  it('shows the process chosen, and hands back the one picked, offering no None', async () => {
    const onChoose = renderPicker('3-axis aluminium')
    const picker = screen.getByRole('button', { name: 'Process' })
    expect(picker).toHaveTextContent('3-axis aluminium')
    await userEvent.click(picker)
    expect(screen.queryByRole('option', { name: 'None' })).not.toBeInTheDocument()
    await userEvent.click(await screen.findByRole('option', { name: '5-axis titanium' }))
    expect(onChoose).toHaveBeenCalledExactlyOnceWith(PROCESSES.profiles[1])
  })

  it('reads as none chosen for no process', () => {
    renderPicker(null)
    expect(screen.getByRole('button', { name: 'Process' })).toHaveTextContent('Choose a process')
  })

  it('reads a deleted process as none chosen', () => {
    renderPicker('deleted')
    expect(screen.getByRole('button', { name: 'Process' })).toHaveTextContent('Choose a process')
  })

  it('says its list failed to load as a note, with Retry, as the other pickers do', async () => {
    const reload = vi.fn()
    render(
      <ProcessPicker
        value={null}
        processes={{ ...loaded([]), error: 'Could not load processes', reload }}
        onChoose={vi.fn()}
      />,
    )
    const said = screen.getByText('Could not load processes').closest('[data-note]')
    expect(said?.getAttribute('data-note')).toBe('failed')
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(reload).toHaveBeenCalledOnce()
  })
})
