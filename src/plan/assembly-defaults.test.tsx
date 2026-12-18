import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  ApiError,
  type AssemblyDefaults as AssemblyDefaultsValue,
  setAssemblyDefaults,
} from '../api'
import { UnitsProvider } from '../common/units-context'
import { library, loadedStates, machine } from '../profiles/test-support'
import { AssemblyDefaults } from './assembly-defaults'
import type * as ApiModule from '../api'
import type * as PartInputsFields from '../profiles/part-inputs-fields'
import '../../test/helpers/ui-matchers'

vi.mock('../api', async (original) => ({
  ...(await original<typeof ApiModule>()),
  setAssemblyDefaults: vi.fn(async () => null),
}))

vi.mock('../profiles/part-inputs-fields', async (original) => ({
  ...(await original<typeof PartInputsFields>()),
  usePartProfiles: () =>
    loadedStates({
      materials: [],
      machines: [machine('haas', 'Haas VF-2'), machine('dmu', 'DMU 50')],
      libraries: [library('starter', [])],
    }),
}))

const saves = vi.mocked(setAssemblyDefaults)
const NONE: AssemblyDefaultsValue = { machineProfileId: null, toolCrib: [], workholding: null }

const show = (onChanged = vi.fn()) => {
  render(
    <UnitsProvider>
      <AssemblyDefaults assemblyId="a1" defaults={NONE} locked={false} onChanged={onChanged} />
    </UnitsProvider>,
  )
  return onChanged
}

beforeEach(() => saves.mockClear())

describe('AssemblyDefaults', () => {
  it('starts with no machine and a vise, with no helper line', () => {
    show()
    expect(screen.getByRole('heading', { name: 'Defaults' })).toBeInTheDocument()
    expect(screen.queryByText(/start with these/)).toBeNull()
    expect(screen.getByRole('button', { name: 'Machine' })).toHaveTextContent('No machine')
    expect(screen.getByRole('combobox', { name: 'Workholding' })).toHaveTextContent('Vise')
  })

  it('saves a machine chosen at once, and reads the assembly again', async () => {
    const onChanged = show()
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Machine' }))
    await user.click(await screen.findByRole('option', { name: 'DMU 50' }))
    expect(saves).toHaveBeenCalledWith('a1', { ...NONE, machineProfileId: 'dmu' })
    await waitFor(() => expect(onChanged).toHaveBeenCalled())
  })

  it('says a refusal under the field it is about, and puts the choice back', async () => {
    saves.mockRejectedValueOnce(
      new ApiError('That machine no longer exists.', 400, {
        error: 'unknown_machine',
        field: 'machine',
      }),
    )
    const onChanged = show()
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Machine' }))
    await user.click(await screen.findByRole('option', { name: 'DMU 50' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('That machine no longer exists.')
    // Put back: the field reads as it did before the refused choice.
    expect(screen.getByText('No machine')).toBeInTheDocument()
    expect(onChanged).not.toHaveBeenCalled()
  })

  it('takes one save at a time, and puts back the defaults as saved on a refusal', async () => {
    let refuse: (err: unknown) => void = () => undefined
    saves.mockImplementationOnce(() => new Promise<null>((_resolve, reject) => (refuse = reject)))
    const onChanged = vi.fn()
    const card = (defaults: AssemblyDefaultsValue) => (
      <UnitsProvider>
        <AssemblyDefaults
          assemblyId="a1"
          defaults={defaults}
          locked={false}
          onChanged={onChanged}
        />
      </UnitsProvider>
    )
    const { rerender } = render(card(NONE))
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Machine' }))
    await user.click(await screen.findByRole('option', { name: 'DMU 50' }))
    // The save on its way: the fields wait for it.
    expect(screen.getByRole('button', { name: /^Machine/ })).toBeDisabled()
    expect(screen.getByRole('combobox', { name: 'Workholding' })).toBeDisabled()
    // Read again meanwhile, saved elsewhere: the refusal puts that back, not the choice before.
    rerender(card({ ...NONE, machineProfileId: 'haas' }))
    refuse(new ApiError('Could not save.', 500, { error: 'failed' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not save.')
    expect(screen.getByRole('button', { name: /^Machine/ })).toHaveTextContent('Haas VF-2')
    expect(screen.getByRole('button', { name: /^Machine/ })).not.toBeDisabled()
  })
})
