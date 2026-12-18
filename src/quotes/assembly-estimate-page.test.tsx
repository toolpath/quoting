import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Dialog } from '@toolpath/ui'
import { LAST_PART_MADE, piecesOf, UNMARKED_COUNTED } from '@toolpath/quoting'
import type { ComponentProps } from 'react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { HelpButton } from '../common/top-bar'
import { TourProvider } from '../common/tours'
import { DEFAULT_PROFILE_DELIVERIES } from './offer'
import { ApiError, type EstimateStatePayload, type PartSummary } from '../api'
import type { PartEstimateResponse } from '../estimate/adapter'
import { AssemblyEstimatePage } from './assembly-estimate-page'
import { NOT_QUOTED } from './part-state-view'
import '../../test/helpers/ui-matchers'
import type * as ApiModule from '../api'
import type * as QuoteStatusModule from './quote-status'

/*
  A split assembly's own Estimate page: its quantity and each part's count edited here, the
  refusal for the last part made, the question before a sent quote is unsent, and the figures —
  a part counted 0 not made. The server's answers stand in; the quote's re-read is `onChanged`.
*/

const api = vi.hoisted(() => ({
  reads: [] as Array<string>,
  setPartCount: vi.fn(
    async (_partId: string, _count: number, _options?: { unsend?: boolean }) => null,
  ),
  setAssemblyQuantity: vi.fn(async (_assemblyId: string, _quantity: number) => null),
  /** The parts cut from a body of their file whose part has no size yet: their payload says so. */
  waiting: new Set<string>(),
}))
const moves = vi.hoisted(() => ({ moveAssembly: vi.fn(async () => null) }))

/** Two setups, a minute each, at a dollar a second; each setup $50 for the run. */
const RESPONSE: PartEstimateResponse = {
  partId: 'part',
  planId: 'plan',
  setups: [
    {
      idx: 0,
      direction: { x: 0, y: 0, z: 1 },
      actions: [
        { actionId: 'a', idx: 0, planCase: 'FinishFacing', toolName: 'A', machiningTime: 60 },
      ],
    },
    {
      idx: 1,
      direction: { x: 0, y: 0, z: -1 },
      actions: [{ actionId: 'b', idx: 0, planCase: 'Chamfer2d', toolName: 'B', machiningTime: 60 }],
    },
  ],
}

const payload = (): EstimateStatePayload => ({
  stock: { policy: null, profileId: null, version: 0 },
  state: { kind: 'priced', review: 'new', edited: false },
  dfm: null,
  assemblyQuantity: 3,
  count: 1,
  quantity: 3,
  feedOverride: null,
  patches: {},
  userLines: [],
  baseline: RESPONSE as unknown as Record<string, unknown>,
  baselineFetchedAt: null,
  completedAt: null,
  locked: false,
  sizeMm: null,
  estimateProfile: {
    id: 'rates',
    name: 'Rates',
    machiningRatePerHour: 3600,
    feedOverride: 1,
    nre: 0,
    setupCost: 50,
    templateId: null,
    deliveries: DEFAULT_PROFILE_DELIVERIES,
  },
  ownEstimateProfileId: null,
  material: null,
  machineProfile: {
    id: 'mill',
    name: 'Mill',
    maxRpm: 10000,
    toolChangeSeconds: 0,
    processes: ['3axis', '3+2'],
    maxTiltDeg: 90,
  },
  toolCrib: [],
  currency: 'USD',
  toolUnits: null,
  offer: null,
  deliveryMode: null,
})

vi.mock('../api', async (original) => ({
  ...(await original<typeof ApiModule>()),
  fetchPartEstimate: async (partId: string) => {
    api.reads.push(partId)
    return api.waiting.has(partId)
      ? {
          ...payload(),
          stock: { ...payload().stock, policy: { mode: 'body', bodyIndex: 3, shapeIndex: 0 } },
          stockBodySizeMm: null,
        }
      : payload()
  },
  setPartCount: api.setPartCount,
  setAssemblyQuantity: api.setAssemblyQuantity,
}))
vi.mock('./quote-status', async (original) => ({
  ...(await original<typeof QuoteStatusModule>()),
  moveAssembly: moves.moveAssembly,
}))

