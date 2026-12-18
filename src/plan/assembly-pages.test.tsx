import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { Dialog } from '@toolpath/ui'
import { useEffect, useMemo, useState, type FC } from 'react'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { tagsOf, type DraftSetup, type EnginePlan, type PlanDirection } from '@toolpath/plan'
import { defaultStock } from '@toolpath/quoting/inputs'
import type { PartPick } from '@toolpath/viewer'
import {
  ApiError,
  fetchAssemblyBodies,
  fetchEnginePlan,
  fetchFeatureSheets,
  fetchPartEstimate,
  fetchPartReport,
  fetchPlanDraft,
  markAllShapes,
  moveAssemblyStage,
  markShape,
  applyAssemblyPlans,
  unmarkShape,
  type AssemblyBody,
  type PartSummary,
} from '../api'
import { UnitsProvider } from '../common/units-context'
import { forgetPartReports } from '../estimate/part-reports'
import { AssemblyPanel } from './assembly-panel'
import { AssemblyPlan } from './assembly-plan'
import { EDITS_HELD } from './assembly-tree'
import { DraftStoreProvider, createDraftStore, useDraftStore, type DraftStore } from './part-drafts'
import { PartPlan, type AssemblyContext } from './part-plan'
import { PlanPageBridge, usePlanPage, type PlanPageHandle } from './plan-page-bridge'
import type { PlanDraft } from './plan-draft'
import { PlanShell } from './plan-shell'
import { dragTo, layOutRows, waitOutClickBlock } from './drag-test-support'
import { OTHER_PART } from './tree-slots'
import { assemblySplit } from '../quotes/assembly-rows'
import { moveAssembly } from '../quotes/quote-status'
import { NO_PART_MARKED } from '../quotes/part-state-view'
import '../../test/helpers/ui-matchers'
import type * as ApiModule from '../api'
import type * as PartViewerModule from '../estimate/part-viewer'
import type * as ReactModule from 'react'
import type * as UseFeatureDataModule from './use-feature-data'
import type * as ViewerSlotModule from '../viewer/viewer-slot'

/*
  A split assembly's Plan page with every part's page mounted in its shell: one tree holding each
  part's subtree, one page active at a time — the one published to the viewer, taking the keys and
  lending its handle — and a press in another part's subtree making that part active at once, with
  no page mounted afresh. The real pages, drafts and reads; the server's answers, the viewer and its
  canvas stand-ins.
*/

const stub = vi.hoisted(() => ({
  /** How many times each part's page was mounted. */
  mounts: new Map<string, number>(),
  /** The part of each viewer drawn, in order. */
  viewers: [] as Array<string>,
  /** How many times each part's page was drawn. */
  renders: new Map<string, number>(),
  /** The entry in the store as each part's page was last drawn. */
  drawn: new Map<string, unknown>(),
  /** What each part's viewer is told of the pointer over the part. */
  hover: new Map<string, ((pick: PartPick | null) => void) | undefined>(),
  /** The unsend question, answered yes. */
  askUnsend: vi.fn(async () => true),
  /** A body picked on the canvas, by its shape. */
  pickBody: undefined as ((shapeIndex: number) => void) | undefined,
  /** Whether the canvas was last drawn as an assembly's, the other parts round the part planned. */
  assembly: undefined as boolean | undefined,
}))

// The canvas: what a body picked on it does, taken from its props.
vi.mock('../viewer/plan-canvas', () => ({
  PlanCanvas: ({
    onPickBody,
    assembly,
  }: {
    onPickBody?: (shapeIndex: number) => void
    assembly: boolean
  }) => {
    stub.pickBody = onPickBody
    stub.assembly = assembly
    return null
  },
}))
// The part's viewer: which part it is drawn for.
// It publishes what a hover changes, as the real one does, to the shell's viewer.
vi.mock('../estimate/part-viewer', async (original) => {
  const slots = await vi.importActual<typeof ViewerSlotModule>('../viewer/viewer-slot')
  return {
    ...(await original<typeof PartViewerModule>()),
    PartViewer: ({
      partId,
      onHoverFeature,
      hoveredFeatures,
    }: {
      partId: string
      onHoverFeature?: (pick: PartPick | null) => void
      hoveredFeatures?: ReadonlyArray<string>
    }) => {
      stub.viewers.push(partId)
      stub.hover.set(partId, onHoverFeature)
      slots.usePublishPart(slots.useViewerSlot(), {
        partId,
        stockPartId: null,
        scene: { hoveredFeatures } as never,
      })
      return null
    },
  }
})
// The page's datasheet hook, which only a part's page calls: its mounts and draws counted, by
// part, and the store's entry for it as it was drawn.
vi.mock('./use-feature-data', async (original) => {
  const actual = await original<typeof UseFeatureDataModule>()
  const { useEffect } = await vi.importActual<typeof ReactModule>('react')
  return {
    ...actual,
    useFeatureDatasheet: (partId: string, tag: string | null) => {
      stub.renders.set(partId, (stub.renders.get(partId) ?? 0) + 1)
      stub.drawn.set(partId, drafts?.entryOf(partId))
      useEffect(() => {
        stub.mounts.set(partId, (stub.mounts.get(partId) ?? 0) + 1)
      }, [partId])
      return actual.useFeatureDatasheet(partId, tag)
    },
  }
})
// The report is the model as read, as the package's reading of one like it would be.
vi.mock('@toolpath/viewer/engine', () => ({
  normalizePartReport: (report: ReturnType<typeof reportOf>) => report,
}))
vi.mock('../viewer/use-stock-artifacts', () => {
  const artifacts = { glb: null, key: null, scope: null, onDecodeError: () => undefined }
  return { useStockArtifacts: () => ({ ...artifacts, status: null }) }
})
vi.mock('./update-plan', () => ({
  useAskUnsend: () => stub.askUnsend,
  useStageOptions: () => () => ({ planPage: null, askUnsend: async () => true }),
}))
vi.mock('../api', async (original) => {
  const api = await original<typeof ApiModule>()
  return {
    ...api,
    fetchPlanDraft: vi.fn(),
    fetchPartReport: vi.fn(),
    fetchFeatureSheets: vi.fn(),
    fetchEnginePlan: vi.fn(),
    fetchPartEstimate: vi.fn(),
    fetchFeatureDatasheet: async () => ({ datasheet: null }),
    fetchAssemblyBodies: vi.fn(),
    applyAssemblyPlans: vi.fn(),
    moveAssemblyStage: vi.fn(),
    markShape: vi.fn(),
    unmarkShape: vi.fn(),
    markAllShapes: vi.fn(),
    stockProfileApi: {
      ...api.stockProfileApi,
      list: async () => [
        {
          id: 'flat',
          name: 'Flat Bar',
          units: 'in',
          settings: (await import('@toolpath/quoting/inputs')).defaultStock(),
        },
      ],
    },
    materialApi: { ...api.materialApi, list: async () => [] },
    // One machine, running 3 axis alone: a setup's card offers it, and a setup 3+2 refuses it.
    machineProfileApi: {
      ...api.machineProfileApi,
      list: async () => [
        { id: 'dmu', name: 'DMU 50', maxRpm: 12000, toolChangeSeconds: 5, processes: ['3axis'] },
      ],
    },
    implicitToolLibraryApi: { ...api.implicitToolLibraryApi, list: async () => [] },
    dfmRuleSetApi: { ...api.dfmRuleSetApi, list: async () => [] },
  }
})

const UP: PlanDirection = { x: 0, y: 0, z: 1 }
const SIDE: PlanDirection = { x: 1, y: 0, z: 0 }

/** A part's report as the server serves it: drawable, with one pocket. */
const reportOf = (partId: string) => ({
  partId,
  regions: [
    { idx: 1, area: 100, shapeKind: 'Plane', triangleEnd: 4 },
    { idx: 2, area: 30, shapeKind: 'Plane', triangleEnd: 4 },
    { idx: 3, area: 20, shapeKind: 'Cylinder', triangleEnd: 4 },
    { idx: 5, area: 40, shapeKind: 'Plane', triangleEnd: 4 },
  ],
  meshTriangleCount: 4,
  kernelVersion: 'k1',
  candidateDirections: [UP, SIDE],
  features: [{ tag: 'pocket', featureType: 'pocket', regionIdxs: [2, 3], machiningDirection: UP }],
})

/** A 3 axis setup facing `direction`, its one frame `<id>-z` assigning `features`. */
const setupOf = (
  id: string,
  name: string,
  features: Array<string> = [],
  more: Partial<DraftSetup> = {},
): DraftSetup => ({
  id,
  name,
  machineProfileId: '',
  toolCrib: [],
  workholding: 'syntheticVise',
  process: '3axis',
  direction: UP,
  features: features.map((tag) => ({ tag })),
  ...more,
})

/** A plan of `setups`, Toolpath adding none. */
const planOf = (setups: Array<DraftSetup>): Pick<PlanDraft, 'setups' | 'mayAddSetups'> => ({
  setups,
  mayAddSetups: false,
})

/** A setup's features, by tag. */
const featuresIn = (setup: DraftSetup | undefined) => (setup ? tagsOf(setup) : undefined)

/** Each part's plan as saved: one setup facing up. */
const DRAFT: PlanDraft = {
  ...planOf([setupOf('f1', 'Folder 1')]),
  done: [],
  doneKernel: null,
  holeSplits: [],
  kernelVersion: 'k1',
  editedAt: null,
  version: 1,
  changed: false,
  inputs: {
    materialId: null,
    machineProfileId: null,
    toolCrib: [],
    stock: { policy: null, profileId: null },
    dfmRuleSetIds: [],
    processId: null,
  },
}

const member = (id: string) =>
  ({
    id,
    name: id,
    assemblyId: 'frame',
    assemblyName: 'Frame',
    count: 1,
    shapeCount: 1,
    stockBodiesTaken: 0,
    countOverride: null,
    directionsVersion: 0,
    stage: 'setup',
    planned: true,
    plan: 'available',
    size: null,
    state: { kind: 'priced', review: 'new', edited: false },
    assemblyDefaults: { machineProfileId: null, toolCrib: [], workholding: null },
  }) as unknown as PartSummary
