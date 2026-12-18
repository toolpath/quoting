import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { PartPick } from '@toolpath/viewer'
import { Dialog } from '@toolpath/ui'
import { OUT_OF_CREDIT } from '@toolpath/quoting/inputs'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PartSummary } from '../api'
import { HelpButton } from '../common/top-bar'
import { TourProvider } from '../common/tours'
import { UnitsProvider } from '../common/units-context'
import { docsUrl } from '../docs/docs-links'
import { resolveEstimate } from '../estimate/domain'
import { EMPTY_ESTIMATE_STATE, type BaselineLine } from '../estimate/types'
import { PartEstimate } from './part-estimate'
import type { Playback } from '../viewer/use-playback'
import '../../test/helpers/ui-matchers'
import type * as ApiModule from '../api'
import type * as EstimateTableModule from '../estimate/estimate-table'
import type * as QuoteStatusModule from './quote-status'

/*
  A click on a feature in the model selects the action that cuts it, as its table row would, and
  steps through the actions that cut it on each click again. The model and the table are stubbed to
  what they are handed; the page between them is real.
*/
const seen = vi.hoisted(() => ({
  viewer: null as null | {
    onPickFeature?: (pick: PartPick) => void
    onMiss?: () => void
    selection?: Array<string>
    fixtureGlb?: ArrayBuffer | null
    playback?: Playback
  },
  selected: null as null | ReadonlySet<string>,
  select: null as null | ((keys: ReadonlySet<string>) => void),
  quantity: 1,
  /** What the estimate hook answers besides its defaults, and what its payload carries besides. */
  hook: {} as Record<string, unknown>,
  payload: {} as Record<string, unknown>,
  /** The real table in place of the stand-in, where a test reads its rows. */
  realTable: false,
  /** The viewer draws its bar of tools, which the page's tour points at. */
  toolbar: false,
}))
const moves = vi.hoisted(() => ({
  movePart: vi.fn(async () => null),
  moveAssembly: vi.fn(async (): Promise<null> => null),
  retryPart: vi.fn(async () => ({ jobId: 'job' })),
  setEstimateProfile: vi.fn(async (_id: string | null) => true),
}))
vi.mock('../api', async (original) => ({
  ...(await original<typeof ApiModule>()),
  retryPart: moves.retryPart,
  estimateProfileApi: { list: async () => [{ id: 'rush', name: 'Rush' }] },
}))
vi.mock('./quote-status', async (original) => ({
  ...(await original<typeof QuoteStatusModule>()),
  movePart: moves.movePart,
  moveAssembly: moves.moveAssembly,
}))
vi.mock('../estimate/part-viewer', () => ({
  PartViewer: (props: NonNullable<typeof seen.viewer>) => {
    seen.viewer = props
    // The real viewer's bar (`ViewerTools`) is marked so; the stand-in only carries the mark.
    return seen.toolbar ? <div data-tour="viewer-tools" /> : null
  },
}))
vi.mock('../estimate/estimate-table', async (original) => {
  const actual = await original<typeof EstimateTableModule>()
  return {
    EstimateTable: (props: Parameters<typeof actual.EstimateTable>[0]) => {
      seen.selected = props.selected
      seen.select = props.onSelect
      return seen.realTable ? <actual.EstimateTable {...props} /> : <div data-estimate-table />
    },
  }
})
vi.mock('../estimate/use-action-toolpaths', () => ({
  useActionToolpaths: () => ({ toolpaths: [], toolpathOf: () => undefined, failedOf: () => false }),
}))
/** The vises the page asks for, by part, run and Toolpath's setup idx: none for a setup listed none. */
const vises = vi.hoisted(() => ({
  byKey: new Map<string, ArrayBuffer>(),
  prefetch: undefined as boolean | undefined,
}))
vi.mock('../viewer/use-fixture-model', () => ({
  useFixtureModel: (
    partId: string,
    run: { jobId: string } | null,
    setupIdx: number | null,
    options?: { prefetch?: boolean },
  ) => {
    vises.prefetch = options?.prefetch
    return (run && vises.byKey.get(`${partId}/${run.jobId}/${String(setupIdx)}`)) ?? null
  },
}))
vi.mock('../viewer/use-stock-artifacts', () => ({
  useStockArtifacts: () => ({
    glb: null,
    key: '',
    scope: '',
    status: null,
    onDecodeError: () => {},
    checkpoints: { status: 'unavailable', message: null },
    upcomingCheckpoints: [],
  }),
}))

