import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Dialog, Toast } from '@toolpath/ui'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import '../../test/helpers/ui-matchers'
import { ApiError, type ProcessInput, type ProcessSummary } from '../api'
import { UnitsProvider } from '../common/units-context'
import { describeProcess } from './profile-descriptions'
import { PROCESS_KIND } from './profile-kinds'
import { ProfileList } from './profile-list'
import { ProfilePicker } from './profile-picker'
import { library, machine, material } from './test-support'
import type * as ApiModule from '../api'

const api = vi.hoisted(() => ({
  list: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  setDefault: vi.fn(),
  materials: vi.fn(),
  machines: vi.fn(),
  libraries: vi.fn(),
  explicitLibraries: vi.fn(),
  ruleSets: vi.fn(),
  stocks: vi.fn(),
}))

vi.mock('../api', async (original) => {
  const actual = await original<typeof ApiModule>()
  return {
    ...actual,
    processApi: {
      ...actual.processApi,
      list: api.list,
      create: api.create,
      update: api.update,
    },
    setProcessDefault: api.setDefault,
    materialApi: { ...actual.materialApi, list: api.materials },
    machineProfileApi: { ...actual.machineProfileApi, list: api.machines },
    implicitToolLibraryApi: { ...actual.implicitToolLibraryApi, list: api.libraries },
    explicitToolLibraryApi: { ...actual.explicitToolLibraryApi, list: api.explicitLibraries },
    dfmRuleSetApi: { ...actual.dfmRuleSetApi, list: api.ruleSets },
    stockProfileApi: { ...actual.stockProfileApi, list: api.stocks },
  }
})
vi.mock('../account/currency-context', () => ({
  useAccountCurrency: () => ({ currency: 'USD' }),
}))

const process = (fields: Partial<ProcessSummary> = {}): ProcessSummary => ({
  id: 'aluminium',
  name: '3-axis aluminium',
  isDefault: false,
  materialId: 'al',
  machineProfileId: 'haas',
  toolCrib: [],
  stockProfileId: 'flat',
  dfmRuleSetIds: [],
  names: {
    material: '6061 Aluminum',
    machine: 'Default machine',
    implicitLibraries: ['Default tools'],
    explicitLibraries: 1,
    stock: 'Flat Bar',
    dfmRuleSets: ['Standard checks'],
  },
  ...fields,
})

const ALUMINIUM = process({ isDefault: true })
const TITANIUM = process({ id: 'titanium', name: '5-axis titanium' })

const renderList = () =>
  render(
    <Toast.Provider>
      <Dialog.Provider>
        <UnitsProvider>
          <ProfileList kind={PROCESS_KIND} />
        </UnitsProvider>
      </Dialog.Provider>
    </Toast.Provider>,
  )

beforeEach(() => {
  vi.resetAllMocks()
  api.list.mockResolvedValue([ALUMINIUM, TITANIUM])
  api.setDefault.mockResolvedValue(TITANIUM)
  api.create.mockImplementation(async (input: ProcessInput) => ({ ...process(), ...input }))
  api.update.mockImplementation(async (id: string, input: ProcessInput) => ({
    ...process({ id }),
    ...input,
  }))
  api.materials.mockResolvedValue([material('al', 'N', '6061 Aluminum')])
  api.machines.mockResolvedValue([machine('haas', 'Default machine')])
  api.libraries.mockResolvedValue([library('tools', [], true)])
  api.explicitLibraries.mockResolvedValue([])
  api.ruleSets.mockResolvedValue([])
  api.stocks.mockResolvedValue([])
})

describe('describeProcess', () => {
  it('reads a process’s settings by name, in the order its dialog asks for them', () => {
    expect(describeProcess(ALUMINIUM)).toBe(
      '6061 Aluminum · Default machine · Default tools + 1 Fusion library · Flat Bar · Standard checks',
    )
  })

  it('says what a process leaves unset', () => {
    expect(
      describeProcess(
        process({
          names: {
            material: null,
            machine: null,
            implicitLibraries: [],
            explicitLibraries: 2,
            stock: null,
            dfmRuleSets: [],
          },
        }),
      ),
    ).toBe('No material · No machine · 2 Fusion libraries · No stock · All rule sets')
  })
})