const BRACKET = member('bracket')
const BOLT = member('bolt')
const PARTS = [BRACKET, BOLT]

/** Each part's plan as saved, where a test gives it one of its own; else `DRAFT`. */
let saved = new Map<string, PlanDraft>()
/** Where the page went: a place in history added (`push`) or taken (`replace`). */
let went: Array<string> = []
let drafts: DraftStore | null = null
let handleOf: ((partId: string) => PlanPageHandle | null) | null = null
/** Make a part active, or none, as the address changing would. */
let goTo: (partId: string | null) => void = () => undefined
/** The quote read again, its parts as given: the page beneath the providers drawn again alone. */
let readAgain: (parts: ReadonlyArray<PartSummary>) => void = () => undefined

const Reader: FC = () => {
  const store = useDraftStore()
  const handle = usePlanPage()
  useEffect(() => {
    drafts = store
    handleOf = handle
  })
  return null
}

const ASSEMBLY: AssemblyContext = {
  parts: PARTS,
  onOpenAssembly: () => undefined,
  onOpenPart: () => undefined,
}

/** The quote read again: one function, as the quote page's is. */
const UNCHANGED = () => undefined
/** The quote read again from the shell's tree: a stock body dragged there. */
const shellChanged = vi.fn()

/** The assembly's Plan page, its active part the address's, as the quote page keeps it. */
const Page: FC<{
  initial: string | null
  parts: ReadonlyArray<PartSummary>
  pages: boolean
  /** The assembly's own page in assembly mode, its panel's Apply among it. */
  panel: boolean
}> = ({ initial, parts: first, pages, panel }) => {
  const [activeId, setActiveId] = useState(initial)
  const [parts, setParts] = useState(first)
  useEffect(() => {
    goTo = setActiveId
    readAgain = setParts
  }, [])
  // The assembly's parts as the page first had them: a read again draws the pages again alone.
  const assembly = useMemo(() => ({ ...ASSEMBLY, parts: first }), [first])
  // Split as the quote page reads it: more than one part ×1, or bodies not quoted.
  const split = assemblySplit(parts)
  return (
    <PlanShell
      parts={parts}
      assembly={split}
      activeId={activeId}
      onPickPart={(part) => {
        went.push(`push:${part.id}`)
        setActiveId(part.id)
      }}
      onSwitchPart={(part) => {
        went.push(`replace:${part.id}`)
        setActiveId(part.id)
      }}
      onOpenAssembly={() => {
        went.push('push:assembly')
        setActiveId(null)
      }}
      locked={false}
      onChanged={shellChanged}
      page={
        pages
          ? (part, active) => (
              <PartPlan
                part={part}
                active={active}
                locked={false}
                onChanged={UNCHANGED}
                assembly={split ? assembly : undefined}
              />
            )
          : undefined
      }
    >
      <Reader />
      {panel && activeId === null ? (
        <AssemblyPlan
          parts={parts}
          onPickPart={(part) => setActiveId(part.id)}
          locked={false}
          onChanged={UNCHANGED}
        />
      ) : null}
    </PlanShell>
  )
}

const show = (
  initial: string | null,
  {
    parts = PARTS,
    pages = true,
    panel = false,
  }: { parts?: ReadonlyArray<PartSummary>; pages?: boolean; panel?: boolean } = {},
) =>
  render(
    <MemoryRouter>
      <Dialog.Provider>
        <UnitsProvider>
          <PlanPageBridge>
            <Page initial={initial} parts={parts} pages={pages} panel={panel} />
          </PlanPageBridge>
        </UnitsProvider>
      </Dialog.Provider>
    </MemoryRouter>,
  )

/** The Plan page's messages, at the head of the tree, while a part's page or assembly mode is up. */
const messagesSlot = () =>
  document.getElementById('plan-messages') ?? document.getElementById('assembly-messages')
/** What they say: '' while they say nothing. */
const messages = () => messagesSlot()?.textContent ?? ''
const subtree = (partId: string) =>
  document.querySelector<HTMLElement>(`[data-part-subtree="${partId}"]`)
const inPart = (partId: string) => within(subtree(partId)!)
/** The part's folder's actions, enabled once its model is in. */
const folderActions = (partId: string) =>
  inPart(partId).getByRole('button', { name: 'Actions for Folder 1' })
/** Every part's subtree drawn, editable: drafts read and models in. */
const editable = () =>
  waitFor(() => {
    for (const part of PARTS) {
      expect(subtree(part.id)?.querySelector('[data-plan-tree]')).not.toBeNull()
      expect(folderActions(part.id)).not.toBeDisabled()
    }
  })
/**
 * Every part's reads in and drawn: editable, its feature sheets and Toolpath's plan answered, and
 * its page drawn from that entry. A read landing later draws its page again, as it should, so a
 * count of draws starts from here.
 */
const settled = async () => {
  await editable()
  await waitFor(() => {
    for (const part of PARTS) {
      const entry = drafts!.entryOf(part.id)!
      expect(entry.inputs.sheets.status).toBe('ready')
      expect(entry.inputs.planSettled).toBe(true)
      expect(stub.drawn.get(part.id)).toBe(entry)
    }
  })
}
const folderNames = (partId: string) => {
  const state = drafts?.draftOf(partId)?.state
  return state?.state === 'ready' ? state.draft.setups.map((setup) => setup.name) : null
}
/** Press `element` as a pointer does: down, then the click. */
const press = (element: HTMLElement) => {
  fireEvent.pointerDown(element)
  fireEvent.click(element)
}

beforeEach(() => {
  localStorage.clear()
  forgetPartReports()
  went = []
  shellChanged.mockClear()
  drafts = null
  handleOf = null
  stub.mounts = new Map()
  stub.viewers = []
  stub.renders = new Map()
  stub.drawn = new Map()
  stub.hover = new Map()
  vi.mocked(fetchPlanDraft).mockReset()
  saved = new Map()
  vi.mocked(fetchPlanDraft).mockImplementation(async (partId) =>
    structuredClone(saved.get(partId) ?? DRAFT),
  )
  vi.mocked(fetchPartReport).mockReset()
  vi.mocked(fetchPartReport).mockImplementation(async (partId) => reportOf(partId))
  vi.mocked(fetchFeatureSheets).mockReset()
  vi.mocked(fetchFeatureSheets).mockResolvedValue({ sheets: {} })
  vi.mocked(fetchEnginePlan).mockReset()
  vi.mocked(fetchEnginePlan).mockRejectedValue(
    new ApiError('Not planned yet.', 404, { error: 'not_planned' }),
  )
  vi.mocked(fetchPartEstimate).mockReset()
  // The estimate, which this is not about: never answered.
  vi.mocked(fetchPartEstimate).mockImplementation(() => new Promise(() => undefined))
  // The file's bodies, which most of this is not about: none, so no part's body is carried.
  vi.mocked(fetchAssemblyBodies).mockReset()
  vi.mocked(fetchAssemblyBodies).mockResolvedValue([])
  stub.askUnsend.mockClear()
  stub.pickBody = undefined
  stub.assembly = undefined
  for (const write of [markShape, unmarkShape, markAllShapes]) {
    vi.mocked(write).mockReset()
    vi.mocked(write).mockResolvedValue(null)
  }
  vi.mocked(applyAssemblyPlans).mockReset()
  vi.mocked(moveAssemblyStage).mockReset()
  vi.mocked(moveAssemblyStage).mockResolvedValue(null)
})

describe('the assembly’s tree with every part’s page', () => {
  it('shows every part’s subtree in one tree, the same elements across part switches', async () => {
    show('bracket')
    await editable()
    const tree = document.querySelector('[data-assembly-tree]')
    const bracket = subtree('bracket')!.querySelector('[data-plan-tree]')
    const bolt = subtree('bolt')!.querySelector('[data-plan-tree]')
    act(() => goTo('bolt'))
    act(() => goTo(null))
    act(() => goTo('bracket'))
    expect(document.querySelector('[data-assembly-tree]')).toBe(tree)
    expect(subtree('bracket')!.querySelector('[data-plan-tree]')).toBe(bracket)
    expect(subtree('bolt')!.querySelector('[data-plan-tree]')).toBe(bolt)
    expect(Object.fromEntries(stub.mounts)).toEqual({ bracket: 1, bolt: 1 })
    expect(fetchPlanDraft).toHaveBeenCalledTimes(2)
  })

  it('shows every part’s subtree in assembly mode, none of them active', async () => {
    show(null)
    await editable()
    const tree = within(document.querySelector<HTMLElement>('[data-assembly-tree]')!)
    expect(tree.getByRole('button', { name: 'Frame' })).toHaveAttribute('aria-pressed', 'true')
    for (const part of PARTS) {
      expect(inPart(part.id).getByRole('button', { name: part.id })).toHaveAttribute(
        'aria-pressed',
        'false',
      )
    }
    // No part's page is drawn or published.
    expect(stub.viewers).toEqual([])
    expect(screen.queryByRole('heading', { level: 1 })).toBeNull()
  })

  it('keeps a part’s subtree folded by hand across part switches', async () => {
    show('bracket')
    await editable()
    fireEvent.click(inPart('bolt').getByRole('button', { name: 'Collapse bolt' }))
    expect(inPart('bolt').queryByRole('button', { name: 'Folder 1' })).toBeNull()
    act(() => goTo('bolt'))
    act(() => goTo('bracket'))
    expect(inPart('bolt').queryByRole('button', { name: 'Folder 1' })).toBeNull()
  })

  it('keeps each part’s own view of its part across part switches (D-77)', async () => {
    show('bracket')
    await editable()
    const view = (label: string) =>
      within(screen.getByLabelText('Part view')).getByRole('button', { name: label })
    fireEvent.click(view('Directions'))
    expect(view('Directions')).toHaveAttribute('aria-pressed', 'true')
    act(() => goTo('bolt'))
    expect(view('Selected')).toHaveAttribute('aria-pressed', 'true')
    act(() => goTo('bracket'))
    expect(view('Directions')).toHaveAttribute('aria-pressed', 'true')
  })

  it('folds a part’s Ignore tray with its folders, and only that part’s', async () => {
    show('bracket')
    await editable()
    const ignore = (partId: string) => inPart(partId).queryByRole('button', { name: /^Ignore, / })
    fireEvent.click(inPart('bolt').getByRole('button', { name: 'Collapse bolt' }))
    expect(ignore('bolt')).toBeNull()
    expect(subtree('bolt')!.querySelector('[data-part-group]')).toBeNull()
    expect(ignore('bracket')).not.toBeNull()
    expect(inPart('bracket').getByRole('button', { name: 'Folder 1' })).toBeInTheDocument()
    fireEvent.click(inPart('bolt').getByRole('button', { name: 'Expand bolt' }))
    expect(ignore('bolt')).not.toBeNull()
    expect(inPart('bolt').getByRole('button', { name: 'Folder 1' })).toBeInTheDocument()
  })
})