const action = (sourceKey: string, actionId: string, tags: Array<string>, parent: string) => ({
  sourceKey,
  type: 'action',
  enabled: true,
  name: actionId,
  durationSeconds: 60,
  quantity: 1,
  ratePerHour: 100,
  unitPrice: null,
  valueMode: 'duration',
  totalScope: 'perPart',
  sortOrder: 0,
  parentSourceKey: parent,
  metadata: { actionId, featureTags: tags },
  patch: {},
  overriddenFields: [],
  total: 1,
  isUserCreated: false,
})
const MACHINING = {
  ...action('group:machining', 'machining', [], ''),
  type: 'group',
  durationSeconds: 4800,
  parentSourceKey: null,
}
const LINES = [
  MACHINING,
  action('a:2', 'finish', ['Pocket1'], 'setup:2'),
  action('a:1', 'rough', ['Pocket1'], 'setup:1'),
  action('a:3', 'drill', ['Hole1'], 'setup:1'),
]
const BASELINE = {
  setups: [
    { idx: 0, actions: [{ actionId: 'rough' }, { actionId: 'drill' }] },
    { idx: 1, actions: [{ actionId: 'finish' }] },
  ],
}
vi.mock('../estimate/use-estimate', () => ({
  usePartEstimate: () => ({
    payload: {
      baseline: BASELINE,
      dfm: null,
      locked: false,
      artifactRun: null,
      stock: { policy: null, changed: false },
      ownEstimateProfileId: 'rush',
      ...seen.payload,
    },
    estimate: {
      lines: LINES,
      totals: {
        machining: 100,
        run: { machining: 100 * seen.quantity, material: 0, setup: 0, generic: 0 },
        perPart: 3,
        extended: 100 * seen.quantity,
        quantity: seen.quantity,
      },
      settings: { currency: 'USD', feedOverride: 1 },
    },
    state: { patches: {}, userLines: [], quantity: 1 },
    error: null,
    saving: false,
    current: true,
    retry: () => {},
    setPayload: () => {},
    replacePayload: () => {},
    patchLine: () => {},
    patchLines: () => {},
    addUserLine: () => {},
    removeUserLine: () => {},
    setQuantity: () => {},
    setEstimateProfile: moves.setEstimateProfile,
    resumeEditing: () => {},
    settle: async () => true,
    ...seen.hook,
  }),
}))

const PART = {
  id: 'p',
  name: 'Part',
  state: { kind: 'priced', review: 'confirmed', edited: false },
  planned: true,
  stage: 'estimate',
  assemblyId: 'a',
  assemblyName: 'Frame',
  shapeCount: 1,
  stockBodiesTaken: 0,
  countOverride: null,
  count: 1,
} as unknown as PartSummary
beforeEach(() => {
  seen.viewer = null
  seen.selected = null
  moves.movePart.mockClear()
  moves.moveAssembly.mockClear()
  moves.retryPart.mockClear()
  seen.quantity = 1
  seen.hook = {}
  seen.payload = {}
  seen.realTable = false
  seen.toolbar = false
  moves.setEstimateProfile.mockClear()
})

/** The page's messages, at the top of its table. */
const slot = () => document.getElementById('estimate-messages')

const renderPage = () =>
  render(
    <MemoryRouter>
      <Dialog.Provider>
        <UnitsProvider>
          <PartEstimate
            part={PART}
            locked={false}
            pricingVersion={0}
            quoteEstimateProfile={null}
            onChanged={() => {}}
          />
        </UnitsProvider>
      </Dialog.Provider>
    </MemoryRouter>,
  )

describe('the estimate page’s summary card', () => {
  it('shows one part’s billable time and cost for a single part', () => {
    renderPage()
    expect(screen.getByText('1h 20m')).toBeTruthy()
    expect(screen.getByText('$100.00')).toBeTruthy()
    expect(screen.queryByText('$100.00 each')).toBeNull()
    expect(screen.queryByText('1h 20m each')).toBeNull()
  })

  it('shows the run’s billable time and cost, with one part’s on a row below, at quantity 3', () => {
    seen.quantity = 3
    renderPage()
    expect(screen.getByText('4h')).toBeTruthy()
    expect(screen.getByText('$300.00')).toBeTruthy()
    expect(screen.getByText('1h 20m each')).toBeInTheDocument()
    expect(screen.getByText('$100.00 each')).toBeInTheDocument()
  })
})

