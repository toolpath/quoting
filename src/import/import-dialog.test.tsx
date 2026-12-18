import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import '../../test/helpers/ui-matchers'
import type { PendingImportView, ProcessSummary, QuoteSummary } from '../api'
import { UnitsProvider } from '../common/units-context'
import { machine, material } from '../profiles/test-support'
import { ImportDialog } from './import-dialog'
import type * as ApiModule from '../api'

const mocks = vi.hoisted(() => ({
  claimImport: vi.fn(),
  createTag: vi.fn(),
  /** The workspace's processes: none unless a test gives some. */
  processes: [] as Array<ProcessSummary>,
  quotes: [] as Array<QuoteSummary>,
}))

vi.mock('../api', async (original) => ({
  ...(await original<typeof ApiModule>()),
  claimImport: mocks.claimImport,
  createTag: mocks.createTag,
  fetchTags: async () => [
    { id: 'rush', name: 'Rush', color: 'red', quoteCount: 1 },
    { id: 'aero', name: 'Aero', color: 'blue', quoteCount: 0 },
  ],
  fetchCustomers: async () => ({ customers: [] }),
  fetchQuotes: async () => ({ quotes: mocks.quotes }),
  materialApi: {
    list: async () => [material('al', 'N', 'Aluminium'), material('steel', 'P', 'Steel')],
  },
  machineProfileApi: { list: async () => [machine('vf2', 'VF-2'), machine('umc', 'UMC-750')] },
  processApi: { list: async () => mocks.processes },
  estimateProfileApi: {
    list: async () => [
      {
        id: 'rush',
        name: 'Rush',
        machiningRatePerHour: 200,
        baseCost: 0,
        setupCost: 100,
        templateId: null,
      },
      {
        id: 'standard',
        name: 'Standard',
        machiningRatePerHour: 120,
        baseCost: 0,
        setupCost: 50,
        templateId: null,
      },
    ],
  },
}))
vi.mock('../account/currency-context', () => ({
  useAccountCurrency: () => ({ currency: 'USD' }),
}))

const view: PendingImportView = {
  id: 'pending',
  from: '"Ada Lovelace" <ada@shop.example>',
  createdAt: '2026-11-13T00:00:00.000Z',
  files: [
    { index: 0, name: 'bracket.step', size: 13, contentType: '', kind: 'part' },
    { index: 1, name: 'spare.step', size: 13, contentType: '', kind: 'part' },
    { index: 2, name: 'bracket.pdf', size: 18, contentType: 'application/pdf', kind: 'file' },
  ],
  sender: { email: 'ada@shop.example', firstName: 'Ada', lastName: 'Lovelace', companyName: null },
  customerId: null,
}

beforeEach(() => {
  mocks.processes = []
  mocks.quotes = []
  mocks.claimImport.mockReset()
  mocks.createTag.mockReset()
  mocks.claimImport.mockResolvedValue({ quoteId: 'quote', files: [] })
})

const open = async () => {
  const props = { onImported: vi.fn(), onClose: vi.fn() }
  render(
    <UnitsProvider>
      <ImportDialog view={view} {...props} />
    </UnitsProvider>,
  )
  await waitFor(() =>
    expect(
      screen.getByRole('button', {
        name: 'Estimate profile for bracket.step: Quote’s profile. Change',
      }),
    ).not.toBeDisabled(),
  )
  return props
}

const choose = async (file: string, profile: string) => {
  await userEvent.click(
    screen.getByRole('button', { name: new RegExp(`^Estimate profile for ${file}:`) }),
  )
  await userEvent.click(await screen.findByRole('option', { name: new RegExp(`^${profile}`) }))
}