describe('a press in another part’s subtree', () => {
  it('makes that part active in place of the last, then acts on its own draft', async () => {
    show('bracket')
    await editable()
    press(folderActions('bolt'))
    expect(went).toEqual(['replace:bolt'])
    expect(drafts!.activeId()).toBe('bolt')
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Delete setup' }))
    await waitFor(() => expect(drafts!.draftOf('bolt')?.unsaved).toBe(true))
    expect(drafts!.draftOf('bracket')?.unsaved).toBe(false)
    // The same pages, the one active now drawn and published.
    expect(Object.fromEntries(stub.mounts)).toEqual({ bracket: 1, bolt: 1 })
    expect(stub.viewers.at(-1)).toBe('bolt')
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('bolt')
  })

  it('opens the part from assembly mode, as a place of its own in history', async () => {
    show(null)
    await editable()
    press(inPart('bolt').getByRole('button', { name: 'Folder 1' }))
    expect(went).toEqual(['push:bolt'])
    expect(inPart('bolt').getByRole('button', { name: 'Folder 1' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    expect(Object.fromEntries(stub.mounts)).toEqual({ bracket: 1, bolt: 1 })
  })

  it('makes the part active as focus moves into its subtree', async () => {
    show('bracket')
    await editable()
    // Moved on from the part open's own rows, as a key moves it.
    act(() => inPart('bracket').getByRole('button', { name: 'Folder 1' }).focus())
    act(() => inPart('bolt').getByRole('button', { name: 'Folder 1' }).focus())
    expect(went).toEqual(['replace:bolt'])
  })

  it('does nothing more in the part already active', async () => {
    show('bracket')
    await editable()
    press(inPart('bracket').getByRole('button', { name: 'Folder 1' }))
    expect(went).toEqual([])
  })

  it('opens the part by its own row on its details, as Plan Part opens; pressed again, Inspect (D-28)', async () => {
    show('bracket')
    await editable()
    const details = (name: string) =>
      screen.queryByRole('complementary', { name: `${name} details` })
    const row = (partId: string) => inPart(partId).getByRole('button', { name: partId })
    expect(details('bracket')).not.toBeNull()
    press(row('bolt'))
    expect(went).toEqual(['replace:bolt'])
    expect(details('bolt')).not.toBeNull()
    expect(row('bolt')).toHaveAttribute('aria-pressed', 'true')
    press(row('bolt'))
    expect(details('bolt')).toBeNull()
    // From the keyboard: focus moved onto the row makes the part active, and its press opens it.
    act(() => row('bolt').focus())
    act(() => row('bracket').focus())
    fireEvent.click(row('bracket'))
    expect(went).toEqual(['replace:bolt', 'replace:bracket'])
    expect(details('bracket')).not.toBeNull()
    fireEvent.click(row('bracket'))
    expect(details('bracket')).toBeNull()
  })
})

describe('each part’s page kept while another is active', () => {
  it('has what it had open again when it is active again', async () => {
    show('bracket')
    await editable()
    const folder = () => inPart('bracket').getByRole('button', { name: 'Folder 1' })
    fireEvent.click(folder())
    expect(folder()).toHaveAttribute('aria-pressed', 'true')
    act(() => goTo('bolt'))
    // Kept, shown plain while another part is planned.
    expect(folder()).toHaveAttribute('aria-pressed', 'false')
    act(() => goTo('bracket'))
    expect(folder()).toHaveAttribute('aria-pressed', 'true')
  })

  it('says in its messages that the assembly stays in Plan Part, naming the part, until an edit', async () => {
    // An Apply another part kept in Plan Part: nothing over the part (D-45), said at the tree's head.
    vi.mocked(applyAssemblyPlans).mockResolvedValue({
      stage: 'setup',
      parts: [],
      blocked: { partId: 'bolt', message: 'bolt: Toolpath let this part go.' },
    })
    show('bracket')
    await editable()
    act(() => {
      drafts!.draftOf('bracket')!.editPlan({ kind: 'rename', id: 'f1', name: 'Renamed' })
    })
    fireEvent.click(
      within(screen.getByRole('toolbar', { name: 'Actions' })).getByRole('button', {
        name: /^Apply/,
      }),
    )
    await waitFor(() =>
      expect(messages()).toBe('The assembly stays in Plan Part: bolt: Toolpath let this part go.'),
    )
    expect(within(messagesSlot()!).getByRole('alert')).toBeTruthy()
    expect(screen.queryByText(/Changes applied/)).toBeNull()
    // Another part's page says nothing of it; back on this part, it is still so.
    act(() => goTo('bolt'))
    expect(messages()).toBe('')
    act(() => goTo('bracket'))
    expect(messages()).toBe('The assembly stays in Plan Part: bolt: Toolpath let this part go.')
    // The next edit puts it behind: Undo, here.
    fireEvent.click(
      within(screen.getByRole('toolbar', { name: 'Actions' })).getByRole('button', {
        name: 'Undo',
      }),
    )
    expect(messages()).toBe('')
  })

  it('takes ⌘Z for the part active only', async () => {
    show('bolt')
    await editable()
    act(() => {
      for (const part of PARTS) {
        drafts!.draftOf(part.id)!.editPlan({ kind: 'rename', id: 'f1', name: 'Renamed' })
      }
    })
    fireEvent.keyDown(window, { code: 'KeyZ', metaKey: true })
    expect(folderNames('bolt')).toEqual(['Folder 1'])
    expect(folderNames('bracket')).toEqual(['Renamed'])
  })

  it('publishes nothing, lends no handle and listens to nothing global', async () => {
    const add = window.addEventListener.bind(window)
    const remove = window.removeEventListener.bind(window)
    const counted = (type: string) => type === 'keydown' || type === 'pointerdown'
    /** The window's keydown and pointerdown listeners in place now, by type. */
    const listeners = new Map<string, number>()
    const adding = vi
      .spyOn(window, 'addEventListener')
      .mockImplementation((type: string, listener, options) => {
        if (counted(type)) {
          listeners.set(type, (listeners.get(type) ?? 0) + 1)
        }
        add(type, listener, options)
      })
    const removing = vi
      .spyOn(window, 'removeEventListener')
      .mockImplementation((type: string, listener, options) => {
        if (counted(type)) {
          listeners.set(type, (listeners.get(type) ?? 0) - 1)
        }
        remove(type, listener, options)
      })
    try {
      // The shell in assembly mode without the parts' pages, then with them: none of them adds any.
      const bare = show(null, { pages: false })
      await screen.findByRole('button', { name: 'Frame' })
      const without = Object.fromEntries(listeners)
      bare.unmount()
      listeners.clear()
      show(null)
      await editable()
      expect(Object.fromEntries(listeners)).toEqual(without)
      expect(stub.viewers).toEqual([])
      expect(handleOf!('bracket')).toBeNull()
      expect(handleOf!('bolt')).toBeNull()
      // A part active: its page alone draws the viewer and lends its handle.
      act(() => goTo('bolt'))
      stub.viewers = []
      act(() => goTo('bracket'))
      expect(new Set(stub.viewers)).toEqual(new Set(['bracket']))
      expect(handleOf!('bracket')).not.toBeNull()
      expect(handleOf!('bolt')).toBeNull()
    } finally {
      adding.mockRestore()
      removing.mockRestore()
    }
  })
})

describe('a part still being read', () => {
  it('shows its row and its wait in its place while its draft is read', async () => {
    vi.mocked(fetchPlanDraft).mockImplementation(async (partId) =>
      partId === 'bolt' ? new Promise(() => undefined) : structuredClone(DRAFT),
    )
    show('bracket')
    await waitFor(() =>
      expect(inPart('bolt').getByRole('status', { name: 'Loading' })).toBeInTheDocument(),
    )
    expect(inPart('bolt').getByRole('button', { name: 'bolt' })).toBeInTheDocument()
    expect(subtree('bolt')!.querySelector('[data-plan-tree]')).toBeNull()
  })

  it('shows its subtree read-only until its model is in', async () => {
    vi.mocked(fetchPartReport).mockImplementation(async (partId) =>
      partId === 'bolt' ? new Promise(() => undefined) : reportOf(partId),
    )
    show('bracket')
    await waitFor(() => expect(folderActions('bracket')).not.toBeDisabled())
    await waitFor(() => expect(folderActions('bolt')).toBeDisabled())
  })
})

describe('a part alone ×1', () => {
  it('has its assembly above its own tree, in its panel: no part subtrees', async () => {
    const alone = { ...member('bracket'), assemblyName: 'bracket' }
    show('bracket', { parts: [alone] })
    await waitFor(() => expect(document.querySelector('[data-plan-tree]')).not.toBeNull())
    const tree = document.querySelector('[data-assembly-tree]')!
    expect(tree.contains(document.querySelector('[data-plan-tree]'))).toBe(true)
    expect(document.querySelector('[data-part-subtree]')).toBeNull()
    expect(stub.viewers.at(-1)).toBe('bracket')
  })
})

/**
 * Two setups up, held differently (a direction is cut once a group of setups), the first
 * pinning the pocket, and face 5 ignored.
 */
const TWO_FOLDERS: PlanDraft = {
  ...DRAFT,
  ...planOf([
    setupOf('f1', 'Folder 1', ['pocket']),
    setupOf('f2', 'Folder 2', [], { workholding: 'vacuumTable' }),
  ]),
  done: [5],
  doneKernel: 'k1',
}
/** Both parts saved as `draft`. */
const bothSaved = (draft: PlanDraft) => {
  saved.set('bracket', draft)
  saved.set('bolt', draft)
}
const setupsOf = (partId: string) => {
  const state = drafts?.draftOf(partId)?.state
  return state?.state === 'ready' ? state.draft.setups : null
}
/** The bracket active, both parts editable; then nothing the bracket holds is edited. */
const bracketOpen = async () => {
  show('bracket')
  await editable()
}
/** The bolt was made active, and only its draft was edited. */
const onlyBoltEdited = async () => {
  expect(went).toEqual(['replace:bolt'])
  await waitFor(() => expect(drafts!.draftOf('bolt')?.unsaved).toBe(true))
  expect(drafts!.draftOf('bracket')?.unsaved).toBe(false)
}
/** A folder's own row, by its name, in a part's subtree. */
const folderRow = (partId: string, name: string) =>
  inPart(partId)
    .getAllByRole('button', { name })
    .find((each) => each.hasAttribute('data-tree-row'))!

describe('dragging in an assembly’s tree', () => {
  /**
   * The bracket's place in the tree from the window's top, the bolt's below it from 500: each
   * part's folders in bands of their own, and the carried ghost where the bracket's Folder 2 is.
   */
  const layOutParts = () =>
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: Element,
    ) {
      const part = this.closest('[data-part-id]')?.getAttribute('data-part-id')
      const top0 = part === 'bolt' ? 500 : 0
      const box = (top: number, width: number, height: number) => ({
        x: 0,
        y: top,
        top,
        left: 0,
        right: width,
        bottom: top + height,
        width,
        height,
        toJSON: () => ({}),
      })
      if (this.hasAttribute('data-part-id') || this.hasAttribute('data-plan-tree')) {
        return box(top0, 300, 400)
      }
      const ghost =
        this.classList.contains('cursor-grabbing') || this.classList.contains('cursor-not-allowed')
      const folder = ghost ? 'f2' : this.getAttribute('data-folder-row')
      return folder ? box(top0 + (folder === 'f1' ? 0 : 100), 200, 30) : box(-1000, 0, 0)
    })

  it('refuses a folder carried over another part, saying why, and lets go of nothing', async () => {
    bothSaved(TWO_FOLDERS)
    await bracketOpen()
    const layout = layOutParts()
    try {
      const from = folderRow('bracket', 'Folder 2')
      await act(async () => {
        fireEvent.mouseDown(from, { button: 0, clientX: 10, clientY: 115 })
      })
      await act(async () => {
        fireEvent.mouseMove(document, { clientX: 10, clientY: 123 })
      })
      await act(async () => {
        fireEvent.mouseMove(document, { clientX: 10, clientY: 610 })
      })
      const ghost = screen.getByText(OTHER_PART).closest('[aria-hidden]')!
      expect(ghost).toHaveClass('cursor-not-allowed')
      await act(async () => {
        fireEvent.mouseUp(document, { clientX: 10, clientY: 610 })
      })
      await waitOutClickBlock()
    } finally {
      layout.mockRestore()
    }
    expect(setupsOf('bracket')?.map((setup) => setup.id)).toEqual(['f1', 'f2'])
    expect(setupsOf('bolt')?.map((setup) => setup.id)).toEqual(['f1', 'f2'])
    expect(drafts!.draftOf('bracket')?.unsaved).toBe(false)
    expect(drafts!.draftOf('bolt')?.unsaved).toBe(false)
  })

  it('carries a folder in a part the same press made active, to its own draft', async () => {
    bothSaved(TWO_FOLDERS)
    await bracketOpen()
    const layout = layOutRows({ f1: 0, f2: 100 }, 'f2')
    try {
      const from = folderRow('bolt', 'Folder 2')
      fireEvent.pointerDown(from)
      await dragTo(from, 115, { y: 10 })
    } finally {
      layout.mockRestore()
    }
    await onlyBoltEdited()
    expect(setupsOf('bolt')?.map((setup) => setup.id)).toEqual(['f2', 'f1'])
  })
})

describe('a part’s body dragged onto another part, as its stock', () => {
  /** A body of the file, each part made from its own, cut into nothing unless `stockFor` says. */
  const body = (index: number, partId: string, stockFor: Array<string> = []): AssemblyBody => ({
    index,
    name: `Body ${index + 1}`,
    shapeIndex: index,
    partId,
    marked: true,
    made: true,
    ownPartId: partId,
    stockFor,
    placements: [],
    meshStatus: null,
    meshJobId: null,
  })
  /** The bracket's place in the tree from the window's top, the bolt's below it from 500. */
  const layOutPlaces = () =>
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: Element,
    ) {
      const part = this.closest('[data-part-id]')?.getAttribute('data-part-id')
      const top = part === 'bolt' ? 500 : part === 'bracket' ? 0 : -1000
      const height = part ? 400 : 0
      return {
        x: 0,
        y: top,
        top,
        left: 0,
        right: part ? 300 : 0,
        bottom: top + height,
        width: part ? 300 : 0,
        height,
        toJSON: () => ({}),
      }
    })
  const place = (partId: string) =>
    document.querySelector<HTMLElement>(`[data-part-id="${partId}"]`)!
  const lit = (partId: string) => place(partId).querySelector('[data-stock-target]') !== null
  /** The bracket open, the file's bodies read, and the bolt's grip there to pick its body up. */
  const bodiesRead = async (bodies: Array<AssemblyBody>) => {
    vi.mocked(fetchAssemblyBodies).mockResolvedValue(bodies)
    await bracketOpen()
    await waitFor(() => expect(document.querySelector('[data-body-grip="bolt"]')).not.toBeNull())
    return document.querySelector<HTMLElement>('[data-body-grip="bolt"]')!
  }
  /** Pick the bolt's body up by its grip, carry it to `y`, see `whileOver`, and let go there. */
  const carryBolt = async (grip: HTMLElement, y: number, whileOver: () => void = () => {}) => {
    const layout = layOutPlaces()
    try {
      await act(async () => {
        fireEvent.mouseDown(grip, { button: 0, clientX: 10, clientY: 510 })
      })
      await act(async () => {
        fireEvent.mouseMove(document, { clientX: 10, clientY: 518 })
      })
      await act(async () => {
        fireEvent.mouseMove(document, { clientX: 10, clientY: y })
      })
      whileOver()
      await act(async () => {
        fireEvent.mouseUp(document, { clientX: 10, clientY: y })
      })
      await waitOutClickBlock()
    } finally {
      layout.mockRestore()
    }
  }

  /** The stock part `partId`'s draft holds, or undefined before it is read. */
  const heldStock = (partId: string) => {
    const state = drafts?.draftOf(partId)?.state
    return state?.state === 'ready' ? state.draft.inputs.stock : undefined
  }
  /** Whether part `partId`'s row in the tree is marked as holding edits not applied. */
  const markedHeld = (partId: string) =>
    within(place(partId)).queryAllByRole('img', { name: EDITS_HELD }).length > 0

  it('holds the bolt’s body as the bracket’s stock in its draft, lit while carried there', async () => {
    const grip = await bodiesRead([body(0, 'bracket'), body(1, 'bolt')])
    await carryBolt(grip, 100, () => {
      expect(lit('bracket')).toBe(true)
      expect(lit('bolt')).toBe(false)
    })
    await waitFor(() =>
      expect(heldStock('bracket')).toEqual({
        policy: { mode: 'body', bodyIndex: 1, shapeIndex: 1 },
        profileId: null,
      }),
    )
    expect(drafts!.draftOf('bracket')?.stockBodyHeld).toBe(true)
    expect(drafts!.draftOf('bracket')?.unsaved).toBe(true)
    expect(drafts!.draftOf('bolt')?.unsaved).toBe(false)
    // Held, not written: nothing is applied until the assembly's Apply.
    expect(applyAssemblyPlans).not.toHaveBeenCalled()
    expect(shellChanged).not.toHaveBeenCalled()
  })

  it('marks a part not open as held in the tree, its body held there, until applied', async () => {
    const grip = await bodiesRead([body(0, 'bracket'), body(1, 'bolt')])
    const bracketGrip = document.querySelector<HTMLElement>('[data-body-grip="bracket"]')!
    expect(markedHeld('bolt')).toBe(false)
    const layout = layOutPlaces()
    try {
      await act(async () => {
        fireEvent.mouseDown(bracketGrip, { button: 0, clientX: 10, clientY: 10 })
      })
      await act(async () => {
        fireEvent.mouseMove(document, { clientX: 10, clientY: 18 })
      })
      await act(async () => {
        fireEvent.mouseMove(document, { clientX: 10, clientY: 600 })
      })
      expect(lit('bolt')).toBe(true)
      await act(async () => {
        fireEvent.mouseUp(document, { clientX: 10, clientY: 600 })
      })
      await waitOutClickBlock()
    } finally {
      layout.mockRestore()
    }
    expect(grip).not.toBeNull()
    await waitFor(() => expect(drafts!.draftOf('bolt')?.stockBodyHeld).toBe(true))
    await waitFor(() => expect(markedHeld('bolt')).toBe(true))
    // Undone, it is held no more.
    act(() => {
      drafts!.draftOf('bolt')!.undo()
    })
    await waitFor(() => expect(markedHeld('bolt')).toBe(false))
    expect(drafts!.draftOf('bolt')?.stockBodyHeld).toBe(false)
  })

  it('reads the bodies again once a part’s stock body is applied', async () => {
    await bodiesRead([body(0, 'bracket'), body(1, 'bolt')])
    const reads = vi.mocked(fetchAssemblyBodies).mock.calls.length
    act(() => readAgain([{ ...BRACKET, stockBodyIndex: 1 }, BOLT]))
    await waitFor(() =>
      expect(vi.mocked(fetchAssemblyBodies).mock.calls.length).toBeGreaterThan(reads),
    )
  })

  it('lights no part that can’t take the body, and drops nothing there', async () => {
    // The bolt's body is another part's stock already.
    const grip = await bodiesRead([body(0, 'bracket'), body(1, 'bolt', ['spacer'])])
    await carryBolt(grip, 100, () => expect(lit('bracket')).toBe(false))
    expect(drafts!.draftOf('bracket')?.unsaved).toBe(false)
  })

  it('lights no part already holding the body carried', async () => {
    const grip = await bodiesRead([body(0, 'bracket'), body(1, 'bolt')])
    await carryBolt(grip, 100)
    await waitFor(() => expect(drafts!.draftOf('bracket')?.stockBodyHeld).toBe(true))
    await carryBolt(grip, 100, () => expect(lit('bracket')).toBe(false))
  })

  it('drops nothing on the part’s own row', async () => {
    const grip = await bodiesRead([body(0, 'bracket'), body(1, 'bolt')])
    await carryBolt(grip, 600, () => expect(lit('bolt')).toBe(false))
    expect(drafts!.draftOf('bolt')?.unsaved).toBe(false)
  })

  it('takes the bolt’s body back from the bracket from the bolt’s menu: the bracket’s draft holds the default stock', async () => {
    const cut = { policy: { mode: 'body', bodyIndex: 1, shapeIndex: 1 }, profileId: null } as const
    saved.set('bracket', { ...DRAFT, inputs: { ...DRAFT.inputs, stock: cut } })
    await bodiesRead([body(0, 'bracket'), body(1, 'bolt', ['bracket'])])
    press(inPart('bolt').getByRole('button', { name: 'Actions for bolt' }))
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Remove as stock for bracket' }))
    await waitFor(() =>
      expect(heldStock('bracket')).toEqual({ policy: defaultStock(), profileId: 'flat' }),
    )
    expect(drafts!.draftOf('bracket')?.stockBodyHeld).toBe(true)
    expect(applyAssemblyPlans).not.toHaveBeenCalled()
  })

  it('greys Remove as stock where the part cut from the body is unmarked: it is marked first', async () => {
    vi.mocked(fetchAssemblyBodies).mockResolvedValue([
      { ...body(0, 'bracket'), marked: false },
      body(1, 'bolt', ['bracket']),
    ])
    // The bracket a body not quoted: the assembly split.
    const unquoted = { assemblyBodiesUnmarked: 1 }
    show('bolt', {
      parts: [
        { ...BRACKET, ...unquoted, count: 0, unmarked: true },
        { ...BOLT, ...unquoted },
      ],
    })
    await waitFor(() => expect(folderActions('bolt')).not.toBeDisabled())
    press(inPart('bolt').getByRole('button', { name: 'Actions for bolt' }))
    const item = await screen.findByRole('menuitem', { name: /^Remove as stock for bracket/ })
    expect(item).toHaveAttribute('aria-disabled', 'true')
    // Why, in the item itself.
    expect(item).toHaveTextContent('Mark bracket as a part first')
  })

  it('leaves a folder dragged within a part to its own drag', async () => {
    bothSaved(TWO_FOLDERS)
    await bodiesRead([body(0, 'bracket'), body(1, 'bolt')])
    const layout = layOutRows({ f1: 0, f2: 100 }, 'f2')
    try {
      const from = folderRow('bolt', 'Folder 2')
      fireEvent.pointerDown(from)
      await dragTo(from, 115, { y: 10 })
    } finally {
      layout.mockRestore()
    }
    await onlyBoltEdited()
    expect(setupsOf('bolt')?.map((setup) => setup.id)).toEqual(['f2', 'f1'])
    expect(drafts!.draftOf('bolt')?.stockBodyHeld).toBe(false)
  })
})

