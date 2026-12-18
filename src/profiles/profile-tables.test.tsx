import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Dialog, Toast } from '@toolpath/ui'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import '../../test/helpers/ui-matchers'
import {
  ApiError,
  type EstimateProfileSummary,
  type MachineProfileSummary,
  type MaterialSummary,
} from '../api'
import { UnitsProvider } from '../common/units-context'
import { EstimateProfileTable, MachineProfileTable, MaterialTable } from './profile-tables'
import { confirmDeleteThenProcesses, usedByProcesses } from './test-support'
import type * as ApiModule from '../api'

const api = vi.hoisted(() => {
  const store = () => ({ list: vi.fn(), create: vi.fn(), update: vi.fn(), remove: vi.fn() })
  return {
    machines: store(),
    estimates: store(),
    materials: store(),
    templates: vi.fn(),
  }
})

vi.mock('../api', async (original) => ({
  ...(await original<typeof ApiModule>()),
  machineProfileApi: api.machines,
  estimateProfileApi: api.estimates,
  materialApi: api.materials,
  fetchTemplates: api.templates,
}))
vi.mock('../account/currency-context', () => ({
  useAccountCurrency: () => ({ currency: 'USD' }),
}))

const HAAS: MachineProfileSummary = {
  id: 'haas',
  name: 'Haas VF-2',
  maxRpm: 8100,
  toolChangeSeconds: 4.2,
  processes: ['3axis', '3+2'],
  maxTiltDeg: 110,
}
const DMG: MachineProfileSummary = {
  id: 'dmg',
  name: 'DMG Mori',
  maxRpm: 12000,
  toolChangeSeconds: 2,
  processes: ['3axis'],
  maxTiltDeg: null,
}

const withProviders = (children: ReactNode) => (
  <Toast.Provider>
    <Dialog.Provider>
      <UnitsProvider>{children}</UnitsProvider>
    </Dialog.Provider>
  </Toast.Provider>
)

/** The cell a column shows for a profile, by the name its button is given. */
const cell = (column: string, name: string) =>
  screen.getByRole('button', { name: new RegExp(`^${column} for ${name}:`) })

/** Opens a cell and types over what it holds. */
const typeInto = async (column: string, name: string, text: string) => {
  await userEvent.click(cell(column, name))
  const input = screen.getByRole('textbox')
  await userEvent.clear(input)
  await userEvent.type(input, text)
}

beforeEach(() => {
  vi.resetAllMocks()
  localStorage.setItem('units', 'in')
  api.machines.list.mockResolvedValue([HAAS, DMG])
  api.machines.update.mockImplementation(async (id: string, input: object) => ({ id, ...input }))
  api.machines.create.mockImplementation(async (input: object) => ({ id: 'new', ...input }))
  api.templates.mockResolvedValue([{ id: 'rush-template', name: 'Rush quote' }])
})

/** The machine dialog, once open. */
const machineDialog = () => screen.findByRole('dialog', { name: 'Machine' })

/** A field of the open dialog, by its label. */
const field = (dialog: HTMLElement, label: string) =>
  within(dialog).getByLabelText(new RegExp(`^${label}`))

/** Opens a listed machine's dialog. */
const openMachine = async (name: string) => {
  await userEvent.click(await screen.findByRole('button', { name }))
  return machineDialog()
}

