import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import type { DraftSetup } from '@toolpath/plan'
import { UnitsProvider } from '../common/units-context'
import { library, loadedStates, machine } from '../profiles/test-support'
import { SetupMachine } from './setup-machine'
import '../../test/helpers/ui-matchers'

/** The workspace's lists, as the page loaded them. */
const PROFILES = loadedStates({
  materials: [],
  machines: [machine('haas', 'Haas VF-2', ['3axis']), machine('dmu', 'DMU 50')],
  libraries: [library('starter', []), library('finishing', [])],
})

const SETUP: Pick<DraftSetup, 'machineProfileId' | 'toolCrib'> = {
  machineProfileId: 'dmu',
  toolCrib: [{ kind: 'implicit', id: 'starter' }],
}

const show = (
  setup: Pick<DraftSetup, 'machineProfileId' | 'toolCrib'> = SETUP,
  { disabled = false, refused = null }: { disabled?: boolean; refused?: string | null } = {},
) => {
  const handlers = { onMachine: vi.fn(), onToolCrib: vi.fn() }
  render(
    <UnitsProvider>
      <SetupMachine
        setup={setup}
        profiles={PROFILES}
        materialId={null}
        disabled={disabled}
        refused={refused}
        {...handlers}
      />
    </UnitsProvider>,
  )
  return handlers
}

describe('SetupMachine', () => {
  it('shows the setup’s machine, with no line of what it supports', () => {
    show()
    expect(screen.getByRole('button', { name: 'Machine' })).toHaveTextContent('DMU 50')
    expect(screen.queryByText(/^Supports/)).not.toBeInTheDocument()
  })

  it('chooses another machine, or none', async () => {
    const { onMachine } = show()
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Machine' }))
    expect((await screen.findAllByRole('option')).map((option) => option.textContent)).toEqual([
      'No machine',
      'Haas VF-2',
      'DMU 50',
    ])
    await user.click(screen.getByRole('option', { name: 'Haas VF-2' }))
    expect(onMachine).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'haas' }))
  })

  it('clears the machine with No machine', async () => {
    const { onMachine } = show()
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Machine' }))
    await user.click(await screen.findByRole('option', { name: 'No machine' }))
    expect(onMachine).toHaveBeenLastCalledWith(null)
  })

  it('shows a setup with no machine as such', () => {
    show({ ...SETUP, machineProfileId: '' })
    expect(screen.getByRole('button', { name: 'Machine' })).toHaveTextContent('No machine')
  })

  it('says under the machine why a change to it was refused', () => {
    show(SETUP, { refused: 'Haas VF-2 can’t run 3+2. Change this setup’s process type first.' })
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Haas VF-2 can’t run 3+2. Change this setup’s process type first.',
    )
  })

  it('changes nothing while the plan is locked', () => {
    show(SETUP, { disabled: true })
    expect(screen.getByRole('button', { name: 'Machine' })).toBeDisabled()
  })
})