describe('marking the file’s shapes in the assembly’s tree', () => {
  /** A body of the file: one of a part's, marked, or one not quoted (`partId` null, or flagged). */
  const body = (
    index: number,
    partId: string | null,
    {
      marked = partId !== null,
      name = `Body ${index + 1}`,
      copies = 1,
      made = true,
      stockFor = [] as Array<string>,
    } = {},
  ): AssemblyBody => ({
    index,
    name,
    shapeIndex: index,
    partId,
    marked,
    made,
    ownPartId: partId,
    stockFor,
    placements: Array.from({ length: copies }, () => ({
      location: { x: index, y: 0, z: 0 },
      axis: { x: 0, y: 0, z: 1 },
      refDirection: { x: 1, y: 0, z: 0 },
    })),
    meshStatus: null,
    meshJobId: null,
  })
  /** The bracket and the bolt marked, and a spacer, placed twice, not quoted. */
  const BODIES = [body(0, 'bracket'), body(1, 'bolt'), body(2, null, { name: 'Spacer', copies: 2 })]
  const tree = () => within(document.querySelector<HTMLElement>('[data-assembly-tree]')!)
  const spacerBox = () => tree().getByRole('checkbox', { name: 'Quote Spacer as a part' })
  const bodiesRead = async (bodies: Array<AssemblyBody>, open: string | null = 'bracket') => {
    vi.mocked(fetchAssemblyBodies).mockResolvedValue(bodies)
    show(open)
    await waitFor(() => expect(document.querySelector('[data-body-shape]')).not.toBeNull())
  }

  it('lists the parts marked, then the bodies not quoted, each with its copies and a checkbox', async () => {
    await bodiesRead(BODIES)
    const parts = tree().getByRole('list', { name: 'Parts' })
    expect(
      [...parts.querySelectorAll('[data-part-id]')].map((each) =>
        each.getAttribute('data-part-id'),
      ),
    ).toEqual(['bracket', 'bolt'])
    const bodies = within(tree().getByRole('list', { name: 'Bodies not quoted' }))
    expect(bodies.getByText('Spacer')).toBeInTheDocument()
    expect(bodies.getByLabelText('2 in the file')).toHaveTextContent('×2')
    expect(spacerBox()).toHaveAttribute('aria-checked', 'false')
    expect(tree().getByRole('button', { name: 'Mark all' })).not.toBeDisabled()
  })

  it('labels a body not quoted by the name the server gives its shape', async () => {
    // A Fusion export's third `Body1`, named by its place in the file.
    await bodiesRead([body(0, 'bracket'), body(1, 'bolt'), body(2, null, { name: 'Body 3' })])
    const bodies = within(tree().getByRole('list', { name: 'Bodies not quoted' }))
    expect(bodies.getByText('Body 3')).toBeInTheDocument()
    expect(tree().getByRole('checkbox', { name: 'Quote Body 3 as a part' })).toBeInTheDocument()
  })

  it('marks a body from its checkbox, asking first on a sent quote, then reads the bodies and the quote again', async () => {
    vi.mocked(markShape).mockRejectedValueOnce(new ApiError('Sent', 409, { error: 'would_unsend' }))
    await bodiesRead(BODIES)
    const reads = vi.mocked(fetchAssemblyBodies).mock.calls.length
    fireEvent.click(spacerBox())
    await waitFor(() => expect(markShape).toHaveBeenCalledWith('frame', 2, { unsend: true }))
    expect(markShape).toHaveBeenCalledWith('frame', 2, { unsend: false })
    expect(stub.askUnsend).toHaveBeenCalledWith('assembly')
    await waitFor(() => expect(shellChanged).toHaveBeenCalled())
    await waitFor(() =>
      expect(vi.mocked(fetchAssemblyBodies).mock.calls.length).toBeGreaterThan(reads),
    )
  })

  it('marks a body from the keyboard: its checkbox toggles with the space bar', async () => {
    await bodiesRead(BODIES)
    act(() => spacerBox().focus())
    expect(document.activeElement).toBe(spacerBox())
    fireEvent.keyDown(spacerBox(), { key: ' ' })
    fireEvent.keyUp(spacerBox(), { key: ' ' })
    await waitFor(() => expect(markShape).toHaveBeenCalledWith('frame', 2, { unsend: false }))
  })

  it('says the server’s words for a refused mark, under the body', async () => {
    const NOT_MADE = 'Toolpath has not made this body a part yet, so it can’t be marked.'
    vi.mocked(markShape).mockRejectedValueOnce(new ApiError(NOT_MADE, 409, { error: 'not_made' }))
    await bodiesRead(BODIES)
    fireEvent.click(spacerBox())
    const row = document.querySelector<HTMLElement>('[data-body-shape="2"]')!
    expect(await within(row).findByRole('alert')).toHaveTextContent(NOT_MADE)
    expect(shellChanged).not.toHaveBeenCalled()
  })

  it('marks every body from Mark all on the assembly', async () => {
    await bodiesRead(BODIES)
    fireEvent.click(tree().getByRole('button', { name: 'Mark all' }))
    await waitFor(() => expect(markAllShapes).toHaveBeenCalledWith('frame', { unsend: false }))
  })

  it('unmarks a part from its row’s checkbox, and from its menu', async () => {
    await bodiesRead(BODIES)
    await editable()
    const boltBox = await waitFor(() =>
      inPart('bolt').getByRole('checkbox', { name: 'Quote bolt as a part' }),
    )
    expect(boltBox).toHaveAttribute('aria-checked', 'true')
    press(boltBox)
    await waitFor(() => expect(unmarkShape).toHaveBeenCalledWith('frame', 1, { unsend: false }))
    vi.mocked(unmarkShape).mockClear()
    await waitFor(() => expect(boltBox).not.toHaveAttribute('aria-disabled', 'true'))
    press(inPart('bracket').getByRole('button', { name: 'Actions for bracket' }))
    fireEvent.click(
      await screen.findByRole('menuitem', { name: 'Unmark: leave it a body, not quoted' }),
    )
    await waitFor(() => expect(unmarkShape).toHaveBeenCalledWith('frame', 0, { unsend: false }))
  })

  it('offers no mark change out of Plan Part, saying why', async () => {
    const inReview = PARTS.map((part) => ({ ...part, stage: 'review' as const }))
    vi.mocked(fetchAssemblyBodies).mockResolvedValue(BODIES)
    show(null, { parts: inReview, pages: false })
    await waitFor(() => expect(document.querySelector('[data-body-shape]')).not.toBeNull())
    expect(spacerBox()).toHaveAttribute('aria-disabled', 'true')
    expect(tree().getByRole('button', { name: 'Mark all' })).toBeDisabled()
  })

  it('carries a body not quoted onto a part, as its stock', async () => {
    await bodiesRead(BODIES)
    await editable()
    const grip = document.querySelector<HTMLElement>('[data-body-grip="shape:2"]')!
    expect(grip).not.toBeNull()
    const layout = vi
      .spyOn(Element.prototype, 'getBoundingClientRect')
      .mockImplementation(function (this: Element) {
        const part = this.closest('[data-part-id]')?.getAttribute('data-part-id')
        const top = part === 'bracket' ? 0 : -1000
        const height = part === 'bracket' ? 400 : 0
        return {
          x: 0,
          y: top,
          top,
          left: 0,
          right: height !== 0 ? 300 : 0,
          bottom: top + height,
          width: height !== 0 ? 300 : 0,
          height,
          toJSON: () => ({}),
        }
      })
    try {
      await act(async () => {
        fireEvent.mouseDown(grip, { button: 0, clientX: 10, clientY: 900 })
      })
      await act(async () => {
        fireEvent.mouseMove(document, { clientX: 10, clientY: 890 })
      })
      await act(async () => {
        fireEvent.mouseMove(document, { clientX: 10, clientY: 100 })
      })
      await act(async () => {
        fireEvent.mouseUp(document, { clientX: 10, clientY: 100 })
      })
      await waitOutClickBlock()
    } finally {
      layout.mockRestore()
    }
    await waitFor(() =>
      expect(drafts!.draftOf('bracket')?.state).toMatchObject({
        draft: { inputs: { stock: { policy: { mode: 'body', bodyIndex: 2 } } } },
      }),
    )
  })

  it('selects a body picked on the model: its row in view, lit a moment, its checkbox focused, nothing marked', async () => {
    await bodiesRead(BODIES, null)
    await waitFor(() => expect(stub.pickBody).toBeDefined())
    const row = document.querySelector<HTMLElement>('[data-body-shape="2"]')!
    const scrolled = vi.spyOn(row, 'scrollIntoView')
    act(() => stub.pickBody!(2))
    expect(row).toHaveAttribute('data-revealed')
    expect(scrolled).toHaveBeenCalledWith({ block: 'nearest' })
    expect(document.activeElement).toBe(spacerBox())
    // Picked again, it is brought into view again.
    act(() => stub.pickBody!(2))
    expect(scrolled).toHaveBeenCalledTimes(2)
    await waitFor(() => expect(row).not.toHaveAttribute('data-revealed'), { timeout: 3000 })
    expect(markShape).not.toHaveBeenCalled()
    expect(markAllShapes).not.toHaveBeenCalled()
    expect(went).toEqual([])
  })

  it('selects a body picked on the model out of Plan Part too, marking nothing', async () => {
    const inReview = PARTS.map((part) => ({ ...part, stage: 'review' as const }))
    vi.mocked(fetchAssemblyBodies).mockResolvedValue(BODIES)
    show(null, { parts: inReview, pages: false })
    await waitFor(() => expect(document.querySelector('[data-body-shape]')).not.toBeNull())
    act(() => stub.pickBody!(2))
    expect(document.querySelector('[data-body-shape="2"]')).toHaveAttribute('data-revealed')
    expect(markShape).not.toHaveBeenCalled()
  })

  it('lists a shape Toolpath made no part of, its checkbox disabled saying why, with no Mark all for it alone', async () => {
    await bodiesRead([
      body(0, 'bracket'),
      body(1, 'bolt'),
      body(2, null, { name: 'Spacer', made: false }),
    ])
    expect(spacerBox()).toHaveAttribute('aria-disabled', 'true')
    fireEvent.mouseEnter(spacerBox().closest('[data-trigger]')!)
    expect(
      (
        await screen.findAllByText(
          'Toolpath has not made this body a part yet, so it can’t be marked.',
        )
      ).length,
    ).toBeGreaterThan(0)
    expect(tree().queryByRole('button', { name: 'Mark all' })).toBeNull()
  })

  it('leaves out of the bodies not quoted the blank a part marked is cut from', async () => {
    await bodiesRead([
      body(0, 'bracket'),
      body(1, 'bolt'),
      body(2, null, { name: 'Spacer' }),
      body(3, null, { name: 'Blank', stockFor: ['bracket'] }),
    ])
    const bodies = within(tree().getByRole('list', { name: 'Bodies not quoted' }))
    expect(bodies.getByText('Spacer')).toBeInTheDocument()
    expect(bodies.queryByText('Blank')).toBeNull()
  })

  it('shows a part cut from a blank of its file as an assembly, the blank round it, no body to choose', async () => {
    const blank = { ...member('blank'), count: 0, unmarked: true } as PartSummary
    const cut = { ...member('cut'), stockBodyIndex: 0 } as PartSummary
    vi.mocked(fetchAssemblyBodies).mockResolvedValue([
      body(0, 'blank', { marked: false, name: 'Blank', stockFor: ['cut'] }),
      body(1, 'cut', { name: 'Cut' }),
    ])
    show('cut', { parts: [blank, cut], pages: false })
    await waitFor(() => expect(stub.assembly).toBe(true))
    await waitFor(() => expect(fetchAssemblyBodies).toHaveBeenCalled())
    // The bodies landed: the blank is the cut part's stock, no body left off.
    await act(async () => undefined)
    expect(document.querySelector('[data-part-id="cut"]')).not.toBeNull()
    expect(tree().queryByRole('list', { name: 'Bodies not quoted' })).toBeNull()
    expect(tree().queryByRole('button', { name: 'Mark all' })).toBeNull()
    expect(document.querySelector('[data-body-shape]')).toBeNull()
  })

  it('unmarks a part from its checkbox in assembly mode without opening it', async () => {
    await bodiesRead(BODIES, null)
    await editable()
    const boltBox = await waitFor(() =>
      inPart('bolt').getByRole('checkbox', { name: 'Quote bolt as a part' }),
    )
    act(() => boltBox.focus())
    press(boltBox)
    await waitFor(() => expect(unmarkShape).toHaveBeenCalledWith('frame', 1, { unsend: false }))
    expect(went).toEqual([])
  })

  it('shows an assembly with no part marked as its bodies, in assembly mode with no part’s page', async () => {
    const upload = {
      ...member('upload'),
      count: 0,
      unmarked: true,
      assemblyBodiesUnmarked: 3,
    } as PartSummary
    vi.mocked(fetchAssemblyBodies).mockResolvedValue([
      body(0, 'upload', { marked: false, name: 'Frame' }),
      body(1, null, { name: 'Lid' }),
      body(2, null, { name: 'Pin' }),
    ])
    show(null, { parts: [upload] })
    await waitFor(() => expect(document.querySelectorAll('[data-body-shape]')).toHaveLength(3))
    expect(tree().getByText(NO_PART_MARKED)).toBeInTheDocument()
    expect(tree().queryByRole('list', { name: 'Parts' })).toBeNull()
    expect(document.querySelector('[data-part-id]')).toBeNull()
    expect(stub.mounts.size).toBe(0)
    expect(fetchPlanDraft).not.toHaveBeenCalled()
    fireEvent.click(tree().getByRole('checkbox', { name: 'Quote Frame as a part' }))
    await waitFor(() => expect(markShape).toHaveBeenCalledWith('frame', 0, { unsend: false }))
  })
})

