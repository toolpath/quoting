import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import type { DraftSetup } from '@toolpath/plan'
import { FrameSettings, ProcessChoice, SetupSettings, ViseGripFields } from './folder-details'
import '../../test/helpers/ui-matchers'

const up = { x: 0, y: 0, z: 1 }
const side = { x: 1, y: 0, z: 0 }

/** On end, 3+2 held +X: a hole from its own way, two pockets tilted to +Z. */
const SETUP: DraftSetup = {
  id: 's',
  name: 'On end',
  machineProfileId: 'dmu',
  toolCrib: [],
  workholding: 'syntheticVise',
  process: '3+2',
  direction: side,
  features: [{ tag: 'h1' }, { tag: 'p1', direction: up }, { tag: 'p2', direction: up }],
}

const choice = (name: string) => screen.getByRole('radio', { name })

/** Why a choice can't be taken, as it is described. */
const reasonOf = (button: HTMLElement) =>
  document.getElementById(button.getAttribute('aria-describedby') ?? '')?.textContent

describe('ProcessChoice', () => {
  it('offers 3 axis and 3+2 alone, those the setup’s machine runs', () => {
    render(
      <ProcessChoice
        process="3axis"
        processes={['3axis']}
        machineName="DMU 50"
        workholding="syntheticVise"
        onProcess={vi.fn()}
      />,
    )
    expect(screen.getAllByRole('radio').map((each) => each.textContent)).toEqual(['3 axis', '3+2'])
    expect(choice('3 axis').getAttribute('aria-checked')).toBe('true')
    expect(choice('3+2')).toHaveAttribute('aria-disabled', 'true')
    expect(reasonOf(choice('3+2'))).toBe('DMU 50 can’t run this')
    expect(screen.queryByText(/3\+1|Turn/)).toBeNull()
  })

  it('blocks 3+2 on a vacuum table, saying why', async () => {
    const onProcess = vi.fn()
    render(
      <ProcessChoice
        process="3axis"
        processes={null}
        machineName={null}
        workholding="vacuumTable"
        onProcess={onProcess}
      />,
    )
    expect(choice('3+2')).toHaveAttribute('aria-disabled', 'true')
    expect(reasonOf(choice('3+2'))).toBe('A vacuum table doesn’t tilt')
    await userEvent.setup().click(choice('3+2'))
    expect(onProcess).not.toHaveBeenCalled()
  })

  it('takes a process pressed, and none already taken', async () => {
    const onProcess = vi.fn()
    render(
      <ProcessChoice
        process="3axis"
        processes={null}
        machineName={null}
        workholding="syntheticVise"
        onProcess={onProcess}
      />,
    )
    const user = userEvent.setup()
    await user.click(choice('3 axis'))
    expect(onProcess).not.toHaveBeenCalled()
    await user.click(choice('3+2'))
    expect(onProcess).toHaveBeenCalledWith('3+2')
  })
})

