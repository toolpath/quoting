import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Dialog, Toast } from '@toolpath/ui'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import '../../test/helpers/ui-matchers'
import { ApiError, type PartSummary, type QuoteDetail } from '../api'
import type { ArtifactState, PartStage, PartState } from '@toolpath/quoting'
import { AnnouncerProvider } from '../common/announcer'
import { HelpButton } from '../common/top-bar'
import { TourProvider } from '../common/tours'
import type { PlanDraft } from '../plan/plan-draft'
import { dragTo } from '../plan/drag-test-support'
import { readPlanEdits, writePlanEdits } from '../plan/plan-edits-storage'
import { PlanPageBridge } from '../plan/plan-page-bridge'
import { moveAssembly, PlanPageHeld } from './quote-status'
import { NO_PART_MARKED } from './part-state-view'
import { Timeline } from './timeline'
import type { QuoteView } from './quote-view'
import type * as ApiModule from '../api'
import type * as QuoteStatusModule from './quote-status'

const moves = vi.hoisted(() => ({ movePart: vi.fn() }))
vi.mock('./quote-status', async (original) => {
  const actual = await original<typeof QuoteStatusModule>()
  // An assembly's move as it is, but for a test that has it answer as the server would.
  return { ...actual, movePart: moves.movePart, moveAssembly: vi.fn(actual.moveAssembly) }
})
const api = vi.hoisted(() => ({
  fetchPlanDraft: vi.fn(),
  savePlanDraft: vi.fn(),
  moveAssemblyStage: vi.fn(),
  setAssemblyApproval: vi.fn(),
  setAssemblyNoQuote: vi.fn(),
}))
vi.mock('../api', async (original) => ({
  ...(await original<typeof ApiModule>()),
  ...api,
}))
vi.mock('./part-flags', () => ({
  usePartFlags: () => ({ flags: new Set<string>(), set: vi.fn() }),
}))

const part = (
  id: string,
  name: string,
  stage: PartStage,
  state: PartState,
  estimate: ArtifactState = state.kind === 'priced' && !state.edited
    ? 'available'
    : 'not-requested',
): PartSummary =>
  ({
    id,
    assemblyId: `assembly-${id}`,
    assemblyName: `${name} assembly`,
    shapeCount: 1,
    countOverride: null,
    count: 1,
    name,
    stage,
    state,
    // The times land with the plan: one is of the inputs as they stand when the other is.
    plan: estimate,
    estimate,
    noQuote: false,
    flagged: false,
    dfm: null,
  }) as unknown as PartSummary

const PARTS = [
  part('a', 'Bracket', 'setup', { kind: 'planning' }),
  part('b', 'Housing', 'estimate', { kind: 'priced', review: 'confirmed', edited: false }),
  part('c', 'Lid', 'quote', { kind: 'priced', review: 'approved', edited: false }),
  part('d', 'Spacer', 'review', { kind: 'priced', review: 'new', edited: false }),
]
/**
 * A split assembly in Estimate: a plate ×1, a bolt ×4 and a washer counted 0, each priced and
 * confirmed.
 */
const inFixture = (id: string, name: string, count: number, stage: PartStage = 'estimate') => ({
  ...part(id, name, stage, { kind: 'priced', review: 'confirmed', edited: false }),
  assemblyId: 'fixture',
  assemblyName: 'Fixture',
  shapeCount: count,
  count,
})
const FIXTURE = [inFixture('x', 'Plate', 1), inFixture('y', 'Bolt', 4), inFixture('z', 'Washer', 0)]

/** A part whose model Toolpath is still reading: nothing to price yet. */
const UNREAD = part('r', 'Reading', 'setup', { kind: 'analyzing' })

/** The quote read again, and the open part shown afresh, as the quote page does on a change. */
const changed = vi.fn()

