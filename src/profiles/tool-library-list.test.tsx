import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Dialog, Toast } from '@toolpath/ui'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import '../../test/helpers/ui-matchers'
import { ApiError, type ExplicitToolLibrarySummary, type ImplicitToolLibrarySummary } from '../api'
import { defaultLibrarySettings } from '../common/implicit-tool-libraries'
import { UnitsProvider } from '../common/units-context'
import { confirmDeleteThenProcesses, usedByProcesses } from './test-support'
import { ToolLibraryList } from './tool-library-list'
import type * as ApiModule from '../api'

const { list, explicitApi } = vi.hoisted(() => ({
  list: vi.fn(),
  explicitApi: {
    list: vi.fn(),
    upload: vi.fn(),
    addVersion: vi.fn(),
    rename: vi.fn(),
    remove: vi.fn(),
  },
}))

vi.mock('../api', async (original) => {
  const actual = await original<typeof ApiModule>()
  return {
    ...actual,
    implicitToolLibraryApi: { ...actual.implicitToolLibraryApi, list },
    explicitToolLibraryApi: explicitApi,
  }
})
vi.mock('../account/currency-context', () => ({
  useAccountCurrency: () => ({ currency: 'USD' }),
}))

const SHOP: ImplicitToolLibrarySummary = {
  id: 'shop',
  name: 'Shop tools',
  isFallback: true,
  materialFamilies: ['P'],
  materialSettings: {},
  settings: {
    ...defaultLibrarySettings('in'),
    flatEndmill: { enabled: true, inch: { enabled: true, maxDiameter: 9.525 } },
    bullNose: { enabled: false },
    ballEndmill: { enabled: false },
  },
}

const FUSION: ExplicitToolLibrarySummary = {
  id: 'fusion',
  name: 'Harvey catalog',
  deleted: false,
  latest: {
    id: 'fusion-v3',
    number: 3,
    filename: 'harvey-tool.json',
    sizeBytes: 28_400_000,
    toolCount: 11_412,
    createdAt: '2026-11-11T12:00:00.000Z',
  },
  versions: [
    { id: 'fusion-v1', number: 1, toolCount: 11_000 },
    { id: 'fusion-v3', number: 3, toolCount: 11_412 },
  ],
}

/** A library the shop deleted: still in some cribs, but not listed here. */
const DELETED: ExplicitToolLibrarySummary = {
  ...FUSION,
  id: 'gone',
  name: 'Old catalog',
  deleted: true,
}

beforeEach(() => {
  vi.resetAllMocks()
  list.mockResolvedValue([SHOP])
  explicitApi.list.mockResolvedValue([])
})

const renderList = () =>
  render(
    <Toast.Provider>
      <Dialog.Provider>
        <UnitsProvider>
          <ToolLibraryList />
        </UnitsProvider>
      </Dialog.Provider>
      <Toast.List />
    </Toast.Provider>,
  )

const json = (name: string) => new File(['{"data":[]}'], name, { type: 'application/json' })