describe('ImportDialog estimate profiles', () => {
  it('sends each part’s chosen profile, leaving other parts on their quote’s and attachments without a picker', async () => {
    const props = await open()
    expect(screen.queryByRole('button', { name: /^Estimate profile for bracket.pdf:/ })).toBeNull()
    await choose('bracket.step', 'Rush')
    await userEvent.click(screen.getByRole('button', { name: 'Import' }))
    await waitFor(() => expect(props.onImported).toHaveBeenCalled())
    expect(mocks.claimImport).toHaveBeenCalledExactlyOnceWith('pending', {
      estimateProfileId: 'rush',
      files: [{ index: 0, estimateProfileId: 'rush' }],
    })
  })

  it('can follow the quote’s profile again after choosing an override', async () => {
    await open()
    await choose('bracket.step', 'Rush')
    await choose('bracket.step', 'Quote’s profile')
    await userEvent.click(screen.getByRole('button', { name: 'Import' }))
    await waitFor(() =>
      expect(mocks.claimImport).toHaveBeenCalledExactlyOnceWith('pending', {
        estimateProfileId: 'rush',
      }),
    )
  })

  it('disables excluded parts and removes the picker when a CAD file is kept as an attachment', async () => {
    await open()
    await userEvent.click(screen.getByRole('checkbox', { name: 'Import bracket.step' }))
    expect(
      screen.getByRole('button', { name: /^Estimate profile for bracket.step:/ }),
    ).toBeDisabled()
    await choose('spare.step', 'Rush')
    await userEvent.click(
      within(screen.getByRole('switch', { name: 'Import spare.step as' })).getByRole('button', {
        name: 'File',
      }),
    )
    expect(screen.queryByRole('button', { name: /^Estimate profile for spare.step:/ })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Import' }))
    await waitFor(() =>
      expect(mocks.claimImport).toHaveBeenCalledExactlyOnceWith('pending', {
        estimateProfileId: 'rush',
        files: [
          { index: 0, include: false },
          { index: 1, kind: 'file' },
        ],
      }),
    )
  })
})

describe('ImportDialog processes', () => {
  const process = (id: string, isDefault: boolean, materialId: string) => ({
    id,
    name: id,
    isDefault,
    materialId,
    machineProfileId: 'umc',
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

  it('starts each part on the default process, its values shown, and sends nothing for it', async () => {
    mocks.processes = [process('Steel UMC', true, 'steel')]
    const props = await open()
    expect(
      await screen.findByRole('button', { name: 'Process for bracket.step: Steel UMC. Change' }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Material for bracket.step: Steel. Change' }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Machine for bracket.step: UMC-750. Change' }),
    ).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Import' }))
    await waitFor(() => expect(props.onImported).toHaveBeenCalled())
    expect(mocks.claimImport).toHaveBeenCalledWith('pending', { estimateProfileId: 'rush' })
  })

  it('sends a process chosen for a part, and none as null', async () => {
    mocks.processes = [process('Steel UMC', true, 'steel'), process('Aluminium UMC', false, 'al')]
    const props = await open()
    const pick = async (file: string, option: string) => {
      await userEvent.click(
        await screen.findByRole('button', { name: new RegExp(`^Process for ${file}:`) }),
      )
      await userEvent.click(await screen.findByRole('option', { name: new RegExp(`^${option}`) }))
    }
    await pick('bracket.step', 'Aluminium UMC')
    expect(
      screen.getByRole('button', { name: 'Material for bracket.step: Aluminium. Change' }),
    ).toBeInTheDocument()
    await pick('spare.step', 'No process')

    await userEvent.click(screen.getByRole('button', { name: 'Import' }))
    await waitFor(() => expect(props.onImported).toHaveBeenCalled())
    expect(mocks.claimImport).toHaveBeenCalledWith('pending', {
      estimateProfileId: 'rush',
      files: [
        { index: 0, processId: 'Aluminium UMC' },
        { index: 1, processId: null },
      ],
    })
  })
})

describe('ImportDialog tags', () => {
  const addTag = async () => {
    await userEvent.click(screen.getByRole('combobox', { name: 'Add a tag to the new quote' }))
    return screen.findByRole('combobox', { name: 'Search or create a tag for the new quote' })
  }

  it('sends the tags chosen, made or taken off before importing', async () => {
    mocks.createTag.mockResolvedValue({ id: 'urgent', name: 'Urgent', color: 'default' })
    const props = await open()
    await addTag()
    await userEvent.click(await screen.findByRole('option', { name: 'Rush' }))
    await addTag()
    await userEvent.click(await screen.findByRole('option', { name: 'Aero' }))
    await addTag()
    await userEvent.keyboard('Urgent')
    await screen.findByRole('option', { name: /Create tag:\s*Urgent/ })
    await userEvent.keyboard('{Enter}')
    await waitFor(() =>
      expect(
        within(screen.getByRole('list', { name: 'Tags on the new quote' }))
          .getAllByRole('listitem')
          .map((item) => item.textContent),
      ).toEqual(['Rush', 'Aero', 'Urgent']),
    )
    await userEvent.click(screen.getByRole('button', { name: 'Remove tag Aero' }))
    await userEvent.click(screen.getByRole('button', { name: 'Import' }))
    await waitFor(() => expect(props.onImported).toHaveBeenCalled())
    expect(mocks.createTag).toHaveBeenCalledExactlyOnceWith({ name: 'Urgent', color: 'default' })
    expect(mocks.claimImport).toHaveBeenCalledExactlyOnceWith('pending', {
      estimateProfileId: 'rush',
      tagIds: ['rush', 'urgent'],
    })
  })

  it('shows the selected quote’s tags and sends removed tags', async () => {
    mocks.quotes = [
      {
        id: 'quote',
        reference: 'Q-1',
        customer: { name: 'Ada' },
        tags: [{ id: 'rush', name: 'Rush', color: 'red' }],
      } as QuoteSummary,
    ]
    await open()
    await userEvent.click(screen.getByRole('button', { name: 'Existing quote' }))
    await userEvent.click(screen.getByRole('button', { name: 'Quote' }))
    await userEvent.click(await screen.findByRole('option', { name: 'Q-1 · Ada' }))
    await userEvent.click(screen.getByRole('button', { name: 'Remove tag Rush' }))
    await userEvent.click(screen.getByRole('button', { name: 'Import' }))
    await waitFor(() =>
      expect(mocks.claimImport).toHaveBeenCalledWith('pending', {
        quoteId: 'quote',
        removeTagIds: ['rush'],
      }),
    )
  })

  it('waits for a new tag before allowing an import', async () => {
    let resolveTag!: (value: { id: string; name: string; color: 'default' }) => void
    mocks.createTag.mockReturnValue(
      new Promise((resolve) => {
        resolveTag = resolve
      }),
    )
    await open()
    await addTag()
    await userEvent.keyboard('Urgent')
    await screen.findByRole('option', { name: /Create tag:\s*Urgent/ })
    await userEvent.keyboard('{Enter}')
    expect(screen.getByRole('button', { name: 'Import' })).toBeDisabled()
    expect(mocks.claimImport).not.toHaveBeenCalled()
    resolveTag({ id: 'urgent', name: 'Urgent', color: 'default' })
    await waitFor(() => expect(screen.getByRole('button', { name: 'Import' })).not.toBeDisabled())
    await userEvent.click(screen.getByRole('button', { name: 'Import' }))
    await waitFor(() =>
      expect(mocks.claimImport).toHaveBeenCalledWith('pending', {
        estimateProfileId: 'rush',
        tagIds: ['urgent'],
      }),
    )
  })
})

describe('ImportDialog quote estimate profile', () => {
  const quoteProfile = () => screen.getByRole('button', { name: 'Estimate profile' })

  it('opens a new quote on the org’s first profile and sends the one chosen', async () => {
    const props = await open()
    expect(quoteProfile()).toHaveTextContent('Rush')
    quoteProfile().focus()
    await userEvent.keyboard('{ArrowDown}')
    await userEvent.click(await screen.findByRole('option', { name: 'Standard' }))
    await userEvent.click(screen.getByRole('button', { name: 'Import' }))
    await waitFor(() => expect(props.onImported).toHaveBeenCalled())
    expect(mocks.claimImport).toHaveBeenCalledExactlyOnceWith('pending', {
      estimateProfileId: 'standard',
    })
  })

  it('leaves an existing quote’s profile alone', async () => {
    await open()
    await userEvent.click(screen.getByRole('button', { name: 'Existing quote' }))
    expect(screen.queryByRole('button', { name: 'Estimate profile' })).toBeNull()
  })
})