const renderLanes = (
  locked = false,
  view: QuoteView = 'parts',
  at = '/',
  parts: Array<PartSummary> = PARTS,
  /** The top bar's Help menu beside the lanes, with the tours it starts. */
  help = false,
) =>
  render(
    <MemoryRouter initialEntries={[at]}>
      <Toast.Provider>
        <Toast.List />
        <Dialog.Provider>
          <AnnouncerProvider>
            <TourProvider enabled={help}>
              {help ? <HelpButton /> : null}
              <PlanPageBridge>
                <Timeline
                  quote={
                    {
                      id: 'q1',
                      status: 'new',
                      revision: { id: 'rev-1' },
                      payment: null,
                      purchaseOrder: null,
                      parts,
                    } as unknown as QuoteDetail
                  }
                  parts={parts}
                  view={view}
                  locked={locked}
                  onChanged={changed}
                />
              </PlanPageBridge>
            </TourProvider>
          </AnnouncerProvider>
        </Dialog.Provider>
      </Toast.Provider>
    </MemoryRouter>,
  )

const lane = (name: RegExp) => screen.getByRole('region', { name })

/*
  jsdom lays nothing out, so each lane is given a band of the window to be dropped in — Plan Part,
  Review Plan, Estimate, Quote, down the side — and everything else no size at all.
*/
const BANDS: Record<string, number> = {
  'Plan Part': 0,
  'Review Plan': 100,
  Estimate: 200,
  Quote: 300,
}
const layOutLanes = () =>
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const label = this.getAttribute('aria-label') ?? ''
    const band = Object.keys(BANDS).find((stage) => label.startsWith(`${stage}:`))
    const top = band ? BANDS[band]! : -1000
    const [width, height] = band ? [200, 100] : [0, 0]
    return {
      x: 0,
      y: top,
      top,
      left: 0,
      right: width,
      bottom: top + height,
      width,
      height,
      toJSON: () => ({}),
    }
  })

/** Carries a part's card by the mouse to the middle of a stage's band, and lets go. */
const dragPartTo = (name: string, stage: string) =>
  dragTo(screen.getByRole('link', { name: new RegExp(name) }).parentElement!, 5, {
    y: BANDS[stage]! + 50,
  })

