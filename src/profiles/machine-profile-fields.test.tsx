import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { ApiError, type MachineProfileInput } from '../api'
import {
  MachineProfileFields,
  processesOrTiltRefusal,
  tiltRefusal,
  toggledProcess,
} from './machine-profile-fields'
import '../../test/helpers/ui-matchers'

const MACHINE: MachineProfileInput = {
  name: 'DMU 50',
  maxRpm: 12000,
  toolChangeSeconds: 4,
  processes: ['3axis', '3+2'],
  maxTiltDeg: 110,
}

const toggle = (name: string) => screen.getByRole('button', { name })

describe('MachineProfileFields, processes', () => {
  it('shows 3 axis and 3+2 as toggles, on where the machine runs them, and nothing else', () => {
    render(<MachineProfileFields value={MACHINE} onChange={vi.fn()} />)
    const group = screen.getByRole('group', { name: 'Processes' })
    expect(group.querySelectorAll('button')).toHaveLength(2)
    expect(toggle('3 axis').getAttribute('aria-pressed')).toBe('true')
    expect(toggle('3+2').getAttribute('aria-pressed')).toBe('true')
    expect(screen.queryByText(/3\+1|Turning/)).toBeNull()
  })

  it('turns 3+2 off, keeping the tilt typed for turning it on again', async () => {
    const onChange = vi.fn()
    const { rerender } = render(<MachineProfileFields value={MACHINE} onChange={onChange} />)
    const user = userEvent.setup()
    await user.click(toggle('3+2'))
    expect(onChange).toHaveBeenLastCalledWith({ ...MACHINE, processes: ['3axis'] })
    const milling = { ...MACHINE, processes: ['3axis' as const] }
    rerender(<MachineProfileFields value={milling} onChange={onChange} />)
    expect(screen.queryByLabelText(/^Max tilt/)).toBeNull()
    await user.click(toggle('3+2'))
    expect(onChange).toHaveBeenLastCalledWith({ ...milling, processes: ['3axis', '3+2'] })
    // One that states none starts at 90°.
    rerender(<MachineProfileFields value={{ ...milling, maxTiltDeg: null }} onChange={onChange} />)
    await user.click(toggle('3+2'))
    expect(onChange).toHaveBeenLastCalledWith({
      ...milling,
      processes: ['3axis', '3+2'],
      maxTiltDeg: 90,
    })
  })

  it('shows the tilt while 3+2 is on: 90° for a machine that states none', () => {
    render(<MachineProfileFields value={{ ...MACHINE, maxTiltDeg: null }} onChange={vi.fn()} />)
    expect(screen.getByLabelText(/^Max tilt/)).toHaveValue('90')
  })

  it('keeps the last process on: it can’t be turned off, and says why to the keyboard', async () => {
    const onChange = vi.fn()
    render(
      <MachineProfileFields
        value={{ ...MACHINE, processes: ['3axis'], maxTiltDeg: null }}
        onChange={onChange}
      />,
    )
    // Focusable, so its reason is reached by keyboard: described by it, and a press does nothing.
    expect(toggle('3 axis').matches(':disabled')).toBe(false)
    expect(toggle('3 axis')).toHaveAttribute('aria-disabled', 'true')
    const reason = toggle('3 axis').getAttribute('aria-describedby')
    expect(reason && document.getElementById(reason)).toHaveTextContent(
      'Keep at least one process on',
    )
    await userEvent.setup().click(toggle('3 axis'))
    expect(onChange).not.toHaveBeenCalled()
    expect(toggle('3+2')).not.toHaveAttribute('aria-disabled')
  })

  it('starts a machine saved before processes with both', () => {
    const { processes: _processes, ...older } = MACHINE
    render(<MachineProfileFields value={older} onChange={vi.fn()} />)
    expect(toggle('3 axis').getAttribute('aria-pressed')).toBe('true')
    expect(toggle('3+2').getAttribute('aria-pressed')).toBe('true')
  })

  it('says the server’s refusal at the processes and tilt', () => {
    render(<MachineProfileFields value={MACHINE} onChange={vi.fn()} refused="Choose a process." />)
    expect(screen.getByRole('alert')).toHaveTextContent('Choose a process.')
  })
})

describe('machine processes and tilt, checked and on the wire', () => {
  it('toggles one process, keeping their order', () => {
    expect(toggledProcess(['3+2'], '3axis')).toEqual(['3axis', '3+2'])
    expect(toggledProcess(['3axis', '3+2'], '3axis')).toEqual(['3+2'])
  })

  it('takes a 3+2 machine’s tilt above 0° and at most 180°, and any tilt of one without', () => {
    expect(tiltRefusal(MACHINE)).toBeNull()
    expect(tiltRefusal({ ...MACHINE, maxTiltDeg: 180 })).toBeNull()
    expect(tiltRefusal({ ...MACHINE, maxTiltDeg: 0 })).toBe(
      'Give a max tilt above 0° and at most 180°.',
    )
    expect(tiltRefusal({ ...MACHINE, maxTiltDeg: 181 })).not.toBeNull()
    expect(tiltRefusal({ ...MACHINE, processes: ['3axis'], maxTiltDeg: 0 })).toBeNull()
  })

  it('takes invalid_processes and invalid_tilt as the fields’ own refusals', () => {
    const refused = new ApiError('Choose a process.', 400, { error: 'invalid_processes' })
    expect(processesOrTiltRefusal(refused)).toBe('Choose a process.')
    expect(processesOrTiltRefusal(new ApiError('Tilt.', 400, { error: 'invalid_tilt' }))).toBe(
      'Tilt.',
    )
    expect(processesOrTiltRefusal(new ApiError('No.', 400, { error: 'invalid_name' }))).toBeNull()
  })
})
