import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Dialog, Toast } from '@toolpath/ui'
import { useEffect } from 'react'
import {
  MemoryRouter,
  Route,
  Routes,
  useLocation,
  useNavigate,
  useNavigationType,
  type NavigateFunction,
} from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PartSummary, QuoteDetail as Quote } from '../api'
import type { AssemblyContext } from '../plan/part-plan'
import { QuoteDetail } from './quote-detail'
import { UnitsProvider } from '../common/units-context'
import { HelpButton } from '../common/top-bar'
import { TourProvider } from '../common/tours'
import '../../test/helpers/ui-matchers'
import type * as ApiModule from '../api'
import type * as RevisionComboboxModule from './revision-combobox'
import type * as TimelineModule from './timeline'

/*
  The quote page around an assembly's Plan page: what it hands the page holds while the quote is
  read again with nothing changed, and moving between the assembly and a part never waits on a
  chunk with a blank page.
*/

const stub = vi.hoisted(() => ({
  quote: null as Quote | null,
  /** The quote's watcher's re-read, as the page hands it: what a part's change on the server calls. */
  reread: null as (() => void) | null,
  /** What each part's Plan page was handed, each time it was drawn. */
  planned: [] as Array<{ part: PartSummary; assembly?: AssemblyContext; active?: boolean }>,
  /** Each part's Plan page as it was mounted, by part. */
  mounted: [] as Array<string>,
  /** The assembly's Plan page's pick of a part. */
  pickPart: null as ((part: PartSummary) => void) | null,
  /** How many times the Plan page's viewer was mounted. */
  viewers: 0,
  /** Where the router is, how it got there, and a way back. */
  at: '',
  how: '',
  navigate: null as NavigateFunction | null,
  /** The real revision picker and timeline in the side panel, where a test reads them. */
  sidePanel: false,
}))

vi.mock('../api', async (original) => ({
  ...(await original<typeof ApiModule>()),
  // Read afresh each time, as from the server: the same values, new objects.
  fetchQuote: async () => structuredClone(stub.quote!),
  // The parts' plan drafts, which this is not about: never read.
  fetchPlanDraft: async () => new Promise(() => undefined),
}))
vi.mock('./use-quote-part-events', () => ({
  usePartEvents: (_revisions: unknown, _parts: unknown, refresh: () => void) => {
    stub.reread = refresh
  },
}))
// Every part's page is mounted in the shell; only the active one draws.
vi.mock('../plan/part-plan', () => ({
  PartPlan: (props: { part: PartSummary; assembly?: AssemblyContext; active?: boolean }) => {
    stub.planned.push(props)
    useEffect(() => {
      stub.mounted.push(props.part.id)
    }, [props.part.id])
    return props.active === false ? null : <p>Plan of {props.part.name}</p>
  },
}))
vi.mock('../plan/assembly-plan', () => ({
  AssemblyPlan: ({ onPickPart }: { onPickPart: (part: PartSummary) => void }) => {
    stub.pickPart = onPickPart
    return <p>Plan of the assembly</p>
  },
}))
// The side panel's and bar's own reads, which are not what this is about — but for the summary's
// tour, which points at the revision picker and the timeline's lanes as they are.
vi.mock('./revision-combobox', async (original) => {
  const actual = await original<typeof RevisionComboboxModule>()
  return {
    RevisionCombobox: (props: Parameters<typeof actual.RevisionCombobox>[0]) =>
      stub.sidePanel ? <actual.RevisionCombobox {...props} /> : null,
  }
})
vi.mock('./reference-field', () => ({ ReferenceField: () => null }))
vi.mock('./due-date-field', () => ({ DueDateField: () => null }))
vi.mock('./timeline', async (original) => {
  const actual = await original<typeof TimelineModule>()
  return {
    ...actual,
    Timeline: (props: Parameters<typeof actual.Timeline>[0]) =>
      stub.sidePanel ? <actual.Timeline {...props} /> : null,
  }
})
vi.mock('./part-bar', () => ({ PartBar: () => null }))
// The Plan page's one viewer, its mounts counted.
vi.mock('../viewer/plan-canvas', () => ({
  PlanCanvas: () => {
    useEffect(() => {
      stub.viewers += 1
    }, [])
    return null
  },
}))

const partOf = (id: string, count: number) =>
  ({
    id,
    name: id,
    assemblyId: 'a1',
    assemblyName: 'Frame',
    count,
    countOverride: null,
    shapeCount: count,
    stockBodiesTaken: 0,
    directionsVersion: 0,
    stage: 'setup',
    state: { kind: 'priced', review: 'new', edited: false },
    plan: 'available',
    estimate: 'available',
  }) as unknown as PartSummary

const QUOTE = {
  id: 'q1',
  reference: null,
  customer: { id: 'c1', name: 'Acme', contact: null, email: null, phone: null },
  createdAt: '2026-01-01T00:00:00Z',
  dueAt: null,
  revision: { id: 'r1', number: 1, locked: false, createdAt: '2026-01-01T00:00:00Z' },
  revisions: [],
  payment: null,
  purchaseOrder: null,
  estimateProfile: null,
  customerNote: null,
  tags: [],
  parts: [partOf('bracket', 2), partOf('bolt', 4)],
} as unknown as Quote