describe('Processes in Settings', () => {
  it('marks the default by its name, and offers Set as default on the others above Duplicate', async () => {
    renderList()
    const aluminium = (await screen.findByText('3-axis aluminium')).closest('div')!
    expect(within(aluminium).getByText('Default')).toBeInTheDocument()
    expect(screen.queryByText(/No default process/)).not.toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'More actions for 3-axis aluminium' }))
    const defaultsMenu = within(await screen.findByRole('menu'))
    expect(defaultsMenu.getByRole('menuitem', { name: 'Duplicate' })).toBeInTheDocument()
    expect(defaultsMenu.queryByRole('menuitem', { name: 'Set as default' })).not.toBeInTheDocument()
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument())

    await userEvent.click(screen.getByRole('button', { name: 'More actions for 5-axis titanium' }))
    const menu = within(await screen.findByRole('menu'))
    const items = menu.getAllByRole('menuitem').map((item) => item.textContent)
    expect(items.slice(0, 2)).toEqual(['Set as default', 'Duplicate'])
    await userEvent.click(menu.getByRole('menuitem', { name: 'Set as default' }))
    expect(api.setDefault).toHaveBeenCalledWith('titanium', true)
    await waitFor(() => expect(api.list).toHaveBeenCalledTimes(2))
  })

  it('says so where no process is the default', async () => {
    api.list.mockResolvedValue([TITANIUM])
    renderList()
    expect(
      await screen.findByText('No default process: new uploads start with no process.'),
    ).toBeInTheDocument()
  })

  it('asks for a process’s settings in order, and saves one made the default', async () => {
    renderList()
    await userEvent.click(await screen.findByRole('button', { name: /New process/ }))
    const dialog = within(await screen.findByRole('dialog'))
    const checkbox = dialog.getByRole('checkbox', {
      name: 'Use as the default process for new uploads',
    })
    const fields = [
      ...['Name', 'Material', 'Machine', 'Tool Crib', 'Stock', 'Rules'].map((label) =>
        dialog.getByText(label),
      ),
      checkbox,
    ]
    for (const [index, field] of fields.slice(1).entries()) {
      expect(fields[index]!.compareDocumentPosition(field)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    }

    await userEvent.type(dialog.getByRole('textbox', { name: 'Name' }), 'Prototype plastics')
    await userEvent.click(checkbox)
    await userEvent.click(dialog.getByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(api.create).toHaveBeenCalledWith({
        name: 'Prototype plastics',
        isDefault: true,
        materialId: null,
        machineProfileId: null,
        toolCrib: [],
        stockProfileId: null,
        dfmRuleSetIds: [],
      }),
    )
  })

  it('says why a new process was refused where the workspace has its most, keeping the dialog open', async () => {
    const message = 'An organization has at most 100 processes. Delete one before adding another.'
    api.create.mockRejectedValue(
      new ApiError(message, 400, { error: 'too_many_processes', message }),
    )
    renderList()
    await userEvent.click(await screen.findByRole('button', { name: /New process/ }))
    const dialog = within(await screen.findByRole('dialog'))
    await userEvent.type(dialog.getByRole('textbox', { name: 'Name' }), 'One more')
    await userEvent.click(dialog.getByRole('button', { name: 'Save' }))
    expect(await dialog.findByText(message)).toBeInTheDocument()
    expect(dialog.getByRole('textbox', { name: 'Name' })).toHaveValue('One more')
  })

  it('duplicates a default as a process that is not one', async () => {
    renderList()
    await userEvent.click(
      await screen.findByRole('button', { name: 'More actions for 3-axis aluminium' }),
    )
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Duplicate' }))
    const dialog = within(await screen.findByRole('dialog'))
    expect(
      dialog.getByRole('checkbox', { name: 'Use as the default process for new uploads' }),
    ).toHaveAttribute('aria-checked', 'false')
    expect(dialog.getByRole('textbox', { name: 'Name' })).toHaveValue('3-axis aluminium copy')
  })
})