describe('the keyboard in a part not active', () => {
  it('walks the part’s rows once focus has made it active', async () => {
    bothSaved(TWO_FOLDERS)
    await bracketOpen()
    const first = folderRow('bolt', 'Folder 1')
    act(() => folderRow('bracket', 'Folder 1').focus())
    act(() => first.focus())
    expect(went).toEqual(['replace:bolt'])
    fireEvent.keyDown(first, { key: 'ArrowDown' })
    expect(document.activeElement).toBe(folderRow('bolt', 'Folder 2'))
    expect(folderRow('bolt', 'Folder 2')).toHaveAttribute('aria-pressed', 'true')
    expect(folderRow('bracket', 'Folder 2')).toHaveAttribute('aria-pressed', 'false')
  })

  it('renames a folder from its Rename button', async () => {
    await bracketOpen()
    const rename = inPart('bolt').getByRole('button', { name: 'Rename Folder 1' })
    act(() => inPart('bracket').getByRole('button', { name: 'Rename Folder 1' }).focus())
    act(() => rename.focus())
    fireEvent.click(rename)
    const field = inPart('bolt').getByRole('textbox', { name: 'Rename Folder 1' })
    fireEvent.change(field, { target: { value: 'Roughing' } })
    fireEvent.keyDown(field, { key: 'Enter' })
    await onlyBoltEdited()
    expect(folderNames('bolt')).toEqual(['Roughing'])
    expect(folderNames('bracket')).toEqual(['Folder 1'])
  })
})