/** Where the router is and how it got there, with a way to go back. */
const Probe = () => {
  const location = useLocation()
  stub.at = `${location.pathname}${location.search}`
  stub.how = useNavigationType()
  stub.navigate = useNavigate()
  return null
}

const open = (at: string) =>
  render(
    <Toast.Provider>
      <Dialog.Provider>
        <UnitsProvider>
          <MemoryRouter initialEntries={[at]}>
            <Routes>
              <Route
                path="/quotes/:id/assemblies/:assemblyId/:tab?"
                element={
                  <>
                    <QuoteDetail />
                    <Probe />
                  </>
                }
              />
            </Routes>
          </MemoryRouter>
        </UnitsProvider>
      </Dialog.Provider>
    </Toast.Provider>,
  )

beforeEach(() => {
  stub.quote = QUOTE
  stub.reread = null
  stub.planned = []
  stub.mounted = []
  stub.pickPart = null
  stub.viewers = 0
  stub.sidePanel = false
})

// First in the file: the pages' chunks are the module's, fetched once, so a test after one that
// showed the part's page would find it fetched already.
describe('moving from an assembly’s Plan page to a part’s', () => {
  it('shows the part’s page with no blank wait for its chunk', async () => {
    open('/quotes/q1/assemblies/a1/plan')
    await screen.findByText('Plan of the assembly')
    // Synchronously: the page is there in the same commit, not after a Suspense fallback.
    act(() => stub.pickPart!(QUOTE.parts[1]!))
    expect(screen.queryByText('Plan of bolt')).not.toBeNull()
  })
})

describe('an assembly’s part on its Plan page', () => {
  it('is handed the same assembly when the quote is read again with nothing changed', async () => {
    open('/quotes/q1/assemblies/a1/plan?part=bracket')
    await screen.findByText('Plan of bracket')
    const bracket = () => stub.planned.filter((props) => props.part.id === 'bracket').at(-1)!
    const first = bracket()
    expect(first.assembly!.parts.map((part) => part.id)).toEqual(['bracket', 'bolt'])
    const drawn = stub.planned.length
    await act(async () => stub.reread!())
    await waitFor(() => expect(stub.planned.length).toBeGreaterThan(drawn))
    // Drawn again, its part and assembly as they were: the viewer and tree they feed keep still.
    const again = bracket()
    expect(again).not.toBe(first)
    expect(again.part).toBe(first.part)
    expect(again.assembly).toBe(first.assembly)
  })

  it('is handed a new assembly when one of its parts changes', async () => {
    open('/quotes/q1/assemblies/a1/plan?part=bracket')
    await screen.findByText('Plan of bracket')
    const first = stub.planned.at(-1)!
    stub.quote = { ...QUOTE, parts: [partOf('bracket', 2), partOf('bolt', 5)] }
    await act(async () => stub.reread!())
    await waitFor(() => expect(stub.planned.at(-1)!.assembly).not.toBe(first.assembly))
    expect(stub.planned.at(-1)!.assembly!.parts.map((part) => part.count)).toEqual([2, 5])
  })
})

describe('the assembly’s Plan page across its modes and parts', () => {
  it('mounts every part’s page once, in both modes, the one active drawn', async () => {
    open('/quotes/q1/assemblies/a1/plan')
    await screen.findByText('Plan of the assembly')
    const last = (id: string) => stub.planned.filter((props) => props.part.id === id).at(-1)!
    expect(last('bracket').active).toBe(false)
    expect(last('bolt').active).toBe(false)
    act(() => stub.pickPart!(QUOTE.parts[0]!))
    expect(screen.getByText('Plan of bracket')).toBeInTheDocument()
    expect(screen.queryByText('Plan of bolt')).toBeNull()
    act(() => last('bracket').assembly!.onOpenPart(QUOTE.parts[1]!))
    expect(screen.getByText('Plan of bolt')).toBeInTheDocument()
    expect(screen.queryByText('Plan of bracket')).toBeNull()
    expect(stub.mounted.sort()).toEqual(['bolt', 'bracket'])
  })

  it('keeps its one viewer, a part switch taking the place in history and a mode switch adding one', async () => {
    open('/quotes/q1/assemblies/a1/plan')
    await screen.findByText('Plan of the assembly')
    // Assembly mode to a part: a page of its own, Back returning.
    act(() => stub.pickPart!(QUOTE.parts[0]!))
    expect(screen.getByText('Plan of bracket')).toBeInTheDocument()
    expect(stub.how).toBe('PUSH')
    // One part to another, from the tree: the same page, its place taken.
    act(() => stub.planned.at(-1)!.assembly!.onOpenPart(QUOTE.parts[1]!))
    expect(screen.getByText('Plan of bolt')).toBeInTheDocument()
    expect(stub.how).toBe('REPLACE')
    expect(stub.at).toBe('/quotes/q1/assemblies/a1/plan?part=bolt')
    // Back to the assembly, by its address on its way to its plan.
    act(() => stub.planned.at(-1)!.assembly!.onOpenAssembly())
    await waitFor(() => expect(stub.at).toBe('/quotes/q1/assemblies/a1/plan'))
    expect(screen.getByText('Plan of the assembly')).toBeInTheDocument()
    await waitFor(() => expect(stub.viewers).toBe(1))
    // Back goes to the part last open, and then to where the assembly first was: the bracket's
    // place was taken by the bolt.
    act(() => void stub.navigate!(-1))
    await waitFor(() => expect(stub.at).toBe('/quotes/q1/assemblies/a1/plan?part=bolt'))
    act(() => void stub.navigate!(-1))
    await waitFor(() => expect(stub.at).toBe('/quotes/q1/assemblies/a1/plan'))
    expect(screen.getByText('Plan of the assembly')).toBeInTheDocument()
    expect(stub.viewers).toBe(1)
  })
})