describe('ToolLibraryList with uploaded Fusion libraries', () => {
  beforeEach(() => {
    explicitApi.list.mockResolvedValue([FUSION])
  })

  it('lists them first, in a table of their own headed for their cells, with nothing to open', async () => {
    renderList()
    const menu = await screen.findByRole('button', { name: 'More actions for Harvey catalog' })
    const [fusion, implicit] = screen.getAllByRole('table')
    expect(fusion).toBe(screen.getByRole('table', { name: 'Fusion tool libraries' }))
    expect(
      within(fusion!)
        .getAllByRole('columnheader')
        .map((header) => header.textContent),
    ).toEqual(['Name', 'Kind', 'File', 'Tools', 'Actions'])
    const [row, ...others] = within(fusion!).getAllByRole('row').slice(1)
    expect(others).toEqual([])
    const cells = within(row!).getAllByRole('cell')
    expect(cells[0]).toHaveTextContent('Harvey catalog')
    expect(cells[1]).toHaveTextContent('Fusion')
    expect(cells[2]).toHaveTextContent('harvey-tool.json')
    expect(cells[2]).toHaveTextContent('v3 · 28.4 MB · Uploaded Nov 11, 2026')
    expect(cells[3]).toHaveTextContent('11,412 tools')
    expect(menu.closest('tr')).toBe(row)
    expect(within(row!).queryByRole('button', { name: /details of/ })).toBeNull()
    expect(within(row!).queryByRole('button', { name: /^Edit/ })).toBeNull()
    const [shop] = within(implicit!).getAllByRole('row').slice(1)
    expect(shop).toHaveTextContent('Shop tools')
    expect(shop).toHaveTextContent('Implicit')
    expect(
      within(shop!).getByRole('button', { name: 'Show details of Shop tools' }),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Upload Fusion library/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /New implicit tool library/ })).toBeInTheDocument()
  })

  it('renames one from its menu', async () => {
    explicitApi.rename.mockResolvedValue({ ...FUSION, name: 'Harvey' })
    renderList()
    await userEvent.click(
      await screen.findByRole('button', { name: 'More actions for Harvey catalog' }),
    )
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Rename' }))
    const dialog = await screen.findByRole('dialog')
    const name = within(dialog).getByRole('textbox', { name: 'Name' })
    await userEvent.clear(name)
    await userEvent.type(name, 'Harvey')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }))
    expect(explicitApi.rename).toHaveBeenCalledWith('fusion', 'Harvey')
    await waitFor(() => expect(explicitApi.list).toHaveBeenCalledTimes(2))
  })

  it('leaves a deleted library out', async () => {
    explicitApi.list.mockResolvedValue([DELETED, FUSION])
    renderList()
    await screen.findByRole('button', { name: 'More actions for Harvey catalog' })
    expect(screen.queryByText('Old catalog')).toBeNull()
    const fusion = screen.getByRole('table', { name: 'Fusion tool libraries' })
    expect(within(fusion).getAllByRole('row').slice(1)).toHaveLength(1)
  })

  it('draws no Fusion table where every uploaded library is deleted', async () => {
    explicitApi.list.mockResolvedValue([DELETED])
    renderList()
    await screen.findByRole('button', { name: 'Show details of Shop tools' })
    expect(screen.queryByRole('table', { name: 'Fusion tool libraries' })).toBeNull()
    expect(screen.getAllByRole('table')).toHaveLength(1)
  })

  it('offers Rename, Upload new version and Delete in its menu', async () => {
    renderList()
    await userEvent.click(
      await screen.findByRole('button', { name: 'More actions for Harvey catalog' }),
    )
    expect((await screen.findAllByRole('menuitem')).map((item) => item.textContent)).toEqual([
      'Rename',
      'Upload new versionParts keep their version until it is updated in their tool crib',
      'Delete',
    ])
  })

  it('uploads a new version from its menu, which says before it is pressed that parts keep theirs', async () => {
    explicitApi.addVersion.mockResolvedValue({
      ...FUSION,
      latest: { ...FUSION.latest, id: 'fusion-v4', number: 4 },
    })
    renderList()
    await userEvent.click(
      await screen.findByRole('button', { name: 'More actions for Harvey catalog' }),
    )
    const item = await screen.findByRole('menuitem', { name: /^Upload new version/ })
    expect(item).toHaveTextContent(
      'Parts keep their version until it is updated in their tool crib',
    )
    await userEvent.click(item)
    const file = json('harvey-v4.json')
    await userEvent.upload(
      screen.getByLabelText('Choose the library’s new version', { selector: 'input' }),
      file,
    )
    await waitFor(() => expect(explicitApi.addVersion).toHaveBeenCalledWith('fusion', file))
    await waitFor(() => expect(explicitApi.list).toHaveBeenCalledTimes(2))
    // The row shows the new version; no toast repeats it.
    expect(screen.queryByText('New version')).not.toBeInTheDocument()
    expect(screen.queryByText(/is now at v4/)).not.toBeInTheDocument()
  })

  it('deletes one from its menu once confirmed', async () => {
    explicitApi.remove.mockResolvedValue(undefined)
    renderList()
    await userEvent.click(
      await screen.findByRole('button', { name: 'More actions for Harvey catalog' }),
    )
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Delete' }))
    const confirm = await screen.findByRole('alertdialog')
    expect(confirm).toHaveTextContent(
      'Parts already using this library keep it until their tool crib is next changed. It is no longer offered for other parts.',
    )
    await userEvent.click(within(confirm).getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(explicitApi.remove).toHaveBeenCalledWith('fusion', []))
    await waitFor(() => expect(explicitApi.list).toHaveBeenCalledTimes(2))
    expect(screen.queryByText('Deleted')).not.toBeInTheDocument()
    expect(screen.queryByText(/has been deleted/)).not.toBeInTheDocument()
  })
})