describe('each kind of edit in a part not active', () => {
  it('deletes a folder from its menu, opened on the first press', async () => {
    await bracketOpen()
    press(folderActions('bolt'))
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Delete setup' }))
    await onlyBoltEdited()
    expect(setupsOf('bolt')).toEqual([])
    expect(setupsOf('bracket')).toHaveLength(1)
  })

  it('unpins a feature from its folder', async () => {
    bothSaved(TWO_FOLDERS)
    await bracketOpen()
    fireEvent.click(inPart('bolt').getByRole('button', { name: 'Expand Folder 1' }))
    press(inPart('bolt').getAllByRole('button', { name: /^Take .* out$/ })[0]!)
    await onlyBoltEdited()
    expect(featuresIn(setupsOf('bolt')?.[0])).toEqual([])
    expect(featuresIn(setupsOf('bracket')?.[0])).toEqual(['pocket'])
  })

  it('stops ignoring its faces from Ignore’s menu', async () => {
    bothSaved(TWO_FOLDERS)
    await bracketOpen()
    press(inPart('bolt').getByRole('button', { name: 'Actions for Ignore' }))
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Clear ignored faces' }))
    await onlyBoltEdited()
    const doneOf = (partId: string) => {
      const state = drafts?.draftOf(partId)?.state
      return state?.state === 'ready' ? state.draft.done : null
    }
    expect(doneOf('bolt')).toEqual([])
    expect(doneOf('bracket')).toEqual([5])
  })

  it('holds a setup 3+2 from its details, opened from the tree', async () => {
    await bracketOpen()
    press(folderRow('bolt', 'Folder 1'))
    const details = within(await screen.findByRole('region', { name: 'Folder 1 details' }))
    fireEvent.click(details.getByRole('radio', { name: '3+2' }))
    await onlyBoltEdited()
    expect(setupsOf('bolt')?.[0]?.process).toBe('3+2')
    expect(setupsOf('bracket')?.[0]?.process).toBe('3axis')
  })

  it('holds a setup on the vacuum table from its details, in the part made active only', async () => {
    await bracketOpen()
    press(folderRow('bolt', 'Folder 1'))
    const details = within(await screen.findByRole('region', { name: 'Folder 1 details' }))
    fireEvent.click(details.getByRole('combobox', { name: 'Workholding' }))
    fireEvent.click(await screen.findByRole('option', { name: 'Vacuum table' }))
    await onlyBoltEdited()
    expect(setupsOf('bolt')?.[0]?.workholding).toBe('vacuumTable')
    expect(setupsOf('bracket')?.[0]?.workholding).toBe('syntheticVise')
  })

  it('states Toolpath’s plan as folders, from the part made active', async () => {
    const plan: EnginePlan = {
      planId: 'plan-1',
      jobId: 'job-1',
      level: 'toolpathed',
      kernelVersion: 'k1',
      issues: [],
      setupPlan: null,
      setups: [
        {
          idx: 0,
          direction: UP,
          unmachined: [],
          actions: [{ idx: 0, toolName: 'T1', featureTags: ['pocket'] }],
        },
      ],
    }
    vi.mocked(fetchEnginePlan).mockResolvedValue(plan)
    bothSaved({ ...DRAFT, ...planOf([]) })
    show('bracket')
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Auto plan' })).not.toBeDisabled(),
    )
    press(inPart('bolt').getByRole('button', { name: 'bolt' }))
    fireEvent.click(screen.getByRole('button', { name: 'Auto plan' }))
    await onlyBoltEdited()
    expect(featuresIn(setupsOf('bolt')?.[0])).toEqual(['pocket'])
    expect(setupsOf('bracket')).toEqual([])
  })
})