describe('the side panel’s empty contact', () => {
  it('offers Add contact on an open revision, in place of a sentence', async () => {
    open('/quotes/q1/assemblies/a1/plan?part=bracket')
    expect(await screen.findByRole('button', { name: 'Add contact' })).toBeInTheDocument()
    expect(screen.queryByText('No contact')).toBeNull()
    // The pencil is for a contact already there.
    expect(screen.queryByRole('button', { name: 'Edit Contact' })).toBeNull()
  })

  it('offers Add contact on a locked revision too: the customer is the shop’s, not the revision’s', async () => {
    stub.quote = { ...QUOTE, revision: { ...QUOTE.revision, locked: true } }
    open('/quotes/q1/assemblies/a1/plan?part=bracket')
    expect(await screen.findByRole('button', { name: 'Add contact' })).toBeInTheDocument()
  })
})

describe('the quote summary’s tour, from Help', () => {
  /** A part alone ×1 at a stage, as the lanes' own tests make one. */
  const single = (id: string, name: string, stage: string, state: object) =>
    ({
      ...partOf(id, 1),
      assemblyId: `assembly-${id}`,
      assemblyName: name,
      assemblyQuantity: 1,
      name,
      stage,
      state,
      noQuote: false,
      flagged: false,
      dfm: null,
    }) as unknown as PartSummary
  const SUMMARY = {
    ...QUOTE,
    status: 'new',
    partsOnOtherProfile: 0,
    parts: [
      single('a', 'Bracket', 'setup', { kind: 'planning' }),
      single('b', 'Housing', 'estimate', { kind: 'priced', review: 'confirmed', edited: false }),
    ],
  } as unknown as Quote

  beforeEach(() => {
    stub.quote = SUMMARY
    stub.sidePanel = true
    // jsdom lays nothing out: every element is given a box, as in a browser.
    vi.spyOn(Element.prototype, 'getClientRects').mockImplementation(
      () => [new DOMRect(0, 0, 10, 10)] as unknown as DOMRectList,
    )
    Element.prototype.scrollIntoView = vi.fn()
  })
  afterEach(() => {
    vi.restoreAllMocks()
  })

  const openSummary = () =>
    render(
      <Toast.Provider>
        <Dialog.Provider>
          <UnitsProvider>
            <MemoryRouter initialEntries={['/quotes/q1']}>
              <TourProvider enabled>
                <HelpButton />
                <Routes>
                  <Route path="/quotes/:id" element={<QuoteDetail />} />
                </Routes>
              </TourProvider>
            </MemoryRouter>
          </UnitsProvider>
        </Dialog.Provider>
      </Toast.Provider>,
    )
  const anchor = (name: string) => document.querySelector<HTMLElement>(`[data-tour="${name}"]`)

  it('walks the side panel, then the summary’s action and first row, ending on Done', async () => {
    openSummary()
    await screen.findByRole('heading', { name: 'Quote Summary' })
    expect(anchor('revisions')).toHaveTextContent('Revision 1')
    expect(anchor('stages')).toHaveTextContent('Plan Part')
    expect(anchor('lane-card')).toHaveTextContent('Bracket')
    expect(anchor('accept-all')).toBe(screen.getByRole('button', { name: 'Accept all' }))
    expect(anchor('quote-actions')).toHaveTextContent('Generate Quote')
    expect(anchor('quote-actions')).toHaveTextContent('Upload Part')
    expect(anchor('part-row')).toHaveTextContent('Bracket')
    /*
      From the keyboard: the page's resizable panels take a pointer press at jsdom's 0,0 for their
      separator, as the Estimate page's tour test finds.
    */
    screen.getByRole('button', { name: 'Help' }).focus()
    await userEvent.keyboard('{Enter}')
    ;(await screen.findByRole('menuitem', { name: 'Tour this page' })).focus()
    await userEvent.keyboard('{Enter}')
    const titles = [
      'Revisions',
      'Plan Part',
      'Move a part',
      'Accept all',
      'Generate Quote',
      'Status',
    ]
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
  })
})