describe('what the Estimate page keeps', () => {
  it('offers to check a part never checked against the rules', () => {
    renderPage()
    expect(screen.getByText('Not checked against the rules yet')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Check' })).toBeInTheDocument()
    // No count of a check that never ran.
    expect(screen.queryByText('0 not machined')).toBeNull()
  })

  it('switches between inches and millimetres from the part’s dimensions', () => {
    seen.payload = { sizeMm: { length: 25.4, width: 25.4, height: 25.4 } }
    renderPage()
    const dimensions = screen.getByRole('button', { name: /, show in/ })
    const before = dimensions.textContent
    fireEvent.click(dimensions)
    expect(dimensions.textContent).not.toBe(before)
    fireEvent.click(dimensions)
    expect(dimensions.textContent).toBe(before)
  })

  it('lists what is not machined among the rules where the check has no list of its own', () => {
    seen.payload = {
      dfm: {
        stale: false,
        geometry: true,
        flags: [
          {
            key: 'Pocket9',
            target: 'feature',
            label: 'Pocket',
            tag: 'Pocket9',
            tags: ['Pocket9'],
            color: 'red',
            unmachined: true,
            hits: [
              {
                rule: { setId: 'builtin', id: 'unmachined', color: 'red', metric: 'unmachined' },
                metric: 'unmachined',
                value: 0,
                over: 1,
              },
            ],
          },
        ],
      },
    }
    renderPage()
    expect(screen.getByRole('button', { name: /1 Not machined/ })).toBeInTheDocument()
    // Not a second chip that opens onto nothing.
    expect(screen.getAllByRole('button', { name: /not machined/i })).toHaveLength(1)
  })
})

describe('the Estimate thumbnail', () => {
  it('starts bare and a blank pick clears the selected table rows', () => {
    renderPage()
    expect(seen.viewer?.selection).toEqual([])
    act(() => seen.select?.(new Set(['setup:1'])))
    expect(seen.selected?.has('setup:1')).toBe(true)
    act(() => seen.viewer?.onMiss?.())
    expect(seen.selected?.size).toBe(0)
  })
})

describe('a part’s Estimate page and its assembly', () => {
  const confirm = () => fireEvent.click(screen.getByRole('button', { name: 'Confirm estimate' }))

  it('reads a part alone ×1 exactly as a part: no assembly, and Confirm moves the part', async () => {
    render(
      <MemoryRouter>
        <Dialog.Provider>
          <UnitsProvider>
            <PartEstimate
              part={PART}
              locked={false}
              pricingVersion={0}
              quoteEstimateProfile={null}
              onChanged={() => {}}
            />
          </UnitsProvider>
        </Dialog.Provider>
      </MemoryRouter>,
    )
    expect(screen.queryByRole('link')).toBeNull()
    expect(screen.queryByText(/per assembly/)).toBeNull()
    confirm()
    await waitFor(() =>
      expect(moves.movePart).toHaveBeenCalledWith(PART, 'quote', expect.anything()),
    )
    expect(moves.moveAssembly).not.toHaveBeenCalled()
  })

  it('leads a part of a split assembly back to the assembly’s page, and confirms the assembly whole', async () => {
    const bolt = { ...PART, id: 'bolt', name: 'Bolt', countOverride: 4, count: 4 } as PartSummary
    const spacer = {
      ...PART,
      id: 'spacer',
      name: 'Spacer',
      countOverride: 0,
      count: 0,
    } as PartSummary
    render(
      <Dialog.Provider>
        <UnitsProvider>
          <MemoryRouter>
            <PartEstimate
              part={bolt}
              locked={false}
              pricingVersion={0}
              quoteEstimateProfile={null}
              onChanged={() => {}}
              assembly={{ parts: [spacer, bolt], href: '/quotes/q/assemblies/a' }}
            />
          </MemoryRouter>
        </UnitsProvider>
      </Dialog.Provider>,
    )
    const back = screen.getByRole('link', { name: /Frame/ })
    expect(back).toHaveAttribute('href', '/quotes/q/assemblies/a')
    expect(back).toHaveTextContent('×4 per assembly')
    confirm()
    await waitFor(() =>
      expect(moves.moveAssembly).toHaveBeenCalledWith(
        { lead: bolt, parts: [spacer, bolt] },
        'quote',
        expect.anything(),
      ),
    )
    expect(moves.movePart).not.toHaveBeenCalled()
  })

  it('labels a split part’s quantity box as the assemblies it edits', () => {
    const bolt = { ...PART, id: 'bolt', name: 'Bolt', countOverride: 4, count: 4 } as PartSummary
    render(
      <Dialog.Provider>
        <UnitsProvider>
          <MemoryRouter>
            <PartEstimate
              part={bolt}
              locked={false}
              pricingVersion={0}
              quoteEstimateProfile={null}
              onChanged={() => {}}
              assembly={{ parts: [PART, bolt], href: '/quotes/q/assemblies/a' }}
            />
          </MemoryRouter>
        </UnitsProvider>
      </Dialog.Provider>,
    )
    expect(screen.getByText('Quantity')).toBeInTheDocument()
    expect(screen.getByText('· ×4 per assembly')).toBeInTheDocument()
  })

  it('reads a part counted 0 as not made: no figures, no export and no Confirm', () => {
    const spacer = {
      ...PART,
      id: 'spacer',
      name: 'Spacer',
      countOverride: 0,
      count: 0,
    } as PartSummary
    render(
      <Dialog.Provider>
        <UnitsProvider>
          <MemoryRouter>
            <PartEstimate
              part={spacer}
              locked={false}
              pricingVersion={0}
              quoteEstimateProfile={null}
              onChanged={() => {}}
              assembly={{ parts: [PART, spacer], href: '/quotes/q/assemblies/a' }}
            />
          </MemoryRouter>
        </UnitsProvider>
      </Dialog.Provider>,
    )
    expect(screen.getByRole('heading', { name: 'Not made' })).toBeInTheDocument()
    expect(screen.getByText('Counted 0 per assembly, so not priced')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Open assembly' })).toHaveAttribute(
      'href',
      '/quotes/q/assemblies/a',
    )
    expect(screen.queryByText(/Set its count/)).toBeNull()
    // The table is not drawn, and the cost card is hidden.
    expect(seen.selected).toBeNull()
    expect(screen.queryByText(/^Total ·/)).toBeNull()
    for (const name of ['Confirm estimate', 'Export CSV']) {
      expect(screen.getByRole('button', { name })).toBeDisabled()
    }
  })
  /*
    A bracket cut from a body of the spacer's shape: the spacer, its body taken as stock, is counted
    0 and has no size yet, so the bracket's material waits on it (`stockSizePending`).
  */
  const SPACER = {
    ...PART,
    id: 'spacer',
    name: 'Spacer',
    shapeCount: 1,
    stockBodiesTaken: 1,
    count: 0,
    sizeMm: null,
    state: { kind: 'plan_failed', error: 'Not made.' },
  } as unknown as PartSummary
  const BRACKET = {
    ...PART,
    id: 'bracket',
    name: 'Bracket',
    stockSizePending: true,
    stockShapePartId: 'spacer',
  } as PartSummary
  const estimatePage = (part: PartSummary, parts: Array<PartSummary> = [BRACKET, SPACER]) =>
    render(
      <Dialog.Provider>
        <UnitsProvider>
          <MemoryRouter>
            <PartEstimate
              part={part}
              locked={false}
              pricingVersion={0}
              quoteEstimateProfile={null}
              onChanged={() => {}}
              assembly={{
                parts,
                href: '/quotes/q/assemblies/a',
                partHref: (each) => `/quotes/q/assemblies/a?part=${each.id}`,
              }}
              planHref="/quotes/q/assemblies/a/plan"
            />
          </MemoryRouter>
        </UnitsProvider>
      </Dialog.Provider>,
    )

  it('says a part’s material waits on its stock part’s size, naming and linking it, and shows Confirm’s refusal', async () => {
    const refusal =
      'Bracket is cut from a body of Spacer, which has no size yet, so its material can’t be priced. Wait for Spacer to be measured, or Try again on it.'
    moves.moveAssembly.mockRejectedValueOnce(new Error(refusal))
    estimatePage(BRACKET)
    // A condition, not an error: said politely, not as an alert.
    const waits = within(slot()!).getByRole('status')
    expect(waits).toHaveTextContent(
      'Bracket is not priced until Spacer, the body it is cut from, has a size',
    )
    expect(within(waits).getByRole('link', { name: 'Open Spacer to measure it' })).toHaveAttribute(
      'href',
      '/quotes/q/assemblies/a?part=spacer',
    )
    confirm()
    // The refusal leads the page's messages, and Confirm points at it.
    await waitFor(() => expect(within(slot()!).getByRole('alert')).toHaveTextContent(refusal))
    // First in the slot, ahead of the condition it was refused for.
    expect(slot()!.querySelector('[role="alert"], [role="status"]')).toHaveTextContent(refusal)
    const button = screen.getByRole('button', { name: 'Confirm estimate' })
    const said = button
      .getAttribute('aria-describedby')!
      .split(' ')
      .map((id) => document.getElementById(id)?.textContent)
    expect(said).toContain(refusal)
  })

  it('links a stock body not quoted to its assembly’s Plan page: flagged, or with no part', () => {
    const flagged = estimatePage(BRACKET, [BRACKET, { ...SPACER, unmarked: true }])
    expect(
      screen.getByText('Bracket is not priced until Spacer, the body it is cut from, has a size'),
    ).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Open Frame' })).toHaveAttribute(
      'href',
      '/quotes/q/assemblies/a/plan',
    )
    flagged.unmount()
    estimatePage({ ...BRACKET, stockShapePartId: null }, [BRACKET])
    expect(
      screen.getByText('Bracket is not priced until the body it is cut from has a size'),
    ).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Open Frame' })).toHaveAttribute(
      'href',
      '/quotes/q/assemblies/a/plan',
    )
  })

  it('offers Measure on a part counted 0 a part made waits on', async () => {
    estimatePage(SPACER)
    expect(screen.getByRole('heading', { name: 'Not made' })).toBeInTheDocument()
    expect(
      screen.getByText('Counted 0 per assembly; a part cut from it waits on its size'),
    ).toBeInTheDocument()
    expect(screen.queryByText(/Try again to measure it/)).toBeNull()
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
    // Measure does not take the way to the assembly's count away.
    expect(screen.getByRole('link', { name: 'Open assembly' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Measure' }))
    await waitFor(() => expect(moves.retryPart).toHaveBeenCalledWith('spacer'))
  })

  it('offers no Measure on a part counted 0 nobody waits on, or being read', () => {
    // Measured: the bracket waits no more.
    const shown = estimatePage(SPACER, [{ ...BRACKET, stockSizePending: false }, SPACER])
    expect(screen.queryByRole('button', { name: 'Measure' })).toBeNull()
    expect(screen.getByRole('link', { name: 'Open assembly' })).toBeInTheDocument()
    shown.unmount()
    const reading = estimatePage({ ...SPACER, state: { kind: 'analyzing' } })
    expect(screen.queryByRole('button', { name: 'Measure' })).toBeNull()
    reading.unmount()
    render(
      <Dialog.Provider>
        <UnitsProvider>
          <MemoryRouter>
            <PartEstimate
              part={SPACER}
              locked={false}
              pricingVersion={0}
              quoteEstimateProfile={null}
              onChanged={() => {}}
              assembly={{ parts: [PART, SPACER], href: '/quotes/q/assemblies/a' }}
            />
          </MemoryRouter>
        </UnitsProvider>
      </Dialog.Provider>,
    )
    expect(screen.queryByRole('button', { name: 'Measure' })).toBeNull()
  })
})

describe('the Estimate page’s messages', () => {
  const page = (part: Partial<PartSummary> = {}, props: { locked?: boolean } = {}) =>
    render(
      <Dialog.Provider>
        <UnitsProvider>
          <MemoryRouter>
            <PartEstimate
              part={{ ...PART, ...part }}
              locked={props.locked ?? false}
              pricingVersion={0}
              quoteEstimateProfile={null}
              onChanged={() => {}}
              planHref="/quotes/q/assemblies/a/plan"
            />
          </MemoryRouter>
        </UnitsProvider>
      </Dialog.Provider>,
    )
  const EDITED = { state: { kind: 'priced', review: 'new', edited: true } } as Partial<PartSummary>

  it('says nothing when there is nothing to say', () => {
    page()
    expect(slot()).toBeNull()
  })

  it('says an estimate of an earlier plan, with the way to the plan, and greys the table', () => {
    page(EDITED)
    const stale = within(slot()!).getByRole('status')
    expect(stale).toHaveTextContent(
      'The estimate is from an earlier plan: the edited plan is not planned yet',
    )
    expect(within(stale).getByRole('link', { name: 'Open plan' })).toHaveAttribute(
      'href',
      '/quotes/q/assemblies/a/plan',
    )
    expect(screen.queryByText(/Request plan|Plan page/)).toBeNull()
    expect(document.querySelector('[data-estimate-table]')!.parentElement).toHaveClass('opacity-50')
  })

  it('says nothing only an edit gets past on a locked revision', () => {
    page(EDITED, { locked: true })
    expect(slot()).toBeNull()
  })

  it('says a save that failed once, in the messages, ahead of the rest', () => {
    seen.hook = { error: 'Could not save the estimate.' }
    page(EDITED)
    // The save error is an alert, the stale estimate a condition; both in the slot, the error first.
    const alerts = Array.from(slot()!.querySelectorAll('[role="alert"], [role="status"]'))
    expect(alerts.map((alert) => alert.getAttribute('role'))).toEqual(['alert', 'status'])
    expect(alerts.map((alert) => alert.textContent)).toEqual([
      'Could not save the estimate.',
      expect.stringContaining('The estimate is from an earlier plan'),
    ])
    expect(screen.getAllByText('Could not save the estimate.')).toHaveLength(1)
  })

  it('offers Retry on a newest calculation that could not be read, and no spinner', () => {
    const readAgain = vi.fn()
    seen.hook = { error: 'Could not load the estimate.', current: false, retry: readAgain }
    page()
    const failed = within(slot()!).getByRole('alert')
    expect(failed).toHaveTextContent('Could not load the estimate.')
    fireEvent.click(within(failed).getByRole('button', { name: 'Retry' }))
    expect(readAgain).toHaveBeenCalled()
    expect(screen.queryByRole('img', { name: 'Updating' })).toBeNull()
  })

  it('marks a save and an update with a spinner, not words, and dims the table updating', () => {
    seen.hook = { saving: true }
    const saving = page()
    expect(screen.getByRole('img', { name: 'Saving' })).toBeInTheDocument()
    expect(screen.queryByText(/Saving…/)).toBeNull()
    saving.unmount()
    seen.hook = { current: false }
    page()
    expect(screen.getByRole('img', { name: 'Updating' })).toBeInTheDocument()
    expect(screen.queryByText(/Updating…/)).toBeNull()
    expect(document.querySelector('[data-estimate-table]')!.parentElement).toHaveClass('opacity-60')
  })

  it('says an estimate made without times, and the hand-entered override in no banner', () => {
    seen.payload = { baseline: { ...BASELINE, setups: [], withoutPlan: true } }
    const without = page()
    expect(within(slot()!).getByRole('status')).toHaveTextContent(
      'Estimated without machining times: enter machining time and setup costs by hand',
    )
    without.unmount()
    seen.payload = {}
    seen.hook = {
      state: { patches: { 'group:machining': { total: 5 } }, userLines: [], quantity: 1 },
    }
    page()
    expect(slot()).toBeNull()
    expect(screen.queryByText(/entered by hand/)).toBeNull()
  })

  it('says nothing of a part not made but a failed request: no stale plan, times or size', () => {
    seen.payload = { baseline: { ...BASELINE, setups: [], withoutPlan: true } }
    page({ ...EDITED, count: 0, countOverride: 0, stockSizePending: true })
    expect(slot()).toBeNull()
    expect(screen.getByRole('heading', { name: 'Not made' })).toBeInTheDocument()
  })

  it('waits on the times with the table’s shape and Estimate without times, and no sentence', () => {
    seen.payload = { baseline: null }
    page({ state: { kind: 'planning' }, planned: true })
    expect(screen.getByRole('button', { name: 'Estimate without times' })).toBeInTheDocument()
    expect(screen.queryByText(/machining times are on the way|is planning this part/)).toBeNull()
    expect(slot()).toBeNull()
  })

  it('says a calculation that failed where the table would be, with Try again', () => {
    seen.payload = { baseline: null }
    page({ state: { kind: 'plan_failed', error: 'No tool reaches it.' } })
    expect(screen.getByRole('heading', { name: 'Calculation failed' })).toBeInTheDocument()
    expect(screen.getByText('No tool reaches it.')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(moves.retryPart).toHaveBeenCalledWith('p')
  })

  it('links the part-failed entry from a failed calculation, and the credit entry once out of credit', () => {
    seen.payload = { baseline: null }
    const { unmount } = page({ state: { kind: 'plan_failed', error: 'No tool reaches it.' } })
    expect(screen.getByRole('link', { name: 'Learn more' })).toHaveAttribute(
      'href',
      docsUrl('troubleshooting#part-failed'),
    )
    unmount()

    page({ state: { kind: 'plan_failed', error: OUT_OF_CREDIT } })
    expect(screen.getByText(OUT_OF_CREDIT)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Learn more' })).toHaveAttribute(
      'href',
      docsUrl('troubleshooting#out-of-credit'),
    )
  })
})

describe('a part’s estimate profile on its Estimate page', () => {
  it('shows its own, and choosing the quote’s saves none of its own', async () => {
    const onChanged = vi.fn()
    render(
      <MemoryRouter>
        <Dialog.Provider>
          <UnitsProvider>
            <PartEstimate
              part={PART}
              locked={false}
              pricingVersion={0}
              quoteEstimateProfile={{ id: 'rates', name: 'Rates' }}
              onChanged={onChanged}
            />
          </UnitsProvider>
        </Dialog.Provider>
      </MemoryRouter>,
    )
    const picker = screen.getByRole('button', { name: 'Estimate profile' })
    await waitFor(() => expect(picker).toHaveTextContent('Rush'))
    const user = userEvent.setup()
    picker.focus()
    await user.keyboard('{ArrowDown}')
    await user.click(await screen.findByRole('option', { name: 'Rates (quote’s)' }))
    expect(moves.setEstimateProfile).toHaveBeenCalledWith(null)
    await waitFor(() => expect(onChanged).toHaveBeenCalled())
  })
})

describe('the Estimate page’s tour, from Help', () => {
  const baseline = (
    sourceKey: string,
    type: BaselineLine['type'],
    parentSourceKey: string | null,
  ): BaselineLine => ({
    sourceKey,
    type,
    parentSourceKey,
    name: sourceKey,
    enabled: true,
    durationSeconds: 60,
    quantity: 1,
    ratePerHour: 100,
    unitPrice: null,
    valueMode: 'duration',
    totalScope: 'perPart',
    sortOrder: 0,
  })
  /**
   * The table's own rows: Setup Charges, then the machining group's setup and its operation, and a
   * drilling pass whose time the shop's DFM rules added a minute to.
   */
  const ESTIMATE = resolveEstimate(
    [
      baseline('setup-charges', 'setup', null),
      baseline('machining', 'group', null),
      baseline('Setup 1', 'setup', 'machining'),
      baseline('Rough', 'action', 'Setup 1'),
      {
        ...baseline('Drill', 'action', 'machining'),
        metadata: { dfmAdjustment: { addSeconds: 60, factor: 1, rules: [] } },
      },
    ],
    EMPTY_ESTIMATE_STATE,
  )

  beforeEach(() => {
    seen.realTable = true
    seen.toolbar = true
    seen.hook = { estimate: ESTIMATE }
    // jsdom lays nothing out: every element is given a box, as in a browser.
    vi.spyOn(Element.prototype, 'getClientRects').mockImplementation(
      () => [new DOMRect(0, 0, 10, 10)] as unknown as DOMRectList,
    )
  })
  afterEach(() => {
    vi.restoreAllMocks()
  })

  const renderWithHelp = (payload: Record<string, unknown> = {}, part: PartSummary = PART) => {
    seen.payload = payload
    render(
      <MemoryRouter>
        <Dialog.Provider>
          <UnitsProvider>
            <TourProvider enabled>
              <HelpButton />
              <PartEstimate
                part={part}
                locked={false}
                pricingVersion={0}
                quoteEstimateProfile={null}
                onChanged={() => {}}
              />
            </TourProvider>
          </UnitsProvider>
        </Dialog.Provider>
      </MemoryRouter>,
    )
  }
  /*
    From the keyboard: the page's resizable panels take a pointer press at jsdom's 0,0 for their
    separator, as the profile picker's test above finds.
  */
  /** Help's Tour item, with its menu opened first. */
  const tourItem = async () => {
    await userEvent.click(screen.getByRole('button', { name: 'Help' }))
    return screen.findByRole('menuitem', { name: /Tour this page/ })
  }
  const anchor = (name: string) => document.querySelector<HTMLElement>(`[data-tour="${name}"]`)

  /**
   * The tour from Help, by the keyboard: each step's title and count in turn, Next to Done, and
   * focus back on Help once it is done.
   */
  const walk = async (titles: ReadonlyArray<string>) => {
    ;(await tourItem()).focus()
    await userEvent.keyboard('{Enter}')
    for (const [index, title] of titles.entries()) {
      const step = await screen.findByRole('dialog', { name: title })
      expect(within(step).getByText(`${index + 1} of ${titles.length}`)).toBeInTheDocument()
      const last = index === titles.length - 1
      await waitFor(() =>
        expect(document.activeElement).toBe(
          within(step).getByRole('button', { name: last ? 'Done' : 'Next' }),
        ),
      )
      await userEvent.keyboard('{Enter}')
    }
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Help' })),
    )
  }

  it('teaches making the estimate the shop’s own: the card, then typing, leaving out and adding lines', async () => {
    renderWithHelp()
    expect(anchor('estimate-profile')).toHaveTextContent('Estimate profile')
    expect(anchor('estimate-quantity')).toHaveTextContent('Quantity')
    // The table's first group, and in its row its +.
    const group = anchor('estimate-group')!
    expect(group).toHaveTextContent('setup-charges')
    expect(group.contains(anchor('estimate-add'))).toBe(true)
    expect(anchor('estimate-add')).toBe(
      screen.getByRole('button', { name: 'Add a line to setup-charges' }),
    )
    // The first row that draws toolpaths — the machining group's setup — not Setup Charges.
    expect(anchor('estimate-operation')).toHaveTextContent('View program')
    // The way on and back, and the viewer's bar, explain themselves.
    expect(anchor('estimate-confirm')).toBeNull()
    expect(anchor('estimate-back')).toBeNull()
    await walk(['Quantity', 'Estimate profile', 'Machining Time', 'Add item', 'View program'])
    // A tour confirms nothing, and moves nothing back.
    expect(moves.movePart).not.toHaveBeenCalled()
  })

  it('on a part stuck on its plan, leaves out the edits and shows the way past it', async () => {
    renderWithHelp({}, { ...PART, state: { kind: 'updating' } })
    // Read-only while the edited plan's times are on their way: nothing to type, tick or add.
    expect(anchor('estimate-group')).toBeNull()
    expect(anchor('estimate-add')).toBeNull()
    expect(anchor('estimate-without-times')).toBe(
      within(slot()!).getByRole('button', { name: 'Estimate without times' }),
    )
    await walk(['Quantity', 'Estimate profile', 'Estimate without times', 'View program'])
    expect(moves.retryPart).not.toHaveBeenCalled()
  })

  it('is not offered before the estimate has its times', async () => {
    renderWithHelp({ baseline: null })
    expect(await tourItem()).toHaveAttribute('aria-disabled', 'true')
  })
})

describe('the vise on the estimate page’s model', () => {
  const RUN = { planId: 'plan', jobId: 'job' }
  const timed = (actionId: string) => ({ actionId, machiningTime: 60 })
  const vise = (setupIdx: number, run = RUN) => {
    const glb = new ArrayBuffer(setupIdx + 1)
    vises.byKey.set(`${PART.id}/${run.jobId}/${setupIdx}`, glb)
    return glb
  }
  beforeEach(() => {
    vises.byKey.clear()
    seen.payload = {
      artifactRun: RUN,
      baseline: {
        setups: [
          { idx: 0, actions: [timed('rough'), timed('drill')] },
          { idx: 1, actions: [timed('finish')] },
        ],
      },
    }
  })

  it('draws the accepted run’s vise of the setup in view, none with nothing selected, read up front', () => {
    const first = vise(0)
    const second = vise(1)
    vise(0, { planId: 'plan', jobId: 'other' })
    renderPage()
    expect(seen.viewer?.fixtureGlb).toBeNull()
    expect(vises.prefetch).toBe(true)
    act(() => seen.select?.(new Set(['a:1'])))
    expect(seen.viewer?.fixtureGlb).toBe(first)
    act(() => seen.select?.(new Set(['a:2'])))
    expect(seen.viewer?.fixtureGlb).toBe(second)
    act(() => seen.select?.(new Set(['a:1', 'a:2'])))
    expect(seen.viewer?.fixtureGlb).toBeNull()
  })

  it('hands no vise for a setup Toolpath lists none for, which greys Vise', () => {
    vise(0)
    renderPage()
    act(() => seen.select?.(new Set(['a:2'])))
    expect(seen.viewer?.fixtureGlb).toBeNull()
  })
})
