import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Dialog, Toast } from '@toolpath/ui'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError, type EstimateStatePayload, type PartSummary } from '../api'
import { download } from '../common/download'
import { UnitsProvider } from '../common/units-context'
import { PartList } from './part-list'
import { assemblyPath, itemStagePath, partPath, partStagePath, type PartTab } from './quote-route'
import { visibleParts } from './part-sort'
import { moveAssembly } from './quote-status'
import type { FiguresState } from './use-part-figures'
import '../../test/helpers/ui-matchers'
import type * as ApiModule from '../api'
import type * as DownloadModule from '../common/download'
import type * as QuoteStatusModule from './quote-status'

const api = vi.hoisted(() => ({
  savePartEstimate: vi.fn(),
  setAssemblyQuantity: vi.fn(),
  setAssemblyApproval: vi.fn(),
  setAssemblyNoQuote: vi.fn(),
  moveAssemblyStage: vi.fn(),
  renameAssembly: vi.fn(),
  deleteAssembly: vi.fn(),
  deletePart: vi.fn(),
  renamePart: vi.fn(),
  fetchPartEstimate: vi.fn(),
  fetchPartSource: vi.fn(),
  fetchPartThumbnail: vi.fn(),
  retryPart: vi.fn(),
}))
vi.mock('../api', async (original) => ({
  ...(await original<typeof ApiModule>()),
  ...api,
}))
vi.mock('../common/download', async (original) => ({
  ...(await original<typeof DownloadModule>()),
  download: vi.fn(),
}))
// The assembly's move as it is, but for a test that has it answer as the server would.
vi.mock('./quote-status', async (original) => {
  const actual = await original<typeof QuoteStatusModule>()
  return { ...actual, moveAssembly: vi.fn(actual.moveAssembly) }
})

/** A part alone, ×1, in Estimate, priced: an assembly of one part reads as that part. */
const PART = {
  id: 'p1',
  assemblyId: 'a1',
  assemblyName: 'bracket.step',
  assemblyQuantity: 2,
  name: 'Bracket',
  material: '6061-T6',
  machineProfileName: 'Haas VF-2',
  stage: 'estimate',
  state: { kind: 'priced', review: 'confirmed', edited: false },
  plan: 'available',
  estimate: 'available',
  planned: true,
  noQuote: false,
  flagged: false,
  dfm: null,
  size: null,
  sizeMm: null,
  shapeCount: 1,
  stockBodiesTaken: 0,
  countOverride: null,
  count: 1,
  sourceFilename: 'Bracket.STEP',
} as unknown as PartSummary

/** A split assembly: a plate ×1, a bolt ×4 and a washer counted 0. */
const SPLIT = { assemblyId: 'a2', assemblyName: 'Fixture' }
const PLATE = { ...PART, ...SPLIT, id: 'p2', name: 'Plate' }
const BOLT = {
  ...PART,
  ...SPLIT,
  id: 'p3',
  name: 'Bolt',
  shapeCount: 4,
  stockBodiesTaken: 0,
  count: 4,
}
const WASHER = {
  ...PART,
  ...SPLIT,
  id: 'p4',
  name: 'Washer',
  countOverride: 0,
  count: 0,
} as PartSummary
const FIXTURE = [PLATE, BOLT, WASHER]

/** The list of these parts, with their figures. */
const renderList = (
  parts: Array<PartSummary>,
  {
    all,
    matched,
    heldOpen,
    locked = false,
    figures = new Map(),
    update = () => undefined,
    onChanged = () => undefined,
  }: {
    /** Every part the page holds, where `parts` are only those a search or filter kept. */
    all?: ReadonlyArray<PartSummary>
    matched?: (part: PartSummary) => boolean
    heldOpen?: string
    locked?: boolean
    figures?: ReadonlyMap<string, FiguresState>
    update?: (partId: string, payload: EstimateStatePayload) => void
    onChanged?: () => void
  } = {},
) => {
  const list = (shown: Array<PartSummary>) => (
    <MemoryRouter>
      <Toast.Provider>
        <Toast.List />
        <Dialog.Provider>
          <UnitsProvider>
            <PartList
              parts={shown}
              {...(all === undefined ? {} : { all })}
              matched={matched}
              heldOpen={heldOpen}
              hrefFor={(part, tab?: PartTab) =>
                tab ? partPath('q1', part, tab) : partStagePath('q1', part)
              }
              assemblyHref={(item, tab?: PartTab) =>
                tab ? assemblyPath('q1', item.id, tab) : itemStagePath('q1', item)
              }
              opens={() => 'Estimate'}
              locked={locked}
              onChanged={onChanged}
              figures={figures}
              update={update}
              flags={new Map()}
              onFlag={async () => undefined}
            />
          </UnitsProvider>
        </Dialog.Provider>
      </Toast.Provider>
    </MemoryRouter>
  )
  const view = render(list(parts))
  return { ...view, rerender: (next: Array<PartSummary>) => view.rerender(list(next)) }
}