describe('the plan brought back from Review Plan, untouched, in another part', () => {
  it('holds nothing up: the part open offers Review, whose move sends no plan for it, and drops it', async () => {
    vi.mocked(fetchEnginePlan).mockResolvedValue({
      planId: 'plan-1',
      jobId: 'job-1',
      level: 'toolpathed',
      kernelVersion: 'k1',
      issues: [],
      setupPlan: null,
      setups: [
        {
          idx: 0,
          direction: UP,
          unmachined: [],
          actions: [{ idx: 0, toolName: 'T1', featureTags: ['pocket'] }],
        },
      ],
    })
    // The bracket has no setups, so Toolpath's plan comes back to it with the part; the bolt has one.
    saved.set('bracket', { ...DRAFT, ...planOf([]) })
    const inReview = PARTS.map((part): PartSummary => ({ ...part, stage: 'review' }))
    show('bolt', { parts: inReview })
    await waitFor(() => {
      for (const part of PARTS) {
        expect(drafts!.entryOf(part.id)?.inputs.planSettled).toBe(true)
        expect(drafts!.draftOf(part.id)?.state.state).toBe('ready')
      }
    })
    act(() => readAgain(PARTS))
    await waitFor(() => expect(drafts!.draftOf('bracket')?.unsaved).toBe(true))
    expect(drafts!.draftOf('bracket')?.toApply).toBe(false)
    // The bolt open: nothing held anywhere, so the way on is Review, and no part is marked held.
    const actions = within(screen.getByRole('toolbar', { name: 'Actions' }))
    expect(actions.getByRole('button', { name: 'Review' })).toBeInTheDocument()
    expect(actions.queryByRole('button', { name: /^Apply/ })).toBeNull()
    expect(
      within(document.querySelector<HTMLElement>('[data-part-id="bracket"]')!).queryAllByRole(
        'img',
        { name: EDITS_HELD },
      ),
    ).toEqual([])
    // Moved on from the bolt's page: the stage alone, no plan sent for the bracket.
    await act(async () => {
      expect(
        await moveAssembly({ lead: BRACKET, parts: PARTS }, 'review', {
          planPage: handleOf!('bolt'),
        }),
      ).toBeNull()
    })
    expect(applyAssemblyPlans).not.toHaveBeenCalled()
    expect(moveAssemblyStage).toHaveBeenCalledWith('frame', 'review')
    // In Review Plan, the bracket's look is gone.
    act(() => readAgain(inReview))
    await waitFor(() => expect(drafts!.draftOf('bracket')?.unsaved).toBe(false))
  })
})

describe('one Apply at a time across the assembly', () => {
  const applyButton = () =>
    within(screen.getByRole('toolbar', { name: 'Actions' })).getByRole('button', { name: /^Apply/ })

  it('greys the part’s Apply while an Apply is on its way from anywhere else in the assembly', async () => {
    show('bracket')
    await editable()
    act(() => {
      drafts!.draftOf('bracket')!.editPlan({
        kind: 'addSetup',
        direction: SIDE,
        id: 'a',
      })
    })
    await waitFor(() => expect(applyButton()).not.toBeDisabled())
    // The assembly's panel, or another part, has one on its way.
    act(() => {
      expect(drafts!.applyLock.claim()).toBe(true)
    })
    expect(applyButton()).toBeDisabled()
    expect(applyButton()).toHaveTextContent('Applying…')
    act(() => drafts!.applyLock.release())
    expect(applyButton()).not.toBeDisabled()
  })

  it('greys the assembly panel’s Apply while a part’s own is on its way', async () => {
    const store = createDraftStore()
    render(
      <DraftStoreProvider value={store}>
        <UnitsProvider>
          <AssemblyPanel
            parts={PARTS}
            locked={false}
            onChanged={() => undefined}
            held={new Set(['bracket'])}
          />
        </UnitsProvider>
      </DraftStoreProvider>,
    )
    const panelApply = () => screen.getByRole('button', { name: /^Apply/ })
    expect(panelApply()).not.toBeDisabled()
    act(() => {
      store.applyLock.claim()
    })
    expect(panelApply()).toBeDisabled()
    act(() => store.applyLock.release())
    expect(panelApply()).not.toBeDisabled()
  })
})

describe('keys while another part is made active', () => {
  it('undo the part coming, never the part going, before the address moves on', async () => {
    show('bracket')
    await editable()
    act(() => {
      drafts!.draftOf('bracket')!.editPlan({
        kind: 'addSetup',
        direction: SIDE,
        id: 'a',
      })
      drafts!.draftOf('bolt')!.editPlan({
        kind: 'addSetup',
        direction: SIDE,
        id: 'b',
      })
    })
    expect(folderNames('bracket')).toHaveLength(2)
    expect(folderNames('bolt')).toHaveLength(2)
    // Bolt pressed: the store has it at once; the address, and so `active`, not yet.
    act(() => drafts!.setActive('bolt'))
    fireEvent.keyDown(document.body, { code: 'KeyZ', key: 'z', metaKey: true })
    expect(folderNames('bracket')).toHaveLength(2)
    expect(folderNames('bolt')).toHaveLength(1)
  })
})

describe('focus coming back to the window', () => {
  it('makes no part active, and goes nowhere', async () => {
    show(null)
    await waitFor(() => expect(subtree('bolt')?.querySelector('[data-plan-tree]')).not.toBeNull())
    // Focus from nowhere — the window focused again — onto a row of bolt's.
    act(() => inPart('bolt').getByRole('button', { name: 'Folder 1' }).focus())
    expect(went).toEqual([])
    expect(drafts!.activeId()).toBeNull()
  })

  it('makes the part active where focus comes from the panel’s foot, back onto its row', async () => {
    show('bracket')
    await editable()
    // The panel's foot, beneath the tree: the part open's buttons.
    const foot = document
      .querySelector('[data-assembly-tree]')!
      .parentElement!.nextElementSibling!.querySelector<HTMLElement>('button')!
    act(() => foot.focus())
    expect(document.activeElement).toBe(foot)
    // Shift+Tab from it, onto bolt's last row.
    act(() => inPart('bolt').getByRole('button', { name: 'Folder 1' }).focus())
    expect(drafts!.activeId()).toBe('bolt')
    expect(went).toEqual(['replace:bolt'])
  })
})

describe('what draws a part’s page again', () => {
  /** A pick of the pocket's faces, as the viewer reports the pointer over them. */
  const POCKET = {
    region: 2,
    owners: ['pocket'],
    ranked: ['pocket'],
    best: 'pocket',
    doubled: false,
    modifiers: { secondary: false },
  } as unknown as PartPick

  it('is not a hover in the part open, for any other part’s page', async () => {
    show('bracket')
    await editable()
    await waitFor(() => expect(stub.hover.get('bracket')).toBeDefined())
    const before = stub.renders.get('bolt')
    const bracketBefore = stub.renders.get('bracket') ?? 0
    act(() => stub.hover.get('bracket')!(POCKET))
    // The part open drew the hover; bolt's page was not drawn again for it.
    expect(stub.renders.get('bracket')).toBeGreaterThan(bracketBefore)
    expect(stub.renders.get('bolt')).toBe(before)
  })

  it('is a quote read again only for the part it changed', async () => {
    show('bracket')
    await settled()
    const before = Object.fromEntries(stub.renders)
    // Read again: every part a new object, only bolt's flagged.
    act(() => readAgain([structuredClone(BRACKET), { ...structuredClone(BOLT), flagged: true }]))
    await waitFor(() => expect(stub.renders.get('bolt')).toBeGreaterThan(before.bolt ?? 0))
    expect(stub.renders.get('bracket')).toBe(before.bracket)
  })
})