const member = (
  id: string,
  { shapeCount = 1, stockBodiesTaken = 0, countOverride = null as number | null } = {},
) =>
  ({
    id,
    name: id,
    material: null,
    size: null,
    assemblyId: 'frame',
    assemblyName: 'Frame',
    assemblyQuantity: 3,
    shapeCount,
    stockBodiesTaken,
    countOverride,
    count: countOverride ?? Math.max(0, shapeCount - stockBodiesTaken),
    stage: 'estimate',
    state: { kind: 'priced', review: 'new', edited: false },
    estimate: 'available',
    plan: 'available',
    planned: true,
    noQuote: false,
  }) as unknown as PartSummary

const BRACKET = member('bracket')
const BOLT = member('bolt', { shapeCount: 4 })
const SPACER = member('spacer', { countOverride: 0 })

const show = (
  parts: ReadonlyArray<PartSummary>,
  props: Partial<ComponentProps<typeof AssemblyEstimatePage>> = {},
) => {
  const onChanged = vi.fn()
  const view = render(
    <Dialog.Provider>
      <MemoryRouter>
        <AssemblyEstimatePage
          parts={parts}
          partHref={(part) => `/quotes/q/assemblies/frame?part=${part.id}`}
          locked={false}
          pricingVersion={0}
          onChanged={onChanged}
          {...props}
        />
      </MemoryRouter>
    </Dialog.Provider>,
  )
  return { ...view, onChanged }
}

const rowOf = (partId: string) => document.querySelector<HTMLElement>(`[data-part-id="${partId}"]`)!
const countBox = (name: string) =>
  screen.getByLabelText<HTMLInputElement>(`Count per assembly of ${name}`)
const type = (input: HTMLInputElement, value: number) =>
  fireEvent.change(input, { target: { value: String(value) } })
const SAVED = { timeout: 2000 }
/** The page's messages, above its table. */
const slot = () => document.getElementById('assembly-estimate-messages')

beforeEach(() => {
  api.reads = []
  api.waiting.clear()
  api.setPartCount.mockReset().mockResolvedValue(null)
  api.setAssemblyQuantity.mockReset().mockResolvedValue(null)
  moves.moveAssembly.mockReset().mockResolvedValue(null)
})