/** Every row of the list, top to bottom. */
const rows = (container: HTMLElement) => [...container.querySelectorAll('.group\\/row')]

/** A part's figures: its assembly's quantity, priced at `pieces`. */
const priced = (pieces: number): FiguresState => ({
  state: 'ready',
  stale: false,
  figures: {
    priced: true,
    quantity: pieces,
    assemblyQuantity: 2,
    currency: 'USD',
    secondsEach: 60,
    secondsTotal: 60 * pieces,
    costEach: 10,
    costTotal: 10 * pieces,
    directions: [],
    tools: 0,
    breakdown: {
      machining: { secondsEach: 60, costEach: 10, timeEdited: false, costEdited: false },
      material: { cost: 0, edited: false },
      setup: { cost: 0, edited: false },
    },
    patches: {},
  },
})

/** Type into the grid's field of a row, and press Enter. */
const typeInto = async (id: string, value: string) => {
  const input = document.getElementById(id) as HTMLInputElement
  fireEvent.input(input, { target: { value } })
  await act(async () => fireEvent.keyDown(input, { key: 'Enter' }))
}

/** The server's answer to a write that would unsend a sent quote. */
const wouldUnsend = () => new ApiError('The quote was sent.', 409, { error: 'would_unsend' })

beforeEach(() => {
  vi.mocked(download).mockReset()
  for (const mock of Object.values(api)) {
    mock.mockReset().mockResolvedValue(null)
  }
  api.fetchPartEstimate.mockImplementation(async (id: string) => ({ id }))
})