describe('region plans across the assembly’s parts', () => {
  /** Each part's report as analyzed with region plans: its regions numbered (`preparationId`). */
  const withRegions = () =>
    vi
      .mocked(fetchPartReport)
      .mockImplementation(async (partId) => ({ ...reportOf(partId), preparationId: 'prep-1' }))
  /** The pocket's row in a part's Folder 1, the list item its name button is in. */
  const pocketRow = (partId: string) =>
    within(inPart(partId).getByRole('button', { name: 'Pocket' }).closest('li')!)
  const expandFolder1 = (partId: string) => {
    const expand = inPart(partId).queryByRole('button', { name: 'Expand Folder 1' })
    if (expand) {
      fireEvent.click(expand)
    }
  }

  it('marks no part edited as the assembly opens, a custom feature among its plans', async () => {
    withRegions()
    bothSaved({
      ...TWO_FOLDERS,
      ...planOf([
        TWO_FOLDERS.setups[0]!,
        {
          ...TWO_FOLDERS.setups[1]!,
          features: [
            ...TWO_FOLDERS.setups[1]!.features,
            { custom: { regions: [1], preparationId: 'prep-1' } },
          ],
        },
      ]),
    })
    show(null, { panel: true })
    await settled()
    for (const part of PARTS) {
      expect(drafts!.draftOf(part.id)?.unsaved).toBe(false)
      expect(inPart(part.id).queryByRole('img', { name: EDITS_HELD })).toBeNull()
    }
    expect(screen.queryByRole('button', { name: 'Apply' })).toBeNull()
  })

  it('marks only the refused part’s rows where Toolpath refused its plan spec', async () => {
    withRegions()
    bothSaved(TWO_FOLDERS)
    const refused = {
      ...BOLT,
      plan: 'failed',
      state: {
        kind: 'plan_failed',
        error:
          'refused_plan_spec: 1 statement of the plan spec refused: setup 0: feature 0 reads as no feature',
      },
    } as unknown as PartSummary
    show('bracket', { parts: [BRACKET, refused] })
    await editable()
    expandFolder1('bolt')
    expandFolder1('bracket')
    expect(pocketRow('bolt').getByText('Reads as no feature.')).toBeInTheDocument()
    expect(pocketRow('bracket').queryByText('Reads as no feature.')).toBeNull()
  })

  it('waits on a move to another part while this one has region work staged (D-34)', async () => {
    withRegions()
    bothSaved(TWO_FOLDERS)
    show('bracket')
    await editable()
    expandFolder1('bracket')
    press(pocketRow('bracket').getByRole('button', { name: 'Edit Pocket' }))
    const editing = () => screen.queryByRole('group', { name: 'Editing' })
    await waitFor(() => expect(editing()).toBeInTheDocument())
    // The bolt's menu pressed: the bracket stays, its staging box saying why, and the press does nothing.
    press(folderActions('bolt'))
    expect(went).toEqual([])
    expect(drafts!.activeId()).toBe('bracket')
    expect(within(editing()!).getByText('Confirm or Discard first.')).toBeInTheDocument()
    expect(screen.queryByRole('menuitem', { name: 'Delete setup' })).toBeNull()
    // Discarded, the move goes.
    fireEvent.keyDown(window, { key: 'Escape' })
    press(folderActions('bolt'))
    expect(went).toEqual(['replace:bolt'])
  })

  it('waits on the assembly’s Apply while any part has region work staged (D-34)', async () => {
    withRegions()
    bothSaved(TWO_FOLDERS)
    vi.mocked(applyAssemblyPlans).mockResolvedValue({ stage: 'review', parts: [] })
    show('bracket', { panel: true })
    await editable()
    act(() => {
      drafts!.draftOf('bracket')!.editPlan({ kind: 'rename', id: 'f2', name: 'Renamed' })
    })
    // The bolt's pocket opened for editing: staged on the bolt's page, nothing in its draft yet.
    expandFolder1('bolt')
    press(pocketRow('bolt').getByRole('button', { name: 'Edit Pocket' }))
    await waitFor(() => expect(screen.getByRole('group', { name: 'Editing' })).toBeInTheDocument())
    expect(drafts!.draftOf('bolt')?.unsaved).toBe(false)
    // The bracket's page has nothing staged of the bolt's.
    act(() => goTo('bracket'))
    expect(screen.queryByRole('group', { name: 'Editing' })).toBeNull()
    // The bracket's own Apply is the assembly's: it waits, naming the bolt.
    fireEvent.click(
      within(screen.getByRole('toolbar', { name: 'Actions' })).getByRole('button', {
        name: /^Apply/,
      }),
    )
    await waitFor(() => expect(messages()).toBe('bolt: Confirm or Discard first.'))
    expect(within(messagesSlot()!).getByRole('alert')).toBeTruthy()
    expect(
      inPart('bolt').getByRole('img', { name: 'bolt: Confirm or Discard first.' }),
    ).toBeTruthy()
    // So does the panel's.
    act(() => goTo(null))
    const panel = within(await screen.findByRole('complementary', { name: 'Frame details' }))
    fireEvent.click(panel.getByRole('button', { name: 'Apply' }))
    // Said at the head of the tree, assembly mode's messages.
    await waitFor(() => expect(messages()).toBe('bolt: Confirm or Discard first.'))
    expect(within(messagesSlot()!).getByRole('alert')).toBeTruthy()
    expect(applyAssemblyPlans).not.toHaveBeenCalled()
    // Discarded on the bolt's page, the Apply goes.
    act(() => goTo('bolt'))
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByRole('group', { name: 'Editing' })).toBeNull()
    act(() => goTo(null))
    fireEvent.click(
      within(await screen.findByRole('complementary', { name: 'Frame details' })).getByRole(
        'button',
        { name: 'Apply' },
      ),
    )
    await waitFor(() => expect(applyAssemblyPlans).toHaveBeenCalledOnce())
  })
})

describe('setups and frames on a part’s page', () => {
  /** The bracket and the bolt with one setup each, On end, held 3+2 with one frame. */
  const INDEXED: PlanDraft = {
    ...DRAFT,
    ...planOf([setupOf('end', 'On end', [], { process: '3+2' })]),
  }
  const foot = () => screen.getByRole('button', { name: /Add setup/ }).closest('div')!
  /** The bracket active, both parts read with On end editable. */
  const indexedOpen = async () => {
    bothSaved(INDEXED)
    show('bracket')
    await waitFor(() => {
      for (const part of PARTS) {
        expect(
          inPart(part.id).getByRole('button', { name: 'Actions for On end' }),
        ).not.toBeDisabled()
      }
    })
  }

  it('offers Add setup at the tree’s foot, and Add frame beside it only with a 3+2 setup open', async () => {
    await indexedOpen()
    expect(within(foot()).getByRole('button', { name: /Add setup/ })).not.toBeDisabled()
    expect(screen.queryByRole('button', { name: /Add frame/ })).toBeNull()
    press(folderRow('bracket', 'On end'))
    const card = within(await screen.findByRole('region', { name: 'On end details' }))
    expect(card.getByText('Setup · no features')).toBeInTheDocument()
    // Its tools at once: Add frames by a click on the part, in place of Selection Mode.
    expect(card.getByText('Frames')).toBeInTheDocument()
    expect(card.queryByRole('button', { name: 'Create/Edit' })).toBeNull()
    expect(card.queryByRole('button', { name: 'Add features' })).toBeNull()
    expect(within(foot()).getByRole('button', { name: /Add frame/ })).not.toBeDisabled()
  })

  it('offers no Add job: the tree’s button adds setups', async () => {
    await bracketOpen()
    expect(screen.queryByRole('button', { name: /Add job/ })).toBeNull()
  })

  it('refuses a machine the setup’s process can’t run, under its Machine, until the next edit', async () => {
    await indexedOpen()
    press(folderRow('bracket', 'On end'))
    const card = within(await screen.findByRole('region', { name: 'On end details' }))
    fireEvent.click(card.getByRole('button', { name: 'Machine' }))
    fireEvent.click(await screen.findByRole('option', { name: 'DMU 50' }))
    expect(await card.findByRole('alert')).toHaveTextContent(
      'DMU 50 can’t run 3+2. Change this setup’s process type first.',
    )
    expect(drafts!.draftOf('bracket')?.unsaved).toBe(false)
    // Any edit after it, here its workholding, and the note goes: it was of the plan as it was.
    fireEvent.click(card.getByRole('combobox', { name: 'Workholding' }))
    fireEvent.click(await screen.findByRole('option', { name: 'Vacuum table' }))
    await waitFor(() => expect(drafts!.draftOf('bracket')?.unsaved).toBe(true))
    expect(card.queryByRole('alert')).toBeNull()
  })

  it('sets a setup’s machine from its card, and limits its process to what that machine runs', async () => {
    await bracketOpen()
    press(folderRow('bracket', 'Folder 1'))
    const card = within(await screen.findByRole('region', { name: 'Folder 1 details' }))
    expect(card.getByRole('button', { name: 'Machine' })).toHaveTextContent('No machine')
    expect(card.getByRole('radio', { name: '3+2' })).not.toBeDisabled()
    fireEvent.click(card.getByRole('button', { name: 'Machine' }))
    fireEvent.click(await screen.findByRole('option', { name: 'DMU 50' }))
    await waitFor(() =>
      expect(setupsOf('bracket')?.map((setup) => setup.machineProfileId)).toEqual(['dmu']),
    )
    expect(card.getByRole('radio', { name: '3+2' })).toBeDisabled()
    // No helper lines: the choice says it.
    expect(card.queryByText(/supports\./)).toBeNull()
    // The row leads with it.
    expect(
      within(
        folderRow('bracket', 'Folder 1').closest('[data-folder-row]') as HTMLElement,
      ).getByText(/^DMU 50 · Vise/),
    ).toBeInTheDocument()
  })
})

describe('a saved plan the server could not read', () => {
  it('says so in the part’s messages, to set it up again', async () => {
    saved.set('bracket', { ...DRAFT, unreadable: true })
    show('bracket')
    await editable()
    await waitFor(() =>
      expect(messages()).toContain(
        'This part’s saved plan can’t be read. Set it up again here; saving replaces it.',
      ),
    )
  })
})