describe('a split assembly’s Estimate page', () => {
  it('shows each part made at its pieces, and the assembly’s price by the documents’ roll-up', async () => {
    show([BRACKET, BOLT, SPACER])
    // Bracket: 3 pieces at $120, two setups $100: $460. Bolt: 12 at $120 + $100: $1,540.
    expect(await within(rowOf('bracket')).findByText('$460.00')).toBeInTheDocument()
    expect(within(rowOf('bolt')).getByText('$1,540.00')).toBeInTheDocument()
    expect(within(rowOf('bolt')).getByText(String(piecesOf(3, BOLT)))).toBeInTheDocument()
    expect(screen.getByText('$2,000.00')).toBeInTheDocument()
    expect(screen.getByText('$666.67')).toBeInTheDocument()
    // Only the parts made are read.
    expect(api.reads.sort()).toEqual(['bolt', 'bracket'])
  })

  it('shows a part counted 0 as not made, with no figures and no link', async () => {
    show([BRACKET, SPACER])
    await within(rowOf('bracket')).findByText('$460.00')
    const spacer = rowOf('spacer')
    expect(within(spacer).getByText('Not made')).toBeInTheDocument()
    expect(within(spacer).queryByText(/\$/)).toBeNull()
    expect(within(spacer).queryByRole('link')).toBeNull()
    expect(within(rowOf('bracket')).getByRole('link', { name: 'bracket' })).toHaveAttribute(
      'href',
      '/quotes/q/assemblies/frame?part=bracket',
    )
  })

  it('says what the file gives a part only while overridden, less the bodies used as stock', () => {
    const lug = member('lug', { shapeCount: 4, stockBodiesTaken: 1, countOverride: 2 })
    show([BRACKET, BOLT, lug])
    expect(within(rowOf('lug')).getByText('File says ×3')).toBeInTheDocument()
    expect(within(rowOf('bolt')).queryByText(/File says/)).toBeNull()
  })

  it('saves a count edited, and reads the quote again', async () => {
    const { onChanged } = show([BRACKET, BOLT])
    type(countBox('bolt'), 2)
    await waitFor(
      () => expect(api.setPartCount).toHaveBeenCalledWith('bolt', 2, { unsend: false }),
      SAVED,
    )
    expect(api.setPartCount).toHaveBeenCalledOnce()
    await waitFor(() => expect(onChanged).toHaveBeenCalled())
  })

  it('refuses the last part made counted 0, sending nothing', async () => {
    const { onChanged } = show([BRACKET, SPACER])
    type(countBox('bracket'), 0)
    expect(await screen.findByRole('alert', {}, SAVED)).toHaveTextContent(LAST_PART_MADE)
    expect(api.setPartCount).not.toHaveBeenCalled()
    expect(onChanged).not.toHaveBeenCalled()
    await waitFor(() => expect(countBox('bracket').value).toBe('1'))
  })

  it('asks before a count edit unsends a sent quote, and unsends it once confirmed', async () => {
    api.setPartCount.mockRejectedValueOnce(new ApiError('Sent.', 409, { error: 'would_unsend' }))
    const { onChanged } = show([BRACKET, BOLT])
    type(countBox('bolt'), 5)
    const dialog = await screen.findByRole('alertdialog', {}, SAVED)
    expect(dialog).toHaveTextContent('Changing a part’s count')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Change it' }))
    await waitFor(() =>
      expect(api.setPartCount).toHaveBeenLastCalledWith('bolt', 5, { unsend: true }),
    )
    await waitFor(() => expect(onChanged).toHaveBeenCalled())
  })

  it('changes nothing when unsending is declined', async () => {
    api.setPartCount.mockRejectedValueOnce(new ApiError('Sent.', 409, { error: 'would_unsend' }))
    const { onChanged } = show([BRACKET, BOLT])
    type(countBox('bolt'), 5)
    const dialog = await screen.findByRole('alertdialog', {}, SAVED)
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(countBox('bolt').value).toBe('4'))
    expect(api.setPartCount).toHaveBeenCalledOnce()
    expect(onChanged).not.toHaveBeenCalled()
  })

  it('counts a part not made again, and prices it once the quote says it is made', async () => {
    const { onChanged, rerender } = show([BRACKET, SPACER])
    type(countBox('spacer'), 2)
    await waitFor(
      () => expect(api.setPartCount).toHaveBeenCalledWith('spacer', 2, { unsend: false }),
      SAVED,
    )
    await waitFor(() => expect(onChanged).toHaveBeenCalled())
    // The quote read again: the server took the approval back and the part is made.
    const counted = member('spacer', { countOverride: 2 })
    rerender(
      <Dialog.Provider>
        <MemoryRouter>
          <AssemblyEstimatePage
            parts={[BRACKET, counted]}
            partHref={() => '/'}
            locked={false}
            pricingVersion={1}
            onChanged={onChanged}
          />
        </MemoryRouter>
      </Dialog.Provider>,
    )
    // 6 pieces at $120, two setups $100.
    expect(await within(rowOf('spacer')).findByText('$820.00')).toBeInTheDocument()
    expect(api.reads).toContain('spacer')
  })

  it('saves the assembly’s quantity, in assemblies', async () => {
    const { onChanged } = show([BRACKET, BOLT])
    type(screen.getByLabelText<HTMLInputElement>('Assemblies quoted'), 5)
    await waitFor(() => expect(api.setAssemblyQuantity).toHaveBeenCalledWith('frame', 5), SAVED)
    await waitFor(() => expect(onChanged).toHaveBeenCalled())
  })

  it('confirms the assembly whole', async () => {
    show([BRACKET, BOLT, SPACER])
    await screen.findByText('$2,000.00')
    fireEvent.click(screen.getByRole('button', { name: 'Confirm estimate' }))
    await waitFor(() => expect(moves.moveAssembly).toHaveBeenCalledOnce())
    expect(moves.moveAssembly).toHaveBeenCalledWith(
      { lead: BRACKET, parts: [BRACKET, BOLT, SPACER] },
      'quote',
      expect.anything(),
    )
  })

  it('saves a count edited before Confirm, within its pause, and confirms after', async () => {
    const order: Array<string> = []
    api.setPartCount.mockImplementation(async () => {
      order.push('count')
      return null
    })
    moves.moveAssembly.mockImplementation(async () => {
      order.push('move')
      return null
    })
    show([BRACKET, BOLT])
    await screen.findByText('$2,000.00')
    type(countBox('bolt'), 2)
    fireEvent.click(screen.getByRole('button', { name: 'Confirm estimate' }))
    await waitFor(() => expect(order).toEqual(['count', 'move']))
    expect(api.setPartCount).toHaveBeenCalledExactlyOnceWith('bolt', 2, { unsend: false })
  })

  it('saves the quantity edited before Back, and moves nothing where a save fails', async () => {
    api.setAssemblyQuantity.mockRejectedValueOnce(new Error('Not saved.'))
    show([BRACKET, BOLT])
    await screen.findByText('$2,000.00')
    type(screen.getByLabelText<HTMLInputElement>('Assemblies quoted'), 5)
    fireEvent.click(screen.getByRole('button', { name: 'Back to Review Plan' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Not saved.')
    expect(api.setAssemblyQuantity).toHaveBeenCalledExactlyOnceWith('frame', 5)
    expect(moves.moveAssembly).not.toHaveBeenCalled()
  })

  it('saves a count edited before a part’s link is followed', async () => {
    render(
      <Dialog.Provider>
        <MemoryRouter initialEntries={['/frame']}>
          <Routes>
            <Route
              path="/frame"
              element={
                <AssemblyEstimatePage
                  parts={[BRACKET, BOLT]}
                  partHref={(part) => `/part/${part.id}`}
                  locked={false}
                  pricingVersion={0}
                  onChanged={vi.fn()}
                />
              }
            />
            <Route path="/part/:id" element={<p>Part page</p>} />
          </Routes>
        </MemoryRouter>
      </Dialog.Provider>,
    )
    type(countBox('bolt'), 2)
    fireEvent.click(screen.getByRole('link', { name: 'bracket' }))
    expect(await screen.findByText('Part page')).toBeInTheDocument()
    expect(api.setPartCount).toHaveBeenCalledExactlyOnceWith('bolt', 2, { unsend: false })
  })

  it('saves a count edited as the page is left', async () => {
    const { unmount } = show([BRACKET, BOLT])
    type(countBox('bolt'), 2)
    unmount()
    await waitFor(() =>
      expect(api.setPartCount).toHaveBeenCalledExactlyOnceWith('bolt', 2, { unsend: false }),
    )
  })

  describe('in Quote', () => {
    const approved = [BRACKET, BOLT, SPACER].map((part) => ({ ...part, stage: 'quote' as const }))

    it('edits the counts, not the quantity; its parts have no page to link to', () => {
      show(approved)
      expect(countBox('bolt')).not.toBeDisabled()
      expect(screen.getByLabelText('Assemblies quoted')).toBeDisabled()
      expect(within(rowOf('bracket')).queryByRole('link')).toBeNull()
    })

    it('asks before a count edit unsends, saying the approval is kept', async () => {
      api.setPartCount.mockRejectedValueOnce(new ApiError('Sent.', 409, { error: 'would_unsend' }))
      show(approved)
      type(countBox('bolt'), 5)
      const dialog = await screen.findByRole('alertdialog', {}, SAVED)
      expect(dialog).toHaveTextContent(
        'This quote was sent. Changing a part’s count changes what it offers, so it will be marked as not sent, and the assembly keeps its approval.',
      )
    })

    it('asks before a part not made is made again, saying the approval is taken back', async () => {
      api.setPartCount.mockRejectedValueOnce(new ApiError('Sent.', 409, { error: 'would_unsend' }))
      show(approved)
      type(countBox('spacer'), 1)
      const dialog = await screen.findByRole('alertdialog', {}, SAVED)
      expect(dialog).toHaveTextContent('Make a part of a sent quote?')
      expect(dialog).toHaveTextContent(
        'Counting a part not made adds it to the assembly, which changes what it offers, so it will be marked as not sent, and the assembly will need approving again.',
      )
    })
  })

  it('reads again only the parts whose estimate could have changed, and all of them for new rates', async () => {
    const { rerender } = show([BRACKET, BOLT])
    await screen.findByText('$2,000.00')
    expect(api.reads.sort()).toEqual(['bolt', 'bracket'])
    const page = (parts: ReadonlyArray<PartSummary>, pricingVersion: number) => (
      <Dialog.Provider>
        <MemoryRouter>
          <AssemblyEstimatePage
            parts={parts}
            partHref={() => '/'}
            locked={false}
            pricingVersion={pricingVersion}
            onChanged={vi.fn()}
          />
        </MemoryRouter>
      </Dialog.Provider>
    )
    api.reads = []
    // A count, or the quote read again as it was: priced in hand.
    rerender(page([BRACKET, { ...BOLT, count: 2, countOverride: 2 }], 0))
    rerender(page([BRACKET, { ...BOLT, count: 2, countOverride: 2 }], 0))
    // A part's estimate moved on.
    const edited = {
      ...BRACKET,
      state: { kind: 'priced' as const, review: 'new' as const, edited: true },
    }
    rerender(page([edited, { ...BOLT, count: 2, countOverride: 2 }], 0))
    await waitFor(() => expect(api.reads).toEqual(['bracket']))
    rerender(page([edited, { ...BOLT, count: 2, countOverride: 2 }], 1))
    await waitFor(() => expect(api.reads.sort()).toEqual(['bolt', 'bracket', 'bracket']))
  })

  it('counts nothing of a part not marked, saying so, and calls it not quoted', () => {
    const body = { ...member('body'), count: 0, unmarked: true } as PartSummary
    show([BRACKET, body])
    expect(countBox('body')).toBeDisabled()
    expect(countBox('bracket')).not.toBeDisabled()
    expect(within(rowOf('body')).getByText(UNMARKED_COUNTED)).toBeInTheDocument()
    expect(within(rowOf('body')).getByText(NOT_QUOTED)).toBeInTheDocument()
  })

  it('says bodies of the file are not quoted, and confirms the assembly without them', async () => {
    const parts = [BRACKET, BOLT].map((part) => ({ ...part, assemblyBodiesUnmarked: 2 }))
    const { unmount } = show(parts, { planHref: '/quotes/q/assemblies/frame/plan' })
    const said = within(slot()!).getByRole('status')
    expect(said).toHaveTextContent(
      '2 bodies of the file not quoted: the assembly can be confirmed without them',
    )
    expect(said).not.toHaveTextContent(/Plan page/)
    expect(within(said).getByRole('link', { name: 'Open plan' })).toHaveAttribute(
      'href',
      '/quotes/q/assemblies/frame/plan',
    )
    unmount()
    // Nothing to mark them with on a closed revision: said, with no way to the plan.
    const closed = show(parts, { planHref: '/quotes/q/assemblies/frame/plan', locked: true })
    expect(within(slot()!).getByRole('status')).toHaveTextContent(/2 bodies of the file not quoted/)
    expect(within(slot()!).queryByRole('link')).toBeNull()
    closed.unmount()
    show(parts)
    await screen.findByText('$2,000.00')
    fireEvent.click(screen.getByRole('button', { name: 'Confirm estimate' }))
    await waitFor(() => expect(moves.moveAssembly).toHaveBeenCalled())
  })

  it('edits nothing on a closed revision', () => {
    show([BRACKET, BOLT], { locked: true })
    expect(countBox('bolt')).toBeDisabled()
    expect(screen.getByLabelText('Assemblies quoted')).toBeDisabled()
  })
  it('names the part a part’s material waits on, leaves it unpriced, and shows Confirm’s refusal', async () => {
    // The bracket is cut from a body of the spacer's shape; the spacer, counted 0, has no size yet.
    const spacer = { ...member('spacer', { stockBodiesTaken: 1 }), sizeMm: null } as PartSummary
    const bracket = {
      ...BRACKET,
      stockSizePending: true,
      stockShapePartId: 'spacer',
    } as PartSummary
    api.waiting.add('bracket')
    const refusal =
      'bracket is cut from a body of spacer, which has no size yet, so its material can’t be priced. Wait for spacer to be measured, or Try again on it.'
    moves.moveAssembly.mockRejectedValueOnce(
      new ApiError(refusal, 409, { error: 'stock_size_pending', message: refusal }),
    )
    show([bracket, BOLT, spacer])
    expect(
      await within(rowOf('bracket')).findByText('Waits for its stock body’s size'),
    ).toBeInTheDocument()
    await within(rowOf('bolt')).findByText('$1,540.00')
    expect(screen.getByText('1 of 2 parts priced')).toBeInTheDocument()
    const waits = within(slot()!).getByRole('status')
    expect(waits).toHaveTextContent(
      'bracket is not priced until spacer, the body it is cut from, has a size',
    )
    expect(within(waits).getByRole('link', { name: 'Open spacer to measure it' })).toHaveAttribute(
      'href',
      '/quotes/q/assemblies/frame?part=spacer',
    )
    // Confirm is the server's to refuse, in its words: first in the messages, and pointed at.
    fireEvent.click(screen.getByRole('button', { name: 'Confirm estimate' }))
    await waitFor(() => expect(within(slot()!).getByRole('alert')).toHaveTextContent(refusal))
    // The refusal leads the slot, ahead of the condition.
    expect(slot()!.querySelector('[role="alert"], [role="status"]')).toHaveTextContent(refusal)
    const ids = screen
      .getByRole('button', { name: 'Confirm estimate' })
      .getAttribute('aria-describedby')!
      .split(' ')
    expect(ids.map((id) => document.getElementById(id)?.textContent)).toContain(refusal)
  })
  it('names and links each part’s own stock source, two in one assembly', async () => {
    const spacer = member('spacer', { stockBodiesTaken: 1 })
    const shim = member('shim', { stockBodiesTaken: 1 })
    const bracket = {
      ...BRACKET,
      stockSizePending: true,
      stockShapePartId: 'spacer',
    } as PartSummary
    const bolt = { ...BOLT, stockSizePending: true, stockShapePartId: 'shim' } as PartSummary
    api.waiting.add('bracket').add('bolt')
    show([bracket, bolt, spacer, shim])
    const notes = within(slot()!).getAllByRole('status')
    expect(notes.map((note) => note.textContent)).toEqual([
      expect.stringMatching(/^bracket is not priced until spacer,/),
      expect.stringMatching(/^bolt is not priced until shim,/),
    ])
    expect(within(notes[0]!).getByRole('link')).toHaveAttribute(
      'href',
      '/quotes/q/assemblies/frame?part=spacer',
    )
    expect(within(notes[1]!).getByRole('link')).toHaveAttribute(
      'href',
      '/quotes/q/assemblies/frame?part=shim',
    )
  })
})

describe('the assembly Estimate page’s tour, from Help', () => {
  it('walks the quantity, a part’s way to its own estimate and the counts, ending on Done', async () => {
    // jsdom lays nothing out: every element is given a box, as in a browser.
    const laidOut = vi
      .spyOn(Element.prototype, 'getClientRects')
      .mockImplementation(() => [new DOMRect(0, 0, 10, 10)] as unknown as DOMRectList)
    Element.prototype.scrollIntoView = vi.fn()
    render(
      <Dialog.Provider>
        <MemoryRouter initialEntries={['/quotes/q/assemblies/frame']}>
          <TourProvider enabled>
            <HelpButton />
            <AssemblyEstimatePage
              parts={[BRACKET, BOLT]}
              partHref={(part) => `/quotes/q/assemblies/frame?part=${part.id}`}
              locked={false}
              pricingVersion={0}
              onChanged={vi.fn()}
            />
          </TourProvider>
        </MemoryRouter>
      </Dialog.Provider>,
    )
    await userEvent.click(screen.getByRole('button', { name: 'Help' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Tour this page' }))
    const titles = ['Quantity', 'Part', 'Count per assembly']
    for (const [index, title] of titles.entries()) {
      const step = await screen.findByRole('dialog', { name: title })
      expect(within(step).getByText(`${index + 1} of ${titles.length}`)).toBeInTheDocument()
      if (index === titles.length - 1) {
        // The last step links the page's documentation.
        expect(within(step).getByRole('link', { name: 'Learn more' })).toHaveAttribute(
          'href',
          'https://toolpath.github.io/quoting/estimate#assembly',
        )
      }
      await userEvent.click(
        within(step).getByRole('button', { name: index === titles.length - 1 ? 'Done' : 'Next' }),
      )
    }
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    // A tour edits nothing.
    expect(api.setPartCount).not.toHaveBeenCalled()
    expect(api.setAssemblyQuantity).not.toHaveBeenCalled()
    laidOut.mockRestore()
  })
})
