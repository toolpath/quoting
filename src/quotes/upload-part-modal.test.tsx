import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_PROFILE_DELIVERIES } from './offer'
import '../../test/helpers/ui-matchers'
import type { StockProfileSummary } from '../api'
import { UnitsProvider } from '../common/units-context'
import { initialFixedStock } from '../estimate/stock-preview'
import { crib, library, machine, material } from '../profiles/test-support'
import { UploadPartModal } from './upload-part-modal'
import type * as ApiModule from '../api'

const mocks = vi.hoisted(() => ({
  uploadPart: vi.fn(),
  /** The workspace's processes: none unless a test gives some. */
  processes: [] as Array<ApiModule.ProcessSummary>,
  /** How the processes load: at once, unless a test holds them back. */
  processesLoad: (() => Promise.resolve(mocks.processes)) as () => Promise<
    Array<ApiModule.ProcessSummary>
  >,
}))

const stockProfile = (id: string, name: string): StockProfileSummary => ({
  id,
  name,
  units: 'mm',
  settings: { mode: 'automaticFlatBar' },
})

vi.mock('../api', async (original) => ({
  ...(await original<typeof ApiModule>()),
  uploadPart: mocks.uploadPart,
  materialApi: {
    list: async () => [material('al', 'N', 'Aluminium'), material('steel', 'P', 'Steel')],
  },
  machineProfileApi: { list: async () => [machine('vf2', 'VF-2'), machine('umc', 'UMC-750')] },
  explicitToolLibraryApi: { list: async () => [] },
  processApi: { list: () => mocks.processesLoad() },
  implicitToolLibraryApi: {
    list: async () => [library('Default tools', ['N'], true), library('Steel Only', ['P'])],
  },
  dfmRuleSetApi: {
    list: async () => [
      { id: 'std', name: 'Standard checks', rules: [] },
      { id: 'fine', name: 'Fine features', rules: [] },
    ],
  },
  stockProfileApi: {
    list: async () => [stockProfile('flat', 'Flat Bar'), stockProfile('round', 'Round Stock')],
  },
  estimateProfileApi: {
    list: async () => [
      {
        id: 'rush',
        name: 'Rush',
        machiningRatePerHour: 200,
        nre: 0,
        setupCost: 100,
        templateId: null,
        deliveries: DEFAULT_PROFILE_DELIVERIES,
      },
    ],
  },
}))
vi.mock('../account/currency-context', () => ({
  useAccountCurrency: () => ({ currency: 'USD' }),
}))

beforeEach(() => {
  mocks.processes = []
  mocks.processesLoad = () => Promise.resolve(mocks.processes)
  mocks.uploadPart.mockReset()
  mocks.uploadPart.mockResolvedValue({ id: 'part', enginePartId: 'engine', analysisJobId: 'job' })
})

const open = () => {
  const props = { quoteId: 'q1', onAdded: vi.fn(), onClose: vi.fn() }
  render(
    <UnitsProvider>
      <UploadPartModal {...props} />
    </UnitsProvider>,
  )
  return props
}

const step = (name: string) => new File(['solid'], name)

const chooseFiles = async (...files: Array<File>) => {
  await userEvent.upload(document.querySelector<HTMLInputElement>('input[type="file"]')!, files)
}

/** Wait for the workspace's profiles to fill the rows' defaults. */
const loadedTable = () =>
  screen.findByRole('button', { name: 'Material for all parts: Aluminium. Change' })

/** Open a cell's stock fields: the cell's popover, found by its name. */
const openStock = async (partName: string) => {
  await userEvent.click(screen.getByRole('button', { name: new RegExp(`^Stock for ${partName}`) }))
  return within(await screen.findByRole('dialog', { name: `Stock for ${partName}` }))
}

const chooseIn = async (cell: string, option: string) => {
  await userEvent.click(screen.getByRole('button', { name: new RegExp(`^${cell}`) }))
  await userEvent.click(await screen.findByRole('option', { name: new RegExp(`^${option}`) }))
}

// What the workspace's defaults fill a new part with: aluminium on its one machine, with the
// fallback library. No stock, no rule sets and no estimate profile are sent: the server uploads it
// on the workspace's first stock profile, checks it against every rule set, and prices it at its
// quote's estimate profile.
const DEFAULTS = {
  materialId: 'al',
  machineProfileId: 'vf2',
  toolCrib: crib('Default tools'),
  estimateProfileId: '',
}
const ON_STEEL = { ...DEFAULTS, materialId: 'steel', toolCrib: crib('Steel Only') }