describe('the process dialog', () => {
  const DEFAULT_BOX = 'Use as the default process for new uploads'

  const openEdit = async (name: string) => {
    renderList()
    const [edit] = await screen.findAllByRole('button', { name: `Edit ${name}` })
    await userEvent.click(edit!)
    return within(await screen.findByRole('dialog'))
  }

  it('sends whether it is the default only where the box was changed', async () => {
    const dialog = await openEdit('5-axis titanium')
    const name = dialog.getByRole('textbox', { name: 'Name' })
    await userEvent.clear(name)
    await userEvent.type(name, 'Titanium')
    await userEvent.click(dialog.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(api.update).toHaveBeenCalledOnce())
    const [id, sent] = api.update.mock.calls[0]!
    expect(id).toBe('titanium')
    expect(sent).toMatchObject({ name: 'Titanium' })
    expect(sent).not.toHaveProperty('isDefault')
  })

  it('sends it where the box was ticked', async () => {
    const dialog = await openEdit('5-axis titanium')
    await userEvent.click(dialog.getByRole('checkbox', { name: DEFAULT_BOX }))
    await userEvent.click(dialog.getByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(api.update).toHaveBeenCalledWith(
        'titanium',
        expect.objectContaining({ isDefault: true }),
      ),
    )
  })

  it('clears a material with None, and says an empty crib keeps a part’s', async () => {
    const dialog = await openEdit('5-axis titanium')
    expect(dialog.getByText('No tool library. Parts keep the crib they have.')).toBeInTheDocument()
    const picker = dialog.getByRole('button', { name: 'Material' })
    expect(picker).toHaveTextContent('6061 Aluminum')
    await userEvent.click(picker)
    await userEvent.click(await screen.findByRole('option', { name: 'None' }))
    await userEvent.click(dialog.getByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(api.update).toHaveBeenCalledWith(
        'titanium',
        expect.objectContaining({ materialId: null }),
      ),
    )
  })
})

describe('ProfilePicker', () => {
  it('offers None only where it is given onNone', async () => {
    render(
      <ProfilePicker
        label="Material"
        noun="material"
        profiles={[material('al', 'N', '6061 Aluminum')]}
        value={null}
        loading={false}
        onChange={vi.fn()}
      />,
    )
    await userEvent.click(screen.getByRole('button', { name: 'Material' }))
    expect(await screen.findByRole('option', { name: '6061 Aluminum' })).toBeInTheDocument()
    expect(screen.queryByRole('option', { name: 'None' })).not.toBeInTheDocument()
  })
  it('reads as loading, not None, while its list loads', () => {
    render(
      <ProfilePicker
        label="Material"
        noun="material"
        profiles={[]}
        value={null}
        loading
        onChange={vi.fn()}
        onNone={vi.fn()}
      />,
    )
    const picker = screen.getByRole('button', { name: 'Material' })
    expect(picker).toHaveTextContent('Loading materials…')
    expect(picker).not.toHaveTextContent('None')
  })
  it('still reads None, offered first, where it is given onNone and nothing is chosen', async () => {
    render(
      <ProfilePicker
        label="Material"
        noun="material"
        profiles={[material('al', 'N', '6061 Aluminum')]}
        value={null}
        loading={false}
        onChange={vi.fn()}
        onNone={vi.fn()}
      />,
    )
    const picker = screen.getByRole('button', { name: 'Material' })
    expect(picker).toHaveTextContent(/^None$/)
    await userEvent.click(picker)
    expect((await screen.findAllByRole('option')).map((option) => option.textContent)).toEqual([
      'None',
      '6061 Aluminum',
    ])
  })
  it('names the choice of none as asked, and keeps an open list open as the page draws it again', async () => {
    const picker = () => (
      <ProfilePicker
        label="Machine"
        noun="machine"
        profiles={[{ id: 'dmu', name: 'DMU 50' }]}
        value={null}
        loading={false}
        onChange={vi.fn()}
        onNone={() => undefined}
        noneLabel="No machine"
      />
    )
    const { rerender } = render(picker())
    expect(screen.getByRole('button', { name: 'Machine' })).toHaveTextContent(/^No machine$/)
    await userEvent.click(screen.getByRole('button', { name: 'Machine' }))
    expect(await screen.findByRole('option', { name: 'No machine' })).toBeInTheDocument()
    rerender(picker())
    expect(screen.getByRole('option', { name: 'DMU 50' })).toBeInTheDocument()
  })
})