/** A promise and the hands that settle it. */
const deferred = () => {
  let resolve = (_value: unknown) => {}
  let reject = (_error: unknown) => {}
  const promise = new Promise((settle, fail) => {
    resolve = settle
    reject = fail
  })
  return { promise, resolve, reject }
}

const MILL: ExplicitToolLibrarySummary = {
  ...FUSION,
  id: 'mill',
  name: 'Mill tools',
  latest: { ...FUSION.latest, toolCount: 63 },
}

const openMenu = async (name: string) =>
  userEvent.click(await screen.findByRole('button', { name: `More actions for ${name}` }))

const uploadVersion = async (name: string, file: File) => {
  await openMenu(name)
  await userEvent.click(await screen.findByRole('menuitem', { name: /^Upload new version/ }))
  await userEvent.upload(
    screen.getByLabelText('Choose the library’s new version', { selector: 'input' }),
    file,
  )
}

const rowOf = (name: string) => screen.getByText(name).closest('tr')!

describe('A Fusion library row at work', () => {
  it('keeps each of two uploads in flight marked until it is done', async () => {
    explicitApi.list.mockResolvedValue([FUSION, MILL])
    const first = deferred()
    const second = deferred()
    explicitApi.addVersion.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
    renderList()
    await uploadVersion('Harvey catalog', json('a.json'))
    await uploadVersion('Mill tools', json('b.json'))
    for (const name of ['Harvey catalog', 'Mill tools']) {
      expect(
        within(rowOf(name)).getByRole('img', { name: `Uploading ${name}` }),
      ).toBeInTheDocument()
      expect(rowOf(name)).not.toHaveTextContent('Working…')
      expect(rowOf(name)).not.toHaveTextContent(/\d tools?$/)
    }
    first.resolve(FUSION)
    await waitFor(() => expect(rowOf('Harvey catalog')).toHaveTextContent('11,412 tools'))
    expect(
      within(rowOf('Mill tools')).getByRole('img', { name: 'Uploading Mill tools' }),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'More actions for Mill tools' })).toBeDisabled()
    second.resolve(MILL)
    await waitFor(() => expect(rowOf('Mill tools')).toHaveTextContent('63 tools'))
  })

  it('says why a new version was refused', async () => {
    explicitApi.list.mockResolvedValue([FUSION])
    explicitApi.addVersion.mockRejectedValue(
      new ApiError('That file is the same as the library’s latest version.', 409),
    )
    renderList()
    await uploadVersion('Harvey catalog', json('a.json'))
    expect(
      await screen.findByText('That file is the same as the library’s latest version.'),
    ).toBeInTheDocument()
    expect(rowOf('Harvey catalog')).toHaveTextContent('11,412 tools')
  })

  it('offers no second Delete while one is in flight', async () => {
    explicitApi.list.mockResolvedValue([FUSION])
    const removing = deferred()
    explicitApi.remove.mockReturnValue(removing.promise)
    renderList()
    await openMenu('Harvey catalog')
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Delete' }))
    const confirm = await screen.findByRole('alertdialog')
    await userEvent.click(within(confirm).getByRole('button', { name: 'Delete' }))
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'More actions for Harvey catalog' }),
      ).toBeDisabled(),
    )
    await userEvent.click(screen.getByRole('button', { name: 'More actions for Harvey catalog' }))
    expect(screen.queryByRole('menuitem', { name: 'Delete' })).not.toBeInTheDocument()
    removing.resolve(undefined)
    await waitFor(() => expect(explicitApi.list).toHaveBeenCalledTimes(2))
    expect(explicitApi.remove).toHaveBeenCalledOnce()
  })

  it('says the uploaded libraries could not be listed, and still lists the implicit ones', async () => {
    explicitApi.list.mockRejectedValue(new ApiError('Could not load the tool libraries.', 500))
    renderList()
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load the tool libraries.')
    expect(await screen.findByRole('button', { name: 'Edit Shop tools' })).toBeInTheDocument()
  })

  it('shows a refused rename in its dialog', async () => {
    explicitApi.list.mockResolvedValue([FUSION])
    explicitApi.rename.mockRejectedValue(
      new ApiError('A tool library with that name already exists.', 409),
    )
    renderList()
    await openMenu('Harvey catalog')
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Rename' }))
    const dialog = await screen.findByRole('dialog')
    const name = within(dialog).getByRole('textbox', { name: 'Name' })
    await userEvent.clear(name)
    await userEvent.type(name, 'Shop tools')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'A tool library with that name already exists.',
    )
  })
})