describe('UploadPartModal', () => {
  it('asks in the table for one file as for several, its All parts row too', async () => {
    open()
    expect(screen.queryByRole('table')).toBeNull()
    await chooseFiles(step('a.step'))
    expect(await screen.findByRole('table')).toBeInTheDocument()
    expect(await loadedTable()).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Material for a.step: Aluminium. Change' }),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Upload part' })).toBeInTheDocument()

    await chooseFiles(step('a.step'), step('b.step'))
    expect(screen.getByRole('button', { name: /^Material for b\.step/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Upload 2 parts' })).toBeInTheDocument()
  })

  it('uploads each file with its own row’s choices', async () => {
    const props = open()
    const [a, b] = [step('a.step'), step('b.step')]
    await chooseFiles(a, b)
    await loadedTable()

    await chooseIn('Material for b.step', 'Steel')
    await userEvent.click(screen.getByRole('button', { name: 'Upload 2 parts' }))

    await waitFor(() => expect(props.onClose).toHaveBeenCalled())
    expect(mocks.uploadPart.mock.calls).toEqual([
      ['q1', a, { name: 'a', ...DEFAULTS }],
      ['q1', b, { name: 'b', ...ON_STEEL }],
    ])
    expect(props.onAdded).toHaveBeenCalledExactlyOnceWith(2)
  })

  it('uploads each file with its own DFM rule sets, the default unsent', async () => {
    const props = open()
    const [a, b] = [step('a.step'), step('b.step')]
    await chooseFiles(a, b)
    await loadedTable()

    await userEvent.click(screen.getByRole('button', { name: /^Rules for b\.step/ }))
    await userEvent.click(await screen.findByRole('checkbox', { name: /^Standard checks/ }))
    await userEvent.click(await screen.findByRole('checkbox', { name: /^Fine features/ }))
    await userEvent.keyboard('{Escape}')
    await userEvent.click(screen.getByRole('button', { name: 'Upload 2 parts' }))

    await waitFor(() => expect(props.onClose).toHaveBeenCalled())
    expect(mocks.uploadPart.mock.calls).toEqual([
      ['q1', a, { name: 'a', ...DEFAULTS }],
      ['q1', b, { name: 'b', ...DEFAULTS, dfmRuleSetIds: ['fine', 'std'] }],
    ])
  })

  it('keeps only the files not yet up when one fails, with their choices, and names it', async () => {
    mocks.uploadPart
      .mockResolvedValueOnce({ id: 'part', enginePartId: 'engine', analysisJobId: 'job' })
      .mockRejectedValueOnce(new Error('The Engine could not read it.'))
    const props = open()
    const [a, b, c] = [step('a.step'), step('b.step'), step('c.step')]
    await chooseFiles(a, b, c)
    await loadedTable()
    await chooseIn('Material for c.step', 'Steel')

    await userEvent.click(screen.getByRole('button', { name: 'Upload 3 parts' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'b.step: The Engine could not read it.',
    )
    expect(props.onAdded).toHaveBeenCalledExactlyOnceWith(1)
    expect(props.onClose).not.toHaveBeenCalled()

    // Retrying sends only what did not go up, each still with its own choices.
    mocks.uploadPart.mockClear()
    await userEvent.click(screen.getByRole('button', { name: 'Upload 2 parts' }))
    await waitFor(() => expect(props.onClose).toHaveBeenCalled())
    expect(mocks.uploadPart.mock.calls).toEqual([
      ['q1', b, { name: 'b', ...DEFAULTS }],
      ['q1', c, { name: 'c', ...ON_STEEL }],
    ])
  })

  it('starts files chosen again on what was being chosen', async () => {
    const props = open()
    await chooseFiles(step('a.step'), step('b.step'))
    await loadedTable()
    await chooseIn('Material for all parts', 'Steel')

    const [c, d] = [step('c.step'), step('d.step')]
    await chooseFiles(c, d)
    await userEvent.click(screen.getByRole('button', { name: 'Upload 2 parts' }))

    await waitFor(() => expect(props.onClose).toHaveBeenCalled())
    expect(mocks.uploadPart.mock.calls).toEqual([
      ['q1', c, { name: 'c', ...ON_STEEL }],
      ['q1', d, { name: 'd', ...ON_STEEL }],
    ])
  })

  it('names the file that still needs a choice, and uploads nothing', async () => {
    open()
    await chooseFiles(step('a.step'), step('b.step'))
    await loadedTable()
    await userEvent.click(screen.getByRole('button', { name: /^Tool crib for b\.step/ }))
    await userEvent.click(
      await screen.findByRole('button', { name: 'Remove Default tools for b.step' }),
    )

    await userEvent.click(screen.getByRole('button', { name: 'Upload 2 parts' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'b.step: Choose at least one tool library.',
    )
    expect(mocks.uploadPart).not.toHaveBeenCalled()
  })

  it('asks for one file’s stock in its row, and sends a fixed cylinder as chosen; a fixed box is Plan Part’s', async () => {
    const props = open()
    const a = step('a.step')
    await chooseFiles(a)
    await loadedTable()

    const stock = await openStock('a.step')
    await userEvent.click(stock.getByRole('combobox', { name: 'Mode' }))
    expect(screen.queryByRole('option', { name: 'Fixed Box' })).toBeNull()
    await userEvent.click(await screen.findByRole('option', { name: 'Fixed Cylinder' }))
    await userEvent.keyboard('{Escape}')
    await userEvent.click(screen.getByRole('button', { name: 'Upload part' }))

    await waitFor(() => expect(props.onClose).toHaveBeenCalled())
    expect(mocks.uploadPart.mock.calls).toEqual([
      [
        'q1',
        a,
        { name: 'a', ...DEFAULTS, machiningStock: initialFixedStock(null, 'fixedCylinder') },
      ],
    ])
  })

  it('sets every file’s stock from All parts, or one file’s from its row', async () => {
    const props = open()
    const [a, b] = [step('a.step'), step('b.step')]
    await chooseFiles(a, b)
    await loadedTable()

    let stock = await openStock('all parts')
    await userEvent.click(stock.getByRole('button', { name: /^Stock settings/ }))
    await userEvent.click(await screen.findByRole('option', { name: 'Round Stock' }))
    await userEvent.keyboard('{Escape}')
    stock = await openStock('b.step')
    await userEvent.click(stock.getByRole('button', { name: /^Stock settings/ }))
    await userEvent.click(await screen.findByRole('option', { name: 'Flat Bar' }))
    await userEvent.keyboard('{Escape}')
    await userEvent.click(screen.getByRole('button', { name: 'Upload 2 parts' }))

    await waitFor(() => expect(props.onClose).toHaveBeenCalled())
    expect(mocks.uploadPart.mock.calls).toEqual([
      ['q1', a, { name: 'a', ...DEFAULTS, stockProfileId: 'round' }],
      ['q1', b, { name: 'b', ...DEFAULTS, stockProfileId: 'flat' }],
    ])
  })

  it('prices every file at an estimate profile chosen in All parts, or one at its quote’s again', async () => {
    const props = open()
    const [a, b] = [step('a.step'), step('b.step')]
    await chooseFiles(a, b)
    await loadedTable()
    expect(
      screen.getByRole('button', {
        name: 'Estimate profile for all parts: Quote’s profile. Change',
      }),
    ).toBeInTheDocument()

    await chooseIn('Estimate profile for all parts', 'Rush')
    await chooseIn('Estimate profile for b.step', 'Quote’s profile')
    expect(
      screen.getByRole('button', { name: 'Estimate profile for all parts: Mixed. Change' }),
    ).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Upload 2 parts' }))

    await waitFor(() => expect(props.onClose).toHaveBeenCalled())
    expect(mocks.uploadPart.mock.calls).toEqual([
      ['q1', a, { name: 'a', ...DEFAULTS, estimateProfileId: 'rush' }],
      ['q1', b, { name: 'b', ...DEFAULTS }],
    ])
  })

  it('closes only an open crib cell on a press on the scrim, and itself on the next', async () => {
    const props = open()
    await chooseFiles(step('a.step'), step('b.step'))
    await loadedTable()
    await userEvent.click(screen.getByRole('button', { name: /^Tool crib for b\.step/ }))
    expect(await screen.findByLabelText('Tool crib for b.step')).toBeInTheDocument()

    // The scrim: the dialog's viewport, outside the panel.
    const scrim = screen.getByRole('dialog', { name: 'Upload parts' }).parentElement!
    await userEvent.click(scrim)
    await waitFor(() => expect(screen.queryByLabelText('Tool crib for b.step')).toBeNull())
    expect(props.onClose).not.toHaveBeenCalled()

    await userEvent.click(scrim)
    expect(props.onClose).toHaveBeenCalledOnce()
  })
})

describe('files dropped on the page', () => {
  it('opens on them, ready to upload', async () => {
    const props = { quoteId: 'q1', onAdded: vi.fn(), onClose: vi.fn() }
    render(
      <UnitsProvider>
        <UploadPartModal {...props} files={[step('a.step'), step('b.step')]} />
      </UnitsProvider>,
    )
    expect(await screen.findByText('2 files')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Upload 2 parts' })).toBeInTheDocument()
  })
})

describe('UploadPartModal processes', () => {
  /** The workspace's default process: steel on the UMC, its own crib, round stock, fine checks. */
  const STEEL_UMC = {
    id: 'steel-umc',
    name: 'Steel UMC',
    isDefault: true,
    materialId: 'steel',
    machineProfileId: 'umc',
    toolCrib: crib('Steel Only'),
    stockProfileId: 'round',
    dfmRuleSetIds: ['fine'],
    names: {
      material: 'Steel',
      machine: 'UMC-750',
      implicitLibraries: ['Steel Only'],
      explicitLibraries: 0,
      stock: 'Round Stock',
      dfmRuleSets: ['Fine features'],
    },
  }
  const ON_STEEL_UMC = {
    estimateProfileId: '',
    materialId: 'steel',
    machineProfileId: 'umc',
    toolCrib: crib('Steel Only'),
    stockProfileId: 'round',
    dfmRuleSetIds: ['fine'],
    processId: 'steel-umc',
  }

  it('starts a new row on the workspace’s default process, and uploads it with its values', async () => {
    mocks.processes = [STEEL_UMC]
    const props = open()
    const a = step('a.step')
    await chooseFiles(a)
    expect(
      await screen.findByRole('button', { name: 'Process for a.step: Steel UMC. Change' }),
    ).toBeInTheDocument()
    expect(
      await screen.findByRole('button', { name: 'Material for a.step: Steel. Change' }),
    ).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Upload part' }))

    await waitFor(() => expect(props.onClose).toHaveBeenCalled())
    expect(mocks.uploadPart.mock.calls).toEqual([['q1', a, { name: 'a', ...ON_STEEL_UMC }]])
  })

  it('starts on no process where the workspace has no default, filling as before', async () => {
    mocks.processes = [{ ...STEEL_UMC, isDefault: false }]
    const props = open()
    const a = step('a.step')
    await chooseFiles(a)
    await loadedTable()
    expect(
      screen.getByRole('button', { name: 'Process for a.step: No process. Change' }),
    ).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Upload part' }))

    await waitFor(() => expect(props.onClose).toHaveBeenCalled())
    expect(mocks.uploadPart.mock.calls).toEqual([['q1', a, { name: 'a', ...DEFAULTS }]])
  })

  it('keeps No process once picked over the default', async () => {
    mocks.processes = [STEEL_UMC]
    const props = open()
    const a = step('a.step')
    await chooseFiles(a)
    await screen.findByRole('button', { name: 'Process for a.step: Steel UMC. Change' })

    await chooseIn('Process for a.step', 'No process')
    await chooseIn('Material for a.step', 'Aluminium')
    await userEvent.click(screen.getByRole('button', { name: 'Upload part' }))

    await waitFor(() => expect(props.onClose).toHaveBeenCalled())
    // The default's values stay, the material chosen over them; no process is recorded.
    const [, , sent] = mocks.uploadPart.mock.calls[0]!
    expect(sent).toMatchObject({ materialId: 'al', machineProfileId: 'umc' })
    expect(sent).not.toHaveProperty('processId')
  })

  it('never puts a default process that loads late over an edit made before it', async () => {
    let arrive: (processes: Array<typeof STEEL_UMC>) => void = () => undefined
    mocks.processesLoad = () =>
      new Promise((resolve) => {
        arrive = resolve
      })
    const props = open()
    const a = step('a.step')
    await chooseFiles(a)
    await loadedTable()

    // Any cell decides the row's process: here one no process sets.
    await chooseIn('Estimate profile for a.step', 'Rush')
    arrive([STEEL_UMC])
    const process = screen.getByRole('button', { name: 'Process for a.step: No process. Change' })
    await waitFor(() => expect(process).not.toBeDisabled())
    await userEvent.click(screen.getByRole('button', { name: 'Upload part' }))

    await waitFor(() => expect(props.onClose).toHaveBeenCalled())
    expect(mocks.uploadPart.mock.calls).toEqual([
      ['q1', a, { name: 'a', ...DEFAULTS, estimateProfileId: 'rush' }],
    ])
  })
})