describe('MachineProfileTable', () => {
  it('lists each machine by name under its heading, with Add machine', async () => {
    render(withProviders(<MachineProfileTable />))
    expect(await screen.findByRole('heading', { name: 'Machines' })).toBeInTheDocument()
    const list = await screen.findByRole('list', { name: 'Machines' })
    expect(
      within(list)
        .getAllByRole('button')
        .map((each) => each.textContent),
    ).toEqual(['Haas VF-2', 'DMG Mori'])
    expect(screen.getByRole('button', { name: 'Add machine' })).toBeInTheDocument()
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
  })

  it('opens a machine in its dialog, its tilt shown only while it runs 3+2', async () => {
    render(withProviders(<MachineProfileTable />))
    const haas = await openMachine('Haas VF-2')
    expect(field(haas, 'Name')).toHaveValue('Haas VF-2')
    expect(field(haas, 'Max spindle speed')).toHaveValue('8100')
    expect(field(haas, 'Tool change time')).toHaveValue('4.2')
    expect(field(haas, 'Max tilt')).toHaveValue('110')
    const processes = within(haas).getByRole('group', { name: 'Processes' })
    expect(within(processes).getByRole('button', { name: '3 axis' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    await userEvent.click(within(haas).getByRole('button', { name: 'Cancel' }))
    const dmg = await openMachine('DMG Mori')
    expect(within(dmg).queryByLabelText(/^Max tilt/)).not.toBeInTheDocument()
    // The last process on stays: it can't be turned off.
    expect(within(dmg).getByRole('button', { name: '3 axis' })).toHaveAttribute(
      'aria-disabled',
      'true',
    )
  })

  it('saves only on Save, the whole machine with its changes', async () => {
    render(withProviders(<MachineProfileTable />))
    const dialog = await openMachine('Haas VF-2')
    fireEvent.change(field(dialog, 'Max spindle speed'), { target: { value: '10000' } })
    await userEvent.tab()
    expect(api.machines.update).not.toHaveBeenCalled()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(api.machines.update).toHaveBeenCalledWith('haas', {
        name: 'Haas VF-2',
        maxRpm: 10000,
        toolChangeSeconds: 4.2,
        processes: ['3axis', '3+2'],
        maxTiltDeg: 110,
      }),
    )
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(api.machines.list).toHaveBeenCalledTimes(2)
  })

  it('gives a machine turned to 3+2 a tilt of 90° to start from, and keeps a typed one through off and on', async () => {
    render(withProviders(<MachineProfileTable />))
    const dmg = await openMachine('DMG Mori')
    await userEvent.click(within(dmg).getByRole('button', { name: '3+2' }))
    expect(field(dmg, 'Max tilt')).toHaveValue('90')
    await userEvent.click(within(dmg).getByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(api.machines.update).toHaveBeenCalledWith(
        'dmg',
        expect.objectContaining({ processes: ['3axis', '3+2'], maxTiltDeg: 90 }),
      ),
    )
    const haas = await openMachine('Haas VF-2')
    fireEvent.change(field(haas, 'Max tilt'), { target: { value: '120' } })
    await userEvent.click(within(haas).getByRole('button', { name: '3+2' }))
    expect(within(haas).queryByLabelText(/^Max tilt/)).not.toBeInTheDocument()
    await userEvent.click(within(haas).getByRole('button', { name: '3+2' }))
    expect(field(haas, 'Max tilt')).toHaveValue('120')
    await userEvent.click(within(haas).getByRole('button', { name: '3+2' }))
    await userEvent.click(within(haas).getByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(api.machines.update).toHaveBeenCalledWith(
        'haas',
        expect.objectContaining({ processes: ['3axis'] }),
      ),
    )
  })

  it('shows 90° for a 3+2 machine saved with no tilt', async () => {
    api.machines.list.mockResolvedValue([{ ...HAAS, maxTiltDeg: null }])
    render(withProviders(<MachineProfileTable />))
    expect(field(await openMachine('Haas VF-2'), 'Max tilt')).toHaveValue('90')
  })

  it.each([0, 200])('refuses a tilt of %i°, sending nothing', async (tilt) => {
    render(withProviders(<MachineProfileTable />))
    const dialog = await openMachine('Haas VF-2')
    fireEvent.change(field(dialog, 'Max tilt'), { target: { value: String(tilt) } })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'Give a max tilt above 0° and at most 180°.',
    )
    expect(api.machines.update).not.toHaveBeenCalled()
  })

  it('says the server’s refusal of its tilt at its fields, and any other above them', async () => {
    api.machines.update
      .mockRejectedValueOnce(
        new ApiError('Give a machine that runs 3+2 how far it tilts.', 400, {
          error: 'invalid_tilt',
        }),
      )
      .mockRejectedValueOnce(new Error('A profile with that name already exists.'))
    render(withProviders(<MachineProfileTable />))
    const dialog = await openMachine('Haas VF-2')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }))
    const atFields = await within(dialog).findByRole('alert')
    expect(atFields).toHaveTextContent('Give a machine that runs 3+2 how far it tilts.')
    expect(field(dialog, 'Max tilt').compareDocumentPosition(atFields)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    )
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }))
    expect(
      await within(dialog).findByText('A profile with that name already exists.'),
    ).toBeInTheDocument()
    expect(screen.getByRole('dialog', { name: 'Machine' })).toBeInTheDocument()
  })

  it('adds a machine, asking for its name, with 3 axis and 3+2 at 90°', async () => {
    render(withProviders(<MachineProfileTable />))
    await userEvent.click(await screen.findByRole('button', { name: 'Add machine' }))
    const dialog = await machineDialog()
    expect(within(dialog).queryByRole('button', { name: 'Delete' })).not.toBeInTheDocument()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }))
    expect(api.machines.create).not.toHaveBeenCalled()
    await userEvent.type(field(dialog, 'Name'), 'Hermle C 250')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(api.machines.create).toHaveBeenCalledWith({
        name: 'Hermle C 250',
        maxRpm: 10000,
        toolChangeSeconds: 0,
        processes: ['3axis', '3+2'],
        maxTiltDeg: 90,
      }),
    )
  })

  it('says a delete that failed, and holds Cancel while it saves', async () => {
    api.machines.remove.mockRejectedValue(new Error('boom'))
    let finish: (machine: MachineProfileSummary) => void = () => undefined
    api.machines.update.mockReturnValue(new Promise((resolve) => (finish = resolve)))
    render(withProviders(<MachineProfileTable />))
    const dialog = await openMachine('DMG Mori')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete' }))
    const asked = await screen.findByRole('alertdialog')
    await userEvent.click(within(asked).getByRole('button', { name: 'Delete' }))
    expect(await within(dialog).findByText('Could not delete the machine.')).toBeInTheDocument()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }))
    expect(within(dialog).getByRole('button', { name: 'Cancel' })).toBeDisabled()
    finish(DMG)
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })

  it('deletes a machine after asking', async () => {
    api.machines.remove.mockResolvedValue(undefined)
    render(withProviders(<MachineProfileTable />))
    const dialog = await openMachine('DMG Mori')
    api.machines.list.mockResolvedValue([HAAS])
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete' }))
    const asked = await screen.findByRole('alertdialog')
    expect(asked).toHaveTextContent('Delete “DMG Mori”')
    await userEvent.click(within(asked).getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(api.machines.remove).toHaveBeenCalledWith('dmg', []))
    await waitFor(() => expect(screen.queryByText('DMG Mori')).not.toBeInTheDocument())
  })
})