describe('SetupSettings', () => {
  it('shows its machine fields, the workholding, the process the machine allows and its Machine Z axis, the part side facing up, with no helper lines', async () => {
    const handlers = { onWorkholding: vi.fn(), onProcess: vi.fn(), onPick: vi.fn() }
    render(
      <SetupSettings
        setup={SETUP}
        machineFields={<p>Machine fields</p>}
        machine={{ name: 'DMU 50', processes: ['3axis', '3+2'] }}
        color={undefined}
        {...handlers}
      />,
    )
    expect(screen.getByText('Machine fields')).toBeInTheDocument()
    expect(screen.getByRole('combobox', { name: 'Workholding' })).toHaveTextContent('Vise')
    expect(choice('3+2').getAttribute('aria-checked')).toBe('true')
    expect(screen.queryByText(/supports\./)).toBeNull()
    expect(screen.getByText('Machine Z axis')).toBeInTheDocument()
    expect(screen.queryByText('Workholding orientation')).toBeNull()
    expect(screen.getByText('Part side facing up')).toBeInTheDocument()
    expect(screen.getByText('+X')).toBeInTheDocument()
    await userEvent.setup().click(screen.getByRole('button', { name: 'Pick on part' }))
    expect(handlers.onPick).toHaveBeenCalled()
  })

  it('flips its Machine Z axis with Flip', async () => {
    const onFlip = vi.fn()
    render(
      <SetupSettings
        setup={{ ...SETUP, process: '3axis' }}
        machineFields={null}
        machine={null}
        color={undefined}
        onFlip={onFlip}
      />,
    )
    await userEvent.setup().click(screen.getByRole('button', { name: 'Flip' }))
    expect(onFlip).toHaveBeenCalled()
  })

  it('offers no Flip on a 3+2 setup: its machine Z is flipped only while picked (Paul)', () => {
    render(
      <SetupSettings
        setup={{ ...SETUP, process: '3+2' }}
        machineFields={null}
        machine={null}
        color={undefined}
        onFlip={vi.fn()}
      />,
    )
    expect(screen.queryByRole('button', { name: 'Flip' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Pick on part' })).toBeInTheDocument()
  })

  it('is read-only without handlers', () => {
    render(
      <SetupSettings
        setup={{ ...SETUP, process: '3axis', direction: up }}
        machineFields={null}
        machine={null}
        color={undefined}
      />,
    )
    // Read-only: nothing to pick or flip with.
    expect(screen.getByRole('button', { name: 'Pick on part' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Flip' })).toBeDisabled()
  })
})

describe('ViseGripFields', () => {
  const grip = (name: string) => screen.getByRole('spinbutton', { name: new RegExp(name) })
  const marked = (field: HTMLElement) => field.closest('[data-invalid]') !== null

  it('shows a vise setup’s grip in mm, Toolpath’s own where it states none; nothing off a vise', () => {
    const settings = (setup: DraftSetup) => (
      <SetupSettings setup={setup} machineFields={null} machine={null} color={undefined} />
    )
    const { rerender } = render(settings({ ...SETUP, process: '3axis', direction: up }))
    expect(grip('Min grip')).toHaveValue('3')
    expect(grip('Max grip')).toHaveValue('10')
    expect(screen.getAllByText('mm')).toHaveLength(2)
    rerender(settings({ ...SETUP, viseGrip: { min: 4, max: 12 } }))
    expect(grip('Min grip')).toHaveValue('4')
    expect(grip('Max grip')).toHaveValue('12')
    for (const workholding of ['thinAir', 'vacuumTable'] as const) {
      rerender(settings({ ...SETUP, process: '3axis', workholding }))
      expect(screen.queryByRole('spinbutton', { name: /grip/ })).toBeNull()
    }
  })

  it('states the pair as shown on leaving a field or Enter, and nothing unchanged', async () => {
    const onViseGrip = vi.fn()
    const { rerender } = render(<ViseGripFields grip={undefined} onViseGrip={onViseGrip} />)
    const user = userEvent.setup()
    await user.click(grip('Min grip'))
    await user.tab()
    expect(onViseGrip).not.toHaveBeenCalled()
    await user.clear(grip('Min grip'))
    await user.type(grip('Min grip'), '4.5')
    await user.tab()
    expect(onViseGrip).toHaveBeenCalledWith({ min: 4.5, max: 10 })
    rerender(<ViseGripFields grip={{ min: 4.5, max: 10 }} onViseGrip={onViseGrip} />)
    await user.clear(grip('Max grip'))
    await user.type(grip('Max grip'), '20{Enter}')
    expect(onViseGrip).toHaveBeenLastCalledWith({ min: 4.5, max: 20 })
  })

  it('marks a pair that is not 0 < min <= max, and states nothing', async () => {
    const onViseGrip = vi.fn()
    render(<ViseGripFields grip={{ min: 4, max: 12 }} onViseGrip={onViseGrip} />)
    const user = userEvent.setup()
    await user.clear(grip('Min grip'))
    await user.type(grip('Min grip'), '13')
    expect(marked(grip('Min grip'))).toBe(false)
    await user.tab()
    expect(marked(grip('Min grip'))).toBe(true)
    expect(marked(grip('Max grip'))).toBe(true)
    await user.clear(grip('Min grip'))
    await user.type(grip('Min grip'), '0{Enter}')
    await user.clear(grip('Max grip'))
    await user.tab()
    expect(onViseGrip).not.toHaveBeenCalled()
  })

  it('shows the grip undone to, never what was typed over it', async () => {
    const onViseGrip = vi.fn()
    const fields = (min: number) => (
      <ViseGripFields grip={{ min, max: 10 }} onViseGrip={onViseGrip} />
    )
    const { rerender } = render(fields(3))
    const user = userEvent.setup()
    await user.clear(grip('Min grip'))
    await user.type(grip('Min grip'), '5')
    await user.tab()
    expect(onViseGrip).toHaveBeenCalledExactlyOnceWith({ min: 5, max: 10 })
    rerender(fields(5))
    expect(grip('Min grip')).toHaveValue('5')
    // Undo: the old grip back, and leaving it states nothing.
    rerender(fields(3))
    expect(grip('Min grip')).toHaveValue('3')
    await user.click(grip('Min grip'))
    await user.tab()
    expect(onViseGrip).toHaveBeenCalledOnce()
  })

  it('carries nothing typed to another setup of the same grip', async () => {
    const onViseGrip = vi.fn()
    const settings = (id: string) => (
      <SetupSettings
        setup={{ ...SETUP, id }}
        machineFields={null}
        machine={null}
        color={undefined}
        onViseGrip={onViseGrip}
      />
    )
    const { rerender } = render(settings('s1'))
    const user = userEvent.setup()
    await user.clear(grip('Min grip'))
    await user.type(grip('Min grip'), '99')
    rerender(settings('s2'))
    expect(grip('Min grip')).toHaveValue('3')
    expect(onViseGrip).not.toHaveBeenCalled()
  })

  it('is read-only without onViseGrip', () => {
    render(<ViseGripFields grip={undefined} />)
    expect(grip('Min grip')).toBeDisabled()
    expect(grip('Max grip')).toBeDisabled()
  })
})

describe('FrameSettings', () => {
  it('shows the tool orientation, read only', () => {
    render(<FrameSettings frame={{ direction: up }} color={undefined} />)
    expect(screen.getByText('Tool Z')).toBeInTheDocument()
    expect(screen.getByText('+Z')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Pick on part' })).toBeNull()
  })

  it('offers Pick on part where it is given one: an empty frame', async () => {
    const onPick = vi.fn()
    render(<FrameSettings frame={{ direction: up }} color={undefined} onPick={onPick} />)
    await userEvent.setup().click(screen.getByRole('button', { name: 'Pick on part' }))
    expect(onPick).toHaveBeenCalled()
  })
})