beforeEach(() => {
  moves.movePart.mockReset().mockResolvedValue(null)
  changed.mockClear()
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('the quote’s timeline of part stages', () => {
  it('puts each part in its stage, four lanes, marking what a part on the Plan page waits on', () => {
    renderLanes()
    expect(lane(/^Plan Part: 1 part$/)).toHaveTextContent('Bracket')
    expect(within(lane(/^Plan Part/)).getByLabelText('Planning')).toBeInTheDocument()
    expect(lane(/^Review Plan: 1 part$/)).toHaveTextContent('Spacer')
    expect(lane(/^Estimate: 1 part$/)).toHaveTextContent('Housing')
    expect(lane(/^Quote: 1 part$/)).toHaveTextContent('Lid')
  })

  it('says nothing in a lane with no part in it', () => {
    renderLanes(false, 'parts', '/', [PARTS[0]!])
    expect(lane(/^Review Plan: 0 parts$/).textContent).toBe('Review Plan')
    expect(screen.queryByText('No parts')).toBeNull()
  })

  it('marks a timed part on the Plan page as needing a plan unless its plan is of its inputs', () => {
    const timed = part('d', 'Spacer', 'review', { kind: 'priced', review: 'new', edited: false })
    renderLanes(false, 'parts', '/', [{ ...timed, plan: 'not-requested' }])
    expect(
      within(lane(/^Review Plan/)).getByLabelText('Plan changed, requires recalculation'),
    ).toBeInTheDocument()
  })

  it('opens each part on the page its stage works on', () => {
    renderLanes()
    expect(within(lane(/^Plan Part/)).getByRole('link', { name: /Bracket/ })).toHaveAttribute(
      'href',
      '/quotes/q1/assemblies/assembly-a/plan?part=a',
    )
    expect(within(lane(/^Review Plan/)).getByRole('link', { name: /Spacer/ })).toHaveAttribute(
      'href',
      '/quotes/q1/assemblies/assembly-d/plan?part=d',
    )
    expect(within(lane(/^Estimate/)).getByRole('link', { name: /Housing/ })).toHaveAttribute(
      'href',
      '/quotes/q1/assemblies/assembly-b?part=b',
    )
    // In Quote a part has no page: its card opens the quote's Quote page, as its heading does.
    expect(within(lane(/^Quote/)).getByRole('link', { name: /Lid/ })).toHaveAttribute(
      'href',
      '/quotes/q1/quote',
    )
  })

  it('moves a part from its card’s menu, which is the way from the keyboard', async () => {
    renderLanes()
    await userEvent.click(screen.getByRole('button', { name: 'Actions for Housing' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: /Move to Quote/ }))
    expect(moves.movePart).toHaveBeenCalledWith(PARTS[1], 'quote', expect.anything())
    expect(await screen.findByText('Housing moved to Quote.')).toBeInTheDocument()
  })

  it('offers every other stage from the menu, forward and back, and a refused move disabled', async () => {
    renderLanes(false, 'parts', '/', [...PARTS, UNREAD])
    await userEvent.click(screen.getByRole('button', { name: 'Actions for Lid' }))
    for (const name of [/Back to Plan Part/, /Back to Review Plan/, /Back to Estimate/]) {
      expect(await screen.findByRole('menuitem', { name })).not.toHaveAttribute(
        'aria-disabled',
        'true',
      )
    }
    await userEvent.keyboard('{Escape}')
    await userEvent.click(screen.getByRole('button', { name: 'Actions for Reading' }))
    const toEstimate = await screen.findByRole('menuitem', { name: /Move to Estimate/ })
    expect(toEstimate).toHaveAttribute('aria-disabled', 'true')
    // Why, under the refused choice only.
    expect(toEstimate).toHaveTextContent('The model is still being read.')
    expect(
      await screen.findByRole('menuitem', { name: /Move to Review Plan/ }),
    ).not.toHaveTextContent(/\./)
    expect(
      await screen.findByRole('menuitem', { name: /Move to Review Plan/ }),
    ).not.toHaveAttribute('aria-disabled', 'true')
  })

  it('offers the approval alone to a part in Quote whose estimate landed since', async () => {
    const waiting = part('f', 'Plate', 'quote', {
      kind: 'priced',
      review: 'confirmed',
      edited: false,
    })
    renderLanes(false, 'parts', '/', [...PARTS, waiting])
    await userEvent.click(screen.getByRole('button', { name: 'Actions for Plate' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: /Approve estimate/ }))
    expect(moves.movePart).toHaveBeenCalledWith(waiting, 'quote', expect.anything())
  })

  it('moves nothing on a locked revision', () => {
    renderLanes(true)
    expect(screen.getByRole('button', { name: 'Actions for Housing' })).toBeDisabled()
  })

  it('opens the quote’s page from the Quote heading', () => {
    renderLanes()
    expect(within(lane(/^Quote/)).getByRole('link', { name: 'Quote' })).toHaveAttribute(
      'href',
      '/quotes/q1/quote',
    )
  })

  it('moves a part dragged to another stage', async () => {
    layOutLanes()
    renderLanes()
    await dragPartTo('Housing', 'Quote')
    expect(moves.movePart).toHaveBeenCalledWith(PARTS[1], 'quote', expect.anything())
    expect(await screen.findByText('Housing moved to Quote.')).toBeInTheDocument()
  })

  it('takes a part dragged across stages, up or down, in one move', async () => {
    layOutLanes()
    renderLanes()
    await dragPartTo('Spacer', 'Quote')
    expect(moves.movePart).toHaveBeenCalledWith(PARTS[3], 'quote', expect.anything())
    expect(await screen.findByText('Spacer moved to Quote.')).toBeInTheDocument()
    await dragPartTo('Lid', 'Plan Part')
    expect(moves.movePart).toHaveBeenCalledWith(PARTS[2], 'setup', expect.anything())
    expect(await screen.findByText('Lid moved to Plan Part.')).toBeInTheDocument()
  })

  it('puts a dropped card back where it was when its move fails', async () => {
    moves.movePart.mockRejectedValue(new Error('The revision is locked.'))
    layOutLanes()
    renderLanes()
    await dragPartTo('Housing', 'Quote')
    expect(await screen.findByText('The revision is locked.')).toBeInTheDocument()
    expect(lane(/^Estimate/)).toHaveTextContent('Housing')
    expect(lane(/^Quote/)).not.toHaveTextContent('Housing')
  })

  it('moves a changed plan dropped on Estimate or Quote at once, its times to follow', async () => {
    const changed = part('e', 'Clamp', 'review', { kind: 'priced', review: 'new', edited: true })
    moves.movePart.mockReturnValue(new Promise(() => {}))
    layOutLanes()
    renderLanes(false, 'parts', '/', [...PARTS, changed])
    await dragPartTo('Clamp', 'Estimate')
    expect(moves.movePart).toHaveBeenCalledWith(changed, 'estimate', expect.anything())
    // Moving: the card shows where it was dropped, not where it was.
    expect(lane(/^Estimate/)).toHaveTextContent('Clamp')
    expect(lane(/^Review Plan/)).not.toHaveTextContent('Clamp')
  })

  it('refuses a drop its stage will not take, and says why', async () => {
    layOutLanes()
    renderLanes(false, 'parts', '/', [...PARTS, UNREAD])
    await dragPartTo('Reading', 'Estimate')
    expect(moves.movePart).not.toHaveBeenCalled()
    // Said at the pointer, for a moment, and not as a toast: there is nothing to offer about it.
    const chip = (await screen.findByText('The model is still being read.')).closest('span')!
    expect(chip).toHaveAttribute('role', 'status')
    expect(chip.style.left).toBe('10px')
    expect(screen.queryByText('Part not moved')).toBeNull()
  })

  it('picks nothing up on a locked revision', async () => {
    layOutLanes()
    renderLanes(true)
    await dragPartTo('Housing', 'Quote')
    expect(moves.movePart).not.toHaveBeenCalled()
  })

  it('marks the Quote heading as the page open, unless an export preview covers it', () => {
    const { unmount } = renderLanes(false, 'quote', '/quotes/q1/quote')
    expect(within(lane(/^Quote/)).getByRole('link', { name: 'Quote' })).toHaveAttribute(
      'aria-current',
      'page',
    )
    // Open, it closes as an open part does: back to the quote's summary.
    expect(within(lane(/^Quote/)).getByRole('link', { name: 'Close quote' })).toHaveAttribute(
      'href',
      '/quotes/q1',
    )
    unmount()
    for (const kind of ['pdf', 'email']) {
      const view = renderLanes(false, 'quote', `/quotes/q1/quote?export=${kind}`)
      // Not the page being read, and a plain link back to it, which closes the preview.
      const heading = within(lane(/^Quote/)).getByRole('link', { name: 'Quote' })
      expect(heading).not.toHaveAttribute('aria-current')
      expect(heading).toHaveAttribute('href', '/quotes/q1/quote')
      expect(within(lane(/^Quote/)).queryByRole('link', { name: 'Close quote' })).toBeNull()
      view.unmount()
    }
  })
})

describe('moving a part on to Review Plan with plan edits held', () => {
  /** The plan as the server has it: what the kept edits were made on. */
  const SAVED: PlanDraft = {
    setups: [],
    mayAddSetups: true,
    done: [],
    doneKernel: null,
    holeSplits: [],
    kernelVersion: null,
    editedAt: null,
    version: 3,
    changed: false,
    inputs: {
      materialId: 'm1',
      machineProfileId: null,
      toolCrib: [],
      stock: { policy: null, profileId: null },
      dfmRuleSetIds: [],
      processId: null,
    },
  }
  const HELD = {
    setups: [],
    mayAddSetups: true,
    done: [7],
    doneKernel: 'k1',
    inputs: { ...SAVED.inputs, materialId: 'm2' },
  }

  beforeEach(async () => {
    const actual = await vi.importActual<typeof QuoteStatusModule>('./quote-status')
    moves.movePart.mockImplementation(actual.movePart)
    api.fetchPlanDraft.mockReset().mockResolvedValue(SAVED)
    api.savePlanDraft.mockReset().mockResolvedValue({ ...SAVED, ...HELD, version: 4 })
    api.moveAssemblyStage.mockReset().mockResolvedValue(null)
    localStorage.clear()
  })

  it('applies them — kept from a Plan page since closed — and the part ends in Review Plan', async () => {
    writePlanEdits('a', { version: 3, intent: HELD })
    layOutLanes()
    renderLanes()
    await dragPartTo('Bracket', 'Review Plan')
    expect(await screen.findByText('Bracket moved to Review Plan.')).toBeInTheDocument()
    // One save of the held plan, inputs and all, against the version it was made on — which moves
    // the part on: no stage write of its own.
    expect(api.savePlanDraft).toHaveBeenCalledTimes(1)
    expect(api.savePlanDraft).toHaveBeenCalledWith(
      'a',
      // Kept before splits were, they go with the splits as saved.
      { ...HELD, threads: [], holeSplits: [], version: 3, kernelVersion: null },
      {
        unsend: false,
      },
    )
    expect(api.moveAssemblyStage).not.toHaveBeenCalled()
    expect(readPlanEdits('a')).toBeNull()
  })

  it('moves the stage alone with none held', async () => {
    layOutLanes()
    renderLanes()
    await dragPartTo('Bracket', 'Review Plan')
    expect(await screen.findByText('Bracket moved to Review Plan.')).toBeInTheDocument()
    expect(api.moveAssemblyStage).toHaveBeenCalledWith('assembly-a', 'review')
    expect(api.savePlanDraft).not.toHaveBeenCalled()
  })

  it('asks before unsending a sent quote, as the Plan page’s Apply asks', async () => {
    writePlanEdits('a', { version: 3, intent: HELD })
    api.savePlanDraft.mockRejectedValueOnce(
      new ApiError('The quote was sent.', 409, { error: 'would_unsend' }),
    )
    layOutLanes()
    renderLanes()
    await dragPartTo('Bracket', 'Review Plan')
    const asked = await screen.findByRole('alertdialog')
    expect(within(asked).getByText('Change a sent quote’s plan?')).toBeInTheDocument()
    await userEvent.click(within(asked).getByRole('button', { name: 'Change it' }))
    expect(await screen.findByText('Bracket moved to Review Plan.')).toBeInTheDocument()
    expect(api.savePlanDraft).toHaveBeenCalledTimes(2)
    expect(api.savePlanDraft.mock.calls[1]?.[2]).toEqual({ unsend: true })
    expect(readPlanEdits('a')).toBeNull()
  })

  it('keeps the part in Plan Part where they are refused, saying why, with its Plan page offered', async () => {
    writePlanEdits('a', { version: 3, intent: HELD })
    api.savePlanDraft.mockRejectedValueOnce(
      new ApiError('That material is not in the list.', 400, { field: 'material' }),
    )
    layOutLanes()
    renderLanes()
    await dragPartTo('Bracket', 'Review Plan')
    expect(await screen.findByText('That material is not in the list.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Open plan' })).toBeInTheDocument()
    expect(lane(/^Plan Part/)).toHaveTextContent('Bracket')
    expect(lane(/^Review Plan/)).not.toHaveTextContent('Bracket')
    expect(api.moveAssemblyStage).not.toHaveBeenCalled()
    // Kept, for the Plan page to put right.
    expect(readPlanEdits('a')?.intent).toEqual(HELD)
  })

  it('moves nothing further on with them held: Estimate still asks for them applied first', async () => {
    writePlanEdits('a', { version: 3, intent: HELD })
    layOutLanes()
    renderLanes()
    await dragPartTo('Bracket', 'Estimate')
    expect(await screen.findByText('Apply or discard your plan changes first.')).toBeInTheDocument()
    expect(api.savePlanDraft).not.toHaveBeenCalled()
  })
})

describe('Accept all, on the stage being worked on', () => {
  it('moves every part in the stage on to the next', async () => {
    const other = part('e', 'Clamp', 'setup', { kind: 'priced', review: 'new', edited: false })
    renderLanes(false, 'parts', '/', [...PARTS, other])
    await userEvent.click(screen.getByRole('button', { name: 'Accept all' }))
    expect(moves.movePart).toHaveBeenCalledWith(PARTS[0], 'review', expect.anything())
    expect(moves.movePart).toHaveBeenCalledWith(other, 'review', expect.anything())
    expect(moves.movePart).toHaveBeenCalledTimes(2)
  })

  it('leaves a part that would be priced without its times, and says so', async () => {
    const failedPlan = part('f', 'Gusset', 'review', { kind: 'plan_failed' } as PartState)
    renderLanes(false, 'parts', '/', [PARTS[1]!, PARTS[2]!, PARTS[3]!, failedPlan])
    await userEvent.click(screen.getByRole('button', { name: 'Accept all' }))
    expect(moves.movePart).toHaveBeenCalledWith(PARTS[3], 'estimate', expect.anything())
    expect(moves.movePart).toHaveBeenCalledTimes(1)
    expect(await screen.findByText('Part not moved')).toBeInTheDocument()
    expect(screen.getByText('Gusset: waiting on times')).toBeInTheDocument()
  })

  it('checks the stage at once, before the moves are saved', async () => {
    moves.movePart.mockReturnValue(new Promise(() => {}))
    renderLanes()
    const step = lane(/^Plan Part/).closest('li')!
    expect(step).toHaveAttribute('data-progress', 'current')
    await userEvent.click(within(step).getByRole('button', { name: 'Accept all' }))
    expect(step).toHaveAttribute('data-progress', 'done')
    // It pops and pulses, where motion is allowed (`motion-safe`).
    expect(step.querySelector('[class*="check-pop"]')).not.toBeNull()
    expect(step.querySelector('[class*="check-pulse"]')).not.toBeNull()
  })

  it('is not offered on a locked revision', () => {
    renderLanes(true)
    expect(screen.queryByRole('button', { name: 'Accept all' })).toBeNull()
  })
})

describe('an assembly split into parts, in the timeline', () => {
  beforeEach(() => {
    api.moveAssemblyStage.mockReset().mockResolvedValue(null)
    api.setAssemblyApproval.mockReset().mockResolvedValue(null)
  })

  it('is one card in its assembly’s stage, saying how many parts it has; its lane counts the parts made', () => {
    renderLanes(false, 'parts', '/', [...PARTS, ...FIXTURE])
    const estimate = lane(/^Estimate: 3 parts$/)
    expect(within(estimate).getAllByRole('listitem')).toHaveLength(2)
    expect(within(estimate).getByRole('link', { name: /Fixture/ })).toHaveTextContent(
      'Fixture3 parts',
    )
    expect(within(estimate).queryByText('Bolt')).toBeNull()
    expect(lane(/^Plan Part: 1 part$/)).not.toHaveTextContent('Fixture')
  })

  it('says an assembly with no part marked is to choose parts, not that its upload failed', () => {
    const upload = {
      ...part('u', 'Frame', 'setup', { kind: 'analysis_failed', error: 'Not marked as a part.' }),
      assemblyName: 'Frame',
      count: 0,
      unmarked: true,
      assemblyBodiesUnmarked: 3,
    } as PartSummary
    renderLanes(false, 'parts', '/', [upload])
    const card = within(lane(/^Plan Part/)).getByRole('link', { name: /Frame/ })
    expect(within(card).getByRole('img', { name: NO_PART_MARKED })).toBeInTheDocument()
    expect(card).toHaveTextContent('0 parts')
    expect(screen.queryByRole('img', { name: /failed/i })).toBeNull()
  })

  it('opens its own page, and is the open card while any of its parts is open', () => {
    render(
      <MemoryRouter>
        <Toast.Provider>
          <Dialog.Provider>
            <PlanPageBridge>
              <Timeline
                quote={
                  {
                    id: 'q1',
                    status: 'new',
                    revision: { id: 'rev-1' },
                    parts: FIXTURE,
                  } as unknown as QuoteDetail
                }
                parts={FIXTURE}
                selectedPartId="y"
                view="part"
                locked={false}
                onChanged={vi.fn()}
              />
            </PlanPageBridge>
          </Dialog.Provider>
        </Toast.Provider>
      </MemoryRouter>,
    )
    const card = screen.getByRole('link', { name: /^Fixture/ })
    expect(card).toHaveAttribute('href', '/quotes/q1/assemblies/fixture')
    expect(card).toHaveAttribute('aria-current', 'page')
  })

  it('opens its own page on the tab its stage opens, and the quote in Quote', () => {
    const at = (stage: PartStage) => FIXTURE.map((each) => ({ ...each, stage }))
    const { unmount } = renderLanes(false, 'parts', '/', at('review'))
    expect(screen.getByRole('link', { name: /^Fixture/ })).toHaveAttribute(
      'href',
      '/quotes/q1/assemblies/fixture/plan',
    )
    unmount()
    renderLanes(false, 'parts', '/', at('quote'))
    expect(screen.getByRole('link', { name: /^Fixture/ })).toHaveAttribute(
      'href',
      '/quotes/q1/quote',
    )
  })

  it('says a move its Apply went in on, but another part kept in Plan Part, and stays put', async () => {
    vi.mocked(moveAssembly).mockResolvedValueOnce({
      partId: 'y',
      message: 'Bolt: Toolpath is still reading the model.',
    })
    renderLanes(
      false,
      'parts',
      '/',
      FIXTURE.map((each) => ({ ...each, stage: 'setup' as const })),
    )
    await userEvent.click(screen.getByRole('button', { name: 'Actions for Fixture' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: /Move to Review Plan/ }))
    expect(await screen.findByText('Assembly not moved')).toBeInTheDocument()
    expect(
      screen.getByText(
        'The assembly stays in Plan Part: Bolt: Toolpath is still reading the model.',
      ),
    ).toBeInTheDocument()
    expect(screen.queryByText('Fixture moved to Review Plan.')).toBeNull()
    expect(lane(/^Plan Part/)).toHaveTextContent('Fixture')
  })

  it('says a No quote that failed as the assembly’s', async () => {
    api.setAssemblyNoQuote.mockRejectedValueOnce(new Error('No.'))
    renderLanes(false, 'parts', '/', FIXTURE)
    await userEvent.click(screen.getByRole('button', { name: 'Actions for Fixture' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: /No quote/ }))
    expect(await screen.findByText('Assembly not left off')).toBeInTheDocument()
  })

  it('moves and approves as one, at the assembly, from its card’s menu', async () => {
    renderLanes(false, 'parts', '/', FIXTURE)
    await userEvent.click(screen.getByRole('button', { name: 'Actions for Fixture' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: /Move to Quote/ }))
    expect(api.setAssemblyApproval).toHaveBeenCalledExactlyOnceWith('fixture', true)
    expect(await screen.findByText('Fixture moved to Quote.')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Actions for Fixture' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: /Back to Plan Part/ }))
    expect(api.moveAssemblyStage).toHaveBeenCalledExactlyOnceWith('fixture', 'setup')
    expect(moves.movePart).not.toHaveBeenCalled()
  })

  it('says an approval refused for want of a stock body’s size in the server’s words', async () => {
    const refusal =
      'Plate is cut from a body of Washer, which has no size yet, so its material can’t be priced. Wait for Washer to be measured, or Try again on it.'
    api.setAssemblyApproval.mockRejectedValueOnce(
      new ApiError(refusal, 409, { error: 'stock_size_pending', message: refusal }),
    )
    const [plate, ...rest] = FIXTURE
    renderLanes(false, 'parts', '/', [{ ...plate!, stockSizePending: true }, ...rest])
    await userEvent.click(screen.getByRole('button', { name: 'Actions for Fixture' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: /Move to Quote/ }))
    expect(await screen.findByText('Assembly not moved')).toBeInTheDocument()
    expect(screen.getByText(refusal)).toBeInTheDocument()
  })

  it('reads the quote again after a move the server refused: it may have changed elsewhere', async () => {
    api.moveAssemblyStage.mockRejectedValueOnce(
      new ApiError('The quote changed.', 409, { error: 'conflict', message: 'The quote changed.' }),
    )
    renderLanes(false, 'parts', '/', FIXTURE)
    await userEvent.click(screen.getByRole('button', { name: 'Actions for Fixture' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: /Back to Plan Part/ }))
    expect(await screen.findByText('Assembly not moved')).toBeInTheDocument()
    expect(changed).toHaveBeenCalledOnce()
  })

  it('leaves the quote unread after a move the open Plan page held: re-read, it would lose that work', async () => {
    vi.mocked(moveAssembly).mockRejectedValueOnce(new PlanPageHeld('Confirm or Discard first.'))
    renderLanes(false, 'parts', '/', FIXTURE)
    await userEvent.click(screen.getByRole('button', { name: 'Actions for Fixture' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: /Back to Plan Part/ }))
    expect(await screen.findByText('Confirm or Discard first.')).toBeInTheDocument()
    expect(changed).not.toHaveBeenCalled()
  })

  it('offers no flag or Try again on the assembly’s card: those are its parts’', async () => {
    renderLanes(false, 'parts', '/', FIXTURE)
    await userEvent.click(screen.getByRole('button', { name: 'Actions for Fixture' }))
    expect(await screen.findByRole('menuitem', { name: /No quote/ })).toBeInTheDocument()
    expect(screen.queryByRole('menuitem', { name: /Flag|Try again/ })).toBeNull()
  })

  it('refuses a move a part of it refuses, naming why', async () => {
    const reading = { ...inFixture('w', 'Nut', 1, 'setup'), state: { kind: 'analyzing' } }
    const fixture = [...FIXTURE.map((each) => ({ ...each, stage: 'setup' })), reading]
    renderLanes(false, 'parts', '/', fixture as Array<PartSummary>)
    await userEvent.click(screen.getByRole('button', { name: 'Actions for Fixture' }))
    expect(await screen.findByRole('menuitem', { name: /Move to Estimate/ })).toHaveAttribute(
      'aria-disabled',
      'true',
    )
  })

  it('is moved on by Accept all with the parts alone in its stage', async () => {
    const other = part('e', 'Clamp', 'estimate', {
      kind: 'priced',
      review: 'confirmed',
      edited: false,
    })
    renderLanes(false, 'parts', '/', [other, ...FIXTURE])
    await userEvent.click(screen.getByRole('button', { name: 'Accept all' }))
    expect(moves.movePart).toHaveBeenCalledExactlyOnceWith(other, 'quote', expect.anything())
    expect(api.setAssemblyApproval).toHaveBeenCalledExactlyOnceWith('fixture', true)
  })
})

describe('the lanes’ steps, which only the summary’s tour holds', () => {
  beforeEach(() => {
    // jsdom lays nothing out: every element is given a box, as in a browser.
    vi.spyOn(Element.prototype, 'getClientRects').mockImplementation(
      () => [new DOMRect(0, 0, 10, 10)] as unknown as DOMRectList,
    )
    Element.prototype.scrollIntoView = vi.fn()
  })

  /** Help's Tour item, with its menu opened first. */
  const tourItem = async () => {
    await userEvent.click(screen.getByRole('button', { name: 'Help' }))
    return screen.findByRole('menuitem', { name: /Tour this page/ })
  }

  it('offers no side-panel tour on the quote document, the invoice or the purchase order', async () => {
    for (const view of ['quote', 'invoice', 'purchase-order'] as const) {
      const { unmount } = renderLanes(false, view, '/', PARTS, true)
      // The card and the ring are still marked, for the summary's tour to point at.
      expect(document.querySelector('[data-tour="lane-card"]')).toHaveTextContent('Bracket')
      expect(document.querySelector('[data-tour="accept-all"]')).toBe(
        screen.getByRole('button', { name: 'Accept all' }),
      )
      expect(await tourItem()).toHaveAttribute('aria-disabled', 'true')
      unmount()
    }
  })

  it('marks no card on a locked revision, where nothing moves', async () => {
    renderLanes(true, 'quote', '/', PARTS, true)
    expect(document.querySelector('[data-tour="lane-card"]')).toBeNull()
    expect(await tourItem()).toHaveAttribute('aria-disabled', 'true')
  })

  it('leaves the summary to offer its own, which holds these steps', async () => {
    renderLanes(false, 'parts', '/', PARTS, true)
    expect(document.querySelector('[data-tour="lane-card"]')).toHaveTextContent('Bracket')
    expect(await tourItem()).toHaveAttribute('aria-disabled', 'true')
  })

  it('leaves a part’s page to offer its own', async () => {
    renderLanes(false, 'part', '/', PARTS, true)
    expect(await tourItem()).toHaveAttribute('aria-disabled', 'true')
  })
})