describe('PartList: a part alone ×1', () => {
  it('is one row, as a part always was: its name, its quantity and its own stage, no assembly row', () => {
    const { container } = renderList([PART], { figures: new Map([[PART.id, priced(2)]]) })
    expect(rows(container)).toHaveLength(1)
    expect(screen.getByRole('link', { name: 'Estimate for Bracket' })).toHaveAttribute(
      'href',
      '/quotes/q1/assemblies/a1?part=p1',
    )
    expect(screen.queryByText(/^Assembly ·/)).toBeNull()
    expect(screen.queryByText(/^×/)).toBeNull()
    expect(screen.getByRole('button', { name: 'Status of Bracket' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Rename Bracket' })).toBeInTheDocument()
    expect(rows(container)[0]).not.toHaveClass('opacity-60')
  })

  it('shows and edits how many assemblies are quoted, never the part’s pieces', async () => {
    const update = vi.fn<(partId: string, payload: EstimateStatePayload) => void>()
    renderList([PART], { figures: new Map([[PART.id, priced(2)]]), update })
    await act(async () => fireEvent.click(screen.getByText('2')))
    await typeInto('editable-quantity-p1', '3')
    expect(api.setAssemblyQuantity).toHaveBeenCalledExactlyOnceWith('a1', 3)
    expect(api.savePartEstimate).not.toHaveBeenCalled()
    expect(update.mock.calls.map(([id]) => id)).toEqual(['p1'])
  })

  it('keeps the part’s own Rename and Delete in its menu, and its own No quote and moves', async () => {
    renderList([PART])
    await userEvent.click(screen.getByRole('button', { name: 'Actions for Bracket' }))
    expect(await screen.findByRole('menuitem', { name: 'Rename' })).toBeInTheDocument()
    expect(screen.getByRole('menuitem', { name: 'Delete' })).toBeInTheDocument()
    expect(screen.queryByRole('menuitem', { name: /assembly/ })).toBeNull()
    await userEvent.keyboard('{Escape}')
    await userEvent.click(screen.getByRole('button', { name: 'Status of Bracket' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: /No quote/ }))
    expect(api.setAssemblyNoQuote).toHaveBeenCalledWith('a1', true)
  })

  it('says in the menu why Rename and Delete are off on a read-only revision', async () => {
    renderList([PART], { locked: true })
    await userEvent.click(screen.getByRole('button', { name: 'Actions for Bracket' }))
    for (const name of ['Rename', 'Delete']) {
      const item = await screen.findByRole('menuitem', { name: new RegExp(`^${name}`) })
      expect(item).toHaveAttribute('aria-disabled', 'true')
      expect(item).toHaveTextContent('Read-only revision')
    }
  })

  it('deletes the part, asking first on a sent quote in words for a part alone', async () => {
    api.deletePart.mockRejectedValueOnce(wouldUnsend())
    renderList([PART])
    await userEvent.click(screen.getByRole('button', { name: 'Actions for Bracket' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Delete' }))
    await userEvent.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', { name: /Delete/ }),
    )
    const asked = (await screen.findByText('Delete a sent quote’s part?')).closest(
      '[role="alertdialog"]',
    ) as HTMLElement
    expect(asked).toHaveTextContent('marked as not sent, and its estimate is deleted with it.')
    await userEvent.click(within(asked).getByRole('button', { name: 'Delete' }))
    expect(api.deletePart).toHaveBeenLastCalledWith('p1', { unsend: true })
  })

  it('links a part’s material and machine to its Plan page, whatever its stage', () => {
    renderList([PART])
    for (const kind of ['Material', 'Machine']) {
      expect(
        screen.getByRole('link', { name: new RegExp(`^${kind} for Bracket`) }),
      ).toHaveAttribute('href', '/quotes/q1/assemblies/a1/plan?part=p1')
    }
  })

  const clickDownload = async () => {
    await userEvent.click(screen.getByRole('button', { name: 'Actions for Bracket' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Download CAD file' }))
  }

  it.each([
    ['the name it was uploaded with', 'Bracket.STEP', 'Bracket.STEP'],
    ['the part’s name when that was never kept', null, 'Bracket'],
  ])(
    'downloads the CAD file under %s, on a locked revision too',
    async (_, sourceFilename, name) => {
      const blob = new Blob(['ISO-10303-21;'])
      api.fetchPartSource.mockResolvedValue(blob)
      renderList([{ ...PART, sourceFilename }], { locked: true })

      await clickDownload()

      expect(api.fetchPartSource).toHaveBeenCalledWith('p1')
      expect(download).toHaveBeenCalledWith(blob, name)
    },
  )

  it('says so when no copy of the CAD file is stored', async () => {
    api.fetchPartSource.mockRejectedValue(
      new ApiError('No copy of this part’s CAD file is stored.', 404),
    )
    renderList([PART])

    await clickDownload()

    expect(await screen.findByText('CAD file not downloaded')).toBeInTheDocument()
    expect(screen.getByText('No copy of this part’s CAD file is stored.')).toBeInTheDocument()
  })
})

describe('PartList: a split assembly', () => {
  const figures = new Map([
    [PLATE.id, priced(2)],
    [BOLT.id, priced(8)],
    [WASHER.id, priced(0)],
  ])

  it('is its own row, its parts beneath with their counts and pieces, a part counted 0 muted as not made', () => {
    const { container } = renderList(FIXTURE, { figures })
    const [assembly, plate, bolt, washer] = rows(container)
    expect(rows(container)).toHaveLength(4)
    expect(assembly).toHaveTextContent('Fixture')
    expect(assembly).toHaveTextContent('Assembly · 3 parts')
    // Its quantity in assemblies, and what its parts made come to: $20 and $80.
    expect(assembly).toHaveTextContent('$100.00')
    expect(plate).toHaveTextContent('×1')
    expect(plate).toHaveTextContent('2 pieces')
    expect(bolt).toHaveTextContent('×4')
    expect(bolt).toHaveTextContent('8 pieces')
    expect(bolt).toHaveTextContent('$80.00')
    expect(washer).toHaveTextContent('×0')
    expect(washer).toHaveTextContent('Not made')
    expect(washer).not.toHaveTextContent('$')
    expect(washer).toHaveClass('opacity-60')
    expect(bolt).not.toHaveClass('opacity-60')
  })

  it('edits the assembly’s quantity on its row, pricing every part of it again', async () => {
    const update = vi.fn<(partId: string, payload: EstimateStatePayload) => void>()
    renderList([...FIXTURE, PART], { figures, update })
    await act(async () =>
      fireEvent.click(within(rows(document.body)[0] as HTMLElement).getByText('2')),
    )
    await typeInto('editable-quantity-assembly:a2', '3')
    expect(api.setAssemblyQuantity).toHaveBeenCalledExactlyOnceWith('a2', 3)
    expect(update.mock.calls.map(([id]) => id).sort((a, b) => a.localeCompare(b))).toEqual([
      'p2',
      'p3',
      'p4',
    ])
  })

  it('edits no quantity on a part beneath it: its count is edited on its Estimate page', async () => {
    renderList(FIXTURE, { figures })
    await act(async () => fireEvent.click(screen.getByText('×4')))
    expect(document.getElementById('editable-quantity-p3')).toBeNull()
  })

  it('moves and approves the assembly from its status, and leaves it off the quote', async () => {
    renderList(FIXTURE, { figures })
    await userEvent.click(screen.getByRole('button', { name: 'Status of Fixture' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: /Move to Quote/ }))
    expect(api.setAssemblyApproval).toHaveBeenCalledExactlyOnceWith('a2', true)
    await userEvent.click(screen.getByRole('button', { name: 'Status of Fixture' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: /Back to Review Plan/ }))
    expect(api.moveAssemblyStage).toHaveBeenCalledExactlyOnceWith('a2', 'review')
    await userEvent.click(screen.getByRole('button', { name: 'Status of Fixture' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: /No quote/ }))
    expect(api.setAssemblyNoQuote).toHaveBeenCalledExactlyOnceWith('a2', true)
  })

  it('offers a part beneath it no move and no No quote: those are the assembly’s', async () => {
    renderList(FIXTURE, { figures })
    await userEvent.click(screen.getByRole('button', { name: 'Status of Bolt' }))
    expect(await screen.findByRole('menuitem', { name: /Flag/ })).toBeInTheDocument()
    expect(screen.queryByRole('menuitem', { name: /Move to|Back to|No quote/ })).toBeNull()
  })

  // The plate is cut from a body of the washer's shape; the washer, counted 0, has no size yet.
  const WAITING = { ...PLATE, stockSizePending: true, stockShapePartId: WASHER.id } as PartSummary
  const STOCK = {
    ...WASHER,
    countOverride: null,
    stockBodiesTaken: 1,
    state: { kind: 'plan_failed', error: 'Not made.' },
  } as PartSummary
  const REFUSAL =
    'Plate is cut from a body of Washer, which has no size yet, so its material can’t be priced. Wait for Washer to be measured, or Try again on it.'

  it('says a sign-off refused for want of a stock body’s size in the server’s words', async () => {
    api.setAssemblyApproval.mockRejectedValueOnce(
      new ApiError(REFUSAL, 409, { error: 'stock_size_pending', message: REFUSAL }),
    )
    renderList([WAITING, BOLT, STOCK], { figures })
    await userEvent.click(screen.getByRole('button', { name: 'Status of Fixture' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: /Move to Quote/ }))
    expect(await screen.findByText('Assembly not moved')).toBeInTheDocument()
    expect(screen.getByText(REFUSAL)).toBeInTheDocument()
  })

  it('offers Try again on a part counted 0 a part made waits on, to measure it', async () => {
    const onChanged = vi.fn()
    const { rerender } = renderList([WAITING, BOLT, STOCK], { figures, onChanged })
    await userEvent.click(screen.getByRole('button', { name: 'Try again on Washer' }))
    expect(api.retryPart).toHaveBeenCalledExactlyOnceWith(STOCK.id)
    expect(onChanged).toHaveBeenCalled()
    // Nobody waiting on it (measured), or the plate cut from another part: nothing to offer.
    rerender([PLATE, BOLT, STOCK])
    expect(screen.queryByRole('button', { name: 'Try again on Washer' })).toBeNull()
    rerender([{ ...WAITING, stockShapePartId: BOLT.id }, BOLT, STOCK])
    expect(screen.queryByRole('button', { name: 'Try again on Washer' })).toBeNull()
  })

  it('renames the assembly from its menu, asking first on a sent quote in words for a rename', async () => {
    api.renameAssembly.mockRejectedValueOnce(wouldUnsend())
    renderList(FIXTURE, { figures })
    await userEvent.click(screen.getByRole('button', { name: 'Actions for Fixture' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Rename assembly' }))
    await typeInto('editable-name-assembly:a2', 'Jig')
    const asked = await screen.findByRole('alertdialog')
    expect(asked).toHaveTextContent('Rename a sent quote’s assembly?')
    expect(asked).toHaveTextContent(
      'This quote was sent. Renaming this assembly changes what it offers, so it will be marked as not sent, and the assembly stays approved.',
    )
    expect(asked).not.toHaveTextContent('approving again')
    await userEvent.click(within(asked).getByRole('button', { name: 'Rename' }))
    expect(api.renameAssembly.mock.calls).toEqual([
      ['a2', 'Jig', { unsend: false }],
      ['a2', 'Jig', { unsend: true }],
    ])
    expect(api.renamePart).not.toHaveBeenCalled()
  })

  it('deletes the assembly from its menu, asking first on a sent quote in words for a delete', async () => {
    api.deleteAssembly.mockRejectedValueOnce(wouldUnsend())
    const onChanged = vi.fn()
    renderList(FIXTURE, { figures, onChanged })
    await userEvent.click(screen.getByRole('button', { name: 'Actions for Fixture' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Delete assembly' }))
    const sure = await screen.findByRole('alertdialog')
    expect(sure).toHaveTextContent(
      'Removes the assembly, its 3 parts and their estimates from the quote.',
    )
    await userEvent.click(within(sure).getByRole('button', { name: 'Delete assembly' }))
    const asked = (await screen.findByText('Delete a sent quote’s assembly?')).closest(
      '[role="alertdialog"]',
    ) as HTMLElement
    expect(asked).toHaveTextContent(
      'This quote was sent. Deleting this assembly changes what it offers, so it will be marked as not sent, and its parts and their estimates are deleted with it.',
    )
    await userEvent.click(within(asked).getByRole('button', { name: 'Delete' }))
    expect(api.deleteAssembly.mock.calls).toEqual([
      ['a2', { unsend: false }],
      ['a2', { unsend: true }],
    ])
    // The row going is the confirmation: no toast says it again.
    await waitFor(() => expect(onChanged).toHaveBeenCalled())
    expect(screen.queryByText('Assembly deleted')).toBeNull()
  })

  it('deletes nothing when the person keeps the sent quote as it is', async () => {
    api.deleteAssembly.mockRejectedValueOnce(wouldUnsend())
    renderList(FIXTURE, { figures })
    await userEvent.click(screen.getByRole('button', { name: 'Actions for Fixture' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Delete assembly' }))
    await userEvent.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', {
        name: 'Delete assembly',
      }),
    )
    const asked = (await screen.findByText('Delete a sent quote’s assembly?')).closest(
      '[role="alertdialog"]',
    ) as HTMLElement
    await userEvent.click(within(asked).getByRole('button', { name: 'Cancel' }))
    expect(api.deleteAssembly).toHaveBeenCalledOnce()
    expect(screen.queryByText('Assembly deleted')).toBeNull()
  })

  it('opens the assembly’s own page by its stage, not its first part’s; in Quote, the quote', () => {
    const { rerender } = renderList(FIXTURE, { figures })
    expect(screen.getByRole('link', { name: 'Estimate for Fixture' })).toHaveAttribute(
      'href',
      '/quotes/q1/assemblies/a2',
    )
    rerender(FIXTURE.map((part) => ({ ...part, stage: 'setup' as const })))
    expect(screen.getByRole('link', { name: 'Estimate for Fixture' })).toHaveAttribute(
      'href',
      '/quotes/q1/assemblies/a2/plan',
    )
    rerender(FIXTURE.map((part) => ({ ...part, stage: 'quote' as const })))
    expect(screen.getByRole('link', { name: 'Estimate for Fixture' })).toHaveAttribute(
      'href',
      '/quotes/q1/quote',
    )
  })

  it('offers Counts from its menu in Quote alone, where its row opens the quote', async () => {
    const { rerender } = renderList(FIXTURE, { figures })
    await userEvent.click(screen.getByRole('button', { name: 'Actions for Fixture' }))
    expect(await screen.findByRole('menuitem', { name: 'View' })).toBeInTheDocument()
    expect(screen.queryByRole('menuitem', { name: 'Counts' })).toBeNull()
    await userEvent.keyboard('{Escape}')
    rerender(FIXTURE.map((part) => ({ ...part, stage: 'quote' as const })))
    await userEvent.click(screen.getByRole('button', { name: 'Actions for Fixture' }))
    expect(await screen.findByRole('menuitem', { name: 'Counts' })).toBeInTheDocument()
  })

  it('says a move its Apply went in on, but another part kept in Plan Part, as not moved', async () => {
    vi.mocked(moveAssembly).mockResolvedValueOnce({
      partId: 'p3',
      message: 'Bolt: Toolpath is still reading the model.',
    })
    renderList(
      FIXTURE.map((part) => ({ ...part, stage: 'setup' as const })),
      { figures },
    )
    await userEvent.click(screen.getByRole('button', { name: 'Status of Fixture' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: /Move to Review Plan/ }))
    expect(await screen.findByText('Assembly not moved')).toBeInTheDocument()
    expect(
      screen.getByText(
        'The assembly stays in Plan Part: Bolt: Toolpath is still reading the model.',
      ),
    ).toBeInTheDocument()
  })

  it('says a failed write of the assembly’s as the assembly’s', async () => {
    api.setAssemblyNoQuote.mockRejectedValueOnce('nothing to say')
    renderList(FIXTURE, { figures })
    await userEvent.click(screen.getByRole('button', { name: 'Status of Fixture' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: /No quote/ }))
    expect(await screen.findByText('Assembly not left off')).toBeInTheDocument()
    expect(screen.getByText('Could not change this assembly.')).toBeInTheDocument()
  })

  it('reads nothing again when a rename is kept off a sent quote', async () => {
    api.renameAssembly.mockRejectedValueOnce(wouldUnsend())
    const onChanged = vi.fn()
    renderList(FIXTURE, { figures, onChanged })
    await userEvent.click(screen.getByRole('button', { name: 'Actions for Fixture' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Rename assembly' }))
    await typeInto('editable-name-assembly:a2', 'Jig')
    await userEvent.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Cancel' }),
    )
    expect(api.renameAssembly).toHaveBeenCalledOnce()
    expect(onChanged).not.toHaveBeenCalled()
  })

  it('deletes a part of it, asking first on a sent quote in words for the assembly’s approval', async () => {
    api.deletePart.mockRejectedValueOnce(wouldUnsend())
    const onChanged = vi.fn()
    renderList(FIXTURE, { figures, onChanged })
    await userEvent.click(screen.getByRole('button', { name: 'Actions for Bolt' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Delete' }))
    await userEvent.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', { name: /Delete/ }),
    )
    const asked = (await screen.findByText('Delete a sent quote’s part?')).closest(
      '[role="alertdialog"]',
    ) as HTMLElement
    expect(asked).toHaveTextContent(
      'This quote was sent. Deleting this part changes what it offers, so it will be marked as not sent, and the assembly will need approving again.',
    )
    await userEvent.click(within(asked).getByRole('button', { name: 'Delete' }))
    expect(api.deletePart.mock.calls).toEqual([
      ['p3', { unsend: false }],
      ['p3', { unsend: true }],
    ])
    await waitFor(() => expect(onChanged).toHaveBeenCalled())
    expect(screen.queryByText('Part deleted')).toBeNull()
  })

  it('deletes no part when the person keeps the sent quote as it is', async () => {
    api.deletePart.mockRejectedValueOnce(wouldUnsend())
    const onChanged = vi.fn()
    renderList(FIXTURE, { figures, onChanged })
    await userEvent.click(screen.getByRole('button', { name: 'Actions for Bolt' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Delete' }))
    await userEvent.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', { name: /Delete/ }),
    )
    const asked = (await screen.findByText('Delete a sent quote’s part?')).closest(
      '[role="alertdialog"]',
    ) as HTMLElement
    await userEvent.click(within(asked).getByRole('button', { name: 'Cancel' }))
    expect(api.deletePart).toHaveBeenCalledOnce()
    expect(onChanged).not.toHaveBeenCalled()
    expect(screen.queryByText('Part deleted')).toBeNull()
  })

  it('keeps each part’s own Rename and Delete in the part’s menu', async () => {
    renderList(FIXTURE, { figures })
    await userEvent.click(screen.getByRole('button', { name: 'Actions for Bolt' }))
    expect(await screen.findByRole('menuitem', { name: 'Rename' })).toBeInTheDocument()
    expect(screen.getByRole('menuitem', { name: 'Delete' })).toBeInTheDocument()
  })
})

describe('PartList: a quote of both', () => {
  it('lists a No-quote assembly muted, offering it back on the quote', async () => {
    const off = FIXTURE.map((part) => ({ ...part, noQuote: true }))
    const { container } = renderList(off)
    expect(rows(container)[0]).toHaveClass('opacity-60')
    await userEvent.click(screen.getByRole('button', { name: 'Status of Fixture' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Put back on the quote' }))
    expect(api.setAssemblyNoQuote).toHaveBeenCalledExactlyOnceWith('a2', false)
  })

  it('lists each assembly where its first part is, a part alone as its own row', () => {
    const { container } = renderList([PART, PLATE, BOLT, WASHER])
    expect(rows(container).map((row) => row.querySelector('.truncate')?.textContent)).toEqual([
      'Bracket',
      'Fixture',
      'Plate',
      'Bolt',
      'Washer',
    ])
  })

  it('shows a part made from the file when the quote is read again, beneath its assembly', () => {
    const { container, rerender } = renderList([PART, PLATE])
    // Plate alone, ×1: its own row.
    expect(rows(container)).toHaveLength(2)
    expect(screen.queryByText(/^Assembly ·/)).toBeNull()
    rerender([PART, PLATE, BOLT])
    expect(rows(container)).toHaveLength(4)
    expect(screen.getByText('Assembly · 2 parts')).toBeInTheDocument()
  })

  it('lists an assembly whole where a filter kept only one of its parts', () => {
    const { container } = render(
      <MemoryRouter>
        <Toast.Provider>
          <Dialog.Provider>
            <UnitsProvider>
              <PartList
                parts={[BOLT]}
                all={[PART, ...FIXTURE]}
                hrefFor={(part) => partStagePath('q1', part)}
                assemblyHref={(item) => itemStagePath('q1', item)}
                opens={() => 'Estimate'}
                locked={false}
                onChanged={() => undefined}
                figures={new Map()}
                update={() => undefined}
                flags={new Map()}
                onFlag={async () => undefined}
              />
            </UnitsProvider>
          </Dialog.Provider>
        </Toast.Provider>
      </MemoryRouter>,
    )
    expect(rows(container).map((row) => row.querySelector('.truncate')?.textContent)).toEqual([
      'Fixture',
      'Plate',
      'Bolt',
      'Washer',
    ])
  })
})

describe('PartList: a search', () => {
  it('shows the whole assembly where it matches one of its parts', () => {
    const all = [PART, ...FIXTURE]
    const shown = visibleParts(all, {
      search: 'bolt',
      filter: 'all',
      sort: null,
      figures: new Map(),
      flagged: () => false,
    })
    expect(shown.map((part) => part.id)).toEqual([BOLT.id])
    const { container } = renderList(shown, { all })
    expect(rows(container).map((row) => row.querySelector('.truncate')?.textContent)).toEqual([
      'Fixture',
      'Plate',
      'Bolt',
      'Washer',
    ])
  })
})

describe('PartList: a split assembly as a group', () => {
  const figures = new Map([
    [PART.id, priced(2)],
    [PLATE.id, priced(2)],
    [BOLT.id, priced(8)],
    [WASHER.id, priced(0)],
  ])

  beforeEach(() => localStorage.clear())

  it('is a header with a caret, its parts a named group beneath it', () => {
    const { container } = renderList([...FIXTURE, PART], { figures })
    const toggle = screen.getByRole('button', { name: 'Collapse Fixture' })
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    const group = screen.getByRole('group', { name: 'Fixture' })
    expect(toggle).toHaveAttribute('aria-controls', group.id)
    const [header, ...beneath] = rows(container)
    // The header is outside the group, the parts in it, the part alone after it.
    expect(group.contains(header as Node)).toBe(false)
    expect(header).toHaveTextContent('Assembly · 3 parts')
    expect(beneath.filter((row) => group.contains(row))).toHaveLength(3)
    expect(group.contains(beneath[3] as Node)).toBe(false)
    // A guide down each part's row, the last ending at its branch; the washer still muted.
    const guides = [...group.querySelectorAll('[aria-hidden="true"][class*="inset-y-0"]')]
    expect(guides.map((guide) => guide.hasAttribute('data-last'))).toEqual([false, false, true])
    expect(beneath[2]).toHaveClass('opacity-60')
  })

  it('lists no part not marked as a part, and says how many bodies are not quoted, with the way to mark them', () => {
    // The upload's row, not marked, and two shapes of the file with no part: three bodies not
    // quoted. In Plan Part, where they are marked.
    const notQuoted = { assemblyBodiesUnmarked: 3, stage: 'setup' as const }
    const UPLOAD = {
      ...PART,
      ...SPLIT,
      ...notQuoted,
      id: 'p0',
      name: 'Upload',
      count: 0,
      unmarked: true,
    } as PartSummary
    const parts = [UPLOAD, ...FIXTURE].map((part) => ({ ...part, ...notQuoted }))
    const { container } = renderList(parts, { figures })
    const names = rows(container).map((row) => row.querySelector('.truncate')?.textContent)
    expect(names).toEqual(['Fixture', 'Plate', 'Bolt', 'Washer'])
    expect(rows(container)[0]).toHaveTextContent('Assembly · 3 parts')
    const line = container.querySelector<HTMLElement>('[data-bodies-not-quoted]')!
    expect(screen.getByRole('group', { name: 'Fixture' }).contains(line)).toBe(true)
    expect(line).toHaveTextContent('3 bodies not quoted — Choose parts')
    expect(within(line).getByRole('link', { name: 'Choose parts of Fixture' })).toHaveAttribute(
      'href',
      '/quotes/q1/assemblies/a2/plan',
    )
    // The washer is not the last row: the line ends the group.
    const guides = [...container.querySelectorAll('[aria-hidden="true"][class*="inset-y-0"]')]
    expect(guides.map((guide) => guide.hasAttribute('data-last'))).toEqual([false, false, false])
  })

  it('shows an assembly with no part marked as its line alone', () => {
    const UPLOAD = {
      ...PART,
      ...SPLIT,
      id: 'p0',
      name: 'Upload',
      count: 0,
      unmarked: true,
      assemblyBodiesUnmarked: 1,
      stage: 'setup',
    } as PartSummary
    const { container } = renderList([UPLOAD])
    expect(rows(container)).toHaveLength(1)
    expect(rows(container)[0]).toHaveTextContent('Assembly · no part marked')
    expect(container.querySelector('[data-bodies-not-quoted]')).toHaveTextContent(
      '1 body not quoted — Choose parts',
    )
  })

  it('offers no way to choose parts past Plan Part, where none can be marked: the count alone', () => {
    const parts = FIXTURE.map((part) => ({ ...part, assemblyBodiesUnmarked: 2 }))
    const { container } = renderList(parts, { figures })
    const line = container.querySelector<HTMLElement>('[data-bodies-not-quoted]')!
    expect(line).toHaveTextContent(/^2 bodies not quoted$/)
    expect(within(line).queryByRole('link')).toBeNull()
  })

  it('counts the parts marked in asking to delete the assembly', async () => {
    const body = { ...WASHER, id: 'p9', name: 'Body', unmarked: true, count: 0 } as PartSummary
    renderList([...FIXTURE, body], { figures })
    await userEvent.click(screen.getByRole('button', { name: 'Actions for Fixture' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Delete assembly' }))
    expect(await screen.findByRole('alertdialog')).toHaveTextContent(
      'Removes the assembly, its 3 parts and their estimates from the quote.',
    )
  })

  it('lists a part cut from a blank of its file not marked as one row, the part', () => {
    const blank = { ...PART, ...SPLIT, id: 'p0', name: 'Blank', count: 0, unmarked: true }
    const cut = { ...PART, ...SPLIT, id: 'p1', name: 'Cut', stockBodyIndex: 0 }
    const { container } = renderList([blank, cut] as Array<PartSummary>, { figures })
    expect(rows(container)).toHaveLength(1)
    expect(rows(container)[0]?.querySelector('.truncate')).toHaveTextContent('Cut')
    expect(container.querySelector('[data-bodies-not-quoted]')).toBeNull()
  })

  it('says nothing of bodies where every one is a part', () => {
    const { container } = renderList(FIXTURE, { figures })
    expect(container.querySelector('[data-bodies-not-quoted]')).toBeNull()
  })

  it('folds its parts away, remembered when the list is shown again', async () => {
    const { container, unmount } = renderList(FIXTURE, { figures })
    await userEvent.click(screen.getByRole('button', { name: 'Collapse Fixture' }))
    expect(screen.queryByRole('group')).toBeNull()
    expect(rows(container)).toHaveLength(1)
    expect(screen.getByRole('button', { name: 'Expand Fixture' })).toHaveAttribute(
      'aria-expanded',
      'false',
    )
    unmount()
    const again = renderList(FIXTURE, { figures })
    expect(rows(again.container)).toHaveLength(1)
    await userEvent.click(screen.getByRole('button', { name: 'Expand Fixture' }))
    expect(rows(again.container)).toHaveLength(4)
    // Kept as the page's other folds are.
    expect(localStorage.getItem('toolpath.fold.quote.assembly.a2')).toBe('open')
  })

  it('reads as expanded where storage cannot be read', () => {
    const read = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('denied')
    })
    try {
      renderList(FIXTURE, { figures })
      expect(screen.getByRole('group', { name: 'Fixture' })).toBeInTheDocument()
    } finally {
      read.mockRestore()
    }
  })

  it('moves the grid past its parts while they are folded away', async () => {
    const down = async () => {
      await act(async () =>
        fireEvent.click(within(rows(document.body)[0] as HTMLElement).getByText('2')),
      )
      const input = document.getElementById('editable-quantity-assembly:a2') as HTMLElement
      await act(async () => fireEvent.keyDown(input, { key: 'ArrowDown' }))
    }
    const expanded = renderList([...FIXTURE, PART], { figures })
    await down()
    // Expanded, Down goes to the plate, the next row: its quantity is its count, not edited here,
    // so the grid moves to its first field it does edit.
    expect(document.getElementById('editable-machiningTime-p2')).toBeInTheDocument()
    expect(document.getElementById('editable-quantity-p1')).toBeNull()
    expanded.unmount()

    renderList([...FIXTURE, PART], { figures })
    await userEvent.click(screen.getByRole('button', { name: 'Collapse Fixture' }))
    await down()
    expect(document.getElementById('editable-quantity-p1')).toBeInTheDocument()
  })

  it('holds a folded group open while the list is narrowed, and folds it again after', async () => {
    const folded = renderList(FIXTURE, { figures })
    await userEvent.click(screen.getByRole('button', { name: 'Collapse Fixture' }))
    folded.unmount()
    const saved = { ...localStorage }

    const narrowed = renderList([BOLT], {
      all: FIXTURE,
      figures,
      heldOpen: 'Clear the search to fold',
    })
    expect(screen.getByRole('group', { name: 'Fixture' })).toBeInTheDocument()
    expect(rows(narrowed.container)).toHaveLength(4)
    // Its caret can't fold it while the list is narrowed: still reached by Tab, it says why.
    const toggle = screen.getByRole('button', { name: 'Collapse Fixture' })
    expect(toggle).toHaveAttribute('aria-disabled', 'true')
    expect(
      document.getElementById(toggle.getAttribute('aria-describedby') ?? ''),
    ).toHaveTextContent('Clear the search to fold')
    toggle.focus()
    expect(document.activeElement).toBe(toggle)
    await userEvent.click(toggle)
    expect(screen.getByRole('group', { name: 'Fixture' })).toBeInTheDocument()
    expect({ ...localStorage }).toEqual(saved)
    narrowed.unmount()

    const cleared = renderList(FIXTURE, { figures })
    expect(screen.queryByRole('group')).toBeNull()
    expect(rows(cleared.container)).toHaveLength(1)
    expect(screen.getByRole('button', { name: 'Expand Fixture' })).not.toHaveAttribute(
      'aria-disabled',
    )
  })

  it('picks out the parts a search matched', () => {
    const { container } = renderList([...FIXTURE], { figures, matched: (part) => part === BOLT })
    expect(rows(container).map((row) => row.hasAttribute('data-matched'))).toEqual([
      false,
      false,
      true,
      false,
    ])
  })
})

describe('PartList: a part alone ×1, beside groups', () => {
  beforeEach(() => localStorage.clear())

  it('stays a plain row: no caret, no group, no guide', () => {
    const { container } = renderList([PART], { matched: () => true })
    expect(rows(container)).toHaveLength(1)
    expect(screen.queryByRole('button', { name: /^(Collapse|Expand) / })).toBeNull()
    expect(screen.queryByRole('group')).toBeNull()
    const [row] = rows(container)
    expect(row?.parentElement?.closest('[data-expanded]')).toBeNull()
    expect(row?.querySelector('[class*="inset-y-0"][aria-hidden="true"]')).toBeNull()
    expect(row).not.toHaveAttribute('data-matched')
    expect(row).toHaveTextContent('Bracket')
  })
})