describe('EstimateProfileTable', () => {
  const STANDARD: EstimateProfileSummary = {
    id: 'standard',
    name: 'Standard',
    machiningRatePerHour: 150,
    feedOverride: 1,
    setupCost: 150,
    nre: 25,
    templateId: null,
    deliveries: {
      useDefaults: true,
      options: [
        { id: 'p1', name: 'Standard', businessDays: 15, markupPercent: 0, onNewQuotes: true },
        { id: 'p2', name: 'Rush', businessDays: 10, markupPercent: 25, onNewQuotes: true },
        { id: 'p3', name: 'Economy', businessDays: 30, markupPercent: -10, onNewQuotes: false },
      ],
    },
  }

  beforeEach(() => {
    api.estimates.list.mockResolvedValue([STANDARD])
    api.estimates.update.mockImplementation(async (id: string, input: object) => ({ id, ...input }))
  })

  it('shows rates as money, and the template its quotes are sent with', async () => {
    render(withProviders(<EstimateProfileTable />))
    expect(await screen.findByText('$150.00/hr')).toBeInTheDocument()
    expect(cell('Email template', 'Standard')).toHaveTextContent('Default template')
  })

  it('saves an NRE typed into its row', async () => {
    render(withProviders(<EstimateProfileTable />))
    await screen.findByText('Standard')
    expect(cell('NRE', 'Standard')).toHaveTextContent('$25.00')
    await typeInto('NRE', 'Standard', '40{Enter}')
    await waitFor(() =>
      expect(api.estimates.update).toHaveBeenCalledWith(
        'standard',
        expect.objectContaining({ nre: 40 }),
      ),
    )
  })

  it('summarises what new quotes start with, and opens the delivery panel under the row', async () => {
    render(withProviders(<EstimateProfileTable />))
    await screen.findByText('Standard')
    const summary = cell('New quotes start with', 'Standard')
    expect(summary).toHaveTextContent('Standard 15 d · Rush 10 d +25%')
    expect(screen.queryByRole('region', { name: /Delivery options/ })).not.toBeInTheDocument()

    await userEvent.click(summary)
    expect(
      screen.getByRole('region', { name: 'Delivery options for Standard' }),
    ).toBeInTheDocument()
    expect(summary).toHaveAttribute('aria-expanded', 'true')

    await userEvent.click(summary)
    expect(screen.queryByRole('region', { name: /Delivery options/ })).not.toBeInTheDocument()
  })

  it('saves the profile with a delivery unticked in its panel', async () => {
    render(withProviders(<EstimateProfileTable />))
    await screen.findByText('Standard')
    await userEvent.click(cell('New quotes start with', 'Standard'))
    await userEvent.click(screen.getByRole('checkbox', { name: 'On new quotes: Rush' }))
    await waitFor(() =>
      expect(api.estimates.update).toHaveBeenCalledWith(
        'standard',
        expect.objectContaining({
          deliveries: expect.objectContaining({
            options: expect.arrayContaining([
              expect.objectContaining({ id: 'p2', onNewQuotes: false }),
            ]),
          }),
        }),
      ),
    )
    expect(cell('New quotes start with', 'Standard')).toHaveTextContent('Standard 15 d')
  })

  it('adds, edits and removes profile defaults for both scopes', async () => {
    render(withProviders(<EstimateProfileTable />))
    await screen.findByText('Standard')
    expect(screen.getByRole('columnheader', { name: 'Default line items' })).toBeInTheDocument()
    const button = cell('Default line items', 'Standard')
    expect(button).toHaveTextContent('None')
    await userEvent.click(button)
    expect(button).toHaveAttribute('aria-expanded', 'true')
    const editor = within(screen.getByRole('region', { name: 'Default line items for Standard' }))
    await userEvent.click(editor.getByRole('button', { name: 'Add line item' }))
    expect(document.activeElement).toBe(editor.getByRole('textbox', { name: 'Name for item 1' }))
    await userEvent.click(editor.getByRole('button', { name: 'Save line items' }))
    expect(editor.getByRole('alert')).toHaveTextContent('Enter a name and a valid amount')
    expect(api.estimates.update).not.toHaveBeenCalled()

    await userEvent.type(editor.getByRole('textbox', { name: 'Name for item 1' }), 'Deburring')
    const amount = editor.getByRole('spinbutton', { name: 'Amount for item 1' })
    await userEvent.clear(amount)
    await userEvent.type(amount, '5')
    await userEvent.click(editor.getByRole('button', { name: 'Add line item' }))
    await userEvent.type(editor.getByRole('textbox', { name: 'Name for item 2' }), 'Inspection')
    const scope = within(editor.getByRole('group', { name: 'Apply to for item 2' }))
    const scopePicker = scope.getByRole('combobox')
    expect(scopePicker).toHaveTextContent('Each part')
    await userEvent.click(scopePicker)
    await userEvent.click(await screen.findByRole('option', { name: 'Entire job' }))
    expect(scopePicker).toHaveTextContent('Entire job')
    await userEvent.click(editor.getByRole('button', { name: 'Save line items' }))
    await waitFor(() =>
      expect(api.estimates.update).toHaveBeenCalledWith(
        'standard',
        expect.objectContaining({
          defaultLineItems: [
            { id: expect.any(String), name: 'Deburring', amount: 5, scope: 'perPart' },
            { id: expect.any(String), name: 'Inspection', amount: 0, scope: 'quote' },
          ],
        }),
      ),
    )
    expect(button).toHaveTextContent('2 items')
    await userEvent.click(editor.getByRole('button', { name: 'Remove item 1' }))
    await userEvent.click(editor.getByRole('button', { name: 'Cancel' }))
    expect(editor.getByDisplayValue('Deburring')).toBeInTheDocument()
    await userEvent.click(editor.getByRole('button', { name: 'Remove item 1' }))
    await userEvent.click(editor.getByRole('button', { name: 'Save line items' }))
    await waitFor(() => expect(button).toHaveTextContent('1 item'))
  })

  it('opens one delivery panel at a time', async () => {
    api.estimates.list.mockResolvedValue([STANDARD, { ...STANDARD, id: 'steel', name: 'Steel' }])
    render(withProviders(<EstimateProfileTable />))
    await screen.findByText('Steel')
    await userEvent.click(cell('New quotes start with', 'Standard'))
    await userEvent.click(cell('New quotes start with', 'Steel'))
    expect(screen.getAllByRole('region', { name: /Delivery options/ })).toHaveLength(1)
    expect(screen.getByRole('region', { name: 'Delivery options for Steel' })).toBeInTheDocument()
  })

  it('duplicates a profile with its deliveries under new ids', async () => {
    api.estimates.create.mockImplementation(async (input: object) => ({ id: 'copy', ...input }))
    render(withProviders(<EstimateProfileTable />))
    await screen.findByText('Standard')
    await userEvent.click(screen.getByRole('button', { name: 'Actions for Standard' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Duplicate' }))
    await waitFor(() => expect(api.estimates.create).toHaveBeenCalled())
    const [{ deliveries }] = api.estimates.create.mock.calls[0] as [EstimateProfileSummary]
    expect(deliveries.options.map((option) => option.name)).toEqual(['Standard', 'Rush', 'Economy'])
    expect(deliveries.options.map((option) => option.id)).not.toContain('p1')
    expect(new Set(deliveries.options.map((option) => option.id)).size).toBe(3)
  })

  it('saves a template chosen from the cell', async () => {
    render(withProviders(<EstimateProfileTable />))
    await screen.findByText('Standard')
    await waitFor(() => expect(api.templates).toHaveBeenCalled())
    await userEvent.click(cell('Email template', 'Standard'))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Rush quote' }))
    await waitFor(() =>
      expect(api.estimates.update).toHaveBeenCalledWith(
        'standard',
        expect.objectContaining({ templateId: 'rush-template' }),
      ),
    )
  })
})

describe('MaterialTable', () => {
  const ALUMINIUM: MaterialSummary = {
    id: 'al',
    name: '6061',
    family: 'N',
    pricePerKg: 5,
    density: 2700,
    units: 'mm',
  }

  beforeEach(() => {
    api.materials.list.mockResolvedValue([ALUMINIUM])
    api.materials.update.mockImplementation(async (id: string, input: object) => ({ id, ...input }))
  })

  it('shows and takes figures in the material’s own units', async () => {
    render(withProviders(<MaterialTable />))
    await screen.findByText('6061')
    expect(cell('Density', '6061')).toHaveTextContent('2700 kg/m³')
    await typeInto('Density', '6061', '2810')
    await userEvent.keyboard('{Enter}')
    await waitFor(() =>
      expect(api.materials.update).toHaveBeenCalledWith(
        'al',
        expect.objectContaining({ density: 2810, units: 'mm' }),
      ),
    )
  })

  it('saves a cell when it is left, the whole profile with the change in', async () => {
    render(withProviders(<MaterialTable />))
    await screen.findByText('6061')
    await typeInto('Density', '6061', '2800')
    await userEvent.tab()
    await waitFor(() =>
      expect(api.materials.update).toHaveBeenCalledWith('al', {
        name: '6061',
        family: 'N',
        pricePerKg: 5,
        density: 2800,
        units: 'mm',
      }),
    )
    expect(cell('Density', '6061')).toHaveTextContent('2800')
  })

  it('outlines a figure it cannot take and says why, sending nothing', async () => {
    render(withProviders(<MaterialTable />))
    await screen.findByText('6061')
    await typeInto('Density', '6061', '-1')
    await userEvent.keyboard('{Enter}')
    expect(await screen.findByRole('alert')).toHaveTextContent('Enter 0 or more.')
    expect(api.materials.update).not.toHaveBeenCalled()
    expect(cell('Density', '6061').closest('[data-invalid]')).not.toBeNull()
  })

  it('puts a row back and shows the server’s reason when a save is refused', async () => {
    api.materials.update.mockRejectedValue(new Error('A profile with that name already exists.'))
    render(withProviders(<MaterialTable />))
    await screen.findByText('6061')
    await typeInto('Name', '6061', '7075')
    await userEvent.keyboard('{Enter}')
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'A profile with that name already exists.',
    )
    expect(cell('Name', '6061')).toBeInTheDocument()
  })

  it('adds a row under a name nobody has, and opens its name to type over', async () => {
    api.materials.list.mockResolvedValue([
      ALUMINIUM,
      { ...ALUMINIUM, id: 'm2', name: 'New material' },
    ])
    api.materials.create.mockImplementation(async (input: object) => ({ id: 'new', ...input }))
    render(withProviders(<MaterialTable />))
    await screen.findByText('6061')
    await userEvent.click(screen.getByRole('button', { name: 'New material' }))
    await waitFor(() =>
      expect(api.materials.create).toHaveBeenCalledWith(
        expect.objectContaining({ name: 'New material 2' }),
      ),
    )
    expect(await screen.findByRole('textbox')).toHaveValue('New material 2')
  })

  it('removes a deleted row without a toast saying so, and fills an empty table with its state', async () => {
    api.materials.remove.mockResolvedValue(undefined)
    render(withProviders(<MaterialTable />))
    await screen.findByText('6061')
    await userEvent.click(screen.getByRole('button', { name: 'Actions for 6061' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Delete' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Delete' }))
    expect(await screen.findByRole('heading', { name: 'None yet' })).toBeInTheDocument()
    expect(api.materials.remove).toHaveBeenCalledWith('al', [])
    expect(screen.queryByText(/has been deleted/)).not.toBeInTheDocument()
  })

  it('duplicates a row beneath it', async () => {
    api.materials.create.mockImplementation(async (input: object) => ({ id: 'copy', ...input }))
    render(withProviders(<MaterialTable />))
    await screen.findByText('6061')
    await userEvent.click(screen.getByRole('button', { name: 'Actions for 6061' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Duplicate' }))
    await waitFor(() =>
      expect(api.materials.create).toHaveBeenCalledWith({
        name: '6061 copy',
        family: 'N',
        pricePerKg: 5,
        density: 2700,
        units: 'mm',
      }),
    )
    const rows = within(screen.getByRole('table')).getAllByRole('row')
    expect(rows[2]).toHaveTextContent('6061 copy')
  })

  it('switches a material to imperial from its menu, its figures unchanged', async () => {
    render(withProviders(<MaterialTable />))
    await screen.findByText('6061')
    await userEvent.click(screen.getByRole('button', { name: 'Actions for 6061' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Use imperial' }))
    await waitFor(() =>
      expect(api.materials.update).toHaveBeenCalledWith('al', {
        name: '6061',
        family: 'N',
        pricePerKg: 5,
        density: 2700,
        units: 'in',
      }),
    )
    // Read per pound now: 2700 kg/m³ is about 0.0975 lb/in³.
    expect(cell('Density', '6061')).toHaveTextContent('lb/in³')
  })
})

describe('MachineProfileTable with machines that processes use', () => {
  describe('deleting one processes use', () => {
    it('asks again with the processes, and deletes them with it once confirmed', async () => {
      api.machines.remove.mockRejectedValueOnce(usedByProcesses()).mockResolvedValueOnce(undefined)
      render(withProviders(<MachineProfileTable />))
      const dialog = await openMachine('Haas VF-2')
      api.machines.list.mockResolvedValue([DMG])
      await userEvent.click(within(dialog).getByRole('button', { name: 'Delete' }))
      const asked = await confirmDeleteThenProcesses()
      expect(asked).toHaveTextContent('3-axis aluminium')
      expect(asked).toHaveTextContent('afterwards no process will be the default')
      await userEvent.click(within(asked).getByRole('button', { name: 'Delete with 1 process' }))
      await waitFor(() => expect(api.machines.remove).toHaveBeenLastCalledWith('haas', ['p1']))
      expect(api.machines.remove).toHaveBeenCalledTimes(2)
      expect(api.machines.remove).toHaveBeenNthCalledWith(1, 'haas', [])
      await waitFor(() => expect(screen.queryByText('Haas VF-2')).not.toBeInTheDocument())
    })

    it('leaves the machine and its processes alone when cancelled', async () => {
      api.machines.remove.mockRejectedValueOnce(usedByProcesses())
      render(withProviders(<MachineProfileTable />))
      const dialog = await openMachine('Haas VF-2')
      await userEvent.click(within(dialog).getByRole('button', { name: 'Delete' }))
      const asked = await confirmDeleteThenProcesses()
      await userEvent.click(within(asked).getByRole('button', { name: 'Cancel' }))
      await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
      expect(api.machines.remove).toHaveBeenCalledExactlyOnceWith('haas', [])
      expect(screen.getByText('Haas VF-2')).toBeInTheDocument()
    })
  })
})