describe('Uploading a Fusion library', () => {
  it('asks for a name and a file alone, and says why one was refused', async () => {
    explicitApi.upload.mockRejectedValue(
      new ApiError('A tool library with that name already exists.', 409),
    )
    renderList()
    await userEvent.click(await screen.findByRole('button', { name: /Upload Fusion library/ }))
    const dialog = await screen.findByRole('dialog')
    expect(dialog).not.toHaveTextContent(/Export the library/)
    expect(within(dialog).getAllByRole('textbox')).toHaveLength(1)
    const file = json('shop-tools.json')
    // Chosen through the dialog's own button, the native control hidden behind it.
    expect(
      within(dialog).getByRole('button', { name: 'Choose a Fusion library' }),
    ).toBeInTheDocument()
    await userEvent.upload(within(dialog).getByLabelText('Fusion tool library (.json)'), file)
    expect(within(dialog).getByRole('button', { name: /^shop-tools\.json/ })).toBeInTheDocument()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Upload' }))
    expect(explicitApi.upload).toHaveBeenCalledWith('shop-tools', file)
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'A tool library with that name already exists.',
    )
  })
})

describe('ToolLibraryList', () => {
  it('says what a library is for and which tools it makes, on one line', async () => {
    render(
      <Toast.Provider>
        <Dialog.Provider>
          <UnitsProvider>
            <ToolLibraryList />
          </UnitsProvider>
        </Dialog.Provider>
      </Toast.Provider>,
    )
    const row = (await screen.findByRole('button', { name: 'Edit Shop tools' })).closest('tr')!
    expect(row).toHaveTextContent('Steel (P)')
    expect(row).toHaveTextContent('Fallback')
    expect(row).toHaveTextContent('Face mill, Endmills, Drills, Chamfer, Keyseat, Taps')
    // Sizes wait until the row is opened.
    expect(screen.queryByText('Tool type')).not.toBeInTheDocument()
  })

  it('opens onto each type’s sizes in each system, and the types left out', async () => {
    render(
      <Toast.Provider>
        <Dialog.Provider>
          <UnitsProvider>
            <ToolLibraryList />
          </UnitsProvider>
        </Dialog.Provider>
      </Toast.Provider>,
    )
    await userEvent.click(await screen.findByRole('button', { name: 'Show details of Shop tools' }))
    const endmills = screen.getByRole('rowheader', { name: 'Endmills' }).closest('tr')!
    expect(endmills).toHaveTextContent('0.0313–0.375"')
    const drills = screen.getByRole('rowheader', { name: 'Drills' }).closest('tr')!
    expect(within(drills).getAllByRole('cell')[0]).toHaveTextContent('#80–2"')
    expect(screen.getByText('Off: Corner rounders')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Hide details of Shop tools' })).toHaveAttribute(
      'aria-expanded',
      'true',
    )
  })

  it('explains the shared sizes in a help popover only for a library with lists of its own', async () => {
    const own = { ...SHOP, id: 'own', name: 'Own tools', materialSettings: { N: SHOP.settings } }
    list.mockResolvedValue([SHOP, own])
    render(
      <Toast.Provider>
        <Dialog.Provider>
          <UnitsProvider>
            <ToolLibraryList />
          </UnitsProvider>
        </Dialog.Provider>
      </Toast.Provider>,
    )
    await userEvent.click(await screen.findByRole('button', { name: 'Show details of Shop tools' }))
    expect(screen.queryByRole('button', { name: 'About these sizes' })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Hide details of Shop tools' }))
    await userEvent.click(screen.getByRole('button', { name: 'Show details of Own tools' }))
    await userEvent.click(screen.getByRole('button', { name: 'About these sizes' }))
    expect(
      await screen.findByText(/with its own tool list is planned with that list/),
    ).toBeInTheDocument()
    expect(screen.queryByText(/These are the shared list’s sizes/)).not.toBeInTheDocument()
  })

  it('opens the editor from the row’s pencil, with Duplicate and Delete in the menu beside it', async () => {
    render(
      <Toast.Provider>
        <Dialog.Provider>
          <UnitsProvider>
            <ToolLibraryList />
          </UnitsProvider>
        </Dialog.Provider>
      </Toast.Provider>,
    )
    await userEvent.click(
      await screen.findByRole('button', { name: 'More actions for Shop tools' }),
    )
    expect(await screen.findByRole('menuitem', { name: 'Duplicate' })).toBeInTheDocument()
    expect(screen.queryByRole('menuitem', { name: 'Edit' })).not.toBeInTheDocument()
    await userEvent.keyboard('{Escape}')
    await userEvent.click(screen.getByRole('button', { name: 'Edit Shop tools' }))
    expect(await screen.findByRole('dialog')).toBeInTheDocument()
  })
})

describe('ToolLibraryList with uploaded Fusion libraries that processes use', () => {
  beforeEach(() => {
    explicitApi.list.mockResolvedValue([FUSION])
  })

  describe('deleting one processes use', () => {
    it('asks again with the processes, and deletes them with it once confirmed', async () => {
      explicitApi.remove.mockRejectedValueOnce(usedByProcesses()).mockResolvedValueOnce(undefined)
      renderList()
      await userEvent.click(
        await screen.findByRole('button', { name: 'More actions for Harvey catalog' }),
      )
      await userEvent.click(await screen.findByRole('menuitem', { name: 'Delete' }))
      const asked = await confirmDeleteThenProcesses()
      expect(asked).toHaveTextContent('3-axis aluminium')
      expect(asked).toHaveTextContent('afterwards no process will be the default')
      await userEvent.click(within(asked).getByRole('button', { name: 'Delete with 1 process' }))
      await waitFor(() => expect(explicitApi.remove).toHaveBeenLastCalledWith('fusion', ['p1']))
      expect(explicitApi.remove).toHaveBeenCalledTimes(2)
      expect(explicitApi.remove).toHaveBeenNthCalledWith(1, 'fusion', [])
      // The list reads again without it; no toast echoes the delete.
      await waitFor(() => expect(explicitApi.list).toHaveBeenCalledTimes(2))
      expect(screen.queryByText(/has been deleted/)).not.toBeInTheDocument()
    })

    it('leaves the library and its processes alone when cancelled', async () => {
      explicitApi.remove.mockRejectedValueOnce(usedByProcesses())
      renderList()
      await userEvent.click(
        await screen.findByRole('button', { name: 'More actions for Harvey catalog' }),
      )
      await userEvent.click(await screen.findByRole('menuitem', { name: 'Delete' }))
      const asked = await confirmDeleteThenProcesses()
      await userEvent.click(within(asked).getByRole('button', { name: 'Cancel' }))
      await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
      expect(explicitApi.remove).toHaveBeenCalledExactlyOnceWith('fusion', [])
      expect(screen.getByText('Harvey catalog')).toBeInTheDocument()
    })
  })
})
